/**
 * Picks a male browser speech voice: every player in the game is a man.
 *
 * Voice gender is not exposed by the Web Speech API, so it is read from the voice name:
 * - Windows (Microsoft David / Mark / Tolga …), Edge online neural (Guy, Ryan, Henri …),
 *   macOS (Daniel, Thomas, Cem …) and anything named "Male" count as male.
 * - Known female names, anything named "Female" and Google network voices that do not say
 *   "Male" (Google français, Deutsch, US English … are all female) are never used.
 * The player's accent comes first: a man of his language, else a voice of his language made deeper by the caller
 * (`male: false`), else a man speaking the text's language. The server's neural voices (/api/tts) are tried before
 * any of these; this is the browser fallback.
 */

const MALE_NAMES = [
  // Windows desktop (SAPI / OneCore)
  'david', 'mark', 'george', 'richard', 'james', 'ravi', 'sean', 'tolga', 'stefan', 'paul', 'pablo', 'raul',
  'cosimo', 'daniel', 'helder', 'frank', 'bart', 'ichiro', 'pavel', 'adam', 'bengt', 'jon', 'filip', 'jakub',
  'matej', 'lado', 'michael', 'karsten', 'guillaume', 'claude', 'andrei', 'stefanos', 'szabolcs', 'naayf',
  'hemant', 'rudolph', 'zhiwei', 'kangkang', 'danny', 'valluvar',
  // Edge online neural
  'guy', 'ryan', 'thomas', 'christopher', 'eric', 'roger', 'steffan', 'andrew', 'brian', 'davis', 'tony', 'jason',
  'ahmet', 'henri', 'conrad', 'killian', 'alvaro', 'jorge', 'antonio', 'duarte', 'diego', 'maarten', 'arnaud',
  'keita', 'injoon', 'dmitry', 'marek', 'mattias', 'finn', 'jan', 'jonas', 'liam', 'william', 'connor', 'abeo',
  'alain', 'gerard', 'remy', 'tomas', 'mateo', 'gonzalo', 'lorenzo', 'srecko', 'nicholas', 'ostap', 'jamal',
  'shakir', 'jeppe', 'nestoras', 'antonin', 'kenji', 'yunxi', 'yunjian', 'yunyang', 'prabhat', 'madhur',
  'florian', 'leo', 'elliot', 'noah', 'oliver', 'alfie', 'ethan', 'kai', 'luca', 'fabio', 'gianni',
  // macOS / iOS
  'alex', 'fred', 'cem', 'xander', 'yuri', 'juan', 'rishi', 'aaron', 'arthur', 'gordon', 'lee', 'reed', 'rocko',
  'eddy', 'grandpa', 'ralph', 'albert', 'bruce', 'junior', 'nicolas', 'magnus', 'henrik', 'otoya', 'maged',
  'tarik', 'carlos', 'jacques', 'felipe', 'martin', 'markus',
];

const FEMALE_NAMES = [
  'zira', 'hazel', 'susan', 'linda', 'heera', 'catherine', 'hortense', 'julie', 'hedda', 'katja', 'helena',
  'laura', 'sabina', 'elsa', 'maria', 'heloisa', 'haruka', 'ayumi', 'heami', 'irina', 'paulina', 'zuzana',
  'emel', 'seda', 'yelda', 'jenny', 'aria', 'sonia', 'libby', 'natasha', 'clara', 'denise', 'elvira',
  'isabella', 'francisca', 'fenna', 'colette', 'nanami', 'sunhi', 'svetlana', 'zofia', 'sofie', 'iselin',
  'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'veena', 'amelie', 'anna', 'alice', 'ioana',
  'joana', 'luciana', 'monica', 'sara', 'michelle', 'emma', 'ava', 'ana', 'jane', 'nancy', 'amber', 'ashley',
  'cora', 'elizabeth', 'maisie', 'louisa', 'seraphina', 'vivienne', 'eloise', 'brigitte',
  'elena', 'dalia', 'salome', 'zariyah', 'hiroko', 'kyoko', 'mei-jia', 'sin-ji', 'ting-ting', 'yuna',
  'milena', 'ellen', 'carmit', 'lekha', 'damayanti', 'mariska', 'melina', 'nora', 'kanya', 'yaelle',
  'xiaoxiao', 'xiaoyi', 'huihui', 'yaoyao', 'hanhan', 'tracy', 'kalpana', 'hilda', 'zoe', 'shelley',
  'flo', 'sandy', 'grandma', 'kathy', 'vicki', 'princess', 'agnes', 'allison', 'samara', 'serena',
];

const MALE_RX = new RegExp(`\\b(${MALE_NAMES.join('|')})\\b`, 'i');
const FEMALE_RX = new RegExp(`\\b(${FEMALE_NAMES.join('|')})\\b`, 'i');

/** languages whose voices may not read English (Latin) text well */
const NON_LATIN = new Set(['ar', 'el', 'uk', 'ru', 'he', 'hi', 'zh', 'th', 'fa']);

export type VoiceGender = 'male' | 'female' | 'unknown';

export function voiceGender(v: Pick<SpeechSynthesisVoice, 'name'>): VoiceGender {
  const name = v.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/multilingual|online|natural/gi, ' ').replace(/[_()-]/g, ' ');
  if (/\bfemale\b/i.test(name)) return 'female';
  if (/\bmale\b/i.test(name)) return 'male';
  if (FEMALE_RX.test(name)) return 'female';
  // Google network voices are female unless they say "Male" (checked above)
  if (/^google\b/i.test(name)) return 'female';
  if (MALE_RX.test(name)) return 'male';
  return 'unknown';
}

function langOf(v: Pick<SpeechSynthesisVoice, 'lang'>): string {
  return v.lang.replace('_', '-').toLowerCase();
}

export interface MaleVoiceChoice {
  voice: SpeechSynthesisVoice | null;
  /** false: no male voice on this device; the caller should lower the pitch */
  male: boolean;
}

/**
 * @param accentLang the player's own language (fr-FR, pt-BR …); a male voice in it is tried first
 * @param textLang the language of the words (en-US, tr-TR); used when the accent has no male voice
 * @param seed spreads players over the male voices of a language (each player keeps his voice)
 */
export function pickMaleVoice(
  voices: readonly SpeechSynthesisVoice[],
  accentLang: string,
  textLang: string,
  seed = 0
): MaleVoiceChoice {
  if (voices.length === 0) return { voice: null, male: false };
  const accent = accentLang.toLowerCase();
  const accentPrefix = accent.split('-')[0];
  const text = textLang.toLowerCase();
  const textPrefix = text.split('-')[0];
  const males = voices.filter((v) => voiceGender(v) === 'male');

  // local voices first: network voices can fail silently when offline
  const best = (list: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined =>
    list.find((v) => v.localService) ?? list[0];
  const spread = (list: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined => {
    const local = list.filter((v) => v.localService);
    const pool = local.length > 0 ? local : list;
    return pool.length > 0 ? pool[Math.abs(Math.floor(seed)) % pool.length] : undefined;
  };

  // 1. a man with the player's accent (Edge and macOS have them for most languages)
  for (const tier of [(v: SpeechSynthesisVoice) => langOf(v) === accent, (v: SpeechSynthesisVoice) => langOf(v).startsWith(accentPrefix)]) {
    const hit = spread(males.filter(tier));
    if (hit) return { voice: hit, male: true };
  }
  const neutral = voices.filter((v) => voiceGender(v) !== 'female');
  // 2. the accent matters more than the voice: a voice of his language (Chrome's are women's), made deeper by the
  //    caller; a man of unknown gender before a known woman
  if (accentPrefix !== textPrefix && !NON_LATIN.has(accentPrefix)) {
    const inAccent =
      best(neutral.filter((v) => langOf(v) === accent)) ??
      best(neutral.filter((v) => langOf(v).startsWith(accentPrefix))) ??
      best(voices.filter((v) => langOf(v) === accent)) ??
      best(voices.filter((v) => langOf(v).startsWith(accentPrefix)));
    if (inAccent) return { voice: inAccent, male: false };
  }
  // 3. a man speaking the text's language
  for (const tier of [(v: SpeechSynthesisVoice) => langOf(v) === text, (v: SpeechSynthesisVoice) => langOf(v).startsWith(textPrefix)]) {
    const hit = spread(males.filter(tier));
    if (hit) return { voice: hit, male: true };
  }
  // 4. no man speaks it: that language's own voice, deeper (an English man reading Turkish is not understood)
  const inText =
    best(neutral.filter((v) => langOf(v).startsWith(textPrefix))) ??
    best(voices.filter((v) => langOf(v).startsWith(textPrefix)));
  if (inText) return { voice: inText, male: false };

  // 5. nothing speaks the text language: a male voice of a Latin-script language still reads it
  const latinMale = best(males.filter((v) => /^(en|de|fr|es|it|pt|nl|tr|sv|nb|no|da|pl|cs|hr)/.test(langOf(v))));
  if (latinMale) return { voice: latinMale, male: true };
  return { voice: best(neutral) ?? voices[0], male: false };
}

/** stable number from a player's name, for pickMaleVoice's seed */
export function voiceSeed(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(h);
}
