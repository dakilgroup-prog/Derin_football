/**
 * How a player's name is really said, and how the speech recogniser's spelling sounds.
 *
 * The coach says a name the way it sounds in the player's language ("Tee-bo Koor-twah" for Thibaut Courtois,
 * "Ho-dree-go" for Rodrygo, "Lev-an-dof-ski" for Lewandowski); the English recogniser writes what it hears with
 * English spelling ("Tebow", "core twa", "hodrigo"). Both sides are turned into the same sound alphabet as
 * NameMatcher.soundKey:
 *   vowels a e i o u; consonants b d f g h k l m n p r s t v w z;
 *   S = sh, Z = zh (vision, French j), C = ch, J = dzh (judge), N = ny.
 * Names get one key per pronunciation that fits their nation (and the letters they use); heard words get an
 * English (or Turkish) reading.
 */

type Rule = [RegExp, string];

function run(s: string, rules: Rule[]): string {
  for (const [rx, to] of rules) s = s.replace(rx, to);
  return s;
}

/** last step of every reading: leftover letters to the alphabet, doubles merged */
function finish(s: string): string {
  return s
    .replace(/[áàâä]/g, 'a')
    .replace(/[ãå]/g, 'o')
    .replace(/[éèêëæ]/g, 'e')
    .replace(/[íìîïı]/g, 'i')
    .replace(/[óòôõöøœ]/g, 'o')
    .replace(/[úùûü]/g, 'u')
    .replace(/ç/g, 's')
    .replace(/ñ/g, 'N')
    .replace(/ß/g, 's')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/y/g, 'i')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/c/g, 'k')
    .replace(/j/g, 'J')
    .replace(/[^a-zSZCJN]/g, '')
    .replace(/(.)\1+/g, '$1');
}

// ---- languages ----------------------------------------------------------------------------------------------

const FRENCH: Rule[] = [
  [/tch/g, 'C'],
  [/ch/g, 'S'],
  [/ph/g, 'f'],
  [/th/g, 't'],
  [/gn/g, 'N'],
  [/qu/g, 'k'],
  [/gu(?=[eéèêiy])/g, 'g'],
  [/c(?=[eéèêiy])/g, 's'],
  [/g(?=[eéèêiy])/g, 'Z'],
  [/j/g, 'Z'],
  [/h/g, ''],
  [/eaux?/g, 'o'],
  [/au/g, 'o'],
  [/oin/g, 'wan'],
  [/o[iî]/g, 'wa'],
  [/o[uùû]/g, 'u'],
  [/ui/g, 'wi'],
  [/[ae]i/g, 'e'],
  [/eu|œu|œ/g, 'e'],
  [/[ae][nm](?=[^aeiouyéèênm]|$)/g, 'on'],
  [/[iy][nm](?=[^aeiouyéèênm]|$)/g, 'an'],
  [/(?<=[aeiouyéèê])s(?=[aeiouyéèê])/g, 'z'],
  [/w/g, 'v'],
];

/** French names lose their last consonants and their final e (Thibaut, Courtois, Giroud, Pavard) */
function frenchSilentEnd(w: string): string {
  if (w.length <= 3) return w;
  return w.replace(/er$/, 'é').replace(/(?<=[^aeiouy])e$/, '').replace(/[stdxzpg]+$/, '');
}

const SPANISH: Rule[] = [
  [/ch/g, 'C'],
  [/ll/g, 'i'],
  [/qu/g, 'k'],
  [/gu(?=[eéií])/g, 'g'],
  [/gü/g, 'gw'],
  [/g(?=[eéií])/g, 'h'],
  [/j/g, 'h'],
  [/h/g, ''],
  [/c(?=[eéií])/g, 's'],
  [/z/g, 's'],
  [/v/g, 'b'],
  [/y(?=[aeiouáéíóú])/g, 'i'],
];

/** Rioplatense: ll and y as "sh"/"zh" (Argentina, Uruguay) */
const RIOPLATENSE: Rule[] = [[/ll|y(?=[aeiouáéíóú])/g, 'Z']];

const PORTUGUESE: Rule[] = [
  [/nh/g, 'N'],
  [/lh/g, 'li'],
  [/ch/g, 'S'],
  [/ph/g, 'f'],
  [/th/g, 't'],
  [/ão/g, 'au'],
  [/ões/g, 'oiS'],
  [/ãe/g, 'ai'],
  [/õe/g, 'oi'],
  [/qu(?=[eéêií])/g, 'k'],
  [/qu/g, 'kw'],
  [/gu(?=[eéêií])/g, 'g'],
  [/g(?=[eéêií])/g, 'Z'],
  [/j/g, 'Z'],
  [/^x|(?<=[aeiouáéíóú]i?)x(?=[aeiou])|x$/g, 'S'],
  [/c(?=[eéêií])/g, 's'],
  [/ç/g, 's'],
  [/rr|^r/g, 'h'],
  [/^h/, ''],
  [/(?<=[aeiouáéíóúâêô])s(?=[aeiouáéíóúâêô])/g, 'z'],
  [/ss/g, 's'],
  [/o$|os$/g, 'u'],
];
/** Brazil: final e is "i", and t / d before an i sound are "ch" / "j" (Militão, Dias) */
const BRAZIL: Rule[] = [
  [/e$|es$/g, 'i'],
  [/t(?=[iíe]$|[ií])/g, 'C'],
  [/d(?=[iíe]$|[ií])/g, 'J'],
];
/** Portugal: final s is "sh", final e almost silent */
const PORTUGAL: Rule[] = [
  [/s$/g, 'S'],
  [/(?<=[^aeiou])e$/g, ''],
];

const GERMAN: Rule[] = [
  [/tsch/g, 'C'],
  [/sch/g, 'S'],
  [/^ch/, 'k'],
  [/chs/g, 'ks'],
  [/(?<=[aou])ch/g, 'h'],
  [/ch/g, 'S'],
  [/^s(?=[pt])/, 'S'],
  [/^s(?=[aeiouäöü])/, 'z'],
  [/ei|ai|ey/g, 'ai'],
  [/ie/g, 'i'],
  [/eu|äu/g, 'oi'],
  [/(?<=[aeiouäöü])h/g, ''],
  [/qu/g, 'kv'],
  [/w/g, 'v'],
  [/v/g, 'f'],
  [/tz|z/g, 'ts'],
  [/ph/g, 'f'],
  [/th/g, 't'],
  [/ck/g, 'k'],
  [/ä/g, 'e'],
  [/j/g, 'i'],
];
/** German -er sounds like "a" (Müller, Neuer, Rüdiger) */
const GERMAN_ER: Rule[] = [[/er$/, 'a']];

const DUTCH: Rule[] = [
  [/sch/g, 'sh'],
  [/ij|ei/g, 'ai'],
  [/u[iy]/g, 'oi'],
  [/oe/g, 'u'],
  [/ou|au/g, 'au'],
  [/eu/g, 'e'],
  [/ie/g, 'i'],
  [/aa/g, 'a'],
  [/ee/g, 'e'],
  [/oo/g, 'o'],
  [/uu/g, 'u'],
  [/ch|g/g, 'h'],
  [/^v/, 'f'],
  [/j/g, 'i'],
  [/sh/g, 'S'],
];

const ITALIAN: Rule[] = [
  [/ch/g, 'k'],
  [/gh/g, 'g'],
  [/gli/g, 'li'],
  [/gn/g, 'N'],
  [/sci(?=[aou])/g, 'S'],
  [/sc(?=[ei])/g, 'S'],
  [/ci(?=[aou])/g, 'C'],
  [/c(?=[ei])/g, 'C'],
  [/gi(?=[aou])/g, 'J'],
  [/g(?=[ei])/g, 'J'],
  [/qu/g, 'kw'],
  [/z+/g, 'ts'],
  [/h/g, ''],
  [/j/g, 'i'],
  [/(?<=[aeiou])s(?=[aeiou])/g, 'z'],
];

const TURKISH: Rule[] = [
  [/ç/g, 'C'],
  [/ş/g, 'S'],
  [/c/g, 'J'],
  [/j/g, 'Z'],
  [/ğ/g, ''],
  [/ı/g, 'i'],
  [/y/g, 'i'],
];

const POLISH: Rule[] = [
  [/szcz/g, 'SC'],
  [/sz/g, 'S'],
  [/cz/g, 'C'],
  [/dż|dź/g, 'J'],
  [/rz|ż/g, 'Z'],
  [/zi(?=[aeiouąęó])/g, 'Z'],
  [/ź/g, 'Z'],
  [/si(?=[aeiouąęó])/g, 'S'],
  [/ś/g, 'S'],
  [/ci(?=[aeiouąęó])/g, 'C'],
  [/ć/g, 'C'],
  [/ni(?=[aeiouąęó])/g, 'N'],
  [/ń/g, 'N'],
  [/ch/g, 'h'],
  [/w/g, 'v'],
  [/ł/g, 'w'],
  [/c/g, 'ts'],
  [/j/g, 'i'],
  [/ę/g, 'e'],
  [/ą/g, 'on'],
  [/ó/g, 'u'],
];

/** Croatian, Serbian, Bosnian, Slovenian */
const SLAVIC: Rule[] = [
  [/dž|đ/g, 'J'],
  [/[čć]/g, 'C'],
  [/š/g, 'S'],
  [/ž/g, 'Z'],
  [/lj/g, 'li'],
  [/nj/g, 'N'],
  [/j/g, 'i'],
  [/c/g, 'ts'],
];

const CZECH: Rule[] = [
  [/ř/g, 'rZ'],
  [/č/g, 'C'],
  [/š/g, 'S'],
  [/ž/g, 'Z'],
  [/ch/g, 'h'],
  [/ou/g, 'ow'],
  [/ě/g, 'ie'],
  [/ů/g, 'u'],
  [/j/g, 'i'],
  [/c/g, 'ts'],
];

/** Norwegian, Danish, Swedish */
const NORDIC: Rule[] = [
  [/skj|stj|sj/g, 'S'],
  [/kj|tj/g, 'C'],
  [/aa|å/g, 'o'],
  [/ø|ö/g, 'o'],
  [/æ|ä/g, 'e'],
  [/ei/g, 'ai'],
  [/gy/g, 'i'],
  [/j/g, 'i'],
  [/w/g, 'v'],
  [/th/g, 't'],
];
/** final d after a vowel or n is silent (Haaland, Ødegaard, Højlund) */
const NORDIC_SILENT_D: Rule[] = [[/(?<=[aeiouyåøæöän]r?)d$/, '']];

const HUNGARIAN: Rule[] = [
  [/sz/g, '\u0001'],
  [/zs/g, 'Z'],
  [/cs/g, 'C'],
  [/gy/g, 'J'],
  [/ny/g, 'N'],
  [/ly/g, 'i'],
  [/s/g, 'S'],
  [/\u0001/g, 's'],
  [/c/g, 'ts'],
  [/j/g, 'i'],
];

const ALBANIAN: Rule[] = [
  [/xh/g, 'J'],
  [/gj/g, 'J'],
  [/sh/g, 'S'],
  [/zh/g, 'Z'],
  [/dh/g, 'd'],
  [/th/g, 't'],
  [/nj/g, 'N'],
  [/ç|q/g, 'C'],
  [/ë/g, 'e'],
  [/j/g, 'i'],
];

/** Japanese and Korean romanisation */
const EAST_ASIAN: Rule[] = [
  [/eo/g, 'o'],
  [/eu/g, 'u'],
  [/ae/g, 'e'],
  [/oe/g, 'we'],
  [/ou|oo|ō/g, 'o'],
  [/uu|ū/g, 'u'],
  [/ei/g, 'e'],
  [/sh/g, 'S'],
  [/ch/g, 'C'],
  [/j/g, 'J'],
];

/** Romanised Arabic, Georgian, Ukrainian … names (kh, gh, zh) */
const TRANSLIT: Rule[] = [
  [/shch/g, 'SC'],
  [/kh/g, 'h'],
  [/gh/g, 'g'],
  [/zh/g, 'Z'],
  [/sh/g, 'S'],
  [/ch/g, 'C'],
  [/ou/g, 'u'],
  [/y/g, 'i'],
];

// ---- English reading (the recogniser's spelling, or an English name) ----------------------------------------

/** How an English speaker reads a word: "Tebow" -> tebo, "core" -> kor, "brine" -> brain, "dyke" -> daik. */
export function englishKey(word: string): string {
  let s = word
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z]/g, '');
  if (!s) return '';
  s = run(s, [
    [/^kn/, 'n'],
    [/^wr/, 'r'],
    [/^wh/, 'w'],
    [/^ps/, 's'],
    [/tion/g, 'Sn'],
    [/sion/g, 'Zn'],
    [/igh/g, 'ai'],
    [/ough|augh/g, 'o'],
    [/tch/g, 'C'],
    [/ch/g, 'C'],
    [/sh/g, 'S'],
    [/th/g, 't'],
    [/ph/g, 'f'],
    [/ck/g, 'k'],
    [/qu/g, 'kw'],
    [/^x/, 'z'],
    [/dg(?=[eiy])/g, 'J'],
    [/c(?=[eiy])/g, 's'],
    // silent final e makes the vowel before it long
    [/a([^aeiouSCZJ])e$/, 'ei$1'],
    [/[iy]([^aeiouSCZJ])e$/, 'ai$1'],
    [/o([^aeiouSCZJ])e$/, 'o$1'],
    [/u([^aeiouSCZJ])e$/, 'u$1'],
    [/(?<=[^aeiou].)e$/, ''],
    [/ee|ea/g, 'i'],
    [/oo/g, 'u'],
    [/ow$/, 'o'],
    [/ow/g, 'au'],
    [/oa/g, 'o'],
    [/ou/g, 'u'],
    [/aw|au/g, 'o'],
    [/ay|ai|ey(?=.)/g, 'ei'],
    [/ey$|ie$|y$/, 'i'],
    [/^y(?=[aeiou])/, 'i'],
    [/(?<=[aeiou])y/g, 'i'],
    [/y/g, 'ai'],
    [/(?<=[aeiou])w(?=[^aeiou]|$)/g, ''],
  ]);
  return finish(s);
}

/** How a Turkish speaker (or the Turkish recogniser's spelling) reads a word. */
export function turkishKey(word: string): string {
  return finish(run(word.toLocaleLowerCase('tr-TR'), TURKISH));
}

// ---- which readings a name gets --------------------------------------------------------------------------------

type Pron = 'fr' | 'es' | 'rio' | 'pt-br' | 'pt-pt' | 'de' | 'nl' | 'it' | 'tr' | 'pl' | 'sl' | 'cs' | 'no' | 'hu' | 'sq' | 'ea' | 'tr-lit' | 'en';

const BY_NATION: Record<string, Pron[]> = {
  france: ['fr'],
  belgium: ['fr', 'nl'],
  brazil: ['pt-br'],
  portugal: ['pt-pt'],
  spain: ['es'],
  argentina: ['es', 'rio'],
  uruguay: ['es', 'rio'],
  colombia: ['es'],
  ecuador: ['es'],
  mexico: ['es'],
  chile: ['es'],
  germany: ['de'],
  austria: ['de'],
  switzerland: ['de', 'fr'],
  netherlands: ['nl'],
  italy: ['it'],
  türkiye: ['tr'],
  turkey: ['tr'],
  croatia: ['sl'],
  serbia: ['sl'],
  bosnia: ['sl'],
  slovenia: ['sl'],
  czechia: ['cs'],
  poland: ['pl'],
  norway: ['no'],
  denmark: ['no'],
  sweden: ['no', 'hu'],
  hungary: ['hu'],
  japan: ['ea'],
  'south korea': ['ea'],
  georgia: ['tr-lit'],
  ukraine: ['tr-lit'],
  egypt: ['tr-lit'],
  morocco: ['fr', 'tr-lit'],
  algeria: ['fr', 'tr-lit'],
  senegal: ['fr'],
  guinea: ['fr'],
  cameroon: ['fr'],
  'ivory coast': ['fr'],
};

const BY_LANG: Record<string, Pron[]> = {
  fr: ['fr'],
  es: ['es'],
  pt: ['pt-br'],
  de: ['de'],
  nl: ['nl'],
  it: ['it'],
  tr: ['tr'],
  pl: ['pl'],
  hr: ['sl'],
  sr: ['sl'],
  bs: ['sl'],
  sl: ['sl'],
  cs: ['cs'],
  nb: ['no'],
  no: ['no'],
  da: ['no'],
  sv: ['no'],
  hu: ['hu'],
  ja: ['ea'],
  ko: ['ea'],
};

/** readings that fit the player: his nation's, and any the letters of the name give away */
export function pronunciationsFor(name: string, nationality?: string, lang?: string): Pron[] {
  const out = new Set<Pron>(BY_NATION[(nationality || '').toLowerCase()] ?? BY_LANG[(lang || '').split('-')[0].toLowerCase()] ?? []);
  const n = name.toLowerCase();
  if (/[čćšžđ]/.test(n)) out.add('sl');
  if (/[ğış]/.test(n)) out.add('tr');
  if (/[łęąśźżń]|szcz|rz/.test(n)) out.add('pl');
  if (/[ãõ]|ão|nh|lh/.test(n)) out.add('pt-br');
  if (/ñ|ll/.test(n)) out.add('es');
  if (/[øåæ]|aa/.test(n)) out.add('no');
  if (/xh|ë|gj/.test(n)) out.add('sq');
  if (/sz(?!cz)|gy|cs/.test(n) && !out.has('pl')) out.add('hu');
  if (/[ř]/.test(n)) out.add('cs');
  if (/kh|zh|gh/.test(n)) out.add('tr-lit');
  out.add('en');
  return [...out];
}

/** sound keys of one name word as it is said in the given ways */
export function nativeKeys(word: string, prons: Pron[]): string[] {
  const w = word.toLowerCase();
  const keys = new Set<string>();
  const add = (k: string) => {
    if (k.length < 2) return;
    keys.add(k);
    // a nasal before a consonant at the start is hardly heard (Mbappé, Nkunku, Ndiaye)
    if (/^[mn][^aeiouwiN]/.test(k) && k.length >= 4) keys.add(k.slice(1));
  };
  for (const p of prons) {
    switch (p) {
      case 'fr':
        add(finish(run(w, FRENCH)));
        add(finish(run(frenchSilentEnd(w), FRENCH)));
        break;
      case 'es':
        add(finish(run(w, SPANISH)));
        break;
      case 'rio':
        add(finish(run(run(w, RIOPLATENSE), SPANISH)));
        break;
      case 'pt-br':
        add(finish(run(run(w, PORTUGUESE), BRAZIL)));
        add(finish(run(w, PORTUGUESE)));
        break;
      case 'pt-pt':
        add(finish(run(run(w, PORTUGUESE), PORTUGAL)));
        add(finish(run(run(w, PORTUGUESE), BRAZIL)));
        break;
      case 'de':
        add(finish(run(w, GERMAN)));
        if (/er$/.test(w)) add(finish(run(run(w, GERMAN_ER), GERMAN)));
        break;
      case 'nl':
        add(finish(run(w, DUTCH)));
        if (/g/.test(w)) add(finish(run(w, DUTCH.filter(([rx]) => rx.source !== 'ch|g'))));
        break;
      case 'it':
        add(finish(run(w, ITALIAN)));
        break;
      case 'tr':
        add(finish(run(w, TURKISH)));
        break;
      case 'pl':
        add(finish(run(w, POLISH)));
        break;
      case 'sl':
        add(finish(run(w, SLAVIC)));
        break;
      case 'cs':
        add(finish(run(w, CZECH)));
        break;
      case 'no':
        add(finish(run(w, NORDIC)));
        add(finish(run(run(w, NORDIC_SILENT_D), NORDIC)));
        break;
      case 'hu':
        add(finish(run(w, HUNGARIAN)));
        break;
      case 'sq':
        add(finish(run(w, ALBANIAN)));
        break;
      case 'ea':
        add(finish(run(w, EAST_ASIAN)));
        break;
      case 'tr-lit':
        add(finish(run(w, TRANSLIT)));
        break;
      case 'en':
        add(englishKey(w));
        break;
    }
  }
  return [...keys];
}

