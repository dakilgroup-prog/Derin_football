// Installs a reviewed candidate as a player's head photo and updates landmarks + credits.
//
//   node scripts/facelm/apply_head.cjs <ws_id> <candidate_n> [--cache <dir>]
//   node scripts/facelm/apply_head.cjs --landmarks ws_016 ws_039 ...   (only re-measure landmarks)
//   node scripts/facelm/apply_head.cjs --landmarks --all              (re-measure every ws_*.jpg)
//
// Writes public/assets/heads/<id>.jpg, merges <id> into landmarks.json (other entries untouched)
// and records source/author/licence in public/assets/heads/CREDITS.md (required by CC BY / BY-SA).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HEADS, landmarksEntry, readLandmarks, writeLandmarks } = require('./lib.cjs');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const CACHE = opt('--cache', path.join(os.tmpdir(), 'fpo-heads-cache'));
const CREDITS = path.join(HEADS, 'CREDITS.md');

// fallback: landmarks measured on the full-size source and mapped into the crop (find_candidates)
async function measure(ids, fallback = {}) {
  const lm = readLandmarks();
  let ok = 0;
  for (const id of ids) {
    const measured = await landmarksEntry(fs.readFileSync(path.join(HEADS, `${id}.jpg`)));
    const entry = measured || fallback[id];
    if (entry) { lm[id] = entry; ok++; console.log(measured ? 'OK  ' : 'SRC ', id, entry.join(',')); }
    else { delete lm[id]; console.log('MISS', id, '(no face; the game falls back to the legacy patch)'); }
  }
  writeLandmarks(lm);
  console.log(`landmarks: ${ok}/${ids.length} measured, ${Object.keys(lm).length} entries in landmarks.json`);
}

function credit(id, name, c) {
  const header =
    '# Head photo credits\n\n' +
    'Photos replaced via `scripts/facelm` from Wikimedia Commons (free licences). Cropped and resized to 256px.\n\n' +
    '| File | Player | Source | Author | Licence |\n|---|---|---|---|---|\n';
  let text = fs.existsSync(CREDITS) ? fs.readFileSync(CREDITS, 'utf8') : header;
  const clean = (s) => (s || 'unknown').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const row = `| ${id}.jpg | ${clean(name)} | [${clean(c.title)}](${c.page}) | ${clean(c.author)} | ${clean(c.license)} |`;
  const lines = text.split('\n').filter((l) => !l.startsWith(`| ${id}.jpg |`));
  text = lines.join('\n').replace(/\n*$/, '\n') + row + '\n';
  fs.writeFileSync(CREDITS, text);
}

(async () => {
  if (args[0] === '--landmarks') {
    const ids = args.includes('--all')
      ? fs.readdirSync(HEADS).filter((f) => /^ws_\d{3}\.jpg$/.test(f)).map((f) => f.slice(0, -4)).sort()
      : args.slice(1).filter((a) => /^ws_\d{3}$/.test(a));
    return measure(ids);
  }
  const [id, n] = args;
  if (!/^ws_\d{3}$/.test(id || '') || !Number(n)) { console.log('usage: node apply_head.cjs <ws_id> <candidate_n>'); process.exit(1); }
  const meta = JSON.parse(fs.readFileSync(path.join(CACHE, id, 'candidates.json'), 'utf8'));
  const c = meta.candidates[Number(n) - 1];
  if (!c) throw new Error(`${id}: no candidate ${n}`);
  fs.copyFileSync(c.file, path.join(HEADS, `${id}.jpg`));
  credit(id, meta.name, c);
  console.log(`${id} <- ${c.title} (${c.license}, ${c.author})`);
  await measure([id], { [id]: c.landmarks });
})().catch((e) => { console.error(e); process.exit(1); });
