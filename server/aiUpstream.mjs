/**
 * One chat request to the AI provider of our key (OpenAI-compatible chat completions).
 * Shared by the production proxy (server/ai-proxy.mjs) and the Vite dev server (vite.config.ts).
 *
 * The provider comes from FPO_AI_PROVIDER or, if unset, from the key's prefix:
 *   gsk_ -> groq, AIza -> gemini, sk-or- -> openrouter, sk-ant- -> anthropic, sk- -> openai, other -> pollinations
 * FPO_AI_MODEL overrides the provider's default model, FPO_AI_URL its endpoint (any OpenAI-compatible one).
 * The key never leaves the server: it is only sent to the provider.
 */

export const PROVIDERS = {
  // Groq retired its Llama chat models; gpt-oss-120b answered the game's prompts best (~0.5 s, 2026-12)
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', model: 'openai/gpt-oss-120b' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash-lite' },
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'meta-llama/llama-3.3-70b-instruct' },
  anthropic: { url: 'https://api.anthropic.com/v1/chat/completions', model: 'claude-haiku-5-5' },
  pollinations: { url: 'https://text.pollinations.ai/openai', model: 'openai' },
};

export function providerOf(key, explicit) {
  if (explicit && PROVIDERS[explicit]) return explicit;
  if (!key) return null;
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('sk-')) return 'openai';
  return 'pollinations';
}

/** Validated chat messages from a client body, or null (limits keep one request small). */
export function cleanMessages(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : null;
  if (!msgs || msgs.length === 0 || msgs.length > 14) return null;
  let total = 0;
  const out = [];
  for (const m of msgs) {
    if (!m || typeof m.content !== 'string' || !['system', 'user', 'assistant'].includes(m.role)) return null;
    const content = m.content.slice(0, 6000);
    total += content.length;
    out.push({ role: m.role, content });
  }
  return total <= 16000 ? out : null;
}

/**
 * Asks the provider. Returns { reply } or { error, status, retryAfter? }.
 * opts: { key, provider, model, url, temperature, maxTokens, timeoutMs }
 */
export async function askUpstream(messages, opts) {
  const provider = providerOf(opts.key, opts.provider);
  if (!provider) return { error: 'not configured', status: 503 };
  const cfg = PROVIDERS[provider];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  const model = opts.model || cfg.model;
  // reasoning models think before they answer: keep it short, and leave room for it in the token budget
  const reasoning = /gpt-oss/.test(model) ? { reasoning_effort: 'low' } : /qwen3/.test(model) ? { reasoning_effort: 'none' } : {};
  const maxTokens = (opts.maxTokens ?? 220) + (/gpt-oss/.test(model) ? 300 : 0);
  try {
    const res = await fetch(opts.url || cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.key}` },
      body: JSON.stringify({
        model,
        messages,
        temperature: Math.min(1, Math.max(0, Number(opts.temperature ?? 0.4) || 0.4)),
        max_tokens: maxTokens,
        ...reasoning,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const m = text.match(/retry after (\d+)\s*s/i);
      return { error: `upstream ${res.status}`, status: res.status === 429 ? 429 : 502, retryAfter: m ? Number(m[1]) : undefined };
    }
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content;
    return typeof reply === 'string' && reply.trim() ? { reply: reply.trim() } : { error: 'empty reply', status: 502 };
  } catch (e) {
    return { error: e?.name === 'AbortError' ? 'upstream timeout' : 'upstream unreachable', status: 504 };
  } finally {
    clearTimeout(timer);
  }
}
