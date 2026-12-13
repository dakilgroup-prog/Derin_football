#!/usr/bin/env node
/**
 * Bakes facial morph targets (lip-sync visemes + expressions) into public/assets/models/soccer_athlete.glb.
 *
 * Source: MakeHuman's face rig and face pose units (CC0):
 *   - assets_staging/makehuman/rigs/rig.default.json + weights.default.json (163-bone rig with jaw, lips, lids, brows)
 *   - assets_staging/face_dl/face-poseunits.bvh + face-poseunits.json (60 facial pose units, e.g. JawDrop, LipsKiss)
 *     from github.com/makehumancommunity/makehuman, makehuman/data/poseunits/
 * Each morph is a weighted mix of pose units. The face bones are posed and the MakeHuman base mesh is skinned with
 * linear blend skinning; the vertex offsets become glTF morph targets on AthleteBodySkin, AthleteTeeth (jaw) and
 * AthleteEyebrows (brows), with the same names on all three. The body mix (ethnic + muscle targets, 1.80 m) repeats
 * scripts/build_photoreal_athlete.py, so the base mesh lines up with the GLB vertex for vertex.
 *
 * The GLB is edited in place: the skeleton, UVs and other data stay unchanged (no face_projection re-bake needed).
 * Re-running replaces the morphs added by an earlier run (bookkeeping in asset.extras.fpoFaceMorphs).
 *
 *   node scripts/face/build_face_morphs.cjs            # write the morphs into the GLB
 *   node scripts/face/build_face_morphs.cjs --dry      # compute and report only
 *   node scripts/face/build_face_morphs.cjs --units    # every raw pose unit as its own morph (U_<name>), for tuning
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const MH = path.join(ROOT, 'assets_staging', 'makehuman');
const FACE_DL = path.join(ROOT, 'assets_staging', 'face_dl');
const GLB = path.join(ROOT, 'public', 'assets', 'models', 'soccer_athlete.glb');

/**
 * Morphs written into the GLB: name -> { poseUnit: weight }. "Left" in MakeHuman is the character's left.
 * Visemes follow the usual reduced set (sil is the rest pose):
 *   AA (a), E (e), I (i, y), O (o), U (u, w, ö/ü rounded), MBP (m b p), FV (f v), CH (ş ç c j sh), DD (t d n l s z r k g).
 */
const MORPHS = {
  Jaw_Open: { JawDrop: 1 },
  V_AA: { JawDrop: 0.8, UpperLipUp: 0.25, lowerLipDown: 0.2 },
  V_E: { JawDrop: 0.4, MouthLeftPullSide: 0.45, MouthRightPullSide: 0.45, UpperLipUp: 0.15 },
  V_I: { JawDrop: 0.18, MouthLeftPullSide: 0.7, MouthRightPullSide: 0.7, UpperLipUp: 0.1 },
  V_O: { JawDrop: 0.55, LipsKiss: 0.6 },
  V_U: { JawDrop: 0.15, LipsKiss: 1.0 },
  V_MBP: { lowerLipUp: 0.55, UpperLipBackward: 0.3, lowerLipBackward: 0.2 },
  V_FV: { lowerLipBackward: 0.75, lowerLipUp: 0.35, UpperLipUp: 0.35, JawDrop: 0.08 },
  V_CH: { JawDrop: 0.22, UpperLipForward: 0.8, lowerLipForward: 0.8, LipsKiss: 0.2 },
  V_DD: { JawDrop: 0.3, MouthLeftPullSide: 0.2, MouthRightPullSide: 0.2 },
  Blink_L: { LeftUpperLidClosed: 1, LeftLowerLidUp: 0.15 },
  Blink_R: { RightUpperLidClosed: 1, RightLowerLidUp: 0.15 },
  Smile: { MouthLeftPullUp: 1, MouthRightPullUp: 1, MouthLeftPullSide: 0.3, MouthRightPullSide: 0.3, LeftCheekUp: 0.6, RightCheekUp: 0.6 },
  Brow_Up: { LeftOuterBrowUp: 0.8, RightOuterBrowUp: 0.8, LeftInnerBrowUp: 0.8, RightInnerBrowUp: 0.8 },
  Brow_Down: { LeftBrowDown: 1, RightBrowDown: 1 },
  Brow_Inner_Up: { LeftInnerBrowUp: 1, RightInnerBrowUp: 1 },
  Mouth_Frown: { MouthLeftPullDown: 1, MouthRightPullDown: 1 },
  Squint: { LeftLowerLidUp: 0.7, RightLowerLidUp: 0.7, LeftCheekUp: 0.35, RightCheekUp: 0.35 },
};

/** GLB mesh -> how its rest vertices are made (the MakeHuman base body or an .mhclo proxy inside the system zip). */
const TARGET_MESHES = [
  { mesh: 'AthleteBodySkinData', source: 'body' },
  { mesh: 'AthleteTeethData', source: 'teeth/teeth_base/teeth_base.mhclo' },
  { mesh: 'AthleteEyebrowsData', source: 'eyebrows/eyebrow005/eyebrow005.mhclo' },
];

// ---- small math --------------------------------------------------------------------------------------------

const mat3Mul = (a, b) => {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
const mat3Vec = (m, v) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const mat3T = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function rotAxis(axis, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
/** rotation matrix -> rotation vector (axis * angle) */
function matToRotVec(m) {
  const cos = Math.max(-1, Math.min(1, (m[0] + m[4] + m[8] - 1) / 2));
  const ang = Math.acos(cos);
  if (ang < 1e-9) return [0, 0, 0];
  const s = 2 * Math.sin(ang);
  return [(m[7] - m[5]) / s * ang, (m[2] - m[6]) / s * ang, (m[3] - m[1]) / s * ang];
}
function rotVecToMat(v) {
  const ang = Math.hypot(v[0], v[1], v[2]);
  if (ang < 1e-12) return IDENT.slice();
  const [x, y, z] = v.map((c) => c / ang), c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

// ---- MakeHuman base body (same mix as build_photoreal_athlete.py / scripts/hair/build_extra_hair.cjs) -------

function loadBase() {
  const verts = [], groups = {}, bodyFaces = [];
  let g = null;
  for (const line of fs.readFileSync(path.join(MH, 'base.obj'), 'utf8').split(/\r?\n/)) {
    if (line.startsWith('v ')) { const p = line.split(/\s+/); verts.push([+p[1], +p[2], +p[3]]); }
    else if (line.startsWith('g ')) g = line.split(/\s+/)[1] || null;
    else if (line.startsWith('f ')) {
      const v = line.trim().split(/\s+/).slice(1).map((s) => parseInt(s, 10) - 1);
      const set = groups[g] || (groups[g] = new Set());
      for (const i of v) set.add(i);
      if (g === 'body') bodyFaces.push(v);
    }
  }
  const applyTarget = (file, weight) => {
    const p = path.join(MH, 'targets', file);
    const text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : zlib.gunzipSync(fs.readFileSync(p + '.gz')).toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      if (!line || line[0] === '#') continue;
      const q = line.trim().split(/\s+/);
      if (q.length < 4 || +q[0] >= verts.length) continue;
      for (let k = 0; k < 3; k++) verts[+q[0]][k] += +q[k + 1] * weight;
    }
  };
  applyTarget('caucasian-male-young.target', 0.62);
  applyTarget('african-male-young.target', 0.2);
  applyTarget('asian-male-young.target', 0.18);
  applyTarget('universal-male-young-maxmuscle-averageweight.target', 0.58);
  let minY = Infinity, maxY = -Infinity;
  for (const i of groups.body) { minY = Math.min(minY, verts[i][1]); maxY = Math.max(maxY, verts[i][1]); }
  minY -= 0.12;
  const heightScale = 1.8 / ((maxY - minY) * 0.1);
  return { verts, groups, bodyFaces, minY, heightScale };
}
const toGltf = (base, [x, y, z]) => [x * 0.1 * base.heightScale, (y - base.minY) * 0.1 * base.heightScale, z * 0.1 * base.heightScale];

// ---- minimal zip reader (stored / deflate) for the MakeHuman system asset zip --------------------------------

function readZipEntry(zipFile, name) {
  const b = fs.readFileSync(zipFile);
  let eocd = b.length - 22;
  while (eocd >= 0 && b.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('zip: no end record');
  const n = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20);
    const nl = b.readUInt16LE(p + 28), el = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const fname = b.slice(p + 46, p + 46 + nl).toString('utf8');
    if (fname === name || fname.endsWith('/' + name)) {
      const dataStart = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const data = b.slice(dataStart, dataStart + csize);
      return (method === 0 ? data : zlib.inflateRawSync(data)).toString('utf8');
    }
    p += 46 + nl + el + cl;
  }
  throw new Error('zip: missing ' + name);
}

/** .mhclo proxy fit (as in fit_mhclo_accessory): returns positions in MakeHuman space plus the obj faces. */
function fitMhclo(baseVerts, mhcloText, fixedScales) {
  const scales = [1, 1, 1], out = [];
  let inVerts = false;
  for (const raw of mhcloText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    if (p[0] === 'x_scale') scales[0] = Math.abs(baseVerts[+p[1]][0] - baseVerts[+p[2]][0]) / +p[3];
    else if (p[0] === 'y_scale') scales[1] = Math.abs(baseVerts[+p[1]][1] - baseVerts[+p[2]][1]) / +p[3];
    else if (p[0] === 'z_scale') scales[2] = Math.abs(baseVerts[+p[1]][2] - baseVerts[+p[2]][2]) / +p[3];
    else if (p[0] === 'verts') inVerts = true;
    else if (inVerts) {
      if (!/^\d+$/.test(p[0])) { if (p[0] === 'delete_verts') inVerts = false; continue; }
      if (fixedScales) scales.splice(0, 3, ...fixedScales);
      if (p.length === 1) out.push(baseVerts[+p[0]].slice());
      else if (p.length >= 9) {
        const [v1, v2, v3] = [+p[0], +p[1], +p[2]], [w1, w2, w3] = [+p[3], +p[4], +p[5]];
        out.push([0, 1, 2].map((k) => w1 * baseVerts[v1][k] + w2 * baseVerts[v2][k] + w3 * baseVerts[v3][k] + +p[6 + k] * scales[k]));
      }
    }
  }
  out.scales = scales.slice();
  return out;
}
function objFaces(text) {
  const faces = [];
  for (const line of text.split(/\r?\n/)) if (line.startsWith('f ')) faces.push(line.trim().split(/\s+/).slice(1).map((s) => parseInt(s, 10) - 1));
  return faces;
}

// ---- face rig + pose units -----------------------------------------------------------------------------------

function loadRig(base) {
  const rig = JSON.parse(fs.readFileSync(path.join(MH, 'rigs', 'rig.default.json'), 'utf8'));
  const endpoint = (e) => {
    const mean = (ids) => [0, 1, 2].map((k) => ids.reduce((a, i) => a + base.verts[i][k], 0) / ids.length);
    if (e.strategy === 'CUBE') return mean([...base.groups[e.cube_name]]);
    if (e.strategy === 'VERTEX') return base.verts[e.vertex_index].slice();
    if (e.strategy === 'MEAN') return mean(e.vertex_indices);
    throw new Error('rig endpoint strategy ' + e.strategy);
  };
  const bones = {};
  for (const [name, b] of Object.entries(rig)) bones[name] = { name, parent: b.parent || null, head: endpoint(b.head) };
  // only bones below the head move; everything from the root to the head stays put
  const isFace = (n) => { for (let p = bones[n].parent; p; p = bones[p].parent) if (p === 'head') return true; return false; };
  const faceBones = Object.keys(bones).filter(isFace);
  const depth = (n) => { let d = 0; for (let p = bones[n].parent; p; p = bones[p].parent) d++; return d; };
  faceBones.sort((a, b) => depth(a) - depth(b));
  return { bones, faceBones };
}

/** BVH frames -> per unit name, per joint: rotation matrix in MakeHuman axes. BVH axes are Blender's (x, -z, y). */
function loadPoseUnits() {
  const lines = fs.readFileSync(path.join(FACE_DL, 'face-poseunits.bvh'), 'utf8').split(/\r?\n/);
  const channels = []; // [joint, kind]
  let cur = null, motionAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim().split(/\s+/);
    if (t[0] === 'ROOT' || t[0] === 'JOINT') cur = t[1];
    else if (t[0] === 'End') cur = null;
    else if (t[0] === 'CHANNELS') for (const c of t.slice(2)) channels.push([cur, c]);
    else if (t[0] === 'MOTION') { motionAt = i; break; }
  }
  const frames = lines.slice(motionAt + 3).filter((l) => l.trim()).map((l) => l.trim().split(/\s+/).map(Number));
  const names = JSON.parse(fs.readFileSync(path.join(FACE_DL, 'face-poseunits.json'), 'utf8')).framemapping;
  // C maps Blender axes to MakeHuman axes: mh = (bx, bz, -by)
  const C = [1, 0, 0, 0, 0, 1, 0, -1, 0], CT = mat3T(C);
  const units = {};
  names.forEach((unit, f) => {
    const row = frames[f], perJoint = {};
    channels.forEach(([j, kind], ci) => {
      if (!j || !kind.endsWith('rotation')) return;
      const axis = 'XYZ'.indexOf(kind[0]);
      const r = rotAxis(axis, row[ci]);
      perJoint[j] = perJoint[j] ? mat3Mul(perJoint[j], r) : r; // channel order X Y Z -> Rx * Ry * Rz
    });
    const rv = {};
    for (const [j, m] of Object.entries(perJoint)) {
      const v = matToRotVec(mat3Mul(mat3Mul(C, m), CT));
      if (Math.hypot(...v) > 1e-6) rv[j] = v;
    }
    units[unit] = rv;
  });
  return units;
}

/** pose = { joint: rotVec } (MakeHuman axes). Returns per-bone skin transform x -> Q (x - p) + p'. */
function boneTransforms(rig, pose) {
  const T = {};
  for (const n of rig.faceBones) {
    const b = rig.bones[n];
    const par = T[b.parent];
    const R = pose[n] ? rotVecToMat(pose[n]) : IDENT;
    const Q = par ? mat3Mul(par.Q, R) : R;
    const p = b.head;
    const pp = par ? par.apply(p) : p;
    T[n] = { Q, apply: (x) => { const d = mat3Vec(Q, [x[0] - p[0], x[1] - p[1], x[2] - p[2]]); return [d[0] + pp[0], d[1] + pp[1], d[2] + pp[2]]; } };
  }
  return T;
}

function loadWeights(rig) {
  const raw = JSON.parse(fs.readFileSync(path.join(MH, 'rigs', 'weights.default.json'), 'utf8')).weights;
  const per = new Map(); // vi -> [[bone, w]], plus total
  for (const [bone, pairs] of Object.entries(raw)) for (const [vi, w] of pairs) {
    if (!per.has(vi)) per.set(vi, { list: [], total: 0 });
    const e = per.get(vi);
    e.total += w;
    if (rig.faceBones.includes(bone)) e.list.push([bone, w]);
  }
  return per;
}

function posedBase(base, weights, T) {
  const out = base.verts.map((v) => v.slice());
  for (const [vi, e] of weights) {
    if (!e.list.length || e.total <= 0) continue;
    const x = base.verts[vi], acc = [0, 0, 0];
    for (const [bone, w] of e.list) { const y = T[bone].apply(x); for (let k = 0; k < 3; k++) acc[k] += (y[k] - x[k]) * w; }
    for (let k = 0; k < 3; k++) out[vi][k] += acc[k] / e.total;
  }
  return out;
}

// ---- GLB -----------------------------------------------------------------------------------------------------

function readGlb(file) {
  const b = fs.readFileSync(file);
  const jl = b.readUInt32LE(12);
  const json = JSON.parse(b.slice(20, 20 + jl).toString('utf8'));
  const binStart = 20 + jl + 8;
  const bin = b.slice(binStart, binStart + b.readUInt32LE(20 + jl));
  return { json, bin };
}
function writeGlb(file, json, bin) {
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  json.buffers[0].byteLength = binPadded.length;
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
  const ch = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  fs.writeFileSync(file, Buffer.concat([header, ch(0x4e4f534a, jsonBuf), ch(0x004e4942, binPadded)]));
}
const COMP = { 5126: [Float32Array, 4], 5125: [Uint32Array, 4], 5123: [Uint16Array, 2], 5121: [Uint8Array, 1] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function readAccessor(json, bin, idx) {
  const a = json.accessors[idx];
  const [Arr, size] = COMP[a.componentType], n = NCOMP[a.type];
  if (a.bufferView === undefined) throw new Error('accessor without bufferView');
  const bv = json.bufferViews[a.bufferView];
  if (bv.byteStride && bv.byteStride !== size * n) throw new Error('interleaved accessor');
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  return new Arr(bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + a.count * n * size));
}

// ---- main ----------------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const base = loadBase();
const rig = loadRig(base);
const units = loadPoseUnits();
const weights = loadWeights(rig);
const scale = 0.1 * base.heightScale;

let morphDefs = MORPHS;
if (args.includes('--units')) {
  morphDefs = {};
  for (const u of Object.keys(units)) if (u !== 'Rest' && Object.keys(units[u]).length) morphDefs['U_' + u] = { [u]: 1 };
}
for (const [m, def] of Object.entries(morphDefs)) for (const u of Object.keys(def)) if (!units[u]) throw new Error(`${m}: unknown pose unit ${u}`);

// rest + posed key positions (MakeHuman space) for each source
const zipPath = path.join(MH, 'makehuman_system_assets.zip');
const sources = {};
for (const t of TARGET_MESHES) {
  if (t.source === 'body') sources[t.mesh] = { fit: (bv) => bv, faces: base.bodyFaces };
  else {
    const mhclo = readZipEntry(zipPath, t.source);
    const faces = objFaces(readZipEntry(zipPath, t.source.replace(/\.mhclo$/, '.obj')));
    // offsets are scaled by the rest-pose scale, so a posed jaw does not resize the whole proxy
    const restScales = fitMhclo(base.verts, mhclo).scales;
    sources[t.mesh] = { fit: (bv) => fitMhclo(bv, mhclo, restScales), faces };
  }
}

const { json, bin: origBin } = readGlb(GLB);
// undo an earlier run
const prev = json.asset.extras && json.asset.extras.fpoFaceMorphs;
let bin = origBin;
if (prev) {
  json.accessors.length = prev.accessors;
  json.bufferViews.length = prev.bufferViews;
  bin = origBin.slice(0, prev.bin);
  for (const [meshName, n] of Object.entries(prev.keep)) {
    const mesh = json.meshes.find((m) => m.name === meshName);
    const prim = mesh.primitives[0];
    if (n === 0) { delete prim.targets; if (mesh.extras) delete mesh.extras.targetNames; }
    else { prim.targets.length = n; mesh.extras.targetNames.length = n; }
  }
}
const book = { accessors: json.accessors.length, bufferViews: json.bufferViews.length, bin: bin.length, keep: {}, script: 'scripts/face/build_face_morphs.cjs' };
const chunks = [bin];
let binLen = bin.length;
const addView = (buf) => {
  const pad = (4 - (binLen % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); binLen += pad; }
  json.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: buf.length });
  chunks.push(buf); binLen += buf.length;
  return json.bufferViews.length - 1;
};
const addSparse = (count, idxs, vals) => {
  const minv = [Infinity, Infinity, Infinity], maxv = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < idxs.length; i++) for (let k = 0; k < 3; k++) { minv[k] = Math.min(minv[k], vals[i * 3 + k]); maxv[k] = Math.max(maxv[k], vals[i * 3 + k]); }
  if (!idxs.length) { minv.fill(0); maxv.fill(0); }
  // glTF min/max cover the whole accessor, including the zero entries
  for (let k = 0; k < 3; k++) { minv[k] = Math.min(minv[k], 0); maxv[k] = Math.max(maxv[k], 0); }
  const acc = { componentType: 5126, count, type: 'VEC3', min: minv, max: maxv };
  if (idxs.length) {
    const big = count > 65535;
    const ib = big ? Buffer.from(new Uint32Array(idxs).buffer) : Buffer.from(new Uint16Array(idxs).buffer);
    acc.sparse = { count: idxs.length, indices: { bufferView: addView(ib), componentType: big ? 5125 : 5123 }, values: { bufferView: addView(Buffer.from(new Float32Array(vals).buffer)) } };
  }
  return json.accessors.push(acc) - 1;
};

/** smooth per-key-vertex normals (area weighted) from faces in key index space */
function keyNormals(pos, faces) {
  const n = pos.map(() => [0, 0, 0]);
  for (const f of faces) for (let i = 1; i + 1 < f.length; i++) {
    const a = pos[f[0]], b = pos[f[i]], c = pos[f[i + 1]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const k of [f[0], f[i], f[i + 1]]) for (let d = 0; d < 3; d++) n[k][d] += cr[d];
  }
  return n.map((v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); });
}

const report = [];
const posedCache = {};
const posedFor = (name) => posedCache[name] || (posedCache[name] = (() => {
  // Per joint: rotations from different units add up, but the same rotation shared by mirrored units (the centre
  // lip bones are in both MouthLeftPullUp and MouthRightPullUp) is taken once, at the larger weight.
  const pose = {};
  for (const [u, w] of Object.entries(morphDefs[name])) for (const [j, v0] of Object.entries(units[u])) {
    const v = v0.map((c) => c * w);
    const cur = pose[j];
    if (!cur) { pose[j] = v; continue; }
    const lc = Math.hypot(...cur), lv = Math.hypot(...v);
    const cos = (cur[0] * v[0] + cur[1] * v[1] + cur[2] * v[2]) / (lc * lv || 1);
    pose[j] = cos > 0.97 ? (lv > lc ? v : cur) : cur.map((c, k) => c + v[k]);
  }
  return posedBase(base, weights, boneTransforms(rig, pose));
})());

for (const t of TARGET_MESHES) {
  const mesh = json.meshes.find((m) => m.name === t.mesh);
  if (!mesh) throw new Error('GLB has no mesh ' + t.mesh);
  const prim = mesh.primitives[0];
  book.keep[t.mesh] = prim.targets ? prim.targets.length : 0;
  const glbPos = readAccessor(json, origBin, prim.attributes.POSITION);
  const src = sources[t.mesh];
  const restKey = src.fit(base.verts);
  const restG = restKey.map((v) => toGltf(base, v));
  // GLB vertex -> key vertex (nearest rest position; Blender split seams so several GLB vertices share a key)
  const grid = new Map(), cell = 0.002;
  const ck = (p) => p.map((c) => Math.floor(c / cell)).join(',');
  restG.forEach((p, i) => { const k = ck(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
  const nV = glbPos.length / 3, map = new Int32Array(nV);
  let worst = 0;
  for (let v = 0; v < nV; v++) {
    const p = [glbPos[v * 3], glbPos[v * 3 + 1], glbPos[v * 3 + 2]];
    let best = -1, bd = Infinity;
    const c = p.map((x) => Math.floor(x / cell));
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const i of grid.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`) || []) {
        const q = restG[i], d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best < 0) throw new Error(`${t.mesh}: vertex ${v} has no source vertex nearby`);
    map[v] = best; worst = Math.max(worst, Math.sqrt(bd));
  }
  if (worst > 2e-4) throw new Error(`${t.mesh}: GLB vertices do not match the rebuilt mesh (worst ${(worst * 1000).toFixed(2)} mm)`);
  const restN = keyNormals(restKey, src.faces);

  if (!prim.targets) prim.targets = [];
  mesh.extras = mesh.extras || {};
  mesh.extras.targetNames = mesh.extras.targetNames || [];
  const hasNormalTargets = prim.targets.length ? prim.targets.every((x) => x.NORMAL !== undefined) : true;
  for (const name of Object.keys(morphDefs)) {
    const posedKey = src.fit(posedFor(name));
    const posedN = keyNormals(posedKey, src.faces);
    const pi = [], pv = [], ni = [], nv = [];
    let maxD = 0;
    for (let v = 0; v < nV; v++) {
      const k = map[v];
      const d = [0, 1, 2].map((c) => (posedKey[k][c] - restKey[k][c]) * scale);
      const len = Math.hypot(...d);
      if (len > 2e-6) { pi.push(v); pv.push(...d); maxD = Math.max(maxD, len); }
      const dn = [0, 1, 2].map((c) => posedN[k][c] - restN[k][c]);
      if (Math.hypot(...dn) > 1e-3) { ni.push(v); nv.push(...dn); }
    }
    const target = { POSITION: addSparse(nV, pi, pv) };
    if (hasNormalTargets && prim.attributes.NORMAL !== undefined) target.NORMAL = addSparse(nV, ni, nv);
    prim.targets.push(target);
    mesh.extras.targetNames.push(name);
    report.push(`${t.mesh.padEnd(20)} ${name.padEnd(16)} ${String(pi.length).padStart(5)} verts  max ${(maxD * 1000).toFixed(1)} mm`);
  }
  // mesh.weights (default influences) must match the target count when present
  if (mesh.weights) mesh.weights = prim.targets.map((_, i) => mesh.weights[i] || 0);
  report.push(`${t.mesh}: GLB->source match worst ${(worst * 1000).toFixed(3)} mm`);
}

console.log(report.join('\n'));
if (args.includes('--dry')) process.exit(0);
json.asset.extras = { ...(json.asset.extras || {}), fpoFaceMorphs: book };
writeGlb(GLB, json, Buffer.concat(chunks));
console.log('wrote', path.relative(ROOT, GLB), (fs.statSync(GLB).size / 1048576).toFixed(2), 'MB');
