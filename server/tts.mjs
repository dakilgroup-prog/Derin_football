/**
 * Neural speech for the players' voices: Microsoft Azure Speech (text to speech REST API), shared by the production
 * proxy (server/ai-proxy.mjs) and the Vite dev server. Each nation has a male neural voice (src/data/nationalities.ts);
 * a French voice reading the English reply gives a French accent, a Brazilian one a Brazilian accent, and so on.
 * Azure's free tier (F0) allows 500,000 characters a month. No dependencies (Node >= 18).
 * Without an Azure key the free Edge voices speak instead (EdgeTts below, server/edge_worker.py).
 */

/** a neural voice name such as fr-FR-HenriNeural or fr-FR-RemyMultilingualNeural */
export const VOICE_RX = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]{2,40}Neural$/;
export const MAX_TEXT = 240;

function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

/** Checks the request; returns { voice, text, rate } or { error }. */
export function cleanTtsRequest(params) {
  const voice = String(params.get('voice') || '');
  const text = String(params.get('text') || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  const rate = Math.min(1.5, Math.max(0.6, Number(params.get('rate')) || 1));
  if (!VOICE_RX.test(voice)) return { error: 'bad voice' };
  if (!text) return { error: 'no text' };
  return { voice, text, rate: Math.round(rate * 100) / 100 };
}

/**
 * Speaks text with an Azure neural voice; returns { audio: Buffer } (MP3) or { error, status }.
 * The SSML language is the voice's own, so a French voice reads English words the French way (the accent).
 */
export async function azureSpeak({ key, region, voice, text, rate = 1, timeoutMs = 8000, url }) {
  const locale = voice.split('-').slice(0, 2).join('-');
  const pct = Math.round((rate - 1) * 100);
  const ssml =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}">` +
    `<voice name="${voice}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${escapeXml(text)}</prosody></voice></speak>`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url || `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'fpo-tts',
      },
      body: ssml,
      signal: controller.signal,
    });
    if (!res.ok) return { error: `azure HTTP ${res.status}`, status: res.status === 429 ? 429 : 502 };
    const audio = Buffer.from(await res.arrayBuffer());
    if (audio.length < 200) return { error: 'azure: empty audio', status: 502 };
    return { audio };
  } catch (e) {
    return { error: `azure: ${e?.name === 'AbortError' ? 'timeout' : String(e?.message || e)}`, status: 504 };
  } finally {
    clearTimeout(timer);
  }
}

/** Small in-memory cache: the same short lines ("Coming, coach!") are said again and again. */
export class AudioCache {
  constructor(maxEntries = 300) {
    this.max = maxEntries;
    this.map = new Map();
  }
  get(k) {
    const v = this.map.get(k);
    if (v) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k, v) {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Edge "Read Aloud" voices: free and keyless (the voices Microsoft Edge reads pages with). Not an official API, so
// the game keeps falling back to the browser's voices when it fails. Spoken by server/edge_worker.py (edge-tts).

/**
 * Edge offers fewer male voices than Azure. A voice the game asks for that Edge lacks is replaced by one of the same
 * language and accent, picked and pitched from the voice's name, so teammates from one country still sound apart.
 * Locales not listed here have every voice the game uses (checked against `edge-tts --list-voices`, 2026-12-14).
 */
const EDGE_HAS = {
  'de-DE': ['de-DE-ChristophNeural', 'de-AT-JonasNeural', 'de-CH-JanNeural'],
  'en-GB': ['en-GB-OliverNeural'],
  'en-AU': ['en-AU-WilliamMultilingualNeural'],
  'es-ES': ['es-ES-AlvaroNeural'],
  'fr-FR': ['fr-FR-YvesNeural', 'fr-BE-GerardNeural', 'fr-CH-FabriceNeural'],
  'it-IT': ['it-IT-DiegoNeural'],
  'pt-BR': ['pt-BR-AntonioNeural'],
};
const PITCH_STEPS = [-10, 6, -4, 10, -14, 2];

function nameHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The Edge voice and pitch (Hz) for a voice the game asks for. */
export function edgeVoiceFor(voice) {
  const locale = voice.split('-').slice(0, 2).join('-');
  const has = EDGE_HAS[locale];
  if (!has || has.includes(voice)) return { voice, pitch: 0 };
  const h = nameHash(voice);
  return { voice: has[h % has.length], pitch: PITCH_STEPS[(h >>> 8) % PITCH_STEPS.length] };
}

/**
 * One long-lived edge_worker.py child, matched to replies by id. The production proxy starts it with the service and
 * keeps it (idleMs 0): a cold start can pass the game's 5 s wait, after which the game uses browser voices for
 * 3 minutes. With idleMs > 0 it stops after that quiet spell and starts again on the next line.
 */
export class EdgeTts {
  constructor({ python, script, spawnFn, idleMs = 5 * 60 * 1000 }) {
    this.python = python;
    this.script = script;
    this.spawnFn = spawnFn;
    this.idleMs = idleMs;
    this.proc = null;
    this.pending = new Map();
    this.nextId = 1;
    this.idleTimer = null;
    this.buf = '';
  }

  start() {
    const proc = this.spawnFn(this.python, [this.script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1' },
    });
    this.proc = proc;
    this.buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => {
      this.buf += d;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        this.onLine(line);
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d) => console.warn(`[edge-tts] ${String(d).trim().slice(0, 300)}`));
    const gone = (why) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const waiting = [...this.pending.values()];
      this.pending.clear();
      for (const p of waiting) p.done({ error: `edge: worker ${why}`, status: 503 });
    };
    proc.on('error', (e) => gone(`failed (${e.code || e.message})`));
    proc.on('exit', (code) => gone(`exited (${code})`));
    proc.stdin.on('error', () => {});
  }

  onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    if (msg.chunk) {
      p.chunk(Buffer.from(msg.chunk, 'base64'));
      return;
    }
    this.pending.delete(msg.id);
    p.done(msg.done ? null : { error: `edge: ${msg.error || 'no audio'}`, status: 502 });
  }

  armIdle() {
    if (!this.idleMs) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size || !this.proc) return;
      const proc = this.proc;
      this.proc = null;
      proc.stdin.end();
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  /**
   * Speaks text; returns { audio: Buffer } (the whole MP3) or { error, status }. onChunk(piece) gets the MP3 as it
   * comes, so a caller can start answering before the line is finished; `streamed` tells whether any piece went out.
   * A failed try is asked once more. With hedgeMs the line is also asked again when no audio has come by then, and
   * whichever starts first is used; off by default: the service slows down an address that asks a lot (a few lines
   * a second for minutes: 4-17 s per line until it rests), and a second request only adds to that.
   * The first piece must come within firstMs, the whole line within totalMs.
   */
  speak({ voice, text, rate = 1, onChunk, firstMs = 8000, totalMs = 25000, hedgeMs = 0 }) {
    if (this.pending.size >= 8) return Promise.resolve({ error: 'edge: busy', status: 429, streamed: false });
    const ev = edgeVoiceFor(voice);
    const pct = Math.round((rate - 1) * 100);
    const line = { voice: ev.voice, text, rate: `${pct >= 0 ? '+' : ''}${pct}%`, pitch: `${ev.pitch >= 0 ? '+' : ''}${ev.pitch}Hz` };
    return new Promise((resolve) => {
      const pieces = [];
      const ids = [];
      let winner = 0;
      let failed = 0;
      let settled = false;
      let hedge = null;
      let timer = null;
      const finish = (out) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(hedge);
        for (const id of ids) this.pending.delete(id);
        resolve({ ...out, streamed: pieces.length > 0 });
      };
      const ask = () => {
        if (settled || ids.length >= 2) return;
        if (!this.proc) this.start();
        const id = this.nextId++;
        ids.push(id);
        this.pending.set(id, {
          chunk: (buf) => {
            if (!winner) {
              winner = id;
              clearTimeout(hedge);
              clearTimeout(timer);
              timer = setTimeout(() => finish({ error: 'edge: timeout', status: 504 }), totalMs - firstMs);
            }
            if (winner !== id) return;
            pieces.push(buf);
            onChunk?.(buf);
          },
          done: (err) => {
            this.pending.delete(id);
            if (winner === id) return finish(err || { audio: Buffer.concat(pieces) });
            if (winner) return; // the other try is speaking
            failed++;
            if (ids.length < 2) {
              clearTimeout(hedge);
              ask();
            } else if (failed >= ids.length) {
              finish(err || { error: 'edge: no audio', status: 502 });
            }
          },
        });
        this.proc.stdin.write(JSON.stringify({ id, ...line }) + '\n');
        this.armIdle();
      };
      timer = setTimeout(() => finish({ error: 'edge: timeout', status: 504 }), firstMs);
      if (hedgeMs) hedge = setTimeout(ask, hedgeMs);
      ask();
    });
  }
}
