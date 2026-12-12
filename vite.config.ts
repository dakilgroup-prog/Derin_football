import { defineConfig, Plugin } from 'vite';

function freeAiChatProxyPlugin(): Plugin {
  return {
    name: 'fpo-free-ai-chat-proxy',
    configureServer(server) {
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

export default defineConfig({
  // relative base: the same build runs at https://fpo.ameborsa.com/ and https://ameborsa.com/fpo/
  base: './',
  plugins: [freeAiChatProxyPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api/tts': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
});
