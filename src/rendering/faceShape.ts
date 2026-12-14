import * as THREE from 'three';
import { getFaceLandmarks68, getLandmarkTemplates, makeTps } from '../data/faceProjection';

/**
 * Per-player face shape: bends the shared head mesh toward the player's real proportions (jaw width, chin length,
 * nose, mouth and brow position) measured from the 68 landmarks of his face photo.
 *
 * Landmarks are normalised by the eyes (eye centres at x = +-0.5, y = 0, eye-distance units, +y down), then compared
 * with the average face (`_mean` in faces/landmarks68.json). The difference is spread over the face with a smooth
 * thin-plate spline anchored on the mesh's own feature positions (`_template`), damped and capped, and applied in the
 * frontal plane only (depth is unknown from one photo). Eyelids, ears, scalp and neck stay put, so the eyeballs,
 * hair and body still fit. The texture needs no change: it is painted per texel and the texels move with the mesh.
 *
 * Geometries are cached per player and share every attribute except `position` with the base mesh.
 */

/** Meshes that follow the face: skin, eyebrows (the brows move with the forehead) and teeth (move with the mouth). */
const SHAPED_MESHES = ['AthleteBodySkin', 'AthleteEyebrows', 'AthleteTeeth'];
const DAMP = 0.8; // share of the measured difference applied (landmark noise, single photo)
const MAX_SHIFT = 0.22; // eye distances

interface EyeFrame {
  ex0: number; // eye midpoint, mesh space
  ey0: number;
  ez0: number;
  d: number; // eye distance, mesh space
}

let frame: EyeFrame | null = null;
/** Mirror partner of each of the 68 landmarks (left <-> right). */
const MIRROR = [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 27, 28, 29, 30,
  35, 34, 33, 32, 31, 45, 44, 43, 42, 47, 46, 39, 38, 37, 36, 41, 40, 54, 53, 52, 51, 50, 49, 48, 59, 58, 57, 56, 55, 64, 63, 62, 61, 60, 67, 66, 65];
const cache = new Map<string, THREE.BufferGeometry>();

/** Eye frame of the base mesh, from the eyeball geometry (same space as the skin: all meshes are bind-pose, identity). */
export function initFaceShapeFrame(eyes: THREE.BufferGeometry): void {
  const pos = eyes.attributes.position;
  let mx = 0;
  for (let i = 0; i < pos.count; i++) mx += pos.getX(i);
  mx /= pos.count;
  const L = [0, 0, 0, 0], R = [0, 0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const s = pos.getX(i) < mx ? L : R;
    s[0] += pos.getX(i); s[1] += pos.getY(i); s[2] += pos.getZ(i); s[3]++;
  }
  const l = L.slice(0, 3).map((v) => v / L[3]), r = R.slice(0, 3).map((v) => v / R[3]);
  frame = { ex0: (l[0] + r[0]) / 2, ey0: (l[1] + r[1]) / 2, ez0: (l[2] + r[2]) / 2, d: Math.hypot(r[0] - l[0], r[1] - l[1], r[2] - l[2]) };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Photo landmarks in the eye frame (eye centres at +-0.5, 0; +y down). */
function normalise(pts: number[]): number[] {
  const avg = (a: number, b: number): [number, number] => {
    let x = 0, y = 0;
    for (let k = a; k <= b; k++) { x += pts[2 * k]; y += pts[2 * k + 1]; }
    return [x / (b - a + 1), y / (b - a + 1)];
  };
  const le = avg(36, 41), re = avg(42, 47);
  const mx = (le[0] + re[0]) / 2, my = (le[1] + re[1]) / 2;
  const ux = re[0] - le[0], uy = re[1] - le[1];
  const s2 = ux * ux + uy * uy;
  const out: number[] = [];
  for (let k = 0; k < 68; k++) {
    const dx = pts[2 * k] - mx, dy = pts[2 * k + 1] - my;
    out.push((dx * ux + dy * uy) / s2, (-dx * uy + dy * ux) / s2);
  }
  return out;
}

/** Displacement field (eye-distance units) for a player, or null when he has no 68-landmark face. */
function displacementField(playerId: string): ((x: number, y: number, out: number[]) => void) | null {
  const pts = getFaceLandmarks68(playerId);
  const tpl = getLandmarkTemplates();
  if (!pts || !tpl) return null;
  const norm = normalise(pts);
  // faces are close to symmetric, and one photo of a slightly turned head is not: average each landmark's offset
  // with its mirror partner's
  const off: number[] = [];
  for (let k = 0; k < 68; k++) off.push(norm[2 * k] - tpl.mean[2 * k], norm[2 * k + 1] - tpl.mean[2 * k + 1]);
  const sym = (k: number): [number, number] => {
    const m = MIRROR[k];
    return [(off[2 * k] - off[2 * m]) / 2, (off[2 * k + 1] + off[2 * m + 1]) / 2];
  };
  const src: number[] = [], dst: number[] = [];
  const add = (x: number, y: number, dx: number, dy: number) => { src.push(x, y); dst.push(dx, dy); };
  for (let k = 0; k < 68; k++) {
    if (k >= 60) continue; // inner lips: too noisy
    const pinned = k >= 36 && k <= 47; // eyelids stay on the eyeballs
    const [ox, oy] = sym(k);
    let dx = pinned ? 0 : ox * DAMP;
    let dy = pinned ? 0 : oy * DAMP;
    const m = Math.hypot(dx, dy);
    if (m > MAX_SHIFT) { dx *= MAX_SHIFT / m; dy *= MAX_SHIFT / m; }
    add(tpl.template[2 * k], tpl.template[2 * k + 1], dx, dy);
  }
  // a still ring around the face: scalp, temples, ears, neck
  for (const [x, y] of [[0, -2.0], [-1.0, -1.7], [1.0, -1.7], [-1.7, -0.6], [1.7, -0.6], [-1.8, 0.6], [1.8, 0.6], [-1.5, 2.0], [1.5, 2.0], [-0.8, 2.6], [0.8, 2.6], [0, 2.8]]) {
    add(x, y, 0, 0);
  }
  return makeTps(src, dst, 0.05, Array.from({ length: src.length / 2 }, (_, i) => i));
}

/** The player's shaped geometry for one of the face meshes (or the base geometry when there is nothing to shape). */
export function shapedFaceGeometry(playerId: string, meshName: string, base: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!frame || !SHAPED_MESHES.some((n) => meshName.includes(n))) return base;
  const key = `${playerId}|${meshName}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const field = displacementField(playerId);
  if (!field) return base;
  const { ex0, ey0, ez0, d } = frame;
  const src = base.attributes.position;
  const pos = new THREE.BufferAttribute(new Float32Array(src.array as ArrayLike<number>), 3);
  const D = [0, 0];
  for (let i = 0; i < pos.count; i++) {
    const ex = (pos.getX(i) - ex0) / d, ey = -(pos.getY(i) - ey0) / d, depth = (pos.getZ(i) - ez0) / d;
    if (Math.abs(ex) > 2 || ey < -2.2 || ey > 3 || depth < -1) continue;
    // only the front of the head: the field fades out toward the ears and under the jaw toward the neck
    const w = smooth(-0.9, -0.35, depth) * (1 - smooth(1.4, 1.9, Math.abs(ex))) * (1 - smooth(2.3, 2.8, ey)) * smooth(-2.1, -1.6, ey);
    if (w <= 0) continue;
    field(ex, ey, D);
    let dx = D[0], dy = D[1];
    const m = Math.hypot(dx, dy);
    if (m > MAX_SHIFT) { dx *= MAX_SHIFT / m; dy *= MAX_SHIFT / m; }
    pos.setX(i, pos.getX(i) + dx * d * w);
    pos.setY(i, pos.getY(i) - dy * d * w);
  }
  const g = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, name === 'position' ? pos : attr);
  g.setIndex(base.index);
  g.morphAttributes = base.morphAttributes;
  g.morphTargetsRelative = base.morphTargetsRelative;
  for (const gr of base.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.boundingBox = base.boundingBox;
  g.boundingSphere = base.boundingSphere;
  g.userData = { ...base.userData, faceShapedFor: playerId };
  cache.set(key, g);
  return g;
}
