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

export const faceProjectionReady: Promise<void> = (async () => {
  if (typeof fetch === 'undefined') return;
  try {
    const [binRes, lmRes] = await Promise.all([
      fetch(assetUrl('/assets/models/face_projection.bin')),
      fetch(assetUrl('/assets/heads/landmarks.json')),
    ]);
    if (binRes.ok) {
      const buf = await binRes.arrayBuffer();
      const hdr = new Int32Array(buf, 0, 4);
      projection = { x0: hdr[0], y0: hdr[1], w: hdr[2], h: hdr[3], data: new Int16Array(buf, 16, hdr[2] * hdr[3] * 3) };
    }
    if (lmRes.ok) {
      landmarks = (await lmRes.json()) as Record<string, number[]>;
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

  // Affine: mesh (ex, ey) -> photo pixels, exact on both eyes and the mouth
  const eLx = lm[0] * pw, eLy = lm[1] * ph;
  const eRx = lm[2] * pw, eRy = lm[3] * ph;
  const mX = lm[4] * pw, mY = lm[5] * ph;
  const midX = (eLx + eRx) / 2, midY = (eLy + eRy) / 2;
  const ux = eRx - eLx, uy = eRy - eLy;
  const vx = (mX - midX) / MESH_MOUTH_EY, vy = (mY - midY) / MESH_MOUTH_EY;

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
  const CX = 0, CY = 0.42, RX = 1.12, RY_UP = 1.42, RY_DN = 1.55;
  const rgb = [0, 0, 0];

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
      sample(midX + ex * ux + ey * vx, midY + ex * uy + ey * vy, rgb);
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
    const r = sR[i], g = sG[i], b = sB[i];
    if (g > r - 2 || b > r + 6) continue; // green / blue backdrop -> never skin
    const sum = r + g + b + 1;
    const dch = Math.hypot(r / sum - rCr, g / sum - rCg) / 0.045;
    const lr = (0.299 * r + 0.587 * g + 0.114 * b) / rL;
    let w = Math.exp(-dch * dch) * smooth(0.3, 0.55, lr) * (1 - smooth(1.6, 2.0, lr));
    const ex = exA[i], ey = eyA[i];
    const feature =
      (Math.abs(ex) < 0.85 && ey > -0.5 && ey < 0.25) ||
      (Math.abs(ex) < 0.55 && ey > 0.65 && ey < 1.45) ||
      (Math.abs(ex) < 0.35 && ey >= 0.25 && ey <= 0.65);
    if (feature) w = Math.max(w, 0.85);
    sw[i] = w;
  }
  for (let pass = 0; pass < 3; pass++) {
    const tmp = new Float32Array(N);
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        let acc = 0;
        for (let oy = -2; oy <= 2; oy++) {
          const yy = Math.min(dh - 1, Math.max(0, y + oy));
          for (let ox = -2; ox <= 2; ox++) {
            const xx = Math.min(dw - 1, Math.max(0, x + ox));
            acc += sw[yy * dw + xx];
          }
        }
        tmp[y * dw + x] = acc / 25;
      }
    }
    sw = tmp;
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
  const gain = (p: number, b: number) => (n > 20 && p > 1 ? Math.min(1.35, Math.max(0.75, 1 + (b / p - 1) * 0.55)) : 1);
  const gr = gain(pr, br), gg = gain(pg, bg), gb = gain(pb, bb);

  // Pass 2: blend
  for (let i = 0; i < N; i++) {
    if (faA[i] < -9) continue;
    const nx = (exA[i] - CX) / RX, ny = (eyA[i] - CY) / (eyA[i] < CY ? RY_UP : RY_DN);
    const r = Math.hypot(nx, ny);
    const alpha = (1 - smooth(0.72, 1.0, r)) * smooth(0.12, 0.55, faA[i]) * sw[i];
    if (alpha <= 0.003) continue;
    const di = i * 4;
    dd[di] = dd[di] * (1 - alpha) + Math.min(255, sR[i] * gr) * alpha;
    dd[di + 1] = dd[di + 1] * (1 - alpha) + Math.min(255, sG[i] * gg) * alpha;
    dd[di + 2] = dd[di + 2] * (1 - alpha) + Math.min(255, sB[i] * gb) * alpha;
  }
  ctx.putImageData(dst, dx0, dy0);
  return true;
}
