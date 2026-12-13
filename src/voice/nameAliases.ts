/**
 * Names as THIS computer's speech recogniser writes them, taught by the coach.
 *
 * The browser's recogniser does not know many footballers' names and writes a common word instead
 * ("camel" or "the mall" for Yamal). No sound rule can get back from those, so the coach teaches them: he says the
 * name a few times (main.ts, "Teach a name" in the training panel) and whatever the recogniser wrote is kept
 * here as that player's alias. NameMatcher then treats the alias like the name itself (an exact alias calls him
 * directly), and match commands find him by it too. Stored per browser profile in localStorage.
 */
import { words } from './NameMatcher';

const STORE_KEY = 'fpo.nameAliases.v1';
const MAX_PER_PLAYER = 10;

/** call words around a name that are not part of it ("Yamal come here", "gel Yamal") */
const CALL_WORDS = new Set(
  'come here over please now hey hi ok okay oi yo quick quickly gel gelsene buraya yanima lutfen hadi bakar misin'.split(' ')
);
/** a taught alias made only of these would fire on ordinary talk */
const TOO_COMMON = new Set(
  'the a an and or to of in on at is it i you he we they yes no go back good ok okay what that this ve bu su o ne evet hayir'.split(' ')
);

type Store = Record<string, string[]>;

function load(): Store {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const data = raw ? (JSON.parse(raw) as unknown) : {};
    return data && typeof data === 'object' ? (data as Store) : {};
  } catch {
    return {};
  }
}

function save(store: Store): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* storage full or blocked: aliases just are not kept */
  }
}

/**
 * The heard phrase as an alias: normalised words without the call words around it, or null when what is left
 * is too short or too common to stand for a name.
 */
export function aliasFromHeard(text: string): string | null {
  const ws = words(text);
  while (ws.length && CALL_WORDS.has(ws[0])) ws.shift();
  while (ws.length && CALL_WORDS.has(ws[ws.length - 1])) ws.pop();
  if (!ws.length || ws.length > 4) return null;
  if (ws.every((w) => TOO_COMMON.has(w) || /^\d+$/.test(w))) return null;
  const alias = ws.join(' ');
  return alias.replace(/\s/g, '').length >= 3 ? alias : null;
}

export function getAliases(playerId: string): string[] {
  return load()[playerId] ?? [];
}

/** Adds aliases (already normalised by aliasFromHeard); returns the ones that were new. */
export function addAliases(playerId: string, aliases: string[]): string[] {
  const store = load();
  const list = store[playerId] ?? [];
  const added: string[] = [];
  for (const a of aliases) {
    if (!a || list.includes(a)) continue;
    list.push(a);
    added.push(a);
  }
  // the same word taught for someone else now means this player
  for (const [id, other] of Object.entries(store)) {
    if (id !== playerId) store[id] = other.filter((a) => !added.includes(a));
  }
  store[playerId] = list.slice(-MAX_PER_PLAYER);
  save(store);
  return added;
}

export function clearAliases(playerId: string): void {
  const store = load();
  delete store[playerId];
  save(store);
}

/** The player (of `ids`) whose taught alias appears in the text as whole words; the longest alias wins. */
export function findAliasIn(text: string, ids: string[]): string | null {
  const store = load();
  const joined = ` ${words(text).join(' ')} `;
  let best: { id: string; len: number } | null = null;
  for (const id of ids) {
    for (const a of store[id] ?? []) {
      if (joined.includes(` ${a} `) && (!best || a.length > best.len)) best = { id, len: a.length };
    }
  }
  return best?.id ?? null;
}
