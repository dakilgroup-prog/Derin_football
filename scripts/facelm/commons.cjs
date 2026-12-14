// Wikimedia Commons / Wikipedia access shared by the head-photo tools: player list, rate-limited cached API,
// free-licence candidate files for a player, download, and face scoring + framed crop.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, init, decodeImage, detectFaces, cropHead, levelFace, landmarksEntry } = require('./lib.cjs');

const UA = 'FPO-asset-tool/1.0 (offline game asset pipeline)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const LANGS = ['en', 'tr', 'it', 'nl', 'fr', 'de', 'es', 'ja'];
let CACHE = path.join(os.tmpdir(), 'fpo-heads-cache');
let MAX = 30;
let PACE = 1000; // ms between requests
/** Cache folder for API answers and downloads (default: <tmp>/fpo-heads-cache); max candidates per player. */
function configure(opts = {}) { if (opts.cache) CACHE = opts.cache; if (opts.max) MAX = opts.max; if (opts.pace) PACE = opts.pace; return CACHE; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase();

function playerTitles() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'data', 'worldPlayers200.ts'), 'utf8');
  const start = src.indexOf('const WORLD_200_TUPLES');
  const rows = src.slice(start, src.indexOf('];', start)).split('\n').filter((l) => /^\s*\[/.test(l));
  const map = {};
  rows.forEach((row, i) => {
    const strings = [...row.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
    // strings: name, nation, pos, category, foot, skin, hair, hairHex, beard, eyes, wikiSlug[, 'mask']
    map[`ws_${String(i + 1).padStart(3, '0')}`] = { name: strings[0], wiki: strings[10] };
  });
  return map;
}

// Wikimedia rate-limits anonymous clients: one request at a time, >=1s apart, back off on 429.
// API answers are cached on disk so re-runs do not hit the rate limit again.
async function get(url, asJson = true) {
  const cacheFile = asJson && path.join(CACHE, '_api', require('crypto').createHash('sha1').update(url).digest('hex') + '.json');
  if (cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(PACE);
    stats.count(url);
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA } });
    } catch (err) { // DNS hiccup, reset connection: wait and retry like a 5xx
      console.log('  (network error: ' + (err.cause?.code || err.message) + ', retrying in 20s)');
      await sleep(20000);
      continue;
    }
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
    const kind = /\/thumb\//.test(url) ? `thumb ${(url.match(/\/(\d+)px-/) || [])[1]}px` : /upload\./.test(url) ? 'original' : 'api';
    console.log(`  (Wikimedia busy, HTTP ${res.status} on ${kind} after ${stats.sinceBlock} requests (${stats.kinds()}), waiting ${retry}s)`);
    if (retry > 60) stats.reset();
    await sleep(retry * 1000);
  }
  return null;
}
// request counts since the last long block, to see what Wikimedia's limit is about
const stats = {
  sinceBlock: 0, byKind: {},
  count(url) { this.sinceBlock++; const k = /\/thumb\//.test(url) ? 'thumb' : /upload\./.test(url) ? 'orig' : 'api'; this.byKind[k] = (this.byKind[k] || 0) + 1; },
  kinds() { return Object.entries(this.byKind).map(([k, v]) => `${k} ${v}`).join(', '); },
  reset() { this.sinceBlock = 0; this.byKind = {}; },
};
const api = (host, params) => get(`${host}?${new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5' })}`);

/** opts: langs (Wikipedia lead images to read), category / search (false to skip those Commons sources),
 *  maxSubcats (subcategories of the player's category to read), searches (1: full name only, 2: also the surname) */
async function candidateFiles(name, wiki, opts = {}) {
  const langs = opts.langs ?? LANGS;
  const surname = norm(name.split(' ').slice(1).join(' ') || name);
  const sources = new Map(); // title -> source label, insertion order = trust order
  const add = (t, src) => { if (/\.(jpe?g|png)$/i.test(t) && !sources.has(t)) sources.set(t, src); };

  for (const lang of langs) {
    const r = await api(`https://${lang}.wikipedia.org/w/api.php`, { action: 'query', titles: wiki.replace(/_/g, ' '), redirects: '1', prop: 'pageprops', ppprop: 'page_image_free' });
    const img = r?.query?.pages?.[0]?.pageprops?.page_image_free;
    if (img) add(`File:${img.replace(/_/g, ' ')}`, `${lang}.wikipedia lead image`);
  }
  const cat = `Category:${wiki.replace(/_/g, ' ')}`;
  if (opts.category !== false) {
  const cats = [cat];
  const sub = await api(COMMONS, { action: 'query', list: 'categorymembers', cmtitle: cat, cmtype: 'subcat', cmlimit: '20' });
  for (const m of (sub?.query?.categorymembers ?? []).slice(0, opts.maxSubcats ?? 20)) cats.push(m.title);
  for (const c of cats) {
    const r = await api(COMMONS, { action: 'query', list: 'categorymembers', cmtitle: c, cmtype: 'file', cmlimit: '100' });
    for (const m of r?.query?.categorymembers ?? []) if (norm(m.title).includes(surname)) add(m.title, 'Commons category');
  }
  }
  // search hits are untrusted: the title must name the player (first name and surname), not just a common word
  const tokens = norm(name).split(/\s+/);
  for (const q of opts.search === false ? [] : [`"${name}"`, `"${name.split(' ').slice(1).join(' ')}"`].slice(0, opts.searches ?? 2)) {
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
  // tfjs-wasm aborts the whole process (not catchable) on very large inputs
  if (img.w * img.h > 16e6) { img.tensor.dispose(); return { error: 'too large' }; }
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

const { HEADS } = require('./lib.cjs');
const CREDITS = path.join(HEADS, 'CREDITS.md');

/** Adds or replaces the CREDITS.md row of one head photo (CC BY / BY-SA require it). */
function credit(id, name, c) {
  const header =
    '# Head photo credits\n\n' +
    'Head photos from Wikimedia Commons (free licences), cropped and resized to 256px. Sources were found with `scripts/facelm/trace_sources.cjs` (original photos) or chosen with `find_candidates.cjs` + `apply_head.cjs` (replacements).\n\n' +
    '| File | Player | Source | Author | Licence |\n|---|---|---|---|---|\n';
  let text = fs.existsSync(CREDITS) ? fs.readFileSync(CREDITS, 'utf8') : header;
  const clean = (s) => (s || 'unknown').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const row = `| ${id}.jpg | ${clean(name)} | [${clean(c.title)}](${c.page}) | ${clean(c.author)} | ${clean(c.license)} |`;
  const lines = text.split('\n').filter((l) => !l.startsWith(`| ${id}.jpg |`));
  text = lines.join('\n').replace(/\n*$/, '\n') + row + '\n';
  fs.writeFileSync(CREDITS, text);
}

module.exports = { credit, CREDITS, configure, playerTitles, get, api, candidateFiles, download, evaluate, COMMONS, LANGS, norm, sleep };
