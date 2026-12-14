import { assetUrl } from '../assetUrl';
/**
 * Photo-to-3D-head face projection.
 *
 * `face_projection.bin` (baked once in Blender from soccer_athlete.glb) stores, for every texel of the head's
 * face UV island, the frontal projected 3D surface position in "eye-distance" units (origin = midpoint of the
 * eyeballs, +x = viewer's right, +y = down) plus how much the surface faces the camera. `heads/landmarks.json`
 * stores detected eye & mouth positions for every player photo (68-point face landmark model, run offline).
 *
 * With both, each face texel samples the exact photo pixel that lies over that point of the real face, so the
 * eyes, nose and mouth of the photo land precisely on the 3D eye sockets, nose and lips with no UV distortion.
 */
export interface FaceProjectionMap {
  x0: number;
  y0: number;
  w: number;
  h: number;
  data: Int16Array; // [h][w][ex*1000, ey*1000, facing*1000]; facing === -32768 => texel not on face island
}

/** Mesh mouth (lip line) position below the eye line, in eye-distance units (measured from the teeth mesh). */
export const MESH_MOUTH_EY = 1.1;

let projection: FaceProjectionMap | null = null;
let landmarks: Record<string, number[]> | null = null;
/** faces/landmarks68.json: 68 landmarks (pixels) of each high-resolution face crop faces/<id>.jpg, plus `_template`:
 *  the mean frontal face in eye-distance units (eyes +-0.5, mouth 1.1), i.e. where each landmark sits on the mesh. */
let landmarks68: Record<string, number[]> | null = null;

export const faceProjectionReady: Promise<void> = (async () => {
  if (typeof fetch === 'undefined') return;
  try {
    const [binRes, lmRes, lm68Res] = await Promise.all([
      fetch(assetUrl('/assets/models/face_projection.bin')),
      fetch(assetUrl('/assets/heads/landmarks.json')),
      fetch(assetUrl('/assets/faces/landmarks68.json')).catch(() => null),
    ]);
    if (binRes.ok) {
      const buf = await binRes.arrayBuffer();
      const hdr = new Int32Array(buf, 0, 4);
      projection = { x0: hdr[0], y0: hdr[1], w: hdr[2], h: hdr[3], data: new Int16Array(buf, 16, hdr[2] * hdr[3] * 3) };
    }
    if (lmRes.ok) {
      landmarks = (await lmRes.json()) as Record<string, number[]>;
    }
    if (lm68Res?.ok) {
      const j = (await lm68Res.json()) as Record<string, number[]>;
      if (j._template?.length === 136) landmarks68 = j;
    }
  } catch {
    // Projection unavailable -> callers fall back to the legacy patch placement
  }
})();

export function isFaceProjectionReady(): boolean {
  return projection !== null && landmarks !== null;
}

export function getFaceProjectionMap(): FaceProjectionMap | null {
  return projection;
}

/** Normalized [eyeLx, eyeLy, eyeRx, eyeRy, mouthX, mouthY] (0..1 of photo size), or null if not detected. */
export function getPhotoFaceLandmarks(playerId: string): number[] | null {
  const lm = landmarks?.[playerId];
  return lm && lm.length === 6 ? lm : null;
}

/** 68 landmarks (pixels of the face crop) of the player's high-resolution face texture, or null. */
export function getFaceLandmarks68(playerId: string): number[] | null {
  const lm = landmarks68?.[playerId];
  return lm && lm.length === 136 ? lm : null;
}

/** Landmark template on the mesh (`_template`) and the average photo face (`_mean`), both in eye-distance units. */
export function getLandmarkTemplates(): { template: number[]; mean: number[] } | null {
  const t = landmarks68?._template, m = landmarks68?._mean;
  return t && m && m.length === 136 ? { template: t, mean: m } : null;
}

/** Landmarks used to warp the photo onto the mesh: jaw, brows, nose, eyes, outer lips (inner lips are too noisy). */
const TPS_POINTS = Array.from({ length: 60 }, (_, i) => i);

/**
 * Thin-plate spline from mesh face coordinates (eye-distance units) to photo pixels through the 68 landmarks:
 * eyes, brows, nose, lips and jaw of the photo land on the same features of the 3D head, even when the photo's
 * proportions differ from the mesh or the head is turned a little.
 */
export function makeTps(template: number[], pts: number[], lambda = 0.02, use: number[] = TPS_POINTS): (x: number, y: number, out: number[]) => void {
  const src = use.map((k) => [template[2 * k], template[2 * k + 1]]);
  const dst = use.map((k) => [pts[2 * k], pts[2 * k + 1]]);
  const n = src.length, m = n + 3;
  const U = (r2: number) => (r2 > 1e-9 ? r2 * Math.log(r2) : 0);
  // [K + lambda I, P; P^T, 0] [w; a] = [v; 0], solved once for x and once for y
  const A: number[][] = Array.from({ length: m }, () => new Array(m).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) A[i][j] = U((src[i][0] - src[j][0]) ** 2 + (src[i][1] - src[j][1]) ** 2);
    A[i][i] += lambda;
    A[i][n] = A[n][i] = 1;
    A[i][n + 1] = A[n + 1][i] = src[i][0];
    A[i][n + 2] = A[n + 2][i] = src[i][1];
  }
  const solve = (b: number[]): number[] => {
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < m; c++) {
      let piv = c;
      for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = M[c][c] || 1e-12;
      for (let r = 0; r < m; r++) {
        if (r === c) continue;
        const f = M[r][c] / d;
        if (f !== 0) for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[m] / (row[i] || 1e-12));
  };
  const wx = solve([...dst.map((d) => d[0]), 0, 0, 0]);
  const wy = solve([...dst.map((d) => d[1]), 0, 0, 0]);
  return (x, y, out) => {
    let fx = wx[n] + wx[n + 1] * x + wx[n + 2] * y;
    let fy = wy[n] + wy[n + 1] * x + wy[n + 2] * y;
    for (let i = 0; i < n; i++) {
      const u = U((x - src[i][0]) ** 2 + (y - src[i][1]) ** 2);
      fx += wx[i] * u;
      fy += wy[i] * u;
    }
    out[0] = fx;
    out[1] = fy;
  };
}

/**
 * The spline sampled on a grid over the face island (0.04 eye distances, ~5 texels) and interpolated bilinearly:
 * ~10x fewer spline evaluations (phones paint 22 faces when a match loads), no visible difference.
 */
function onLattice(fn: (x: number, y: number, out: number[]) => void): (x: number, y: number, out: number[]) => void {
  const X0 = -1.7, Y0 = -2.1, STEP = 0.04, NX = 86, NY = 113; // ex -1.7..1.7, ey -2.1..2.38
  const gx = new Float32Array(NX * NY), gy = new Float32Array(NX * NY);
  const o = [0, 0];
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      fn(X0 + i * STEP, Y0 + j * STEP, o);
      gx[j * NX + i] = o[0];
      gy[j * NX + i] = o[1];
    }
  }
  return (x, y, out) => {
    const fx = Math.min(NX - 1.001, Math.max(0, (x - X0) / STEP)), fy = Math.min(NY - 1.001, Math.max(0, (y - Y0) / STEP));
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j;
    const k = j * NX + i;
    const lerp2 = (g: Float32Array) =>
      (g[k] * (1 - tx) + g[k + 1] * tx) * (1 - ty) + (g[k + NX] * (1 - tx) + g[k + NX + 1] * tx) * ty;
    out[0] = lerp2(gx);
    out[1] = lerp2(gy);
  };
}

/** Paints a high-resolution face crop (faces/<id>.jpg) through its 68 landmarks. */
export function paintProjectedFace68(
  ctx: CanvasRenderingContext2D,
  canvasSize: number,
  photo: HTMLImageElement,
  pts: number[]
): boolean {
  const template = landmarks68?._template;
  if (!projection || !template) return false;
  // the warp puts the photo's jaw line on the mesh's silhouette, so the photo may cover the whole face
  // inside the jaw line and below the brows everything in the photo is face (skin, beard, stubble): keep it all
  const hull: number[] = [];
  for (let k = 0; k <= 16; k++) hull.push(template[2 * k], template[2 * k + 1]);
  for (let k = 26; k >= 17; k--) hull.push(template[2 * k], template[2 * k + 1] - 0.08);
  // shrunk toward the face centre: at the outline itself a turned head shows background, which the colour test removes
  for (let i = 0; i < hull.length; i += 2) {
    hull[i] *= 0.88;
    hull[i + 1] = 0.7 + (hull[i + 1] - 0.7) * 0.9;
  }
  // head turned: the far half of the face is narrow and stretched on the mesh, so it is filled from the mirrored near half
  const eye = (a: number) => [0, 1, 2, 3, 4, 5].reduce((acc, j) => [acc[0] + pts[2 * (a + j)] / 6, acc[1] + pts[2 * (a + j) + 1] / 6], [0, 0]);
  const le = eye(36), re = eye(42);
  const yaw = (pts[60] - (le[0] + re[0]) / 2) / Math.hypot(re[0] - le[0], re[1] - le[1]);
  const mirror = { side: Math.sign(yaw), strength: smooth(0.05, 0.16, Math.abs(yaw)) };
  return paintWithMapping(ctx, canvasSize, photo, onLattice(makeTps(template, pts)), hull, mirror);
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Paints the player's photo onto the skin canvas via the baked projection map.
 * `lm` = normalized photo landmarks. Returns false if it could not run.
 */
export function paintProjectedFace(
  ctx: CanvasRenderingContext2D,
  canvasSize: number,
  photo: HTMLImageElement,
  lm: number[]
): boolean {
  if (!projection) return false;
  // Affine: mesh (ex, ey) -> photo pixels, exact on both eyes and the mouth
  const pw = photo.naturalWidth, ph = photo.naturalHeight;
  const eLx = lm[0] * pw, eLy = lm[1] * ph;
  const eRx = lm[2] * pw, eRy = lm[3] * ph;
  const mX = lm[4] * pw, mY = lm[5] * ph;
  const midX = (eLx + eRx) / 2, midY = (eLy + eRy) / 2;
  const ux = eRx - eLx, uy = eRy - eLy;
  const vx = (mX - midX) / MESH_MOUTH_EY, vy = (mY - midY) / MESH_MOUTH_EY;
  return paintWithMapping(ctx, canvasSize, photo, (ex, ey, out) => {
    out[0] = midX + ex * ux + ey * vx;
    out[1] = midY + ex * uy + ey * vy;
  });
}

/** Paints the photo onto the face island: `toPhoto` maps mesh face coordinates (eye-distance units) to photo pixels. */
function paintWithMapping(
  ctx: CanvasRenderingContext2D,
  canvasSize: number,
  photo: HTMLImageElement,
  toPhoto: (ex: number, ey: number, out: number[]) => void,
  faceHull: number[] | null = null,
  mirror: { side: number; strength: number } | null = null
): boolean {
  const wholeFace = faceHull !== null;
  const inHull = (x: number, y: number): boolean => {
    if (!faceHull) return false;
    let inside = false;
    for (let i = 0, j = faceHull.length - 2; i < faceHull.length; j = i, i += 2) {
      const xi = faceHull[i], yi = faceHull[i + 1], xj = faceHull[j], yj = faceHull[j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const map = projection;
  if (!map) return false;

  // Read photo pixels
  const pw = photo.naturalWidth;
  const ph = photo.naturalHeight;
  const pc = document.createElement('canvas');
  pc.width = pw;
  pc.height = ph;
  const pctx = pc.getContext('2d', { willReadFrequently: true })!;
  pctx.drawImage(photo, 0, 0);
  const pd = pctx.getImageData(0, 0, pw, ph).data;

  // Canvas scale (baked map is in 1024 texture space)
  const s = canvasSize / 1024;
  const dx0 = Math.floor(map.x0 * s), dy0 = Math.floor(map.y0 * s);
  const dw = Math.ceil(map.w * s), dh = Math.ceil(map.h * s);
  const dst = ctx.getImageData(dx0, dy0, dw, dh);
  const dd = dst.data;

  const sample = (x: number, y: number, out: number[]) => {
    x = Math.min(pw - 1.001, Math.max(0, x));
    y = Math.min(ph - 1.001, Math.max(0, y));
    const xi = x | 0, yi = y | 0;
    const fx = x - xi, fy = y - yi;
    const i00 = (yi * pw + xi) * 4, i10 = i00 + 4, i01 = i00 + pw * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) {
      const a = pd[i00 + c] * (1 - fx) + pd[i10 + c] * fx;
      const b = pd[i01 + c] * (1 - fx) + pd[i11 + c] * fx;
      out[c] = a * (1 - fy) + b * fy;
    }
  };

  // Face mask (in eye-distance units): ellipse from forehead to chin, cheek to cheek
  const [CX, CY, RX, RY_UP, RY_DN] = wholeFace ? [0, 0.32, 1.32, 1.62, 1.66] : [0, 0.42, 1.12, 1.42, 1.55];
  const FADE0 = wholeFace ? 0.8 : 0.72;
  const rgb = [0, 0, 0];
  const at = [0, 0];
  const mrgb = [0, 0, 0];

  // Pass 0: sample photo per texel, compute reference skin chroma from cheeks/nose (median, robust to turned heads)
  const N = dw * dh;
  const sR = new Float32Array(N), sG = new Float32Array(N), sB = new Float32Array(N);
  const exA = new Float32Array(N), eyA = new Float32Array(N), faA = new Float32Array(N).fill(-99);
  const refCr: number[] = [], refCg: number[] = [], refL: number[] = [];
  for (let y = 0; y < dh; y++) {
    const my = Math.min(map.h - 1, (y / s) | 0);
    for (let x = 0; x < dw; x++) {
      const mx = Math.min(map.w - 1, (x / s) | 0);
      const k = (my * map.w + mx) * 3;
      const fa = map.data[k + 2];
      if (fa === -32768) continue;
      const i = y * dw + x;
      const ex = map.data[k] / 1000, ey = map.data[k + 1] / 1000;
      exA[i] = ex; eyA[i] = ey; faA[i] = fa / 1000;
      toPhoto(ex, ey, at);
      sample(at[0], at[1], rgb);
      const mw = mirror && mirror.strength > 0 && Math.sign(ex) === mirror.side ? mirror.strength * smooth(0.1, 0.4, Math.abs(ex)) : 0;
      if (mw > 0) {
        toPhoto(-ex, ey, at);
        sample(at[0], at[1], mrgb);
        for (let c = 0; c < 3; c++) rgb[c] += (mrgb[c] - rgb[c]) * mw;
      }
      sR[i] = rgb[0]; sG[i] = rgb[1]; sB[i] = rgb[2];
      if (Math.abs(ex) < 0.8 && ey > 0.25 && ey < 0.9 && fa > 500) {
        const sum = rgb[0] + rgb[1] + rgb[2] + 1;
        refCr.push(rgb[0] / sum); refCg.push(rgb[1] / sum);
        refL.push(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
      }
    }
  }
  const median = (a: number[], fb: number) => {
    if (a.length === 0) return fb;
    const b = a.slice().sort((p, q) => p - q);
    return b[b.length >> 1];
  };
  const rCr = median(refCr, 0.42), rCg = median(refCg, 0.32), rL = Math.max(20, median(refL, 140));

  // Skin weight per texel (rejects grass/sky backgrounds, hair & jersey bleeding in from turned heads), then blur
  let sw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (faA[i] < -9) continue;
    if (inHull(exA[i], eyA[i])) { sw[i] = 1; continue; }
    const r = sR[i], g = sG[i], b = sB[i];
    if (g > r - 2 || b > r + 6) continue; // green / blue backdrop -> never skin
    const sum = r + g + b + 1;
    const dch = Math.hypot(r / sum - rCr, g / sum - rCg) / 0.045;
    const lr = (0.299 * r + 0.587 * g + 0.114 * b) / rL;
    const ex = exA[i], ey = eyA[i];
    // Above the brows a fringe of dark hair often covers the photo's forehead: demand skin-bright texels there
    const forehead = 1 - smooth(-0.6, -0.42, ey);
    const lo = 0.3 + 0.25 * forehead;
    let w = Math.exp(-dch * dch) * smooth(lo, lo + 0.25, lr) * (1 - smooth(1.6, 2.0, lr));
    const feature =
      (Math.abs(ex) < 0.85 && ey > -0.42 && ey < 0.25) ||
      (Math.abs(ex) < 0.55 && ey > 0.65 && ey < 1.45) ||
      (Math.abs(ex) < 0.35 && ey >= 0.25 && ey <= 0.65);
    if (feature) w = Math.max(w, 0.85);
    sw[i] = w;
  }
  // 5x5 box blur, three times; separable (rows, then columns), clamped at the edges
  for (let pass = 0; pass < 3; pass++) {
    const tmp = new Float32Array(N);
    for (let y = 0; y < dh; y++) {
      const row = y * dw;
      for (let x = 0; x < dw; x++) {
        let acc = 0;
        for (let o = -2; o <= 2; o++) acc += sw[row + Math.min(dw - 1, Math.max(0, x + o))];
        tmp[row + x] = acc / 5;
      }
    }
    const out = new Float32Array(N);
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        let acc = 0;
        for (let o = -2; o <= 2; o++) acc += tmp[Math.min(dh - 1, Math.max(0, y + o)) * dw + x];
        out[y * dw + x] = acc / 5;
      }
    }
    sw = out;
  }

  // Pass 1: colour-match photo face core to the base skin so there is no visible seam
  let pr = 0, pg = 0, pb = 0, br = 0, bg = 0, bb = 0, n = 0;
  for (let i = 0; i < N; i++) {
    if (faA[i] < 0.6) continue;
    const nx = (exA[i] - CX) / RX, ny = (eyA[i] - CY) / (eyA[i] < CY ? RY_UP : RY_DN);
    const r = Math.hypot(nx, ny);
    if (r < 0.75 || r > 0.98 || sw[i] < 0.5) continue; // skin ring around cheeks / jaw / forehead
    const di = i * 4;
    pr += sR[i]; pg += sG[i]; pb += sB[i];
    br += dd[di]; bg += dd[di + 1]; bb += dd[di + 2];
    n++;
  }
  const pull = wholeFace ? 0.4 : 0.55; // how far the photo's colour moves toward the base skin around it
  const gain = (p: number, b: number) => (n > 20 && p > 1 ? Math.min(1.35, Math.max(0.75, 1 + (b / p - 1) * pull)) : 1);
  const gr = gain(pr, br), gg = gain(pg, bg), gb = gain(pb, bb);

  // Base skin around the photo takes the photo's colour (no lighter band at the hairline or cheeks); the tint fades
  // out before the island's edges, where the face texture meets the rest of the head
  const tint = (p: number, b: number, g: number) => (wholeFace && n > 20 && b > 1 ? Math.min(1.5, Math.max(0.65, (p * g) / b)) : 1);
  const tr = tint(pr, br, gr), tg = tint(pg, bg, gg), tb = tint(pb, bb, gb);

  // Pass 2: blend
  for (let i = 0; i < N; i++) {
    if (faA[i] < -9) continue;
    const nx = (exA[i] - CX) / RX, ny = (eyA[i] - CY) / (eyA[i] < CY ? RY_UP : RY_DN);
    const r = Math.hypot(nx, ny);
    const di = i * 4;
    const tw = wholeFace ? (1 - smooth(0.95, 1.3, r)) * smooth(0.15, 0.45, faA[i]) : 0;
    if (tw > 0.003) {
      dd[di] = Math.min(255, dd[di] * (1 + (tr - 1) * tw));
      dd[di + 1] = Math.min(255, dd[di + 1] * (1 + (tg - 1) * tw));
      dd[di + 2] = Math.min(255, dd[di + 2] * (1 + (tb - 1) * tw));
    }
    const alpha = (1 - smooth(FADE0, 1.0, r)) * smooth(0.12, 0.55, faA[i]) * sw[i];
    if (alpha <= 0.003) continue;
    dd[di] = dd[di] * (1 - alpha) + Math.min(255, sR[i] * gr) * alpha;
    dd[di + 1] = dd[di + 1] * (1 - alpha) + Math.min(255, sG[i] * gg) * alpha;
    dd[di + 2] = dd[di + 2] * (1 - alpha) + Math.min(255, sB[i] * gb) * alpha;
  }
  ctx.putImageData(dst, dx0, dy0);
  return true;
}
