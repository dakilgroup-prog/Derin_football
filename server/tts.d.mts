// Types for tts.mjs (imported by vite.config.ts).
export const VOICE_RX: RegExp;
export const MAX_TEXT: number;
export function cleanTtsRequest(params: URLSearchParams): { voice: string; text: string; rate: number; error?: undefined } | { error: string };
export function azureSpeak(opts: {
  key: string;
  region: string;
  voice: string;
  text: string;
  rate?: number;
  timeoutMs?: number;
  url?: string;
}): Promise<{ audio?: Buffer; error?: string; status?: number }>;
export class AudioCache {
  constructor(maxEntries?: number);
  get(k: string): Buffer | undefined;
  set(k: string, v: Buffer): void;
}
