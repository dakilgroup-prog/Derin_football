import { defineConfig, loadEnv, Plugin } from 'vite';
import { askUpstream, cleanMessages } from './server/aiUpstream.mjs';
import { AudioCache, azureSpeak, cleanTtsRequest } from './server/tts.mjs';

/**
 * Dev-server /api/ai-chat. With FPO_AI_KEY in .env.local (git-ignored) it asks our provider like the production
 * proxy (server/ai-proxy.mjs); without a key it uses Pollinations' free tier (about one reply per 45 s per IP).
 * Dev-server /api/tts: Azure Speech with FPO_TTS_KEY (and FPO_TTS_REGION), else the local sidecar.
 */
function freeAiChatProxyPlugin(aiEnv: Record<string, string>): Plugin {
  return {
    name: 'fpo-free-ai-chat-proxy',
    configureServer(server) {
      // players' neural voices: with FPO_TTS_KEY (Azure Speech) like the production proxy; without it the request
      // goes on to the optional local sidecar (npm run tts-server) through the proxy below
      const ttsCache = new AudioCache(200);
      server.middlewares.use('/api/tts', (req, res, next) => {
        if (!aiEnv.FPO_TTS_KEY) return next();
        const r = cleanTtsRequest(new URLSearchParams((req.url || '').split('?')[1] || ''));
        if (r.error !== undefined) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: r.error }));
          return;
        }
        const cacheKey = `${r.voice}|${r.rate}|${r.text}`;
        const cached = ttsCache.get(cacheKey);
        const reply = (audio: Buffer) => {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(audio.length));
          res.end(audio);
        };
        if (cached) return reply(cached);
        void azureSpeak({ key: aiEnv.FPO_TTS_KEY, region: aiEnv.FPO_TTS_REGION || 'westeurope', voice: r.voice, text: r.text, rate: r.rate }).then(
          (out) => {
            if (out.audio) {
              ttsCache.set(cacheKey, out.audio);
              reply(out.audio);
            } else {
              res.statusCode = out.status || 502;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: out.error }));
            }
          }
        );
      });
      server.middlewares.use('/api/ai-chat', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const parsed = JSON.parse(rawBody || '{}') as {
              messages?: Array<{ role: string; content: string }>;
              temperature?: number;
            };

            if (aiEnv.FPO_AI_KEY) {
              const messages = cleanMessages(parsed);
              const out = messages
                ? await askUpstream(messages, {
                    key: aiEnv.FPO_AI_KEY,
                    provider: aiEnv.FPO_AI_PROVIDER,
                    model: aiEnv.FPO_AI_MODEL,
                    url: aiEnv.FPO_AI_URL,
                    temperature: parsed.temperature,
                    maxTokens: 220,
                    timeoutMs: 12000,
                  })
                : { error: 'bad messages', status: 400 };
              res.statusCode = out.reply ? 200 : out.status || 502;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify(out.reply ? { reply: out.reply } : { error: out.error }));
              return;
            }

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 9000);
            try {
              const upstream = await fetch('https://text.pollinations.ai/openai', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  model: 'openai',
                  messages: parsed.messages || [],
                  temperature: parsed.temperature ?? 0.4,
                }),
                signal: controller.signal,
              });

              clearTimeout(timer);
              if (!upstream.ok) {
                res.statusCode = upstream.status;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: `Upstream HTTP ${upstream.status}` }));
                return;
              }

              const data = (await upstream.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
              };
              const reply = data.choices?.[0]?.message?.content?.trim() || '';
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ reply }));
            } finally {
              clearTimeout(timer);
            }
          } catch (err) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: String(err) }));
          }
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  // relative base: the same build runs at https://fpo.ameborsa.com/ and https://ameborsa.com/fpo/
  base: './',
  plugins: [freeAiChatProxyPlugin(loadEnv(mode, process.cwd(), ['FPO_AI_', 'FPO_TTS_']))],
  server: {
    port: 5173,
    proxy: {
      '/api/tts': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
}));
