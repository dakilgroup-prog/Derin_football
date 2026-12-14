#!/usr/bin/env node
/**
 * FPO server-side AI proxy: POST /api/ai-chat { messages, temperature } -> { reply }, and the players' neural
 * voices: GET /api/tts?voice=&text=&rate= -> audio/mpeg (Azure Speech with a key, else the free Edge voices;
 * server/tts.mjs, server/edge_worker.py).
 * Runs on the Lightsail server behind Caddy (https://ameborsa.com/fpo/api/ai-chat and
 * https://fpo.ameborsa.com/api/ai-chat -> 127.0.0.1:8790) as the systemd service fpo-ai
 * (server/fpo-ai.service, installed by scripts/deploy_fpo.sh). No dependencies (Node >= 18).
 *
 * Environment (/etc/fpo-ai.env on the server, root-only; never in git):
 *   FPO_AI_KEY        the provider API key (required; without it every request gets 503 and the game
 *                     falls back to its free tiers)
 *   FPO_AI_PROVIDER   groq | gemini | openai | openrouter | anthropic | pollinations (default: from the key)
 *   FPO_AI_MODEL      model override
 *   FPO_AI_URL        endpoint override (any OpenAI-compatible chat completions URL)
 *   FPO_AI_PORT       default 8790
 *   FPO_AI_PER_MIN    requests per IP per minute (default 12)
 *   FPO_AI_PER_DAY    requests per IP per day (default 300)
 *   FPO_AI_DAY_CAP    requests per day for everybody together (default 4000)
 *   FPO_TTS_KEY       Azure Speech key for the players' neural voices (GET /api/tts?voice=&text=&rate=);
 *                     without it (or when Azure fails) the free Edge voices speak; when neither works /api/tts
 *                     answers 503 and the game uses the browser's voices
 *   FPO_TTS_EDGE      1 = the free Edge voices speak when there is no Azure key (or Azure fails). Off by default:
 *                     tried 2026-12-14, Microsoft slows down this server's address after some use (4-8 s a line),
 *                     the microphone is off while the game waits for a line, and play got worse than with the
 *                     browser voices
 *   FPO_EDGE_PYTHON   python of the edge-tts venv (default /opt/fpo-tts/venv/bin/python)
 *   FPO_TTS_REGION    Azure region of that key (default westeurope)
 *   FPO_TTS_URL       endpoint override (tests)
 *   FPO_TTS_PER_MIN   voice lines per IP per minute (default 30)
 *   FPO_TTS_PER_DAY   voice lines per IP per day (default 600)
 *   FPO_TTS_DAY_CHARS characters spoken per day for everybody (default 15000 with Azure: the free tier's
 *                     500,000 a month; 40000 with Edge only, to stay a polite user of a free service)
 *
 * Our key pays for every reply, so the proxy only serves the game's pages (Origin check), keeps each request
 * small (message count and length, max_tokens), and limits requests per IP and per day. Message contents are
 * never logged.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askUpstream, cleanMessages, providerOf } from './aiUpstream.mjs';
import { AudioCache, azureSpeak, cleanTtsRequest, EdgeTts } from './tts.mjs';

const env = process.env;
const KEY = (env.FPO_AI_KEY || '').trim();
const PROVIDER = providerOf(KEY, env.FPO_AI_PROVIDER);
const PORT = Number(env.FPO_AI_PORT || 8790);
const PER_MIN = Number(env.FPO_AI_PER_MIN || 12);
const PER_DAY = Number(env.FPO_AI_PER_DAY || 300);
const DAY_CAP = Number(env.FPO_AI_DAY_CAP || 4000);
const TTS_KEY = (env.FPO_TTS_KEY || '').trim();
const TTS_REGION = (env.FPO_TTS_REGION || 'westeurope').trim();
const EDGE_PYTHON = (env.FPO_EDGE_PYTHON || '/opt/fpo-tts/venv/bin/python').trim();
const edge =
  env.FPO_TTS_EDGE === '1' && existsSync(EDGE_PYTHON)
    ? new EdgeTts({ python: EDGE_PYTHON, script: fileURLToPath(new URL('./edge_worker.py', import.meta.url)), spawnFn: spawn, idleMs: 0 })
    : null;
const TTS_ON = !!TTS_KEY || !!edge;
const TTS_DAY_CHARS = Number(env.FPO_TTS_DAY_CHARS || (TTS_KEY ? 15000 : 40000));
const ORIGINS = new Set([
  'https://ameborsa.com',
  'https://www.ameborsa.com',
  'https://fpo.ameborsa.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Rate limits in memory (reset when the service restarts): per IP per minute and per day, and a daily total. */
function makeLimiter(perMin, perDay, dayCap) {
  const perIp = new Map(); // ip -> { minute, minCount, dayCount }
  const lim = { day: today(), count: 0 };
  lim.allow = (ip, cost = 1) => {
    const d = today();
    if (d !== lim.day) {
      lim.day = d;
      lim.count = 0;
      perIp.clear();
    }
    if (lim.count + cost > dayCap) return 'daily limit';
    const minute = Math.floor(Date.now() / 60000);
    let r = perIp.get(ip);
    if (!r) perIp.set(ip, (r = { minute, minCount: 0, dayCount: 0 }));
    if (r.minute !== minute) {
      r.minute = minute;
      r.minCount = 0;
    }
    if (r.minCount >= perMin || r.dayCount >= perDay) return 'too many requests';
    r.minCount++;
    r.dayCount++;
    lim.count += cost;
    return null;
  };
  return lim;
}

const aiLimit = makeLimiter(PER_MIN, PER_DAY, DAY_CAP);
// voice lines: per IP in lines, the daily total in characters (what Azure counts)
const ttsLimit = makeLimiter(Number(env.FPO_TTS_PER_MIN || 30), Number(env.FPO_TTS_PER_DAY || 600), TTS_DAY_CHARS);
const ttsCache = new AudioCache(300);
let served = 0;
let failed = 0;
let ttsServed = 0;
let ttsFailed = 0;

/** GET /api/tts?voice=fr-FR-HenriNeural&text=...&rate=1 -> audio/mpeg */
async function handleTts(req, res, params) {
  const origin = req.headers.origin;
  if ((origin && !ORIGINS.has(origin)) || req.headers['sec-fetch-site'] === 'cross-site') {
    return send(res, 403, { error: 'origin not allowed' });
  }
  if (!TTS_ON) return send(res, 503, { error: 'not configured' });
  const r = cleanTtsRequest(params);
  if (r.error) return send(res, 400, { error: r.error });
  const cacheKey = `${r.voice}|${r.rate}|${r.text}`;
  let audio = ttsCache.get(cacheKey);
  if (!audio) {
    const limited = ttsLimit.allow(clientIp(req), r.text.length);
    if (limited) return send(res, 429, { error: limited }, { 'Retry-After': '30' });
    let out = TTS_KEY
      ? await azureSpeak({ key: TTS_KEY, region: TTS_REGION, voice: r.voice, text: r.text, rate: r.rate, url: env.FPO_TTS_URL })
      : null;
    if (out && !out.audio) console.warn(`[fpo-ai] ${new Date().toISOString()} tts ${out.error}`);
    if (!out?.audio && edge) {
      // streamed: the game waits 5 s for the answer to start, and a long line takes Edge about 4 s to finish
      const head = () => {
        if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600' });
      };
      out = await edge.speak({ voice: r.voice, text: r.text, rate: r.rate, onChunk: (b) => (head(), res.write(b)) });
      if (out.streamed) {
        if (out.audio) {
          ttsServed++;
          ttsCache.set(cacheKey, out.audio);
        } else {
          ttsFailed++;
          console.warn(`[fpo-ai] ${new Date().toISOString()} tts ${out.error} (mid-line)`);
        }
        res.end();
        return;
      }
    }
    if (!out.audio) {
      ttsFailed++;
      console.warn(`[fpo-ai] ${new Date().toISOString()} tts ${out.error}`);
      return send(res, out.status || 502, { error: out.error });
    }
    audio = out.audio;
    ttsCache.set(cacheKey, audio);
  }
  ttsServed++;
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'private, max-age=3600' });
  res.end(audio);
}

function send(res, status, obj, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(obj));
}

function clientIp(req) {
  // Caddy sets X-Forwarded-For to the visitor's address; the proxy only listens on 127.0.0.1
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xff[xff.length - 1] || req.socket.remoteAddress || '?';
}

const server = http.createServer((req, res) => {
  const [rawPath, query = ''] = (req.url || '').split('?');
  const path = rawPath.replace(/^\/fpo/, '');
  if (req.method === 'GET' && path === '/api/ai-health') {
    send(res, 200, {
      ok: true,
      configured: !!KEY,
      provider: PROVIDER,
      today: aiLimit.count,
      served,
      failed,
      tts: { configured: TTS_ON, provider: TTS_KEY ? (edge ? 'azure+edge' : 'azure') : edge ? 'edge' : 'none', region: TTS_REGION, todayChars: ttsLimit.count, served: ttsServed, failed: ttsFailed },
    });
    return;
  }
  if (path === '/api/tts') {
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    void handleTts(req, res, new URLSearchParams(query));
    return;
  }
  if (path !== '/api/ai-chat') return send(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin)) return send(res, 403, { error: 'origin not allowed' });
  if (!KEY) return send(res, 503, { error: 'not configured' });

  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > 64 * 1024) {
      send(res, 413, { error: 'too large' });
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      return send(res, 400, { error: 'bad json' });
    }
    const messages = cleanMessages(body);
    if (!messages) return send(res, 400, { error: 'bad messages' });
    const limited = aiLimit.allow(clientIp(req));
    if (limited) return send(res, 429, { error: limited }, { 'Retry-After': '30' });
    const out = await askUpstream(messages, {
      key: KEY,
      provider: PROVIDER,
      model: env.FPO_AI_MODEL,
      url: env.FPO_AI_URL,
      temperature: body.temperature,
      maxTokens: 220,
      timeoutMs: 12000,
    });
    if (out.reply) {
      served++;
      send(res, 200, { reply: out.reply });
    } else {
      failed++;
      console.warn(`[fpo-ai] ${new Date().toISOString()} ${out.error}`);
      send(res, out.status || 502, { error: out.error });
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  // warm: the first line after a restart, or after a quiet hour (the small server swaps the idle worker out), took
  // 7-8 s, past the game's 5 s wait; a short line now and every 15 minutes keeps it at ~1 s
  if (edge) {
    const warm = () => void edge.speak({ voice: 'en-GB-OliverNeural', text: 'Ready.' });
    warm();
    setInterval(warm, 15 * 60 * 1000).unref();
  }
  console.log(
    `[fpo-ai] listening on 127.0.0.1:${PORT}, provider ${PROVIDER ?? 'none (no key)'}, voices ${[TTS_KEY && `azure ${TTS_REGION}`, edge && 'edge'].filter(Boolean).join(' + ') || 'off'}`
  );
});
