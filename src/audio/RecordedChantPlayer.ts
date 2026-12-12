import { assetUrl } from '../assetUrl';
/**
 * Real stadium chant recordings (freely licensed, see public/assets/audio/chants/CREDITS.md).
 * Plays one song at a time over the crowd murmur, with fades, at random intervals; a celebration song after goals.
 * The list comes from public/assets/audio/chants/manifest.json, so recordings can be added without code changes.
 */

interface ChantEntry {
  file: string;
  /** 'song' = sung chant during play, 'celebrate' = after a goal, 'clap' = rhythmic clapping / drum chant */
  kind: 'song' | 'celebrate' | 'clap';
  /** per-file loudness correction (1 = as recorded) */
  gain?: number;
  /** seconds to skip at the start (announcer, silence) */
  start?: number;
  /** seconds to stop at (before a cut, applause, ...) */
  end?: number;
}

const BASE = assetUrl('/assets/audio/chants/');
const MAX_PLAY_SECONDS = 26;
/** Recordings are loudness-normalised to -23 LUFS; this puts them ~12 dB over the quiet murmur, under the whistle. */
const OUT_GAIN = 0.45;

export class RecordedChantPlayer {
  private entries: ChantEntry[] = [];
  private buffers = new Map<string, AudioBuffer>();
  private out: GainNode;
  private current: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private busyUntil = 0;
  private nextAt = 0;
  private lastFile = '';

  constructor(private ctx: AudioContext, destination: AudioNode, private volume = 0.65) {
    this.out = ctx.createGain();
    this.out.gain.value = OUT_GAIN * volume;
    this.out.connect(destination);
    this.nextAt = ctx.currentTime + 4 + Math.random() * 4;
    void this.load();
  }

  /** true once at least one recording is decoded: the synthesized chants then step aside */
  public get ready(): boolean {
    return this.buffers.size > 0;
  }

  private async load(): Promise<void> {
    try {
      const res = await fetch(`${BASE}manifest.json`);
      if (!res.ok) return;
      const manifest = (await res.json()) as { files?: ChantEntry[] };
      this.entries = manifest.files ?? [];
      for (const e of this.entries) {
        try {
          const data = await (await fetch(BASE + e.file)).arrayBuffer();
          this.buffers.set(e.file, await this.ctx.decodeAudioData(data));
        } catch (err) {
          console.warn('Chant recording failed to load:', e.file, err);
        }
      }
    } catch {
      // No recordings installed: the synthesized chants keep playing
    }
  }

  public setVolume(vol: number): void {
    this.volume = vol;
    this.out.gain.setTargetAtTime(OUT_GAIN * vol, this.ctx.currentTime, 0.3);
  }

  /** Call every frame during play. danger 0..1 = how threatening the current attack is. */
  public update(danger: number): void {
    const now = this.ctx.currentTime;
    if (!this.ready || now < this.busyUntil || now < this.nextAt) return;
    // clapping/drum chants fit a building attack; sung songs the rest of the time
    const kind: ChantEntry['kind'] = danger > 0.55 && this.has('clap') ? 'clap' : 'song';
    this.play(kind, now + 0.05, 1);
  }

  /** Goal: a celebration song once the first roar has peaked, cutting any song in progress. */
  public celebrate(): void {
    if (!this.ready) return;
    this.stopCurrent(0.8);
    this.play(this.has('celebrate') ? 'celebrate' : 'song', this.ctx.currentTime + 2.2, 1.35);
  }

  private has(kind: ChantEntry['kind']): boolean {
    return this.entries.some((e) => e.kind === kind && this.buffers.has(e.file));
  }

  private play(kind: ChantEntry['kind'], at: number, level: number): void {
    let pool = this.entries.filter((e) => e.kind === kind && this.buffers.has(e.file));
    if (pool.length === 0) pool = this.entries.filter((e) => this.buffers.has(e.file));
    if (pool.length > 1) pool = pool.filter((e) => e.file !== this.lastFile);
    const entry = pool[Math.floor(Math.random() * pool.length)];
    if (!entry) return;
    const buf = this.buffers.get(entry.file)!;
    this.lastFile = entry.file;

    const from = Math.min(entry.start ?? 0, Math.max(0, buf.duration - 4));
    const until = Math.min(entry.end ?? buf.duration, buf.duration);
    const span = Math.max(2, until - from);
    const length = Math.min(span, MAX_PLAY_SECONDS);
    // long recordings: start somewhere inside so the same file does not always sound identical
    const offset = from + (span > length ? Math.random() * (span - length) : 0);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const peak = (entry.gain ?? 1) * level;
    const fadeIn = Math.min(1.6, length * 0.2);
    const fadeOut = Math.min(2.4, length * 0.25);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + fadeIn);
    g.gain.setValueAtTime(peak, at + length - fadeOut);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(g);
    g.connect(this.out);
    src.start(at, offset, length);
    src.onended = () => {
      if (this.current?.src === src) this.current = null;
      g.disconnect();
    };

    this.current = { src, gain: g };
    this.busyUntil = at + length;
    this.nextAt = at + length + 7 + Math.random() * 12;
  }

  private stopCurrent(fade: number): void {
    if (!this.current) return;
    const now = this.ctx.currentTime;
    const { src, gain } = this.current;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
    try {
      src.stop(now + fade + 0.05);
    } catch {
      // already stopped
    }
    this.current = null;
    this.busyUntil = 0;
  }
}
