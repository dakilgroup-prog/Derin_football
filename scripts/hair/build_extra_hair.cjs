#!/usr/bin/env node
/**
 * Fits extra MakeHuman hair proxies (.mhclo + .obj + diffuse png) onto the athlete body and writes
 * public/assets/models/hair_extra.glb, in the same space as soccer_athlete.glb (glTF Y-up, metres, bind pose).
 *
 * It repeats what scripts/build_photoreal_athlete.py does for the built-in hairs (base.obj + the same ethnic /
 * muscle target mix, height normalised to 1.80 m, mhclo triangle fitting), so the new hairs sit on the head
 * exactly like Hair_long etc. `--check` fits the system long01 hair and compares it with Hair_long in the GLB.
 *
 *   node scripts/hair/build_extra_hair.cjs            # build hair_extra.glb
 *   node scripts/hair/build_extra_hair.cjs --check    # verify the fitting against Hair_long
 *
 * Inputs (not in git): assets_staging/makehuman/{base.obj,targets/} (MakeHuman system assets, CC0) and the
 * downloaded hair assets under assets_staging/hair_dl/ (see HAIRS below for sources and licences).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
// pngjs comes from the facelm tool folder (`cd scripts/facelm && npm ci`), so no extra install is needed
const { PNG } = require(path.join(__dirname, '..', 'facelm', 'node_modules', 'pngjs'));

const ROOT = path.resolve(__dirname, '..', '..');
const MH = path.join(ROOT, 'assets_staging', 'makehuman');
const DL = path.join(ROOT, 'assets_staging', 'hair_dl');
const OUT = path.join(ROOT, 'public', 'assets', 'models', 'hair_extra.glb');

/** name in game | folder | mhclo | obj | diffuse | max texture size. Sources: MakeHuman community asset index. */
const HAIRS = [
  // "Brown hair with bun and red velvet tie", RehmanPolanski, CC0 (index nid 2477)
  { name: 'Hair_bun', dir: 'n2477', mhclo: 'hair_bun_brown.mhclo', obj: 'hair_bun_brown.obj', diffuse: 'Hair_bun_brown.png', tex: 512 },
  // "Afro Ponytail - Slick Down", WojackOWL, CC-BY (index nid 3642)
  { name: 'Hair_ponytail', dir: 'n3642', mhclo: 'Afro_Ponytail_-_Slick_Down.mhclo', obj: 'Afro_Ponytail_-_Slick_Down.obj', diffuse: 'AfroHairB.png', tex: 512 },
];

// ---- MakeHuman base body (same mix as build_photoreal_athlete.py) ----------------------------------------

function parseObj(text, onlyGroup) {
  const verts = [], uvs = [], faces = [];
  let group = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      verts.push([+p[1], +p[2], +p[3]]);
    } else if (line.startsWith('vt ')) {
      const p = line.split(/\s+/);
      uvs.push([+p[1], +p[2]]);
    } else if (line.startsWith('g ')) {
      group = line.split(/\s+/)[1] || null;
    } else if (line.startsWith('f ')) {
      const parts = line.trim().split(/\s+/).slice(1);
      const v = [], t = [];
      for (const s of parts) {
        const sp = s.split('/');
        v.push(parseInt(sp[0], 10) - 1);
        t.push(sp[1] ? parseInt(sp[1], 10) - 1 : 0);
      }
      if (!onlyGroup || group === onlyGroup) faces.push({ v, t });
    }
  }
  return { verts, uvs, faces };
}

function applyTarget(verts, file, weight) {
  let p = path.join(MH, 'targets', file);
  let text;
  if (fs.existsSync(p)) text = fs.readFileSync(p, 'utf8');
  else if (fs.existsSync(p + '.gz')) text = zlib.gunzipSync(fs.readFileSync(p + '.gz')).toString('utf8');
  else throw new Error('missing target ' + file);
  for (const line of text.split(/\r?\n/)) {
    if (!line || line[0] === '#') continue;
    const q = line.trim().split(/\s+/);
    if (q.length < 4) continue;
    const i = +q[0];
    if (i < verts.length) {
      verts[i][0] += +q[1] * weight;
      verts[i][1] += +q[2] * weight;
      verts[i][2] += +q[3] * weight;
    }
  }
}

function loadBase() {
  const { verts, faces } = parseObj(fs.readFileSync(path.join(MH, 'base.obj'), 'utf8'), 'body');
  applyTarget(verts, 'caucasian-male-young.target', 0.62);
  applyTarget(verts, 'african-male-young.target', 0.2);
  applyTarget(verts, 'asian-male-young.target', 0.18);
  applyTarget(verts, 'universal-male-young-maxmuscle-averageweight.target', 0.58);
  const used = new Set();
  for (const f of faces) for (const v of f.v) used.add(v);
  let minY = Infinity, maxY = -Infinity;
  for (const i of used) { minY = Math.min(minY, verts[i][1]); maxY = Math.max(maxY, verts[i][1]); }
  minY -= 0.12; // 1.2 cm sole clearance, as in the Blender build
  const heightScale = 1.8 / ((maxY - minY) * 0.1);
  return { verts, minY, heightScale };
}

/** MakeHuman decimetres (Y up, Z front) -> glTF metres (Y up, Z front), feet at y = 0. */
const toGltf = (base, [x, y, z]) => [x * 0.1 * base.heightScale, (y - base.minY) * 0.1 * base.heightScale, z * 0.1 * base.heightScale];

function fitMhclo(base, mhcloText) {
  const bv = base.verts;
  const scales = [1, 1, 1];
  const out = [];
  let inVerts = false;
  for (const raw of mhcloText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    if (p[0] === 'x_scale') scales[0] = Math.abs(bv[+p[1]][0] - bv[+p[2]][0]) / +p[3];
    else if (p[0] === 'y_scale') scales[1] = Math.abs(bv[+p[1]][1] - bv[+p[2]][1]) / +p[3];
    else if (p[0] === 'z_scale') scales[2] = Math.abs(bv[+p[1]][2] - bv[+p[2]][2]) / +p[3];
    else if (p[0] === 'verts') inVerts = true;
    else if (inVerts) {
      // as in the Blender build: only delete_verts ends the block, other keywords (material ...) are skipped
      if (!/^\d+$/.test(p[0])) { if (p[0] === 'delete_verts') inVerts = false; continue; }
      if (p.length === 1) out.push(bv[+p[0]].slice());
      else if (p.length >= 9) {
        const [v1, v2, v3] = [+p[0], +p[1], +p[2]];
        const [w1, w2, w3] = [+p[3], +p[4], +p[5]];
        const o = [+p[6], +p[7], +p[8]];
        out.push([0, 1, 2].map((k) => w1 * bv[v1][k] + w2 * bv[v2][k] + w3 * bv[v3][k] + o[k] * scales[k]));
      }
    }
  }
  return out.map((v) => toGltf(base, v));
}

/** Unique (vertex, uv) pairs -> indexed triangle mesh; OBJ v runs bottom-up, glTF top-down. */
function buildMesh(fitted, obj) {
  const key = new Map(), pos = [], uv = [], idx = [];
  const corner = (vi, ti) => {
    const k = vi * 1e6 + ti;
    let i = key.get(k);
    if (i === undefined) {
      i = pos.length / 3;
      key.set(k, i);
      pos.push(...fitted[vi]);
      const t = obj.uvs[ti] || [0, 0];
      uv.push(t[0], 1 - t[1]);
    }
    return i;
  };
  for (const f of obj.faces) {
    const c = f.v.map((vi, n) => corner(vi, f.t[n]));
    for (let n = 1; n + 1 < c.length; n++) idx.push(c[0], c[n], c[n + 1]);
  }
  return { pos: new Float32Array(pos), uv: new Float32Array(uv), idx: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) };
}

function downscalePng(file, maxSize) {
  let png = PNG.sync.read(fs.readFileSync(file));
  while (png.width > maxSize) {
    const w = png.width >> 1, h = png.height >> 1;
    const o = new PNG({ width: w, height: h });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          let s = 0;
          for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += png.data[(((2 * y + dy) * png.width) + 2 * x + dx) * 4 + c];
          o.data[(y * w + x) * 4 + c] = Math.round(s / 4);
        }
      }
    }
    png = o;
  }
  return PNG.sync.write(png);
}

// ---- GLB writer -------------------------------------------------------------------------------------------

function writeGlb(items, file) {
  const chunks = [];
  let offset = 0;
  const json = {
    asset: { version: '2.0', generator: 'FPO scripts/hair/build_extra_hair.cjs' },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors: [], bufferViews: [], buffers: [],
  };
  const view = (buf, target) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    chunks.push(buf);
    offset += buf.length;
    return json.bufferViews.length - 1;
  };
  for (const it of items) {
    const { pos, uv, idx } = it.mesh;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[i + k]); max[k] = Math.max(max[k], pos[i + k]); }
    const aPos = json.accessors.push({ bufferView: view(Buffer.from(pos.buffer), 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }) - 1;
    const aUv = json.accessors.push({ bufferView: view(Buffer.from(uv.buffer), 34962), componentType: 5126, count: uv.length / 2, type: 'VEC2' }) - 1;
    const aIdx = json.accessors.push({ bufferView: view(Buffer.from(idx.buffer), 34963), componentType: idx instanceof Uint32Array ? 5125 : 5123, count: idx.length, type: 'SCALAR' }) - 1;
    const img = json.images.push({ bufferView: view(it.png), mimeType: 'image/png' }) - 1;
    const tex = json.textures.push({ source: img, sampler: 0 }) - 1;
    const mat = json.materials.push({
      name: `Mat_${it.name}`,
      pbrMetallicRoughness: { baseColorTexture: { index: tex }, metallicFactor: 0, roughnessFactor: 0.68 },
      alphaMode: 'MASK', alphaCutoff: 0.3, doubleSided: true,
    }) - 1;
    const mesh = json.meshes.push({ name: `${it.name}Data`, primitives: [{ attributes: { POSITION: aPos, TEXCOORD_0: aUv }, indices: aIdx, material: mat }] }) - 1;
    json.scenes[0].nodes.push(json.nodes.push({ name: it.name, mesh }) - 1);
  }
  const bin = Buffer.concat(chunks);
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  json.buffers.push({ byteLength: binPadded.length });
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
  const ch = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  fs.writeFileSync(file, Buffer.concat([header, ch(0x4e4f534a, jsonBuf), ch(0x004e4942, binPadded)]));
}

// ---- main -------------------------------------------------------------------------------------------------

function glbAccessorBounds(glbFile, meshName) {
  const b = fs.readFileSync(glbFile);
  const j = JSON.parse(b.slice(20, 20 + b.readUInt32LE(12)).toString());
  const m = j.meshes.find((x) => x.name === meshName);
  const a = j.accessors[m.primitives[0].attributes.POSITION];
  return { min: a.min, max: a.max, count: a.count };
}

const base = loadBase();
if (process.argv.includes('--check')) {
  const d = path.join(DL, 'sys_long01');
  const fitted = fitMhclo(base, fs.readFileSync(path.join(d, 'long01.mhclo'), 'utf8'));
  const min = [0, 1, 2].map((k) => Math.min(...fitted.map((v) => v[k])));
  const max = [0, 1, 2].map((k) => Math.max(...fitted.map((v) => v[k])));
  const ref = glbAccessorBounds(path.join(ROOT, 'public', 'assets', 'models', 'soccer_athlete.glb'), 'Hair_longData');
  const f = (a) => a.map((v) => v.toFixed(4)).join(', ');
  console.log('fitted   min', f(min), ' max', f(max), ' verts', fitted.length);
  console.log('Hair_long min', f(ref.min), ' max', f(ref.max), ' verts', ref.count);
  const err = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(min[k] - ref.min[k]), Math.abs(max[k] - ref.max[k]))));
  console.log(err < 0.002 ? `OK (max bound error ${(err * 1000).toFixed(2)} mm)` : `MISMATCH (${(err * 1000).toFixed(1)} mm)`);
  process.exit(err < 0.002 ? 0 : 1);
}

const items = [];
for (const h of HAIRS) {
  const d = path.join(DL, h.dir);
  const obj = parseObj(fs.readFileSync(path.join(d, h.obj), 'utf8'));
  const fitted = fitMhclo(base, fs.readFileSync(path.join(d, h.mhclo), 'utf8'));
  if (fitted.length !== obj.verts.length) throw new Error(`${h.name}: mhclo has ${fitted.length} verts, obj ${obj.verts.length}`);
  const mesh = buildMesh(fitted, obj);
  const png = downscalePng(path.join(d, h.diffuse), h.tex);
  console.log(`${h.name}: ${mesh.idx.length / 3} triangles, ${mesh.pos.length / 3} vertices, texture ${(png.length / 1024).toFixed(0)} KB`);
  items.push({ name: h.name, mesh, png });
}
writeGlb(items, OUT);
console.log('wrote', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0), 'KB');
