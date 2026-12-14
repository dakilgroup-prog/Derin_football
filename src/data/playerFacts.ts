/**
 * Verified public facts about each player, for the AI that speaks as him.
 *
 * A language model playing a footballer answers from memory and confidently invents what it does not know (a
 * teenager's parents, for one), then sticks to it because it sees its earlier answer. So the prompt gets the
 * player's facts from Wikidata (scripts/facts/fetch_player_facts.cjs -> public/assets/data/player_facts.json,
 * loaded once at start) and a rule: use them, and never invent private or family details that are not there.
 */
import { assetUrl } from '../assetUrl';

interface Facts {
  name: string;
  born?: string;
  birthplace?: string;
  citizenship?: string[];
  father?: string[];
  mother?: string[];
  siblings?: string[];
  spouse?: string[];
  children?: number;
  nicknames?: string[];
  teams?: string[];
  awards?: string[];
}

let data: { fetched: string; players: Record<string, Facts> } | null = null;
let loading: Promise<void> | null = null;

/** Loads the facts file once (later calls share the same promise); without it players just get the honesty rule. */
export function loadPlayerFacts(): Promise<void> {
  if (!loading) {
    loading = fetch(assetUrl('/assets/data/player_facts.json'))
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        data = json && json.players ? json : { fetched: '', players: {} };
      })
      .catch(() => {
        data = { fetched: '', players: {} };
      });
  }
  return loading;
}
void loadPlayerFacts();

/** "magy" -> "Magy" (a few Wikidata labels are lower-case) */
const cap = (v?: string[]) => v?.map((n) => (n === n.toLowerCase() ? n.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : n));

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Prompt text for the AI speaking as this player: his verified facts (if known) and the rule not to make things up.
 * Facts are only used when the record is about the same person (an edited or custom player gets the rule alone).
 */
export function playerFactsPrompt(profile: { id: string; fullName: string }): string {
  const f = data?.players[profile.id];
  const lines: string[] = [];
  if (f && fold(f.name) === fold(profile.fullName)) {
    const list = (label: string, v?: string[]) => (v && v.length ? `${label}: ${v.join(', ')}` : '');
    const parts = [
      f.born ? `born ${f.born}${f.birthplace ? ` in ${f.birthplace}` : ''}` : f.birthplace ? `born in ${f.birthplace}` : '',
      list('citizenship', f.citizenship),
      list('father', cap(f.father)),
      list('mother', cap(f.mother)),
      list('siblings', cap(f.siblings)),
      list('spouse', cap(f.spouse)),
      f.children ? `children: ${f.children}` : '',
      list('nicknames', f.nicknames),
      list('clubs and national teams', f.teams),
      list('awards', f.awards),
    ].filter(Boolean);
    if (parts.length) lines.push(`Verified facts about you (Wikidata${data?.fetched ? `, ${data.fetched}` : ''}): ${parts.join('; ')}.`);
  }
  lines.push(
    `HONESTY: for questions about your own life, use these facts and what you are certain of; asked about someone listed above, ` +
      `answer with his or her name. If the coach says something about you that contradicts these facts (a wrong name, date or club), ` +
      `correct him with the right fact. Never invent personal or family details (names of parents, siblings, partner, children, ` +
      `private life) that are not listed: say naturally, in character, that you keep that private or would rather not say. ` +
      `If unsure of any other fact, say so instead of guessing.`
  );
  return lines.join(' ');
}
