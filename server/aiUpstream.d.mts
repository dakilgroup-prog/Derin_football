// Types for aiUpstream.mjs (imported by vite.config.ts).
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface UpstreamResult { reply?: string; error?: string; status?: number; retryAfter?: number }
export const PROVIDERS: Record<string, { url: string; model: string }>;
export function providerOf(key: string | undefined, explicit?: string): string | null;
export function cleanMessages(body: unknown): ChatMessage[] | null;
export function askUpstream(
  messages: ChatMessage[],
  opts: { key: string; provider?: string; model?: string; url?: string; temperature?: number; maxTokens?: number; timeoutMs?: number }
): Promise<UpstreamResult>;
