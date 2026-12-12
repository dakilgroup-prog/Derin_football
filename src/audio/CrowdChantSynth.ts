/**
 * Synthesised crowd chants on top of the stadium murmur: a detuned "choir" through vowel formant filters,
 * scattered crowd claps and a bass drum, all through a generated stadium reverb. No audio files.
 * The motifs are simple original terrace-style patterns (call, clap rhythm, rising swell, celebration).
 */

type Vowel = 'o' | 'a' | 'e' | 'hey';
interface ChantNote { semi: number; beats: number; vowel: Vowel }
interface ChantPattern { name: string; bpm: number; repeats: number; notes: ChantNote[]; claps?: number[]; drum?: number[]; bars: number }

// F1/F2 formant centres (Hz) for an untrained mass of voices
const FORMANTS: Record<Vowel, [number, number]> = { o: [520, 860], a: [780, 1220], e: [460, 1850], hey: [620, 1700] };

const PATTERNS: Record<'call' | 'clap' | 'swell' | 'celebrate', ChantPattern> = {
  // melodic terrace call: "oh-o-o-oh, o-oh"
  call: {
    name: 'call', bpm: 126, repeats: 3, bars: 2,
    notes: [
      { semi: 7, beats: 0.75, vowel: 'o' }, { semi: 7, beats: 0.25, vowel: 'o' }, { semi: 9, beats: 0.5, vowel: 'o' },
      { semi: 7, beats: 0.5, vowel: 'a' }, { semi: 4, beats: 1, vowel: 'o' }, { semi: 0, beats: 1, vowel: 'e' },
      { semi: 2, beats: 1.5, vowel: 'o' }, { semi: 0, beats: 2.5, vowel: 'a' },
    ],
    drum: [0, 2, 4, 6],
  },
  // clap rhythm: clap clap, clap-clap-clap ... HEY!
  clap: {
    name: 'clap', bpm: 112, repeats: 4, bars: 2,
    notes: [{ semi: 5, beats: 0.6, vowel: 'hey' }],
    claps: [1, 2, 3, 3.5, 4, 5, 6, 7, 7.5],
    drum: [1, 2, 3, 4, 5, 6, 7],
  },
  // rising "ooooh" swell when an attack builds up
  swell: {
    name: 'swell', bpm: 90, repeats: 1, bars: 2,
    notes: [{ semi: 0, beats: 3, vowel: 'o' }, { semi: 5, beats: 2.5, vowel: 'o' }, { semi: 9, beats: 2.5, vowel: 'a' }],
  },
  // celebration after a goal: bright repeated "a-lé" style call with claps and drum on every beat
  celebrate: {
    name: 'celebrate', bpm: 138, repeats: 4, bars: 2,
    notes: [
      { semi: 12, beats: 0.5, vowel: 'a' }, { semi: 9, beats: 0.5, vowel: 'e' }, { semi: 7, beats: 1, vowel: 'o' },
      { semi: 12, beats: 0.5, vowel: 'a' }, { semi: 9, beats: 0.5, vowel: 'e' }, { semi: 7, beats: 1, vowel: 'o' },
      { semi: 9, beats: 0.5, vowel: 'a' }, { semi: 7, beats: 0.5, vowel: 'a' }, { semi: 5, beats: 1, vowel: 'e' },
      { semi: 4, beats: 2, vowel: 'o' },
    ],
    claps: [0, 1, 2, 3, 4, 5, 6, 7],
    drum: [0, 1, 2, 3, 4, 5, 6, 7],
  },
};

const VOICES = 14;
/** Chant bus level. Was 0.11: about 20 dB under the murmur, so nothing was audible. */
const BUS_GAIN = 0.5;
const ROOT_MIDI = 57; // A3: comfortable for a mixed crowd (half the voices sing an octave lower)
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class CrowdChantSynth {
  private bus: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private clapBuffer: AudioBuffer;
  private busyUntil = 0;
  private nextChantAt = 0;
  private level = 1;

  constructor(private ctx: AudioContext, destination: AudioNode, private volume = 0.65) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.2;
    limiter.connect(destination);
    destination = limiter;
    this.bus = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = this.makeImpulse(2.2);
    this.dry.gain.value = 0.55;
    this.wet.gain.value = 0.75;
    this.bus.connect(this.dry);
    this.bus.connect(reverb);
    reverb.connect(this.wet);
    this.dry.connect(destination);
    this.wet.connect(destination);
    this.clapBuffer = this.makeClapBuffer();
    this.setVolume(volume);
    this.nextChantAt = ctx.currentTime + 3 + Math.random() * 3;
  }

  public setVolume(vol: number): void {
    this.volume = vol;
    this.bus.gain.setTargetAtTime(BUS_GAIN * vol * this.level, this.ctx.currentTime, 0.3);
  }

  /** Call every frame during play. danger 0..1 = how threatening the current attack is. */
  public update(danger: number): void {
    const now = this.ctx.currentTime;
    if (now < this.busyUntil || now < this.nextChantAt) return;
    const kind = danger > 0.55 ? 'swell' : Math.random() < 0.5 ? 'call' : 'clap';
    this.play(kind, now + 0.05);
  }

  /** Goal: celebration chant once the first roar has peaked. */
  public celebrate(): void {
    this.play('celebrate', this.ctx.currentTime + 2.4, 1.6);
  }

  public play(kind: keyof typeof PATTERNS, at: number, level = 1): void {
    const p = PATTERNS[kind];
    const beat = 60 / p.bpm;
    const barBeats = p.bars * 4;
    this.level = level;
    this.bus.gain.cancelScheduledValues(at);
    this.bus.gain.setTargetAtTime(BUS_GAIN * this.volume * level, at, 0.4);
    for (let r = 0; r < p.repeats; r++) {
      const t0 = at + r * barBeats * beat;
      let t = t0;
      for (const n of p.notes) {
        this.sing(t, n.beats * beat * 0.92, ROOT_MIDI + n.semi, n.vowel, kind === 'swell');
        t += n.beats * beat;
      }
      for (const c of p.claps ?? []) this.clap(t0 + c * beat);
      for (const d of p.drum ?? []) this.drum(t0 + d * beat);
    }
    const end = at + p.repeats * barBeats * beat;
    this.busyUntil = end + 1;
    this.nextChantAt = end + 6 + Math.random() * 10;
    this.bus.gain.setTargetAtTime(0.0001, end, 0.6);
    this.level = 1;
  }

  /** One sung note: VOICES detuned saws, each with its own onset and octave, through two vowel formants. */
  private sing(t: number, dur: number, midi: number, vowel: Vowel, glide: boolean): void {
    const ctx = this.ctx;
    const [f1, f2] = FORMANTS[vowel];
    const fA = ctx.createBiquadFilter(); fA.type = 'bandpass'; fA.frequency.value = f1; fA.Q.value = 2.2;
    const fB = ctx.createBiquadFilter(); fB.type = 'bandpass'; fB.frequency.value = f2; fB.Q.value = 3.5;
    const mix = ctx.createGain(); mix.gain.value = 1;
    fA.connect(mix); fB.connect(mix);
    mix.connect(this.bus);
    const shout = vowel === 'hey';
    for (let v = 0; v < VOICES; v++) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const octave = v % 2 === 0 ? 0.5 : 1; // mixed low/high voices
      const hz = midiHz(midi) * octave * Math.pow(2, ((Math.random() - 0.5) * 30) / 1200); // ±15 cents
      const on = t + Math.random() * 0.07; // nobody in a crowd starts together
      osc.frequency.setValueAtTime(glide ? hz * 0.94 : hz, on);
      if (glide) osc.frequency.linearRampToValueAtTime(hz, on + dur * 0.7);
      if (shout) osc.frequency.exponentialRampToValueAtTime(hz * 0.8, on + dur);
      const g = ctx.createGain();
      const peak = (shout ? 0.2 : 0.13) / Math.sqrt(VOICES);
      g.gain.setValueAtTime(0.0001, on);
      g.gain.linearRampToValueAtTime(peak, on + (shout ? 0.02 : 0.09));
      g.gain.setValueAtTime(peak, on + Math.max(0.05, dur - 0.12));
      g.gain.exponentialRampToValueAtTime(0.0001, on + dur + 0.1);
      osc.connect(g);
      g.connect(fA);
      g.connect(fB);
      osc.start(on);
      osc.stop(on + dur + 0.15);
    }
  }

  /** A crowd clap: several short noise bursts spread over ~40 ms. */
  private clap(t: number): void {
    const ctx = this.ctx;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.value = 0.9;
    bp.connect(g); g.connect(this.bus);
    for (let i = 0; i < 9; i++) {
      const src = ctx.createBufferSource();
      src.buffer = this.clapBuffer;
      src.playbackRate.value = 0.85 + Math.random() * 0.3;
      src.connect(bp);
      src.start(t + Math.random() * 0.04);
    }
  }

  private drum(t: number): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.18);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    osc.connect(g); g.connect(this.bus);
    osc.start(t); osc.stop(t + 0.35);
  }

  private makeClapBuffer(): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * 0.05);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    return buf;
  }

  /** Stadium-sized reverb tail: decaying stereo noise. */
  private makeImpulse(seconds: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    return buf;
  }
}
