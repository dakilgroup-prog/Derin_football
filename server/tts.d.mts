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
export function edgeVoiceFor(voice: string): { voice: string; pitch: number };
export class EdgeTts {
  constructor(opts: { python: string; script: string; spawnFn: typeof import('node:child_process').spawn; idleMs?: number });
  start(): void;
  speak(opts: {
    voice: string;
    text: string;
    rate?: number;
    onChunk?: (piece: Buffer) => void;
    firstMs?: number;
    totalMs?: number;
    hedgeMs?: number;
  }): Promise<{ audio?: Buffer; error?: string; status?: number; streamed: boolean }>;
}
