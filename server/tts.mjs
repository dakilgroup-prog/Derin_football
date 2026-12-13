/**
 * Neural speech for the players' voices: Microsoft Azure Speech (text to speech REST API), shared by the production
 * proxy (server/ai-proxy.mjs) and the Vite dev server. Each nation has a male neural voice (src/data/nationalities.ts);
 * a French voice reading the English reply gives a French accent, a Brazilian one a Brazilian accent, and so on.
 * Azure's free tier (F0) allows 500,000 characters a month. No dependencies (Node >= 18).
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
