import { CrowdChantSynth } from './CrowdChantSynth';
import { RecordedChantPlayer } from './RecordedChantPlayer';
import { assetUrl } from '../assetUrl';

/** Steady stadium crowd recording (CC0, see public/assets/audio/ambience/CREDITS.md), looped under the songs. */
const CROWD_BED_URL = assetUrl('/assets/audio/ambience/stadium_crowd_bed.mp3');
/** Bed level at volume 1 when play is calm (-23 LUFS file: ~6 dB under a song), and the extra on a dangerous attack. */
const BED_CALM = 0.24;
const BED_DANGER = 0.14;

export class MatchSoundEngine {
  private chants: CrowdChantSynth | null = null;
  /** real stadium recordings; when loaded they replace the synthesized chants */
  private songs: RecordedChantPlayer | null = null;
  private ctx: AudioContext | null = null;
  private crowdGain: GainNode | null = null;
  private crowdFilter: BiquadFilterNode | null = null;
  /** the looped crowd recording: the stadium never goes silent between songs */
  private bedGain: GainNode | null = null;
  private bedDanger = 0;
  private masterVolume = 0.65;
  private isCrowdRunning = false;
  /** training mode: no crowd at all (murmur, chants, recordings, reactions) */
  private crowdMuted = false;

  private get crowdVolume(): number {
    return this.crowdMuted ? 0 : this.masterVolume;
  }

  /** Silences (or brings back) the crowd: murmur, chants, recordings and reactions. Kicks and whistles still play. */
  public setCrowdMuted(muted: boolean): void {
    this.crowdMuted = muted;
    const v = this.crowdVolume;
    if (this.crowdGain && this.ctx) this.crowdGain.gain.setTargetAtTime(0.08 * v, this.ctx.currentTime, 0.25);
    this.setBedLevel(0.25);
    this.chants?.setVolume(v);
    this.songs?.setVolume(v);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.crowdGain && this.ctx) {
      this.crowdGain.gain.setTargetAtTime(0.08 * this.crowdVolume, this.ctx.currentTime, 0.2);
    }
    this.setBedLevel(0.2);
    this.chants?.setVolume(this.crowdVolume);
    this.songs?.setVolume(this.crowdVolume);
  }

  public startCrowdAmbience(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.isCrowdRunning) return;
    this.isCrowdRunning = true;

    // Synthesize warm pink-noise stadium crowd murmur
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    this.crowdFilter = ctx.createBiquadFilter();
    this.crowdFilter.type = 'bandpass';
    this.crowdFilter.frequency.value = 520;
    this.crowdFilter.Q.value = 0.7;

    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0.08 * this.crowdVolume;

    noise.connect(this.crowdFilter);
    this.crowdFilter.connect(this.crowdGain);
    this.crowdGain.connect(ctx.destination);
    noise.start();

    // Song-like chants, claps and drum on top of the murmur
    this.chants = new CrowdChantSynth(ctx, ctx.destination, this.crowdVolume);
    this.songs = new RecordedChantPlayer(ctx, ctx.destination, this.crowdVolume);
    void this.startCrowdBed(ctx);
  }

  /** Loops the crowd recording from a random point, fading in; without it the synthesized murmur is all there is. */
  private async startCrowdBed(ctx: AudioContext): Promise<void> {
    try {
      const res = await fetch(CROWD_BED_URL);
      if (!res.ok) return;
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      // a hair inside both ends: skips any MP3 encoder padding at the seam
      src.loopStart = Math.min(0.05, buf.duration * 0.01);
      src.loopEnd = Math.max(src.loopStart + 1, buf.duration - 0.05);
      this.bedGain = ctx.createGain();
      this.bedGain.gain.value = 0;
      src.connect(this.bedGain);
      this.bedGain.connect(ctx.destination);
      src.start(ctx.currentTime, src.loopStart + Math.random() * (src.loopEnd - src.loopStart));
      this.setBedLevel(1.2);
    } catch (err) {
      console.warn('Crowd ambience recording failed to load:', err);
    }
  }

  private setBedLevel(timeConstant: number): void {
    if (!this.bedGain || !this.ctx) return;
    const level = (BED_CALM + this.bedDanger * BED_DANGER) * this.crowdVolume;
    this.bedGain.gain.setTargetAtTime(level, this.ctx.currentTime, timeConstant);
  }

  public updateCrowdExcitement(dangerZeroToOne: number): void {
    if (!this.ctx || !this.crowdGain || !this.crowdFilter || this.crowdMuted) return;
    const targetGain = (0.07 + dangerZeroToOne * 0.16) * this.masterVolume;
    const targetFreq = 480 + dangerZeroToOne * 550;
    this.crowdGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.35);
    this.crowdFilter.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.35);
    this.bedDanger = Math.max(0, Math.min(1, dangerZeroToOne));
    this.setBedLevel(0.6);
    if (this.songs?.ready) this.songs.update(dangerZeroToOne);
    else this.chants?.update(dangerZeroToOne);
  }

  public triggerGoalRoar(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.crowdGain || !this.crowdFilter || this.crowdMuted) return;
    const now = ctx.currentTime;
    this.crowdGain.gain.cancelScheduledValues(now);
    this.crowdGain.gain.setTargetAtTime(0.45 * this.masterVolume, now, 0.08);
    this.crowdGain.gain.setTargetAtTime(0.09 * this.masterVolume, now + 3.2, 1.2);
    this.crowdFilter.frequency.setTargetAtTime(1150, now, 0.1);
    this.crowdFilter.frequency.setTargetAtTime(520, now + 3.2, 1.2);
    if (this.songs?.ready) this.songs.celebrate();
    else this.chants?.celebrate();
  }

  public triggerCrowdReaction(kind: 'wave' | 'shot' | 'applause' | 'gasp'): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.crowdGain || !this.crowdFilter || this.crowdMuted) return;
    const now = ctx.currentTime;
    this.crowdGain.gain.cancelScheduledValues(now);
    this.crowdFilter.frequency.cancelScheduledValues(now);

    if (kind === 'wave') {
      this.crowdGain.gain.setTargetAtTime(0.24 * this.masterVolume, now, 0.45);
      this.crowdGain.gain.setTargetAtTime(0.085 * this.masterVolume, now + 3.4, 1.1);
      this.crowdFilter.frequency.setTargetAtTime(790, now, 0.45);
      this.crowdFilter.frequency.setTargetAtTime(520, now + 3.4, 1.1);
    } else if (kind === 'shot' || kind === 'gasp') {
      this.crowdGain.gain.setTargetAtTime(0.30 * this.masterVolume, now, 0.06);
      this.crowdGain.gain.setTargetAtTime(0.09 * this.masterVolume, now + 1.4, 0.75);
      this.crowdFilter.frequency.setTargetAtTime(980, now, 0.07);
      this.crowdFilter.frequency.setTargetAtTime(520, now + 1.4, 0.75);
    } else {
      this.crowdGain.gain.setTargetAtTime(0.19 * this.masterVolume, now, 0.14);
      this.crowdGain.gain.setTargetAtTime(0.085 * this.masterVolume, now + 1.5, 0.8);
      this.crowdFilter.frequency.setTargetAtTime(880, now, 0.15);
      this.crowdFilter.frequency.setTargetAtTime(520, now + 1.5, 0.8);
    }
  }

  public playKick(powerZeroToOne: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const startFreq = 125 + powerZeroToOne * 65;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.09);

    gain.gain.setValueAtTime((0.22 + powerZeroToOne * 0.3) * this.masterVolume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playPostClang(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const freq of [640, 985, 1420]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.14 * this.masterVolume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  }

  public playWhistle(kind: 'short' | 'long' | 'foul' | 'penalty' | 'fulltime' = 'short'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    // half the earlier loudness (0.16 -> 0.08): the user found the whistle too loud
    const blast = (offset: number, dur: number, gainBoost = 1.0) => {
      const t0 = ctx.currentTime + offset;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(2820, t0);
      osc2.frequency.setValueAtTime(2975, t0); // Pea whistle trill beat frequency!
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.08 * gainBoost * this.masterVolume, t0 + 0.02);
      gain.gain.setValueAtTime(0.075 * gainBoost * this.masterVolume, t0 + dur - 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc1.start(t0);
      osc2.start(t0);
      osc1.stop(t0 + dur + 0.02);
      osc2.stop(t0 + dur + 0.02);
    };

    if (kind === 'short') {
      blast(0, 0.34);
    } else if (kind === 'long') {
      blast(0, 0.72);
    } else if (kind === 'foul') {
      // Sharp referee foul / offside double-whistle ("pip-PEEEEP!")
      blast(0, 0.14, 1.15);
      blast(0.19, 0.56, 1.2);
    } else if (kind === 'penalty') {
      // Urgent, authoritative penalty-spot blast!
      blast(0, 0.16, 1.25);
      blast(0.21, 0.92, 1.32);
    } else {
      blast(0, 0.25);
      blast(0.35, 0.25);
      blast(0.7, 0.85);
    }
  }

  public playRadioBeep(opening: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(opening ? 880 : 620, now);
    osc.frequency.setValueAtTime(opening ? 1180 : 480, now + 0.045);
    gain.gain.setValueAtTime(0.09 * this.masterVolume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }
}
