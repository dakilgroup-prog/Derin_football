// High-resolution face textures for the 3D heads, from free-licence Wikimedia Commons photos.
//
//   node scripts/facelm/build_faces.cjs scan ws_001 ws_126 ... | --all   [--max 16] [--top 4] [--big 2] [--pace ms] [--resume] [--worst-first]
//   node scripts/facelm/build_faces.cjs sheet <out.jpg> ws_001 ws_002 ...   (review sheet: current head + candidates)
//   node scripts/facelm/build_faces.cjs apply ws_001 2                      (install candidate 2; 0 = keep current)
//   node scripts/facelm/build_faces.cjs apply --auto ws_001 ... | --all     (install picks.json choice, else candidate 1)
//   node scripts/facelm/build_faces.cjs template [--from-cache]              (mean frontal landmarks -> landmarks68.json)
//
// scan: every candidate (Wikipedia lead images, the player's Commons category, file search; see commons.cjs) is scored
// on how frontal the face is (nose vs eyes and jaw symmetry), its resolution (eye distance in source pixels; a larger
// Commons thumbnail or the original is fetched when the face is small), sharpness and crowding. The best ones are
// written to <cache>/faces/<id>/ as fc_<n>.jpg (384x512 face crop, eye distance 136 px), pt_<n>.jpg (256px menu
// portrait, framed like the old heads) and meta.json (scores, 68 landmarks, source, licence). Nothing in the project
// changes until apply.
// apply: writes public/assets/faces/<id>.jpg + its 68 landmarks (faces/landmarks68.json), the menu portrait
// public/assets/heads/<id>.jpg + its eye/mouth entry (heads/landmarks.json), and the CREDITS.md row.
// scripts/facelm/face_picks.json ({ "ws_001": 2, "ws_057": 0 }) records choices made by eye on the review sheets;
// the numbers refer to the candidates of that scan (meta.json in the cache).
const fs = require('fs');
const os = require('os');
const path = require('path');
const jpeg = require('jpeg-js');
const { ROOT, HEADS, init, decodeImage, detectFaces, cropHead, levelFace, landmarksEntry, readLandmarks, writeLandmarks } = require('./lib.cjs');
const { configure, playerTitles, candidateFiles, download, credit } = require('./commons.cjs');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const CACHE = configure({ cache: opt('--cache', path.join(os.tmpdir(), 'fpo-heads-cache')), max: Number(opt('--max', 16)), pace: Number(opt('--pace', 2500)) });
const RESUME = args.includes('--resume');
const TOP = Number(opt('--top', 4));
const BIG = Number(opt('--big', 2)); // candidates that get a larger download when their face is small
const WORST_FIRST = args.includes('--worst-first');
const FACES = path.join(ROOT, 'public', 'assets', 'faces');
const LM68 = path.join(FACES, 'landmarks68.json');
const PICKS = path.join(__dirname, 'face_picks.json'); // choices made by eye on the review sheets (0 = keep current)
// Face crop: eyes level, eye distance 136 px (the 3D face island has ~132 texels per eye distance), room from the
// hairline to under the chin and from ear to ear.
const FACE = { w: 384, h: 512, eyeDist: 136, eyeMidX: 192, eyeMidY: 240 };
const THUMB_STEPS = [1920, 3840]; // standard Commons thumbnail widths (other widths are rendered on demand and rate-limited)

const allIds = () => Object.keys(playerTitles()).sort();
const idsFrom = (list) => (list.includes('--all') ? allIds() : list.filter((a) => /^ws_\d{3}$/.test(a)));
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

/** How frontal a face is from its 68 landmarks: nose offset from the eye centre, jaw-to-nose balance. */
function pose(pts) {
  const avg = (a, b) => { let x = 0, y = 0; for (let k = a; k <= b; k++) { x += pts[k][0]; y += pts[k][1]; } return [x / (b - a + 1), y / (b - a + 1)]; };
  const le = avg(36, 41), re = avg(42, 47);
  const ed = Math.hypot(re[0] - le[0], re[1] - le[1]);
  const mid = [(le[0] + re[0]) / 2, (le[1] + re[1]) / 2];
  const ux = (re[0] - le[0]) / ed, uy = (re[1] - le[1]) / ed; // along the eye line
  const along = (p) => (p[0] - mid[0]) * ux + (p[1] - mid[1]) * uy;
  const nose = pts[30];
  const yaw = along(nose) / ed;
  const dl = Math.abs(along(pts[1]) - along(nose)), dr = Math.abs(along(pts[15]) - along(nose));
  const jaw = (dl - dr) / (dl + dr + 1e-6); // 0 = both cheeks equally wide
  return { yaw, jaw, ed };
}

/** Open mouth (inner lip gap / eye distance, ~0 closed): an open mouth or a grin painted on closed 3D lips looks wrong. */
function mouthGap(pts) {
  const y = (ks) => ks.reduce((a, k) => a + pts[k][1], 0) / ks.length;
  return Math.max(0, (y([65, 66, 67]) - y([61, 62, 63])) / pose(pts).ed);
}
const mouthPenalty = (pts) => Math.max(0, mouthGap(pts) - 0.04) * 10;
/** Eye openness (eye aspect ratio, both eyes averaged; ~0.3 open, <0.2 squinting): painted half-shut lids look asleep. */
function eyeOpen(pts) {
  const d = (a, b) => Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
  const ear = (o) => (d(o + 1, o + 5) + d(o + 2, o + 4)) / (2 * d(o, o + 3));
  return (ear(36) + ear(42)) / 2;
}
const eyePenalty = (pts) => Math.max(0, 0.22 - eyeOpen(pts)) * 15;

/** Variance of the Laplacian over the central face of a FACE crop (grey, 0..255): low = blurry / upscaled. */
function sharpness(rgb) {
  const { w } = FACE;
  const g = (x, y) => { const i = (y * w + x) * 3; return 0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2]; };
  let s = 0, s2 = 0, n = 0;
  for (let y = FACE.eyeMidY - 90; y < FACE.eyeMidY + 200; y += 1) {
    for (let x = FACE.eyeMidX - 110; x < FACE.eyeMidX + 110; x += 1) {
      const l = 4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1);
      s += l; s2 += l * l; n++;
    }
  }
  return s2 / n - (s / n) ** 2;
}

function encode(rgb, w, h, q = 90) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0, j = 0; j < rgba.length; i += 3) { rgba[j++] = rgb[i]; rgba[j++] = rgb[i + 1]; rgba[j++] = rgb[i + 2]; rgba[j++] = 255; }
  return jpeg.encode({ data: rgba, width: w, height: h }, q).data;
}

/** FACE-framed crop of a levelled face: { rgb, outside } (outside = share of the face core missing from the photo). */
function cropFace(tensor, w, h, face) {
  const tf = require('@vladmandic/face-api/dist/face-api.node-wasm.js').tf;
  return tf.tidy(() => {
    let img = tensor.toFloat().expandDims(0);
    const S = face.eyeDist / FACE.eyeDist; // source px per output px
    let k = 1, iw = w, ih = h;
    while (S * k > 2) { img = tf.avgPool(img, 2, 2, 'valid'); k /= 2; iw = Math.floor(iw / 2); ih = Math.floor(ih / 2); }
    const Sk = S * k;
    const x1 = face.eyeMid[0] * k - FACE.eyeMidX * Sk, y1 = face.eyeMid[1] * k - FACE.eyeMidY * Sk;
    const box = [[y1 / ih, x1 / iw, (y1 + FACE.h * Sk) / ih, (x1 + FACE.w * Sk) / iw]];
    const out = tf.image.cropAndResize(img, box, [0], [FACE.h, FACE.w], 'bilinear', 0).clipByValue(0, 255);
    // face core: 1.2 eye distances either side, from 1 above the eyes to 1.9 below
    const cx0 = face.eyeMid[0] * k - 1.2 * face.eyeDist * k, cx1 = face.eyeMid[0] * k + 1.2 * face.eyeDist * k;
    const cy0 = face.eyeMid[1] * k - 1.0 * face.eyeDist * k, cy1 = face.eyeMid[1] * k + 1.9 * face.eyeDist * k;
    const inside = Math.max(0, Math.min(iw, cx1) - Math.max(0, cx0)) * Math.max(0, Math.min(ih, cy1) - Math.max(0, cy0));
    return { rgb: Uint8Array.from(out.dataSync(), (v) => Math.round(v)), outside: 1 - inside / ((cx1 - cx0) * (cy1 - cy0)) };
  });
}

/** Quick look at a 1280px thumbnail: largest face, pose, eye distance. */
async function quick(buf) {
  let img;
  try { img = decodeImage(buf); } catch { return null; }
  try {
    if (img.w * img.h > 16e6) return null;
    const faces = await detectFaces(img.tensor, 0.5);
    if (!faces.length) return null;
    const f = faces[0];
    const crowd = faces.length > 1 && faces[1].eyeDist > 0.6 * f.eyeDist;
    const p = pose(f.pts);
    return { det: f.score, ed: f.eyeDist, w: img.w, h: img.h, cx: f.eyeMid[0] / img.w, cy: f.eyeMid[1] / img.h, yaw: p.yaw, jaw: p.jaw, crowd };
  } finally { img.tensor.dispose(); }
}

/** Full evaluation: level, crop face + portrait, landmarks on the crop, score. */
/**
 * Decodes only the part of a large photo around the face (hint: eye centre as 0..1 fractions and eye distance as a
 * fraction of the width, from the 1280px look): tfjs-wasm cannot handle images over ~16 MP.
 */
function decodeRegion(buf, hint) {
  const raw = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 2048 });
  const { width: W, height: H, data } = raw;
  const ed = hint.edFrac * W, half = Math.round(ed * 5);
  const x0 = Math.max(0, Math.round(hint.cx * W) - half), y0 = Math.max(0, Math.round(hint.cy * H) - half);
  const w = Math.min(W, x0 + 2 * half) - x0, h = Math.min(H, y0 + 2 * half) - y0;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0, si = ((y0 + y) * W + x0) * 4, di = y * w * 3; x < w; x++, si += 4) {
      rgb[di++] = data[si]; rgb[di++] = data[si + 1]; rgb[di++] = data[si + 2];
    }
  }
  const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
  return { w, h, tensor: faceapi.tf.tensor3d(rgb, [h, w, 3], 'int32') };
}

async function full(buf, hint) {
  let img;
  try {
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    // larger downloads: only the face region is turned into a tensor
    img = hint && isJpeg ? decodeRegion(buf, hint) : decodeImage(buf);
  } catch { return { error: 'decode' }; }
  const owned = [img.tensor];
  if (img.w * img.h > 16e6) { img.tensor.dispose(); return { error: 'too large' }; }
  try {
    const faces = await detectFaces(img.tensor, 0.5);
    if (!faces.length) return { error: 'no face' };
    const crowd = faces.length > 1 && faces[1].eyeDist > 0.6 * faces[0].eyeDist;
    const lv = await levelFace(img.tensor, img.w, img.h, faces[0]);
    if (lv.tensor !== img.tensor) owned.push(lv.tensor);
    const face = lv.face;
    const fc = cropFace(lv.tensor, img.w, img.h, face);
    const portrait = cropHead(lv.tensor, img.w, img.h, face);
    const fcJpeg = encode(fc.rgb, FACE.w, FACE.h);
    // 68 landmarks measured again on the crop itself (what the game will warp)
    const dc = decodeImage(fcJpeg);
    let pts;
    try {
      const cf = (await detectFaces(dc.tensor, 0.3)).filter((f) => Math.hypot(f.eyeMid[0] - FACE.eyeMidX, f.eyeMid[1] - FACE.eyeMidY) < 40);
      pts = cf[0]?.pts;
    } finally { dc.tensor.dispose(); }
    const S = face.eyeDist / FACE.eyeDist;
    const ptsFrom = pts ? 'crop' : 'source';
    if (!pts) pts = face.pts.map(([x, y]) => [(x - face.eyeMid[0]) / S + FACE.eyeMidX, (y - face.eyeMid[1]) / S + FACE.eyeMidY]);
    const p = pose(pts);
    const sharp = sharpness(fc.rgb);
    const score = face.score * 2 - Math.abs(p.yaw) * 5 - Math.abs(p.jaw) * 3 - Math.abs(face.roll) / 15 - fc.outside * 6 -
      Math.min(2.5, Math.max(0, FACE.eyeDist / face.eyeDist - 1) * 1.5) - Math.max(0, 1 - sharp / 60) * 1.5 -
      (crowd ? 3 : 0) - (ptsFrom === 'crop' ? 0 : 1) - mouthPenalty(pts) - eyePenalty(pts);
    return {
      score: r3(score), det: r3(face.score), yaw: r3(p.yaw), jaw: r3(p.jaw), mouth: r3(mouthGap(pts)), eyes: r3(eyeOpen(pts)), roll: r1(face.roll), rotated: lv.rotated,
      srcEyeDist: r1(face.eyeDist), sharp: r1(sharp), outside: r3(fc.outside), crowd, ptsFrom,
      pts: pts.map(([x, y]) => [r1(x), r1(y)]), fcJpeg, ptJpeg: portrait.jpeg, ptLandmarks: portrait.geoLandmarks,
    };
  } finally { owned.forEach((t) => t.dispose()); }
}

/** Commons thumbnail (or original) wide enough that the face has ~150 px between the eyes. */
function biggerUrl(f, ed1280, w1280) {
  const need = (w1280 * 150) / ed1280;
  if (need <= w1280 * 1.05 || f.origWidth <= w1280 * 1.05) return null;
  const step = THUMB_STEPS.find((s) => s >= need) ?? THUMB_STEPS[THUMB_STEPS.length - 1];
  if (f.origWidth <= step || !/\/\d+px-/.test(f.url)) return { url: f.origUrl, tag: 'orig' };
  return { url: f.url.replace(/\/\d+px-/, `/${step}px-`), tag: `w${step}` };
}

async function scan(ids) {
  const players = playerTitles();
  await init();
  if (WORST_FIRST) { // players whose current head photo is smallest / most turned go first
    const q = {};
    for (const id of ids) {
      const f = path.join(HEADS, `${id}.jpg`);
      const c = fs.existsSync(f) ? await quick(fs.readFileSync(f)) : null;
      q[id] = c ? c.ed * (1 - Math.min(0.9, Math.abs(c.yaw) * 2)) : -1;
    }
    ids = ids.slice().sort((a, b) => q[a] - q[b]);
  }
  for (const id of ids) {
    const { name, wiki } = players[id];
    const dir = path.join(CACHE, id);
    const out = path.join(CACHE, 'faces', id);
    if (RESUME && fs.existsSync(path.join(out, 'meta.json'))) continue;
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(out, { recursive: true });
    // few API calls per player: Wikimedia blocks anonymous tools for 10 minutes after ~50 requests
    const files = await candidateFiles(name, wiki, { langs: ['en'], maxSubcats: 3, searches: 1 });
    const pre = [];
    for (const f of files) {
      if (f.origWidth && f.origWidth < 500) continue; // too small to beat the current photo
      const buf = await download(dir, f.url, f.title, 'w1280');
      const q = buf && (await quick(buf));
      if (!q) continue;
      const prelim = q.det * 2 - Math.abs(q.yaw) * 5 - Math.abs(q.jaw) * 3 - (q.crowd ? 3 : 0) - Math.max(0, 40 / q.ed - 1);
      pre.push({ f, q, prelim, buf });
    }
    pre.sort((a, b) => b.prelim - a.prelim);
    const scored = [];
    for (const [rank, { f, q, buf }] of pre.slice(0, TOP + 1).entries()) {
      let e = null, used = 'w1280';
      const big = rank < BIG ? biggerUrl(f, q.ed, q.w) : null;
      if (big) {
        const bbuf = await download(dir, big.url, f.title, big.tag);
        if (bbuf) { e = await full(bbuf, { cx: q.cx, cy: q.cy, edFrac: q.ed / q.w }); used = big.tag; if (e.error) e = null; }
      }
      if (!e) { e = await full(buf); used = 'w1280'; }
      if (e.error) { console.log(`  ${e.error}: ${f.title}`); continue; }
      scored.push({ ...f, ...e, used });
    }
    scored.sort((a, b) => b.score - a.score);
    for (const fn of fs.readdirSync(out)) if (/^(fc|pt)_\d+\.jpg$/.test(fn)) fs.unlinkSync(path.join(out, fn));
    const cur = fs.existsSync(path.join(HEADS, `${id}.jpg`)) ? await quick(fs.readFileSync(path.join(HEADS, `${id}.jpg`))) : null;
    const top = scored.slice(0, TOP).map((c, i) => {
      fs.writeFileSync(path.join(out, `fc_${i + 1}.jpg`), c.fcJpeg);
      fs.writeFileSync(path.join(out, `pt_${i + 1}.jpg`), c.ptJpeg);
      const { fcJpeg, ptJpeg, ...meta } = c;
      return meta;
    });
    fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify({ id, name, current: cur && { ed: r1(cur.ed), yaw: r3(cur.yaw), jaw: r3(cur.jaw) }, candidates: top }, null, 1));
    console.log(`${id} ${name}: ${files.length} files, ${pre.length} faces; now ed ${cur ? r1(cur.ed) : '-'} yaw ${cur ? r3(cur.yaw) : '-'}`);
    top.forEach((c, i) => console.log(`  ${i + 1}. score ${c.score} yaw ${c.yaw} jaw ${c.jaw} mouth ${c.mouth} eyes ${c.eyes} ed ${c.srcEyeDist} sharp ${c.sharp} out ${c.outside}${c.crowd ? ' CROWD' : ''} [${c.used}] ${c.title}`));
  }
}

// ---- review sheet: one row per player: current 256 head | candidate face crops (scaled to 192x256) ----
function readJpeg(file) { return jpeg.decode(fs.readFileSync(file), { useTArray: true }); }
function blit(dst, dw, src, x0, y0, tw, th) {
  for (let y = 0; y < th; y++) {
    const sy = Math.min(src.height - 1, Math.floor((y * src.height) / th));
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x * src.width) / tw));
      const si = (sy * src.width + sx) * 4, di = ((y0 + y) * dw + x0 + x) * 4;
      dst[di] = src.data[si]; dst[di + 1] = src.data[si + 1]; dst[di + 2] = src.data[si + 2]; dst[di + 3] = 255;
    }
  }
}
function sheet(outFile, ids) {
  const RH = 256, W = 256 + TOP * 192;
  const buf = Buffer.alloc(W * RH * ids.length * 4, 40);
  ids.forEach((id, row) => {
    const head = path.join(HEADS, `${id}.jpg`);
    if (fs.existsSync(head)) blit(buf, W, readJpeg(head), 0, row * RH, 256, 256);
    for (let n = 1; n <= TOP; n++) {
      const fc = path.join(CACHE, 'faces', id, `fc_${n}.jpg`);
      if (fs.existsSync(fc)) blit(buf, W, readJpeg(fc), 256 + (n - 1) * 192, row * RH, 192, 256);
    }
  });
  fs.writeFileSync(outFile, jpeg.encode({ data: buf, width: W, height: RH * ids.length }, 85).data);
  console.log(`${outFile}: rows ${ids.join(' ')}`);
}

// ---- apply ----
/** 1-based best candidate (scores of older scans did not include the open-mouth penalty yet). */
function bestCandidate(id) {
  const f = path.join(CACHE, 'faces', id, 'meta.json');
  if (!fs.existsSync(f)) return 1;
  const cs = JSON.parse(fs.readFileSync(f, 'utf8')).candidates;
  const rank = (c) => c.score - (c.mouth === undefined ? mouthPenalty(c.pts) : 0) - (c.eyes === undefined ? eyePenalty(c.pts) : 0);
  let best = 0;
  cs.forEach((c, i) => { if (rank(c) > rank(cs[best])) best = i; });
  return best + 1;
}
const readJson = (f, def) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : def);
function writeLm68(obj) {
  const sorted = {};
  for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
  fs.writeFileSync(LM68, JSON.stringify(sorted));
}
async function apply(id, n) {
  const metaFile = path.join(CACHE, 'faces', id, 'meta.json');
  if (!fs.existsSync(metaFile)) { console.log(`${id}: not scanned`); return; }
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (n === 0) { console.log(`${id}: keep current`); return; }
  const c = meta.candidates[n - 1];
  if (!c) { console.log(`${id}: no candidate ${n}`); return; }
  fs.mkdirSync(FACES, { recursive: true });
  fs.copyFileSync(path.join(CACHE, 'faces', id, `fc_${n}.jpg`), path.join(FACES, `${id}.jpg`));
  fs.copyFileSync(path.join(CACHE, 'faces', id, `pt_${n}.jpg`), path.join(HEADS, `${id}.jpg`));
  const lm68 = readJson(LM68, {});
  lm68._frame = [FACE.w, FACE.h];
  lm68[id] = c.pts.flat();
  writeLm68(lm68);
  const lm = readLandmarks();
  lm[id] = (await landmarksEntry(fs.readFileSync(path.join(HEADS, `${id}.jpg`)))) || c.ptLandmarks;
  writeLandmarks(lm);
  credit(id, meta.name, c);
  console.log(`${id} <- ${c.title} (yaw ${c.yaw}, eye dist ${c.srcEyeDist}px, ${c.license})`);
}

/**
 * The jaw line of a frontal photo is the face's silhouette, so the template's jaw points (0-16) are moved onto the
 * mesh's silhouette: the outermost point of their row that still faces the camera (face_projection.bin, facing > 0.3).
 * The chin (8) goes to the lowest point of the centre line facing it by more than 0.45.
 */
function fitJawToMesh(t) {
  const buf = fs.readFileSync(path.join(ROOT, 'public', 'assets', 'models', 'face_projection.bin'));
  const [, , w, h] = new Int32Array(buf.buffer, buf.byteOffset, 4);
  const d = new Int16Array(buf.buffer, buf.byteOffset + 16, w * h * 3);
  const texels = [];
  for (let i = 0; i < w * h; i++) if (d[i * 3 + 2] !== -32768) texels.push([d[i * 3] / 1000, d[i * 3 + 1] / 1000, d[i * 3 + 2] / 1000]);
  let chin = t[17];
  for (const [ex, ey, f] of texels) if (Math.abs(ex) < 0.05 && f > 0.45) chin = Math.max(chin, ey);
  const old8 = t[17];
  t[16] = 0; t[17] = r3(chin);
  for (let k = 0; k <= 16; k++) {
    if (k === 8) continue;
    // lower jaw points follow the longer chin in proportion to how far down they are
    const y = t[2 * k + 1] + Math.max(0, (t[2 * k + 1] - 0.6) / (old8 - 0.6)) * (chin - old8);
    const side = Math.sign(t[2 * k]);
    let edge = 0;
    for (const [ex, ey, f] of texels) if (Math.abs(ey - y) < 0.03 && Math.sign(ex) === side && f > 0.3) edge = Math.max(edge, Math.abs(ex));
    if (edge > 0) { t[2 * k] = r3(side * edge); t[2 * k + 1] = r3(y); }
  }
}

/** Mean landmarks of the most frontal faces in the eye/mouth frame the game's projection uses (eyes +-0.5, mouth y 1.1). */
function template(fromCache) {
  const lm68 = readJson(LM68, {});
  const MOUTH_EY = 1.1;
  const sum = new Array(136).fill(0);
  const sumSim = new Array(136).fill(0); // eyes-only (similarity) frame, as the face shaping measures photos
  let n = 0;
  // installed faces, or (--from-cache) every scanned candidate
  const sets = fromCache
    ? fs.readdirSync(path.join(CACHE, 'faces')).flatMap((id) => {
        const f = path.join(CACHE, 'faces', id, 'meta.json');
        return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).candidates.map((c, i) => [`${id}#${i}`, c.pts.flat()]) : [];
      })
    : Object.entries(lm68);
  for (const [id, flat] of sets) {
    if (id.startsWith('_')) continue;
    const pts = []; for (let i = 0; i < 68; i++) pts.push([flat[2 * i], flat[2 * i + 1]]);
    const p = pose(pts);
    if (Math.abs(p.yaw) > 0.06 || Math.abs(p.jaw) > 0.12) continue;
    const avg = (a, b) => { let x = 0, y = 0; for (let k = a; k <= b; k++) { x += pts[k][0]; y += pts[k][1]; } return [x / (b - a + 1), y / (b - a + 1)]; };
    const le = avg(36, 41), re = avg(42, 47), mo = avg(60, 67);
    const mid = [(le[0] + re[0]) / 2, (le[1] + re[1]) / 2];
    // photo = mid + ex*u + ey*v  ->  solve the 2x2 system for (ex, ey)
    const u = [re[0] - le[0], re[1] - le[1]], v = [(mo[0] - mid[0]) / MOUTH_EY, (mo[1] - mid[1]) / MOUTH_EY];
    const det = u[0] * v[1] - u[1] * v[0];
    pts.forEach(([x, y], k) => {
      const dx = x - mid[0], dy = y - mid[1];
      sum[2 * k] += (dx * v[1] - dy * v[0]) / det;
      sum[2 * k + 1] += (u[0] * dy - u[1] * dx) / det;
      const s2 = u[0] * u[0] + u[1] * u[1];
      sumSim[2 * k] += (dx * u[0] + dy * u[1]) / s2;
      sumSim[2 * k + 1] += (-dx * u[1] + dy * u[0]) / s2;
    });
    n++;
  }
  if (n < 5) { console.log(`only ${n} frontal faces; template not written`); return; }
  // symmetric: average each point with its mirror partner
  const MIRROR = [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 27, 28, 29, 30,
    35, 34, 33, 32, 31, 45, 44, 43, 42, 47, 46, 39, 38, 37, 36, 41, 40, 54, 53, 52, 51, 50, 49, 48, 59, 58, 57, 56, 55, 64, 63, 62, 61, 60, 67, 66, 65];
  const sym = (S) => {
    const t = [];
    for (let k = 0; k < 68; k++) {
      const m = MIRROR[k];
      t.push(r3(((S[2 * k] - S[2 * m]) / 2) / n), r3(((S[2 * k + 1] + S[2 * m + 1]) / 2) / n));
    }
    return t;
  };
  const t = sym(sum);
  lm68._mean = sym(sumSim); // average face shape: per-player face shaping bends the mesh by (photo - mean)
  fitJawToMesh(t);
  lm68._template = t;
  writeLm68(lm68);
  console.log(`template from ${n} frontal faces written to landmarks68.json`);
}

(async () => {
  const cmd = args.shift();
  if (cmd === 'scan') return scan(idsFrom(args));
  if (cmd === 'sheet') return sheet(args[0], idsFrom(args.slice(1)));
  if (cmd === 'template') return template(args.includes('--from-cache'));
  if (cmd === 'apply') {
    if (args[0] === '--auto') {
      const picks = readJson(PICKS, {});
      for (const id of idsFrom(args.slice(1))) await apply(id, picks[id] ?? bestCandidate(id));
      return;
    }
    return apply(args[0], Number(args[1]));
  }
  console.log('usage: build_faces.cjs scan|sheet|apply|template ...');
  process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
