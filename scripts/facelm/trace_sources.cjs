// Finds where each existing head photo came from, so its author and licence can be credited.
//
//   node scripts/facelm/trace_sources.cjs [ws_001 ...] [--cache <dir>] [--threshold 0.85]
//   node scripts/facelm/trace_sources.cjs --write-credits [--cache <dir>]
//   node scripts/facelm/trace_sources.cjs --accept ws_068 ... [--cache <dir>]   (same photo, checked by eye)
//
// For every player (default: all whose photo is not yet in CREDITS.md) it takes the free-licence Commons files
// that find_candidates would offer (Wikipedia lead images first, then the player's Commons category and search),
// crops each one exactly like the heads, aligns it on the eyes of the existing photo and compares the face area
// (normalised cross-correlation of greyscale pixels). A score >= threshold means the same photo.
// Results go to <cache>/sources.json (resumable). --write-credits adds the matched ones to CREDITS.md.
// Players without a match have an unknown source: replace them with find_candidates + apply_head.
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { HEADS, init, readLandmarks } = require('./lib.cjs');
const { configure, playerTitles, candidateFiles, download, evaluate, credit, CREDITS } = require('./commons.cjs');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const CACHE = configure({ cache: opt('--cache', undefined), max: 20 });
const THRESHOLD = Number(opt('--threshold', 0.85));
const OUT = path.join(CACHE, 'sources.json');

function grey(jpegBuf) {
  const { width: w, height: h, data } = jpeg.decode(jpegBuf, { useTArray: true });
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return { w, h, g };
}

function sample(img, x, y) {
  if (x < 0 || y < 0 || x > img.w - 1 || y > img.h - 1) return NaN;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, img.w - 1), y1 = Math.min(y0 + 1, img.h - 1);
  const fx = x - x0, fy = y - y0, at = (xx, yy) => img.g[yy * img.w + xx];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

/** Same photo? Map the candidate onto the existing head with the similarity transform given by the two eyes. */
function faceNcc(headImg, headLm, candImg, candLm) {
  const W = headImg.w, H = headImg.h, Wc = candImg.w, Hc = candImg.h;
  const A = [headLm[0] * W, headLm[1] * H], B = [headLm[2] * W, headLm[3] * H], M = [headLm[4] * W, headLm[5] * H];
  const a = [candLm[0] * Wc, candLm[1] * Hc], b = [candLm[2] * Wc, candLm[3] * Hc];
  const dx = B[0] - A[0], dy = B[1] - A[1], cdx = b[0] - a[0], cdy = b[1] - a[1];
  const d = Math.hypot(dx, dy), s = Math.hypot(cdx, cdy) / d;
  const rot = Math.atan2(cdy, cdx) - Math.atan2(dy, dx), cos = Math.cos(rot) * s, sin = Math.sin(rot) * s;
  const xs = [], ys = [];
  for (let y = Math.max(0, Math.min(A[1], B[1]) - 0.6 * d); y < Math.min(H, M[1] + 0.55 * d); y += 1) {
    for (let x = Math.max(0, A[0] - 0.55 * d); x < Math.min(W, B[0] + 0.55 * d); x += 1) {
      const u = x - A[0], v = y - A[1];
      const cx = a[0] + u * cos - v * sin, cy = a[1] + u * sin + v * cos;
      const cv = sample(candImg, cx, cy);
      if (Number.isNaN(cv)) continue;
      xs.push(headImg.g[Math.floor(y) * W + Math.floor(x)]); ys.push(cv);
    }
  }
  if (xs.length < 400) return 0;
  const n = xs.length, mx = xs.reduce((p, q) => p + q, 0) / n, my = ys.reduce((p, q) => p + q, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const p = xs[i] - mx, q = ys[i] - my; sxy += p * q; sxx += p * p; syy += q * q; }
  return sxy / Math.sqrt(sxx * syy || 1);
}

function credited() {
  if (!fs.existsSync(CREDITS)) return new Set();
  return new Set([...fs.readFileSync(CREDITS, 'utf8').matchAll(/^\| (ws_\d{3})\.jpg \|/gm)].map((m) => m[1]));
}

(async () => {
  const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const players = playerTitles();

  // A cropped or re-processed copy of the same photo can score just under the threshold. After checking the
  // head and its best candidate side by side (same background, kit and pose), mark it as the source by hand.
  if (args[0] === '--accept') {
    for (const id of args.slice(1)) {
      const r = results[id];
      if (!r || !r.best) { console.log(`${id}: no candidate to accept`); continue; }
      results[id] = { match: r.best, score: r.score, checked: r.checked, accepted: 'visual check' };
      console.log(`${id}: accepted ${r.best.title} (score ${r.score})`);
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
    return;
  }

  if (args[0] === '--write-credits') {
    const done = credited();
    let n = 0;
    for (const [id, r] of Object.entries(results)) {
      if (r.match && !done.has(id)) { credit(id, players[id].name, r.match); n++; }
    }
    console.log(`CREDITS.md: ${n} rows added`);
    return;
  }

  await init();
  const lms = readLandmarks();
  const skip = credited();
  const ids = (args.filter((a) => /^ws_\d{3}$/.test(a)).length ? args.filter((a) => /^ws_\d{3}$/.test(a)) : Object.keys(players))
    .filter((id) => !skip.has(id) && !results[id]);
  console.log(`${ids.length} photos to trace (threshold ${THRESHOLD})`);

  for (const id of ids) {
    const { name, wiki } = players[id];
    const headLm = lms[id];
    if (!headLm) { results[id] = { match: null, note: 'no landmarks on the existing photo' }; console.log(`${id} ${name}: no landmarks, cannot compare`); continue; }
    const headImg = grey(fs.readFileSync(path.join(HEADS, `${id}.jpg`)));
    const dir = path.join(CACHE, id);
    fs.mkdirSync(dir, { recursive: true });
    // the English Wikipedia lead image first (most heads came from there), every other source only if that fails
    const quick = await candidateFiles(name, wiki, { langs: ['en'], category: false, search: false });
    let files = quick;
    let best = null;
    for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) {
      if (best && best.score >= THRESHOLD) break;
      const seen = new Set(quick.map((f) => f.title));
      files = (await candidateFiles(name, wiki)).filter((f) => !seen.has(f.title));
    }
    for (const f of files) {
      const buf = await download(dir, f.url, f.title, 'w1280');
      if (!buf) continue;
      const e = await evaluate(buf);
      if (e.error || !e.landmarks) continue;
      const score = faceNcc(headImg, headLm, grey(e.jpeg), e.landmarks);
      if (process.env.TRACE_VERBOSE) console.log('   ', score.toFixed(3), f.title);
      if (!best || score > best.score) best = { score, ...f };
      if (score >= THRESHOLD) break;
    }
    }
    const strip = (c) => c && { title: c.title, page: c.page, author: c.author, license: c.license, source: c.source };
    results[id] = best && best.score >= THRESHOLD
      ? { match: strip(best), score: +best.score.toFixed(3), checked: quick.length + (files === quick ? 0 : files.length) }
      : { match: null, best: strip(best), score: best ? +best.score.toFixed(3) : null, checked: quick.length + (files === quick ? 0 : files.length) };
    console.log(`${id} ${name}: ${results[id].match ? 'MATCH' : 'none '} ${results[id].score ?? '-'} (${files.length} files) ${best ? best.title : ''}`);
    fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  }
  const vals = Object.values(results);
  console.log(`\nmatched ${vals.filter((r) => r.match).length}, unmatched ${vals.filter((r) => !r.match).length} -> ${OUT}`);
})().catch((e) => { console.error(e); process.exit(1); });
