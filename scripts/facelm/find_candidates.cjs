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
const os = require('os');
const path = require('path');
const { ROOT, init, decodeImage, detectFaces, cropHead, levelFace, landmarksEntry } = require('./lib.cjs');

const UA = 'FPO-asset-tool/1.0 (offline game asset pipeline)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const LANGS = ['en', 'tr', 'it', 'nl', 'fr', 'de', 'es', 'ja'];
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const CACHE = opt('--cache', path.join(os.tmpdir(), 'fpo-heads-cache'));
const TOP = Number(opt('--top', 3));
const MAX = Number(opt('--max', 30));
const ids = args.filter((a) => /^ws_\d{3}$/.test(a));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').toLowerCase();

function playerTitles() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'data', 'worldPlayers200.ts'), 'utf8');
  const start = src.indexOf('const WORLD_200_TUPLES');
  const rows = src.slice(start, src.indexOf('];', start)).split('\n').filter((l) => /^\s*\[/.test(l));
  const map = {};
  rows.forEach((row, i) => {
    const strings = [...row.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
    map[`ws_${String(i + 1).padStart(3, '0')}`] = { name: strings[0], wiki: strings[strings.length - 1] };
  });
  return map;
}

// Wikimedia rate-limits anonymous clients: one request at a time, >=1s apart, back off on 429.
// API answers are cached on disk so re-runs do not hit the rate limit again.
async function get(url, asJson = true) {
  const cacheFile = asJson && path.join(CACHE, '_api', require('crypto').createHash('sha1').update(url).digest('hex') + '.json');
  if (cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(1000);
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) {
      if (!asJson) return Buffer.from(await res.arrayBuffer());
      const text = await res.text();
      if (text.startsWith('{')) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, text);
        return JSON.parse(text);
      }
    } else if (res.status !== 429 && res.status < 500) {
      return null; // 403/404: not retryable
    }
    const retry = Number(res.headers.get('retry-after')) || 10 * (attempt + 1);
    console.log(`  (Wikimedia busy, HTTP ${res.status}, waiting ${retry}s)`);
    await sleep(retry * 1000);
  }
  return null;
}
const api = (host, params) => get(`${host}?${new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5' })}`);

async function candidateFiles(name, wiki) {
  const surname = norm(name.split(' ').slice(1).join(' ') || name);
  const sources = new Map(); // title -> source label, insertion order = trust order
  const add = (t, src) => { if (/\.(jpe?g|png)$/i.test(t) && !sources.has(t)) sources.set(t, src); };

  for (const lang of LANGS) {
    const r = await api(`https://${lang}.wikipedia.org/w/api.php`, { action: 'query', titles: wiki.replace(/_/g, ' '), redirects: '1', prop: 'pageprops', ppprop: 'page_image_free' });
    const img = r?.query?.pages?.[0]?.pageprops?.page_image_free;
    if (img) add(`File:${img.replace(/_/g, ' ')}`, `${lang}.wikipedia lead image`);
  }
  const cat = `Category:${wiki.replace(/_/g, ' ')}`;
  const cats = [cat];
  const sub = await api(COMMONS, { action: 'query', list: 'categorymembers', cmtitle: cat, cmtype: 'subcat', cmlimit: '20' });
  for (const m of sub?.query?.categorymembers ?? []) cats.push(m.title);
  for (const c of cats) {
    const r = await api(COMMONS, { action: 'query', list: 'categorymembers', cmtitle: c, cmtype: 'file', cmlimit: '100' });
    for (const m of r?.query?.categorymembers ?? []) if (norm(m.title).includes(surname)) add(m.title, 'Commons category');
  }
  // search hits are untrusted: the title must name the player (first name and surname), not just a common word
  const tokens = norm(name).split(/\s+/);
  for (const q of [`"${name}"`, `"${name.split(' ').slice(1).join(' ')}"`]) {
    const s = await api(COMMONS, { action: 'query', list: 'search', srsearch: q, srnamespace: '6', srlimit: '50' });
    for (const m of s?.query?.search ?? []) if (tokens.every((t) => norm(m.title).includes(t))) add(m.title, 'Commons search');
  }

  const files = [];
  const list = [...sources.keys()];
  for (let i = 0; i < list.length; i += 50) {
    const r = await api(COMMONS, { action: 'query', titles: list.slice(i, i + 50).join('|'), prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', iiurlwidth: '1280' });
    for (const p of r?.query?.pages ?? []) {
      const ii = p.imageinfo?.[0];
      if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime)) continue;
      const md = ii.extmetadata ?? {};
      const strip = (v) => (v?.value ?? '').replace(/<[^>]*>/g, '').trim();
      const license = strip(md.LicenseShortName);
      if (!/^(cc|public domain|pd)/i.test(license)) continue; // free licences only
      files.push({
        title: p.title, source: sources.get(p.title), page: ii.descriptionurl,
        url: ii.thumburl || ii.url, origUrl: ii.url, origWidth: ii.width,
        author: strip(md.Artist), license, licenseUrl: strip(md.LicenseUrl),
        date: strip(md.DateTimeOriginal).slice(0, 10),
      });
    }
  }
  files.sort((a, b) => list.indexOf(a.title) - list.indexOf(b.title));
  return files.slice(0, MAX);
}

async function download(dir, url, title, tag) {
  const local = path.join(dir, `src_${tag}_` + title.replace(/^File:/, '').replace(/[^\w.-]+/g, '_'));
  if (fs.existsSync(local)) return fs.readFileSync(local);
  const buf = await get(url, false);
  if (buf) fs.writeFileSync(local, buf);
  return buf;
}

async function evaluate(buf) {
  let img;
  try { img = decodeImage(buf); } catch { return { error: 'decode' }; }
  const owned = [img.tensor];
  try {
    const faces = await detectFaces(img.tensor, 0.5);
    if (!faces.length) return { error: 'no face' };
    const crowd = faces.length > 1 && faces[1].eyeDist > 0.6 * faces[0].eyeDist; // identity ambiguous
    const lv = await levelFace(img.tensor, img.w, img.h, faces[0]);
    if (lv.tensor !== img.tensor) owned.push(lv.tensor);
    const face = lv.face;
    const crop = cropHead(lv.tensor, img.w, img.h, face);
    const lm = await landmarksEntry(crop.jpeg);
    const score =
      face.score * 2 - Math.abs(face.yaw) * 4 - Math.abs(face.roll) / 15 - crop.outside * 6 -
      Math.max(0, crop.upscale - 1) * 1.5 - (crowd ? 3 : 0) - (lm ? 0 : 1);
    return {
      score: +score.toFixed(3), det: +face.score.toFixed(3), yaw: +face.yaw.toFixed(3), roll: +face.roll.toFixed(1),
      rotated: lv.rotated, upscale: +crop.upscale.toFixed(2), outside: +crop.outside.toFixed(3), crowd,
      landmarks: lm || crop.geoLandmarks, landmarksFrom: lm ? 'crop' : 'source', jpeg: crop.jpeg,
    };
  } finally {
    owned.forEach((t) => t.dispose());
  }
}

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
      if (!e.error && e.upscale > 1.05 && f.origWidth > 1280 && f.origUrl !== f.url) {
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
