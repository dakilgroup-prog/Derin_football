import { assetUrl } from '../assetUrl';
import { playerFactsPrompt } from '../data/playerFacts';
import { PlayerProfile, VoiceLanguage, VoiceSettings } from '../types/game';

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function cleanAndCapWords(raw: string, maxWords = 20): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    // Strip any trailing promotional "---" blocks if an upstream gateway ever appends one
    .split(/\n\s*---+\s*\n/)[0]
    .replace(/[*#_`~>\[\]]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');

  const slice = words.slice(0, maxWords);
  for (let i = slice.length - 1; i >= 8; i--) {
    if (/[.!?]$/.test(slice[i])) {
      return slice.slice(0, i + 1).join(' ');
    }
  }
  return slice.join(' ').replace(/[,:;—-]+$/, '') + '.';
}

/** The promise's value, or null when it takes longer than ms (the promise is left to settle on its own). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    p.then(
      (v) => { window.clearTimeout(timer); resolve(v); },
      () => { window.clearTimeout(timer); resolve(null); }
    );
  });
}

export class OpenDomainAiEngine {
  private history: ChatTurn[] = [];
  /** the free cloud tier asked to wait this long before the next reply (seconds; 0 = no hint) */
  private retryAfterSec = 0;

  private pushHistory(userText: string, assistantReply: string): void {
    this.history.push({ role: 'user', content: userText });
    this.history.push({ role: 'assistant', content: assistantReply });
    while (this.history.length > 8) {
      this.history.shift();
    }
  }

  private buildSystemPrompt(
    lang: VoiceLanguage,
    matchSummary: string,
    playerPersona?: PlayerProfile | null
  ): string {
    const langName = lang === 'tr' ? 'Turkish (Türkçe)' : 'English';
    const nowTime = new Date().toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });

    if (playerPersona) {
      return [
        `You are ${playerPersona.fullName}, a ${playerPersona.age}-year-old ${playerPersona.nationality} footballer (${playerPersona.primaryPosition}, personality: ${playerPersona.personality}).`,
        `Answer the user's question or remark intelligently, accurately, and naturally in ${langName} with a ${playerPersona.personality.toLowerCase()} tone.`,
        `RULES:`,
        `1. Directly answer ANY topic (science, history, geography, math, daily life, humor, or the match) with real facts and wit.`,
        `2. Write a complete, self-contained answer in 10 to 18 words MAXIMUM (strictly under 20 words).`,
        `3. Plain spoken prose only: no markdown, no bullets, no emojis.`,
        `4. Live match context and both squads (mention ONLY if user asks about the game or players): ${matchSummary}. Local clock: ${nowTime}.`,
        `5. ${playerFactsPrompt(playerPersona)}`,
      ].join(' ');
    }

    return [
      `You are a brilliant, accurate, and natural voice AI assistant.`,
      `Reply in ${langName} (matching the language of the user's message).`,
      `RULES:`,
      `1. Directly and cleverly answer the user's actual question on ANY topic (general knowledge, science, math, history, geography, technology, daily life, jokes, or casual conversation).`,
      `2. Do NOT talk about soccer unless the user specifically asks about soccer or the ongoing match.`,
      `3. Write a complete, self-contained answer in 10 to 18 words MAXIMUM (strictly under 20 words so nothing is truncated).`,
      `4. Plain spoken sentence only: no markdown, no lists, no asterisks, no emojis.`,
      `5. The microphone is always open. If the input is unintelligible, or is clearly not meant for you (background conversation, TV or radio, song lyrics, someone talking to another person) and is neither a question nor about this game, football or its players, reply ONLY with: [SKIP]`,
      `6. Live match telemetry and both squads (use ONLY when the user asks about the match, the teams or the players; use these real names and numbers): ${matchSummary}. Local time: ${nowTime}.`,
    ].join(' ');
  }

  public async askGeneralAi(
    userText: string,
    lang: VoiceLanguage,
    settings: VoiceSettings,
    matchSummary: string,
    playerPersona?: PlayerProfile | null
  ): Promise<string | null> {
    const systemPrompt = this.buildSystemPrompt(lang, matchSummary, playerPersona);

    // 1. Optional User-Configured Cloud API Key (Gemini / Groq / OpenAI / OpenRouter)
    const apiKey = settings.aiApiKey?.trim();
    if (apiKey) {
      const keyedAns = await this.tryCloudApiWithKey(apiKey, systemPrompt, userText);
      const processed = this.finalizeReply(userText, keyedAns);
      if (processed !== undefined) return processed;
    }

    // 2. Optional Local Ollama Server (if user explicitly enabled a local 7B/8B Ollama model)
    if (settings.useOllamaBrain) {
      const ollamaAns = await this.tryLocalOllama(settings, systemPrompt, userText);
      const processed = this.finalizeReply(userText, ollamaAns);
      if (processed !== undefined) return processed;
    }

    // 3. Frontier Cloud LLM via Local Vite Node Proxy (/api/ai-chat -> Pollinations OpenAI)
    const proxyAns = await this.tryViteProxyCloudLlm(systemPrompt, userText);
    const proxyProcessed = this.finalizeReply(userText, proxyAns);
    if (proxyProcessed !== undefined) return proxyProcessed;

    // 4. Direct Browser CORS Fallback to Frontier Cloud LLM (for static web hosting without Vite dev server)
    const directAns = await this.tryDirectPollinationsCloudLlm(systemPrompt, userText);
    const directProcessed = this.finalizeReply(userText, directAns);
    if (directProcessed !== undefined) return directProcessed;

    // 5. Chrome Built-in On-Device Gemini Nano (if offline and enabled in Chrome)
    const nanoAns = await this.tryChromeBuiltInAi(systemPrompt, userText);
    const nanoProcessed = this.finalizeReply(userText, nanoAns);
    if (nanoProcessed !== undefined) return nanoProcessed;

    return null;
  }

  /**
   * One prompt through the same provider chain (API key -> Ollama -> proxy -> direct -> Chrome built-in); the raw
   * text comes back (no word cap, no [SKIP] handling) for structured answers such as JSON.
   * useHistory: send the conversation so far (record the exchange with remember()); false asks without it.
   */
  public async askRaw(systemPrompt: string, userText: string, settings: VoiceSettings, useHistory = true): Promise<string | null> {
    const saved = this.history;
    if (!useHistory) this.history = [];
    try {
      const apiKey = settings.aiApiKey?.trim();
      if (apiKey) {
        const a = await this.tryCloudApiWithKey(apiKey, systemPrompt, userText, 160);
        if (a?.trim()) return a.trim();
      }
      if (settings.useOllamaBrain) {
        const a = await this.tryLocalOllama(settings, systemPrompt, userText);
        if (a?.trim()) return a.trim();
      }
      const p = await this.tryViteProxyCloudLlm(systemPrompt, userText);
      if (p) return p;
      this.retryAfterSec = 0;
      const d = await this.tryDirectPollinationsCloudLlm(systemPrompt, userText);
      if (d) return d;
      const nano = (await this.tryChromeBuiltInAi(systemPrompt, userText))?.trim();
      if (nano) return nano;
      // the free tier allows one reply every ~45 s per IP: when the wait is short, wait once and retry
      if (this.retryAfterSec > 0 && this.retryAfterSec <= 12) {
        await new Promise((r) => window.setTimeout(r, (this.retryAfterSec + 0.5) * 1000));
        return await this.tryDirectPollinationsCloudLlm(systemPrompt, userText);
      }
      return null;
    } finally {
      if (!useHistory) this.history = saved;
    }
  }

  /** Records an exchange in the conversation memory (after askRaw). */
  public remember(userText: string, reply: string): void {
    this.pushHistory(userText, reply);
  }

  /**
   * Returns:
   * - `string` when a valid reply was produced,
   * - `null` when the model explicitly flagged `[SKIP]` (unintelligible noise),
   * - `undefined` when the provider failed/timed out so the next tier should be tried.
   */
  private finalizeReply(userText: string, rawReply: string | null): string | null | undefined {
    if (!rawReply) return undefined;
    if (rawReply.includes('[SKIP]')) return null;
    const capped = cleanAndCapWords(rawReply, 20);
    if (!capped) return undefined;
    this.pushHistory(userText, capped);
    return capped;
  }

  private async tryViteProxyCloudLlm(
    systemPrompt: string,
    userText: string
  ): Promise<string | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8500);
    try {
      const res = await fetch(assetUrl('/api/ai-chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: systemPrompt },
            ...this.history,
            { role: 'user', content: userText },
          ],
          temperature: 0.35,
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return null;
      const data = (await res.json()) as { reply?: string };
      return data.reply?.trim() || null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async tryDirectPollinationsCloudLlm(
    systemPrompt: string,
    userText: string
  ): Promise<string | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8500);
    try {
      const res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai',
          messages: [
            { role: 'system', content: systemPrompt },
            ...this.history,
            { role: 'user', content: userText },
          ],
          temperature: 0.35,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // rate limit / busy: "Retry after 11s"
        const body = await res.text().catch(() => '');
        const m = body.match(/retry after (\d+)\s*s/i);
        this.retryAfterSec = m ? Number(m[1]) : 0;
        return null;
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async tryCloudApiWithKey(
    apiKey: string,
    systemPrompt: string,
    userText: string,
    maxTokens = 75
  ): Promise<string | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6500);
    try {
      if (apiKey.startsWith('AIza')) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const contents = [
          ...this.history.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }],
          })),
          { role: 'user', parts: [{ text: userText }] },
        ];
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: { maxOutputTokens: maxTokens, temperature: 0.35 },
          }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        return data.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }

      const isGroq = apiKey.startsWith('gsk_');
      const isOpenRouter = apiKey.startsWith('sk-or-');
      const endpoint = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : isOpenRouter
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';
      const model = isGroq
        ? 'openai/gpt-oss-120b'
        : isOpenRouter
        ? 'meta-llama/llama-3.3-70b-instruct:free'
        : 'gpt-4o-mini';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            ...this.history,
            { role: 'user', content: userText },
          ],
          // gpt-oss reasons before answering: short reasoning, and room for it
          max_tokens: isGroq ? maxTokens + 300 : maxTokens,
          ...(isGroq ? { reasoning_effort: 'low' } : {}),
          temperature: 0.35,
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content || null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async tryLocalOllama(
    settings: VoiceSettings,
    systemPrompt: string,
    userText: string
  ): Promise<string | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`${settings.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: settings.ollamaModel,
          messages: [
            { role: 'system', content: systemPrompt },
            ...this.history,
            { role: 'user', content: userText },
          ],
          stream: false,
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { message?: { content?: string } };
      return data.message?.content || null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async tryChromeBuiltInAi(systemPrompt: string, userText: string): Promise<string | null> {
    try {
      type Session = { prompt: (input: string) => Promise<string>; destroy?: () => void };
      type Factory = {
        availability?: () => Promise<string>;
        capabilities?: () => Promise<{ available?: string }>;
        create: (opts?: { systemPrompt?: string }) => Promise<Session>;
      };
      const Win = window as unknown as { LanguageModel?: Factory; ai?: { languageModel?: Factory } };
      const factory = Win.LanguageModel || Win.ai?.languageModel;
      if (!factory) return null;
      // only a model that is already on the device: create() on a "downloadable" one waits for a download
      // (minutes, or for ever without a click), which used to hang the whole conversation
      if (factory.availability) {
        if ((await withTimeout(factory.availability(), 1500)) !== 'available') return null;
      } else if (factory.capabilities) {
        if ((await withTimeout(factory.capabilities(), 1500))?.available !== 'readily') return null;
      } else {
        return null;
      }
      const session = await withTimeout(factory.create({ systemPrompt }), 4000);
      if (!session) return null;
      const out = await withTimeout(session.prompt(userText), 9000);
      session.destroy?.();
      return out || null;
    } catch {
      return null;
    }
  }
}
