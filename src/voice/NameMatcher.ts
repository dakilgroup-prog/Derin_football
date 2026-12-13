/**
 * Finds which player a spoken (speech-recognised) phrase names, by sound rather than by spelling.
 *
 * The recogniser writes foreign names the way they sound in the recognition language ("Holland" for Haaland,
 * "Yokeres" for Gyökeres, "Chalhanoglu" for Çalhanoğlu, "Jeko" for Džeko …). Both sides are turned into a sound
 * key (diacritics and spelling conventions of many languages folded to one phonetic alphabet), then compared with a
 * weighted edit distance in which similar sounds (vowels, s / sh / z / ch / j, v / w / f / b, k / g, t / d …) are
 * cheap to swap. Single words, and two or three words joined ("Lewan Dowski", "Mac Allister"), are tried.
 */

export interface NameCandidate {
  id: string;
  /** the names he answers to, most specific first: last name, first name, full name, nicknames … (any spelling) */
  names: string[];
  shirtNumber?: number;
}

export interface NameMatch {
  id: string;
  /** 0..1 similarity */
  score: number;
  /** index range [from, to) of the matched words in `words` */
  from: number;
  to: number;
  /** the utterance split into normalised words */
  words: string[];
}

/** Words that are never a name (English and Turkish coaching talk). */
const STOP = new Set(
  (
    'the a an to and or but you your yours me my mine i we us our he him his she her they them it its is are was were be been ' +
    'go goes going back come comes coming here over there now then please hey hi hello coach boss sir mate buddy guys guy man ' +
    'good great well done nice what why how who where when which can could would should will shall do does did not no yes yeah ' +
    'ok okay let lets with for of on in at this that these those just ball goal keeper goalkeeper shoot shot shots pass passes ' +
    'passing dribble dribbling run running work working training train drill drills some more again time right left up down ' +
    'get take play player players team very really much many little bit about want need tell say talk listen look see ' +
    'gel gelsene buraya bak bakar misin hocam hadi bir ve bu su o sen ben siz biz ne nasil neden niye don git tamam evet hayir ' +
    'iyi cok az calis antrenman top kale kaleci sut pas kos simdi lutfen'
  ).split(' ')
);

/** Lower-case words of an utterance, letters as written. */
function rawWords(text: string): string[] {
  return text
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Lower-case ASCII form of a word (Turkish letters and accents folded). */
function fold(w: string): string {
  return w
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '');
}

/** Lower-case ASCII words of an utterance (Turkish letters and accents folded). */
export function words(text: string): string[] {
  return rawWords(text).map(fold);
}

// sound alphabet: lower-case letters plus S = sh, C = ch, Z = zh, J = dzh, N = ny
const SPECIAL: Record<string, string> = {
  ç: 'C', č: 'C', ć: 'C', ş: 'S', š: 'S', ś: 'S', ž: 'Z', ź: 'Z', ż: 'Z', đ: 'J', ğ: '', ı: 'i', ø: 'o', ö: 'o', ü: 'u',
  æ: 'e', œ: 'e', ł: 'w', ß: 's', ñ: 'N', å: 'o', ã: 'a', õ: 'o', ą: 'o', ę: 'e', ń: 'n',
};

/** Phonetic key of one word (any language's spelling). */
export function soundKey(word: string): string {
  let s = word.toLowerCase().replace(/[çčćşšśžźżđğıøöüæœłßñåãõąęń]/g, (c) => SPECIAL[c] ?? c);
  s = s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zSCZJN]/g, '');
  s = s
    .replace(/dz[hZ]|dZ|dj|gj|xh/g, 'J')
    .replace(/szcz/g, 'SC')
    .replace(/sch|sz|sh/g, 'S')
    .replace(/tch|cz|ch|tx/g, 'C')
    .replace(/zh/g, 'Z')
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/kh/g, 'h')
    .replace(/gh/g, 'g')
    .replace(/ck|qu|q/g, 'k')
    .replace(/nh|gn(?=[aeiou])/g, 'N')
    .replace(/lh/g, 'li')
    .replace(/^x/, 'S')
    .replace(/x/g, 'ks')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/ee|ea|ie(?=[^aeiou]|$)|ij|y/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/ae/g, 'e')
    .replace(/w/g, 'v')
    .replace(/j/g, 'J')
    .replace(/(.)\1+/g, '$1');
  return s;
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);
const GROUPS: Array<[string, number]> = [
  ['sSzZCJ', 0.4],
  ['vfb', 0.45],
  ['kg', 0.4],
  ['td', 0.4],
  ['pb', 0.4],
  ['mnN', 0.5],
  ['lr', 0.6],
  ['iJ', 0.45],
  ['hk', 0.6],
  ['hJ', 0.6],
];

function subCost(a: string, b: string): number {
  if (a === b) return 0;
  const va = VOWELS.has(a), vb = VOWELS.has(b);
  if (va && vb) return 0.35;
  for (const [g, c] of GROUPS) if (g.includes(a) && g.includes(b)) return c;
  return 1;
}

function indelCost(c: string): number {
  if (c === 'h') return 0.3;
  return VOWELS.has(c) ? 0.5 : 1;
}

/** 0..1 similarity of two sound keys. */
export function soundSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const n = a.length, m = b.length;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  prev[0] = 0;
  for (let j = 1; j <= m; j++) prev[j] = prev[j - 1] + indelCost(b[j - 1]);
  for (let i = 1; i <= n; i++) {
    cur[0] = prev[0] + indelCost(a[i - 1]);
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(prev[j - 1] + subCost(a[i - 1], b[j - 1]), prev[j] + indelCost(a[i - 1]), cur[j - 1] + indelCost(b[j - 1]));
    }
    [prev, cur] = [cur, prev];
  }
  return Math.max(0, 1 - prev[m] / Math.max(n, m));
}

const PARTICLES = new Set(['van', 'von', 'de', 'der', 'den', 'ter', 'da', 'das', 'do', 'dos', 'di', 'del', 'la', 'le', 'el', 'al', 'bin', 'jr', 'junior']);

/** sound keys a player answers to (each name word, and names written together) with a bonus for the first name given */
function candidateKeys(c: NameCandidate): Map<string, number> {
  const keys = new Map<string, number>();
  const add = (k: string, bonus: number) => {
    if (k.length >= 3 && (keys.get(k) ?? -1) < bonus) keys.set(k, bonus);
  };
  c.names.forEach((name, i) => {
    const bonus = i === 0 ? 0.03 : 0;
    const parts = name.split(/[\s-]+/).filter(Boolean);
    for (const p of parts) if (!PARTICLES.has(fold(p.toLowerCase()))) add(soundKey(p), bonus);
    if (parts.length > 1) add(soundKey(parts.join('')), bonus);
  });
  return keys;
}

/**
 * The best-matching player in the utterance, or null. minScore: required similarity (0.76 is a good default;
 * use more when a wrong match would interrupt a conversation).
 */
export function matchName(text: string, cands: NameCandidate[], minScore = 0.76): NameMatch | null {
  const raw = rawWords(text);
  const ws = raw.map(fold);
  if (!ws.length) return null;
  // "number 9", "9 numara"
  const num = text.toLowerCase().match(/(?:numara|number|no\.?|#)\s*(\d{1,2})\b/) || text.toLowerCase().match(/\b(\d{1,2})\s*numara/);
  if (num) {
    const c = cands.find((x) => x.shirtNumber === Number(num[1]));
    if (c) {
      const at = ws.findIndex((w) => w === num[1]);
      return { id: c.id, score: 1, from: Math.max(0, at - 1), to: at + 1, words: ws };
    }
  }
  const keyed = cands.map((c) => ({ c, keys: candidateKeys(c) }));
  const best = new Map<string, NameMatch>();
  for (let i = 0; i < ws.length; i++) {
    for (let len = 1; len <= 3 && i + len <= ws.length; len++) {
      const span = ws.slice(i, i + len);
      // a span starting or ending with a common word is not a name
      if (STOP.has(span[0]) || STOP.has(span[len - 1]) || /^\d+$/.test(span.join(''))) continue;
      const key = soundKey(raw.slice(i, i + len).join(''));
      if (key.length < 3) continue;
      for (const { c, keys } of keyed) {
        for (const [k, bonus] of keys) {
          let s = soundSimilarity(key, k);
          // short names must be (almost) exact
          if (Math.min(k.length, key.length) <= 3 && s < 0.99) continue;
          if (Math.min(k.length, key.length) === 4) s -= 0.06;
          // the start of a long name ("Kvara" for Kvaratskhelia)
          if (k.length >= 8 && key.length >= 4 && key.length <= k.length - 3 && key[0] === k[0]) s = Math.max(s, soundSimilarity(key, k.slice(0, key.length)) - 0.12);
          s += bonus;
          const prev = best.get(c.id);
          if (!prev || s > prev.score) best.set(c.id, { id: c.id, score: s, from: i, to: i + len, words: ws });
        }
      }
    }
  }
  const ranked = [...best.values()].sort((a, b) => b.score - a.score);
  const top = ranked[0];
  if (!top || top.score < minScore) return null;
  // two players sound alike: only a clear winner counts
  const second = ranked[1];
  if (second && top.score - second.score < (top.score < 0.92 ? 0.05 : 0.025)) return null;
  return top;
}

/** The utterance without the matched name words. */
export function withoutName(m: NameMatch): string {
  return [...m.words.slice(0, m.from), ...m.words.slice(m.to)].join(' ');
}
