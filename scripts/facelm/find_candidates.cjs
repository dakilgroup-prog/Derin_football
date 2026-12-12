// Finds replacement head photos on Wikimedia Commons (free licences only) for the given player ids,
// scores every face (frontal, sharp, single dominant face) and writes the best framed crops for review.
//
//   node scripts/facelm/find_candidates.cjs ws_016 ws_039 ... [--cache <dir>] [--top 3] [--max 30]
//
// Sources, most trusted first: the player's Wikipedia lead image (several languages), files in the
// player's Commons category, then Commons file search. Only file titles naming the player are taken
// from search, so team photos of other players are skipped.
// Output: <cache>/<id>/cand_<n>.jpg (256px, framed like the existing heads) + <cache>/<id>/candidates.json
// Review the crops by eye, then install one with apply_head.cjs. Nothing in the project is changed here.
const fs = require('fs');
const path = require('path');
const { init } = require('./lib.cjs');
const { configure, playerTitles, candidateFiles, download, evaluate } = require('./commons.cjs');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const CACHE = configure({ cache: opt('--cache', undefined), max: Number(opt('--max', 30)) });
const TOP = Number(opt('--top', 3));
const ids = args.filter((a) => /^ws_\d{3}$/.test(a));

(async () => {
  if (!ids.length) { console.log('usage: node find_candidates.cjs ws_016 [ws_039 ...] [--cache dir]'); process.exit(1); }
  const players = playerTitles();
  await init(); // the wasm backend must exist before any tensor is created
  for (const id of ids) {
    const { name, wiki } = players[id];
    const dir = path.join(CACHE, id);
    fs.mkdirSync(dir, { recursive: true });
    const files = await candidateFiles(name, wiki);
    console.log(`\n${id} ${name}: ${files.length} free candidates`);
    const scored = [];
    for (const f of files) {
      const buf = await download(dir, f.url, f.title, 'w1280');
      if (!buf) { console.log('  skip (download failed)', f.title); continue; }
      let e = await evaluate(buf);
      // a small face in the 1280px thumbnail: retry on the full-resolution original
      if (!e.error && e.upscale > 1.05 && f.origWidth > 1280 && f.origWidth <= 4000 && f.origUrl !== f.url) {
        const big = await download(dir, f.origUrl, f.title, 'orig');
        const e2 = big && (await evaluate(big));
        if (e2 && !e2.error && e2.score > e.score) e = { ...e2, usedOriginal: true };
      }
      if (e.error) { console.log(`  ${e.error}: ${f.title}`); continue; }
      scored.push({ ...f, ...e });
    }
    scored.sort((a, b) => b.score - a.score);
    for (const f of fs.readdirSync(dir)) if (/^cand_\d+\.jpg$/.test(f)) fs.unlinkSync(path.join(dir, f)); // drop stale crops
    const top = scored.slice(0, TOP).map((c, n) => {
      const file = path.join(dir, `cand_${n + 1}.jpg`);
      fs.writeFileSync(file, c.jpeg);
      const { jpeg, ...meta } = c;
      console.log(`  cand_${n + 1} score ${c.score} yaw ${c.yaw} roll ${c.roll} rot ${c.rotated} up ${c.upscale} out ${c.outside}` +
        `${c.crowd ? ' CROWD' : ''} lm:${c.landmarksFrom} [${c.source}] ${c.title}`);
      return { file, ...meta };
    });
    fs.writeFileSync(path.join(dir, 'candidates.json'), JSON.stringify({ id, name, candidates: top }, null, 2));
  }
  console.log(`\nCandidates written under ${CACHE}`);
})().catch((e) => { console.error(e); process.exit(1); });
