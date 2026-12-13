import * as THREE from 'three';

/**
 * Drives the facial morph targets baked into soccer_athlete.glb by scripts/face/build_face_morphs.cjs
 * (body skin, teeth and eyebrows carry the same target names):
 *   visemes  V_AA V_E V_I V_O V_U V_MBP V_FV V_CH V_DD (+ Jaw_Open)
 *   faces    Blink_L Blink_R Smile Brow_Up Brow_Down Brow_Inner_Up Mouth_Frown Squint
 *
 * Lip sync is text driven: the line is turned into a viseme timeline (Turkish spelling is phonetic; English uses
 * spelling rules for digraphs, silent letters and common vowel teams), then played against the speech:
 *   - neural TTS audio: the audio clock drives the timeline, the moment the voice starts (loudness) anchors it and
 *     the loudness opens / closes the mouth, so pauses and stresses follow the real voice;
 *   - browser speech: word-boundary events re-align the timeline and adapt its speed to the voice;
 *   - no TTS (or no events): it plays on its own at a normal speaking rate.
 */

export type VisemeName = 'V_AA' | 'V_E' | 'V_I' | 'V_O' | 'V_U' | 'V_MBP' | 'V_FV' | 'V_CH' | 'V_DD';
const VISEMES: VisemeName[] = ['V_AA', 'V_E', 'V_I', 'V_O', 'V_U', 'V_MBP', 'V_FV', 'V_CH', 'V_DD'];
/** lip closures must close fully; open shapes are toned down for conversational speech */
const GAIN: Record<VisemeName, number> = { V_AA: 0.78, V_E: 0.8, V_I: 0.85, V_O: 0.82, V_U: 0.9, V_MBP: 1, V_FV: 1, V_CH: 0.9, V_DD: 0.85 };
const OPEN_VISEMES = new Set<VisemeName>(['V_AA', 'V_E', 'V_I', 'V_O', 'V_U', 'V_DD', 'V_CH']);

export interface SpeechSync {
  /**
   * Audio started. durationSec: its length when known; clock: the audio's current time (seconds);
   * level: its momentary loudness (RMS). Each makes the mouth follow the voice more closely.
   */
  start(durationSec?: number, clock?: () => number, level?: () => number): void;
  /** A word boundary event (character index into the spoken text). */
  boundary(charIndex: number): void;
  /** Audio finished or was cut. */
  end(): void;
}

interface Phone {
  v: VisemeName | null;
  /** relative length (vowel = 1) */
  w: number;
  amp: number;
  /** character index in the text */
  ch: number;
  /** first sound of a word (used for head nods and hand beats) */
  wordStart: boolean;
}

interface Seg extends Phone {
  t0: number;
  t1: number;
  /** its word beat has fired */
  beaten?: boolean;
}

/** Seconds per length unit at normal speed (a vowel lasts ~85 ms). */
const UNIT_SEC = 0.085;

const VOWEL: Record<string, [VisemeName, number]> = {
  a: ['V_AA', 1], â: ['V_AA', 1], e: ['V_E', 0.9], i: ['V_I', 0.85], î: ['V_I', 0.85], ı: ['V_I', 0.6],
  o: ['V_O', 1], ö: ['V_O', 0.85], u: ['V_U', 0.95], û: ['V_U', 0.95], ü: ['V_U', 0.85],
  é: ['V_E', 0.9], è: ['V_E', 0.9], á: ['V_AA', 1], í: ['V_I', 0.85], ó: ['V_O', 1], ú: ['V_U', 0.95],
};
const isLetter = (c: string) => /[a-zà-ÿçğıöşüâîû]/.test(c);

/** English letter groups -> phones (longest first): [group, [viseme, length, amplitude][]] */
const EN_GROUPS: Array<[string, Array<[VisemeName | null, number, number]>]> = [
  ['tion', [['V_CH', 0.9, 0.9], ['V_E', 0.6, 0.5], ['V_DD', 0.6, 0.5]]],
  ['sion', [['V_CH', 0.9, 0.9], ['V_E', 0.6, 0.5], ['V_DD', 0.6, 0.5]]],
  ['ough', [['V_O', 1.3, 0.9]]],
  ['augh', [['V_O', 1.2, 0.9]]],
  ['eigh', [['V_E', 1.2, 0.9], ['V_I', 0.5, 0.6]]],
  ['ture', [['V_CH', 0.9, 0.9], ['V_DD', 0.6, 0.5]]],
  ['igh', [['V_AA', 0.9, 0.9], ['V_I', 0.6, 0.7]]],
  ['ph', [['V_FV', 0.8, 1]]],
  ['th', [['V_DD', 0.8, 0.6]]],
  ['sh', [['V_CH', 0.9, 0.95]]],
  ['ch', [['V_CH', 0.9, 0.95]]],
  ['wh', [['V_U', 0.7, 0.7]]],
  ['ck', [['V_DD', 0.6, 0.45]]],
  ['ng', [['V_DD', 0.6, 0.45]]],
  ['kn', [['V_DD', 0.6, 0.5]]],
  ['wr', [['V_U', 0.5, 0.6], ['V_DD', 0.5, 0.45]]],
  ['qu', [['V_DD', 0.5, 0.45], ['V_U', 0.6, 0.75]]],
  ['ee', [['V_I', 1.2, 0.9]]],
  ['ea', [['V_I', 1.2, 0.9]]],
  ['ie', [['V_I', 1.1, 0.85]]],
  ['oo', [['V_U', 1.2, 0.95]]],
  ['ou', [['V_AA', 0.7, 0.8], ['V_U', 0.6, 0.8]]],
  ['ow', [['V_O', 0.8, 0.85], ['V_U', 0.5, 0.75]]],
  ['oa', [['V_O', 1.2, 0.95]]],
  ['oi', [['V_O', 0.8, 0.9], ['V_I', 0.6, 0.7]]],
  ['oy', [['V_O', 0.8, 0.9], ['V_I', 0.6, 0.7]]],
  ['ai', [['V_E', 1.1, 0.85], ['V_I', 0.4, 0.6]]],
  ['ay', [['V_E', 1.1, 0.85], ['V_I', 0.4, 0.6]]],
  ['au', [['V_O', 1.1, 0.9]]],
  ['aw', [['V_O', 1.1, 0.9]]],
  ['er', [['V_E', 0.8, 0.6], ['V_DD', 0.4, 0.4]]],
  ['ir', [['V_E', 0.8, 0.6], ['V_DD', 0.4, 0.4]]],
  ['ur', [['V_E', 0.8, 0.6], ['V_DD', 0.4, 0.4]]],
  ['mb', [['V_MBP', 0.8, 1]]],
  ['gh', [[null, 0.2, 0]]],
];

/** Text -> phones. lang changes the spelling rules. */
export function textToPhones(text: string, lang: 'tr' | 'en'): Phone[] {
  const s = lang === 'tr' ? text.toLocaleLowerCase('tr-TR') : text.toLowerCase();
  const out: Phone[] = [];
  let wordStart = true;
  const push = (v: VisemeName | null, w: number, amp: number, ch: number) => {
    out.push({ v, w, amp, ch, wordStart: wordStart && v !== null });
    if (v !== null) wordStart = false;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1] || '';
    const prev = s[i - 1] || '';
    if (/[\s\-–—/]/.test(c)) {
      if (!wordStart) push(null, 0.35, 0, i);
      wordStart = true;
      continue;
    }
    if (/[,;:]/.test(c)) { push(null, 1.8, 0, i); wordStart = true; continue; }
    if (/[.!?…]/.test(c)) { push(null, 2.8, 0, i); wordStart = true; continue; }
    if (!isLetter(c) && !/[0-9]/.test(c)) continue;
    if (c === prev && !VOWEL[c]) continue; // doubled consonant is one sound
    if (lang === 'en') {
      const g = EN_GROUPS.find(([grp]) => s.startsWith(grp, i));
      if (g) {
        for (const [v, w, amp] of g[1]) push(v, w, amp, i);
        i += g[0].length - 1;
        continue;
      }
      // silent final e ("make", "game"), but not in short words ("the", "be")
      if (c === 'e' && !isLetter(n)) {
        let start = i;
        while (start > 0 && isLetter(s[start - 1])) start--;
        if (i - start >= 3 && !VOWEL[prev]) continue;
      }
      if (c === 'y') { push('V_I', VOWEL[n] ? 0.5 : 0.9, 0.7, i); continue; }
      if (c === 'c') { push('V_DD', 0.6, 0.45, i); continue; }
      if (c === 'j' || (c === 'g' && /[ei]/.test(n))) { push('V_CH', 0.8, 0.85, i); continue; }
      if (c === 'r') { push('V_U', 0.5, 0.35, i); continue; } // English r rounds the lips a little
    }
    const vw = VOWEL[c];
    if (vw) { push(vw[0], 1, vw[1], i); continue; }
    if ('mbp'.includes(c)) { push('V_MBP', 0.8, 1, i); continue; }
    if ('fv'.includes(c)) { push('V_FV', 0.75, 0.9, i); continue; }
    if ('şçj'.includes(c) || (c === 'c' && lang === 'tr')) { push('V_CH', 0.8, 0.85, i); continue; }
    if (c === 'w') { push('V_U', 0.6, 0.75, i); continue; }
    if (c === 'ğ') { const last = out[out.length - 1]; if (last && last.v) last.w += 0.5; continue; }
    if (c === 'h') { push('V_AA', 0.5, 0.3, i); continue; }
    if (c === 'y') { push('V_I', 0.55, 0.6, i); continue; }
    if (/[0-9]/.test(c)) { push('V_DD', 1, 0.55, i); push('V_E', 1, 0.7, i); continue; }
    push('V_DD', 0.6, c === 'r' || c === 'l' ? 0.4 : 0.5, i);
  }
  return out;
}

export function guessLang(text: string): 'tr' | 'en' {
  if (/[çğıöşüÇĞİÖŞÜ]/.test(text)) return 'tr';
  return /\b(ve|bir|bu|da|de|ne|çok|evet|hayır|hocam|tamam|için|ben|sen)\b/i.test(text) ? 'tr' : 'en';
}

type Binding = { infl: number[]; index: number };

export class FaceAnimator {
  private readonly bindings = new Map<string, Binding[]>();
  private readonly values = new Map<string, number>();

  // speech
  private segs: Seg[] = [];
  private segAt = 0;
  private playhead = 0;
  private total = 0;
  private state: 'idle' | 'pending' | 'playing' = 'idle';
  private pendingWait = 0;
  private readonly vis: Record<VisemeName, number> = { V_AA: 0, V_E: 0, V_I: 0, V_O: 0, V_U: 0, V_MBP: 0, V_FV: 0, V_CH: 0, V_DD: 0 };
  private token = 0;
  /** timeline speed (browser speech: adapted from word boundaries) */
  private speed = 1;
  private startedAt = 0;
  /** neural audio: its clock, loudness, length, and when the voice actually began */
  private clock: (() => number) | null = null;
  private level: (() => number) | null = null;
  private audioDur = 0;
  private onset = -1;
  private peak = 0.02;
  private loud = 0;
  /** increments at every word start while speaking (gesture beats / nods listen to it) */
  public wordBeat = 0;
  /** 0..1 smoothed mouth openness while speaking */
  public energy = 0;

  // expression
  private smileT = 0;
  private browT = 0;
  private smile = 0;
  private brow = 0;
  private browAccent = 0;
  private blinkWait = 1 + Math.random() * 4;
  private blinkT = -1;

  constructor(meshes: THREE.Mesh[]) {
    for (const m of meshes) {
      const dict = m.morphTargetDictionary;
      const infl = m.morphTargetInfluences;
      if (!dict || !infl) continue;
      for (const [name, index] of Object.entries(dict)) {
        if (!this.bindings.has(name)) this.bindings.set(name, []);
        this.bindings.get(name)!.push({ infl, index });
      }
    }
  }

  get hasVisemes(): boolean {
    return this.bindings.has('V_AA');
  }

  get speaking(): boolean {
    return this.state === 'playing' && this.playhead < this.total;
  }

  setExpression(smile: number, brow: number): void {
    this.smileT = THREE.MathUtils.clamp(smile, 0, 1);
    this.browT = THREE.MathUtils.clamp(brow, 0, 1);
  }

  /**
   * Prepare lip sync for a line. It plays when start() is called, or by itself after autoStartSec
   * (TTS off, or a voice without start events). rate: TTS speech rate (1 = normal).
   */
  speak(text: string, lang?: 'tr' | 'en', rate = 1, autoStartSec = 0.9): SpeechSync {
    const phones = textToPhones(text, lang || guessLang(text));
    const unit = UNIT_SEC / Math.max(0.5, rate);
    let t = 0;
    this.segs = phones.map((p) => {
      const seg: Seg = { ...p, t0: t, t1: t + p.w * unit };
      t = seg.t1;
      return seg;
    });
    // trailing pauses do not count toward the speech length
    while (this.segs.length && this.segs[this.segs.length - 1].v === null) this.segs.pop();
    this.total = this.segs.length ? this.segs[this.segs.length - 1].t1 : 0;
    this.segAt = 0;
    this.playhead = 0;
    this.state = 'pending';
    this.pendingWait = autoStartSec;
    this.speed = 1;
    this.clock = null;
    this.level = null;
    this.onset = -1;
    const token = ++this.token;
    return {
      start: (durationSec?: number, clock?: () => number, level?: () => number) => {
        if (token !== this.token) return;
        this.segAt = 0;
        this.state = 'playing';
        this.startedAt = performance.now();
        this.clock = clock ?? null;
        this.level = level ?? null;
        this.audioDur = durationSec && durationSec > 0.2 ? durationSec : 0;
        this.peak = 0.02;
        this.onset = -1;
        this.playhead = 0;
        if (this.audioDur && !this.level) {
          // length known but no loudness: stretch the line over it (TTS audio has ~0.1-0.2 s of silence around it)
          this.rescale(Math.max(0.2, this.audioDur - 0.25));
          if (this.clock) this.onset = 0.08;
          else this.playhead = -0.08;
        }
      },
      boundary: (charIndex: number) => {
        if (token !== this.token || this.state === 'idle' || this.clock) return;
        if (this.state === 'pending') {
          this.state = 'playing';
          this.playhead = 0;
          this.startedAt = performance.now();
        }
        const i = this.segs.findIndex((s) => s.ch >= charIndex && s.v !== null);
        if (i < 0) return;
        const want = this.segs[i].t0;
        // the voice reached this word after `elapsed` s; our timeline put it at `want` -> adapt the speed
        const elapsed = (performance.now() - this.startedAt) / 1000;
        if (want > 0.25 && elapsed > 0.25) this.speed = THREE.MathUtils.clamp(this.speed * 0.4 + (want / elapsed) * 0.6, 0.55, 1.8);
        this.playhead = Math.abs(want - this.playhead) > 0.3 ? want : this.playhead + (want - this.playhead) * 0.7;
        this.segAt = Math.min(this.segAt, i);
      },
      end: () => {
        if (token !== this.token) return;
        // ended before it started (TTS failed or has no voice): the mouth follows the speech bubble instead
        if (this.state === 'pending') this.pendingWait = 0;
        else this.state = 'idle';
      },
    };
  }

  private rescale(target: number): void {
    if (this.total <= 0) return;
    const k = target / this.total;
    for (const s of this.segs) { s.t0 *= k; s.t1 *= k; }
    this.total = target;
  }

  stopSpeaking(): void {
    this.token++;
    this.state = 'idle';
  }

  private set(name: string, v: number): void {
    const b = this.bindings.get(name);
    if (!b) return;
    const val = v < 0.003 ? 0 : v;
    if (this.values.get(name) === val) return;
    this.values.set(name, val);
    for (const { infl, index } of b) infl[index] = val;
  }

  update(dt: number): void {
    // ---- lip sync
    const want: Record<VisemeName, number> = { V_AA: 0, V_E: 0, V_I: 0, V_O: 0, V_U: 0, V_MBP: 0, V_FV: 0, V_CH: 0, V_DD: 0 };
    if (this.state === 'pending') {
      this.pendingWait -= dt;
      if (this.pendingWait <= 0) {
        this.state = 'playing';
        this.playhead = 0;
        this.segAt = 0;
        this.startedAt = performance.now();
      }
    }
    let loudK = 1;
    if (this.state === 'playing') {
      if (this.clock) {
        // neural audio: the voice's own clock; the first loud moment anchors the line, which stretches to the end
        const now = this.clock();
        if (this.level) {
          const rms = this.level();
          this.peak = Math.max(this.peak * 0.995, rms);
          const lvl = Math.min(1, rms / this.peak);
          this.loud += (lvl - this.loud) * Math.min(1, dt * 25);
          if (this.onset < 0 && lvl > 0.25 && rms > 0.01) {
            this.onset = now;
            if (this.audioDur) this.rescale(Math.max(0.2, this.audioDur - now - 0.15));
          }
          // quiet voice -> small mouth; silence -> closed
          loudK = this.loud < 0.06 ? 0 : 0.45 + 0.75 * this.loud;
        }
        const ph = this.onset < 0 ? -1 : now - this.onset;
        if (ph < this.playhead - 0.05) this.segAt = 0; // the clock went back (should not happen)
        this.playhead = ph;
        if (this.audioDur && now >= this.audioDur - 0.02) this.playhead = this.total + 1;
      } else {
        this.playhead += dt * this.speed;
      }
      while (this.segAt < this.segs.length && this.segs[this.segAt].t1 <= this.playhead) this.segAt++;
      const seg = this.segs[this.segAt];
      if (seg && this.playhead >= seg.t0) {
        if (seg.v) {
          want[seg.v] = seg.amp * (OPEN_VISEMES.has(seg.v) ? loudK : 1);
          if (seg.wordStart && !seg.beaten) {
            seg.beaten = true;
            this.wordBeat++;
            if (Math.random() < 0.22) this.browAccent = 0.35 + Math.random() * 0.25;
          }
        }
        // coarticulation: the next sound starts forming in the last 40 % of this one
        const next = this.segs[this.segAt + 1];
        const p = (this.playhead - seg.t0) / Math.max(1e-3, seg.t1 - seg.t0);
        if (next && next.v && p > 0.6) {
          const k = next.amp * ((p - 0.6) / 0.4) * 0.7 * (OPEN_VISEMES.has(next.v) ? loudK : 1);
          want[next.v] = Math.max(want[next.v], k);
        }
      }
      if (this.playhead > this.total + 0.3) this.state = 'idle';
    }
    const kOn = Math.min(1, dt * 28);
    const kOff = Math.min(1, dt * 17);
    let sum = 0;
    for (const v of VISEMES) {
      const cur = this.vis[v];
      const tgt = want[v];
      this.vis[v] = cur + (tgt - cur) * (tgt > cur ? kOn : kOff);
      sum += this.vis[v];
    }
    // overlapping visemes (coarticulation, easing) must not add up to more than one mouth shape
    const norm = 1 / Math.max(1, sum);
    for (const v of VISEMES) this.set(v, this.vis[v] * norm * GAIN[v]);
    const open = this.vis.V_AA + this.vis.V_O * 0.8 + this.vis.V_E * 0.6 + this.vis.V_U * 0.3;
    this.energy += (Math.min(1, open) - this.energy) * Math.min(1, dt * 10);

    // ---- blink (a little more often while talking), smile, brows
    if (this.blinkT < 0) {
      this.blinkWait -= dt;
      if (this.blinkWait <= 0) this.blinkT = 0;
    } else {
      this.blinkT += dt;
      const BLINK = 0.17;
      const b = this.blinkT < BLINK ? Math.sin((this.blinkT / BLINK) * Math.PI) : 0;
      this.set('Blink_L', b);
      this.set('Blink_R', b);
      if (this.blinkT >= BLINK) {
        this.blinkT = -1;
        const base = this.speaking ? 1.4 : 2;
        this.blinkWait = Math.random() < 0.15 ? 0.25 : base + Math.random() * 4;
      }
    }
    const ek = Math.min(1, dt * 5);
    this.smile += (this.smileT - this.smile) * ek;
    this.browAccent = Math.max(0, this.browAccent - dt * 1.1);
    const browWant = Math.min(1, this.browT + this.browAccent);
    this.brow += (browWant - this.brow) * Math.min(1, dt * 9);
    // talking with a smile: keep it a bit lower so the lips can still shape the visemes
    this.set('Smile', this.smile * (this.speaking ? 0.7 : 1));
    this.set('Brow_Up', this.brow);
  }
}
