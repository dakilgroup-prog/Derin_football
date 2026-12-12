/**
 * Optional Free Local Neural TTS Sidecar Server (Port 8765).
 * Proxied automatically via Vite `/api/tts` when running `npm run tts-server`.
 * Uses Python `edge-tts` CLI if installed (30+ free Microsoft Neural international male voices),
 * otherwise returns 503 cleanly so the browser falls back seamlessly to Web Speech Synthesis.
 */

import http from 'node:http';
import { spawn } from 'node:child_process';
import { URL } from 'node:url';

const PORT = 8765;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!req.url?.startsWith('/api/tts')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'free-neural-tts-sidecar' }));
    return;
  }

  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const lang = (parsed.searchParams.get('lang') || '').toLowerCase();
  const defaultVoice = lang.startsWith('tr') ? 'tr-TR-AhmetNeural' : 'en-GB-RyanNeural';
  const voice = parsed.searchParams.get('voice') || defaultVoice;
  const text = (parsed.searchParams.get('text') || (lang.startsWith('tr') ? 'Tamam hocam!' : 'Got it Coach!')).slice(0, 240);

  const proc = spawn('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', '-']);
  const chunks = [];

  proc.stdout.on('data', (chunk) => chunks.push(chunk));
  proc.on('error', () => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ fallback: 'web-speech', hint: 'pip install edge-tts for neural voices' }));
  });
  proc.on('close', (code) => {
    if (code === 0 && chunks.length > 0) {
      const buf = Buffer.concat(chunks);
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': buf.length,
      });
      res.end(buf);
    } else if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ fallback: 'web-speech', hint: 'pip install edge-tts for neural voices' }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Free Neural TTS Sidecar] Listening on http://127.0.0.1:${PORT}/api/tts`);
});
