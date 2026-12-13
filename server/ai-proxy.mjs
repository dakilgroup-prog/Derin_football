#!/usr/bin/env node
/**
 * FPO server-side AI proxy: POST /api/ai-chat { messages, temperature } -> { reply }.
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
 *
 * Our key pays for every reply, so the proxy only serves the game's pages (Origin check), keeps each request
 * small (message count and length, max_tokens), and limits requests per IP and per day. Message contents are
 * never logged.
 */
import http from 'node:http';
import { askUpstream, cleanMessages, providerOf } from './aiUpstream.mjs';

const env = process.env;
const KEY = (env.FPO_AI_KEY || '').trim();
const PROVIDER = providerOf(KEY, env.FPO_AI_PROVIDER);
const PORT = Number(env.FPO_AI_PORT || 8790);
const PER_MIN = Number(env.FPO_AI_PER_MIN || 12);
const PER_DAY = Number(env.FPO_AI_PER_DAY || 300);
const DAY_CAP = Number(env.FPO_AI_DAY_CAP || 4000);
const ORIGINS = new Set([
  'https://ameborsa.com',
  'https://www.ameborsa.com',
  'https://fpo.ameborsa.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

// rate limits (in memory; reset when the service restarts)
const perIp = new Map(); // ip -> { minute, minCount, day, dayCount }
let day = today();
let dayCount = 0;
let served = 0;
let failed = 0;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function allow(ip) {
  const d = today();
  if (d !== day) {
    day = d;
    dayCount = 0;
    perIp.clear();
  }
  if (dayCount >= DAY_CAP) return 'daily limit';
  const minute = Math.floor(Date.now() / 60000);
  let r = perIp.get(ip);
  if (!r) perIp.set(ip, (r = { minute, minCount: 0, dayCount: 0 }));
  if (r.minute !== minute) {
    r.minute = minute;
    r.minCount = 0;
  }
  if (r.minCount >= PER_MIN || r.dayCount >= PER_DAY) return 'too many requests';
  r.minCount++;
  r.dayCount++;
  dayCount++;
  return null;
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
  const path = (req.url || '').split('?')[0].replace(/^\/fpo/, '');
  if (req.method === 'GET' && path === '/api/ai-health') {
    send(res, 200, { ok: true, configured: !!KEY, provider: PROVIDER, today: dayCount, served, failed });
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
    const limited = allow(clientIp(req));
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
  console.log(`[fpo-ai] listening on 127.0.0.1:${PORT}, provider ${PROVIDER ?? 'none (no key)'}`);
});
