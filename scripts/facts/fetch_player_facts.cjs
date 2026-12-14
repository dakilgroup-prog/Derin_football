// Verified public facts about the 200 players, for the AI that speaks as them (src/data/playerFacts.ts).
//
//   node scripts/facts/fetch_player_facts.cjs            -> public/assets/data/player_facts.json
//
// The language model only knows what it read in training and invents the rest (a teenager's parents, say) when
// it plays the player. These facts go into its prompt instead. Source: Wikidata (CC0), found through each player's
// English Wikipedia article (wikiSlug in src/data/worldPlayers200.ts). Kept: birth date and place, citizenship,
// parents, siblings, spouse, number of children, clubs and national teams with years, awards, nicknames.
// Wikidata rarely lists parents, so their names are also read from the article's sentences ("born to a Moroccan
// father, Mounir Nasraoui, and an Equatorial Guinean mother, Sheila Ebana"): only the names are kept, marked
// parentsFrom: 'wikipedia'. Review those (printed at the end) when refreshing; REJECT lists wrong reads.
// Wikimedia rate-limits anonymous clients: one request at a time, >= 1 s apart; answers are cached on disk
// (<tmp>/fpo-facts-cache), so a re-run is quick. Delete the cache to refresh.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'public', 'assets', 'data', 'player_facts.json');
const CACHE = path.join(os.tmpdir(), 'fpo-facts-cache');
const UA = 'FPO-asset-tool/1.0 (offline game data pipeline)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function players() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'data', 'worldPlayers200.ts'), 'utf8');
  const start = src.indexOf('const WORLD_200_TUPLES');
  const rows = src.slice(start, src.indexOf('];', start)).split('\n').filter((l) => /^\s*\[/.test(l));
  return rows.map((row, i) => {
    const strings = [...row.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
    // strings: name, nation, pos, category, foot, skin, hair, hairHex, beard, eyes, wikiSlug[, 'mask']
    return { id: `ws_${String(i + 1).padStart(3, '0')}`, name: strings[0], wiki: strings[10] };
  });
}

async function get(url) {
  const file = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex') + '.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(1000);
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA } });
    } catch (err) {
      console.log('  (network error: ' + (err.cause?.code || err.message) + ', retrying in 20s)');
      await sleep(20000);
      continue;
    }
    if (res.ok) {
      const text = await res.text();
      if (text.startsWith('{')) {
        fs.mkdirSync(CACHE, { recursive: true });
        fs.writeFileSync(file, text);
        return JSON.parse(text);
      }
    } else if (res.status !== 429 && res.status < 500) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    const retry = Number(res.headers.get('retry-after')) || 10 * (attempt + 1);
    console.log(`  (Wikimedia busy, HTTP ${res.status}, waiting ${retry}s)`);
    await sleep(retry * 1000);
  }
  throw new Error('gave up on ' + url);
}
const api = (host, params) => get(`${host}?${new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5' })}`);
const WIKI = 'https://en.wikipedia.org/w/api.php';
const WD = 'https://www.wikidata.org/w/api.php';
/** article names that were read wrong ("ws_123:mother") */
const REJECT = new Set([]);

/** parent names in an article's plain text: "his father, Name Name," / "mother Name Name" / "to Name and Name" */
function parentsFromText(text) {
  const out = {};
  const NAME = "((?:[A-Z][\\p{L}'’-]+|[A-Z]\\.)(?:\\s+(?:(?:da|de|dos|van|der|el|al|ben|bin)\\s+)?[A-Z][\\p{L}'’-]+){1,3})";
  for (const role of ['father', 'mother']) {
    const rx = new RegExp(`\\b(?:[Hh]is|[Aa]n?|[Tt]he)\\s+(?:[A-Z][\\p{L}-]+(?:\\s+[A-Z][\\p{L}-]+)?\\s+|former\\s+[a-z]+\\s+|)${role},?\\s+${NAME}`, 'u');
    // "his father, Hafid, was born": a single name between commas
    const one = new RegExp(`\\b(?:[Hh]is|[Hh]er|\\p{Lu}[\\p{L}-]+'s)\\s+${role},\\s+([A-Z][\\p{L}'’-]+),`, 'u');
    // "Griezmann's mother, Isabelle Lopes"
    const poss = new RegExp(`\\b\\p{Lu}[\\p{L}-]+'s\\s+${role},?\\s+${NAME}`, 'u');
    // the first mention is the one that introduces the parent
    const m = [rx, poss, one].map((r) => text.match(r)).filter(Boolean).sort((a, b) => a.index - b.index)[0];
    if (m && !/^(The|He|His|She|Her|In|At|On|After|When)\b/.test(m[1]) && !/\b(FC|United|City|Club|Madrid|Football)\b/.test(m[1])) out[role] = m[1].trim();
  }
  return out;
}

const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** wikiSlug -> QID, following redirects */
async function qidsFor(list) {
  const out = {};
  for (const part of chunks(list, 50)) {
    const titles = part.map((p) => decodeURIComponent(p.wiki).replace(/_/g, ' '));
    const r = await api(WIKI, { action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', redirects: '1', titles: titles.join('|') });
    const alias = {};
    for (const n of r.query.normalized ?? []) alias[n.from] = n.to;
    for (const n of r.query.redirects ?? []) alias[n.from] = n.to;
    const byTitle = {};
    for (const pg of r.query.pages) if (pg.pageprops?.wikibase_item) byTitle[pg.title] = pg.pageprops.wikibase_item;
    part.forEach((p, i) => {
      let t = titles[i];
      for (let k = 0; k < 3 && alias[t]; k++) t = alias[t];
      if (byTitle[t]) out[p.id] = byTitle[t];
    });
  }
  return out;
}

async function entities(ids, props) {
  const out = {};
  for (const part of chunks([...new Set(ids)], 50)) {
    // names are written the same in Latin-script languages: take another one when English is missing
    const r = await api(WD, { action: 'wbgetentities', ids: part.join('|'), props, languages: 'en|mul|es|fr|de|pt|it|nl' });
    Object.assign(out, r.entities);
  }
  return out;
}

const val = (c) => c.mainsnak?.datavalue?.value;
const claims = (e, p) => (e.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated' && val(c) !== undefined);
const ids = (e, p) => claims(e, p).map((c) => val(c).id).filter(Boolean);
const year = (t) => (t ? Number(String(t.time).slice(1, 5)) : null);
const qualYear = (c, p) => year(c.qualifiers?.[p]?.[0]?.datavalue?.value);
const date = (t) => (t ? String(t.time).slice(1, 11).replace(/-00/g, '') : null);

(async () => {
  const list = players();
  console.log(`${list.length} players; cache ${CACHE}`);
  const qids = await qidsFor(list);
  console.log(`found on Wikidata: ${Object.keys(qids).length}`);
  const people = await entities(Object.values(qids), 'claims');

  // everything they refer to: places, teams, relatives, awards -> English labels (+ country of the birthplace)
  const refs = new Set();
  for (const e of Object.values(people)) {
    for (const p of ['P19', 'P27', 'P22', 'P25', 'P3373', 'P26', 'P54', 'P166']) ids(e, p).forEach((q) => refs.add(q));
  }
  console.log(`labels to fetch: ${refs.size}`);
  const named = await entities([...refs], 'labels|claims');
  const label = (q) => {
    const l = named[q]?.labels;
    return l ? (l.en ?? l.mul ?? l.es ?? l.fr ?? l.de ?? l.pt ?? l.it ?? l.nl)?.value ?? null : null;
  };
  const placeCountry = (q) => label(ids(named[q] ?? {}, 'P17')[0]);
  const countryRefs = [...refs].map((q) => ids(named[q] ?? {}, 'P17')[0]).filter((q) => q && !named[q]);
  Object.assign(named, await entities(countryRefs, 'labels'));

  // parents named in the article text, for players Wikidata gives none
  const fromWiki = {};
  for (const p of list) {
    const e = people[qids[p.id]];
    if (!e || (ids(e, 'P22').some(label) && ids(e, 'P25').some(label))) continue;
    const r = await api(WIKI, { action: 'query', prop: 'extracts', explaintext: '1', redirects: '1', titles: decodeURIComponent(p.wiki).replace(/_/g, ' ') });
    const text = r?.query?.pages?.[0]?.extract ?? '';
    const found = parentsFromText(text);
    for (const role of Object.keys(found)) if (REJECT.has(`${p.id}:${role}`)) delete found[role];
    if (Object.keys(found).length) fromWiki[p.id] = found;
  }

  const facts = {};
  for (const p of list) {
    const e = people[qids[p.id]];
    if (!e) {
      console.log('  no Wikidata entry:', p.name, p.wiki);
      continue;
    }
    const f = { name: p.name, wikidata: qids[p.id] };
    const born = claims(e, 'P569')[0];
    if (born) f.born = date(val(born));
    const place = ids(e, 'P19')[0];
    if (place && label(place)) f.birthplace = [label(place), placeCountry(place)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    const names = (pp) => ids(e, pp).map(label).filter(Boolean);
    if (names('P27').length) f.citizenship = names('P27');
    if (names('P22').length) f.father = names('P22');
    if (names('P25').length) f.mother = names('P25');
    const w = fromWiki[p.id] ?? {};
    if (!f.father && w.father) (f.father = [w.father]), (f.parentsFrom = 'wikipedia');
    if (!f.mother && w.mother) (f.mother = [w.mother]), (f.parentsFrom = 'wikipedia');
    if (names('P3373').length) f.siblings = names('P3373');
    if (names('P26').length) f.spouse = names('P26');
    const kids = claims(e, 'P40').length + claims(e, 'P1971').map((c) => Number(val(c).amount)).reduce((a, b) => Math.max(a, b), 0);
    if (kids) f.children = Math.max(claims(e, 'P40').length, ...claims(e, 'P1971').map((c) => Number(val(c).amount)));
    const nick = claims(e, 'P1449').map((c) => val(c).text).filter(Boolean);
    if (nick.length) f.nicknames = [...new Set(nick)].slice(0, 4);
    const teams = claims(e, 'P54')
      .map((c) => ({ team: label(val(c).id), from: qualYear(c, 'P580'), to: qualYear(c, 'P582') }))
      .filter((t) => t.team)
      .sort((a, b) => (a.from ?? 9999) - (b.from ?? 9999));
    if (teams.length) f.teams = teams.map((t) => `${t.team}${t.from ? ` (${t.from}–${t.to ?? ''})` : ''}`);
    const awards = claims(e, 'P166')
      .map((c) => ({ a: label(val(c).id), y: qualYear(c, 'P585') }))
      .filter((x) => x.a)
      .sort((a, b) => (b.y ?? 0) - (a.y ?? 0))
      .slice(0, 14);
    if (awards.length) f.awards = awards.map((x) => `${x.a}${x.y ? ` (${x.y})` : ''}`);
    facts[p.id] = f;
  }
  // overrides.json: corrections where Wikidata lags behind (e.g. a transfer); fields given there replace the fetched ones
  const OVR = path.join(__dirname, 'overrides.json');
  if (fs.existsSync(OVR)) {
    for (const [id, o] of Object.entries(JSON.parse(fs.readFileSync(OVR, 'utf8')))) {
      if (id.startsWith('_') || !facts[id]) continue;
      Object.assign(facts[id], o);
    }
  }
  const out = { source: 'Wikidata (CC0), via English Wikipedia', fetched: new Date().toISOString().slice(0, 10), players: facts };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  const withParents = Object.values(facts).filter((f) => f.father || f.mother).length;
  console.log('parents read from Wikipedia text (check these):');
  for (const [id, f] of Object.entries(facts)) {
    if (f.parentsFrom) console.log(`  ${id} ${f.name}: father ${f.father ?? '-'} | mother ${f.mother ?? '-'}`);
  }
  console.log(`wrote ${Object.keys(facts).length} players (${withParents} with parents) -> ${path.relative(ROOT, OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
