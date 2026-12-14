// Shared helpers for head-photo tooling: face detection (face-api, 68 landmarks),
// framing crop that matches the existing ws_*.jpg heads, JPEG encode/decode.
// Formerly the scratch script detect.js in Antigravity's brain folder.
const fs = require('fs');
const path = require('path');
const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
const jpeg = require('jpeg-js');

const ROOT = path.resolve(__dirname, '..', '..');
const HEADS = path.join(ROOT, 'public', 'assets', 'heads');
const LANDMARKS = path.join(HEADS, 'landmarks.json');
const MODEL = path.join(__dirname, 'node_modules', '@vladmandic', 'face-api', 'model');

// Median framing of the 191 heads that already had landmarks (fractions of the 256px square).
const FRAME = { eyeDist: 0.172, eyeMidX: 0.5, eyeMidY: 0.404, size: 256 };

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      require('@tensorflow/tfjs-backend-wasm');
      await faceapi.tf.setBackend('wasm');
      await faceapi.tf.ready();
      await faceapi.nets.ssdMobilenetv1.loadFromDisk(MODEL);
      await faceapi.nets.faceLandmark68Net.loadFromDisk(MODEL);
    })();
  }
  return ready;
}

/** JPEG or PNG buffer -> int32 RGB tensor. */
function decodeImage(buf) {
  const isPng = buf.slice(0, 4).toString('hex') === '89504e47';
  const raw = isPng
    ? require('pngjs').PNG.sync.read(buf) // RGBA, 8-bit
    : jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024 });
  const { width: w, height: h, data } = raw;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < data.length; i += 4) { rgb[j++] = data[i]; rgb[j++] = data[i + 1]; rgb[j++] = data[i + 2]; }
  return { w, h, tensor: faceapi.tf.tensor3d(rgb, [h, w, 3], 'int32') };
}

function encodeJpeg(rgbFloat, w, h, quality = 90) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0, j = 0; j < rgba.length; i += 3) {
    rgba[j++] = rgbFloat[i]; rgba[j++] = rgbFloat[i + 1]; rgba[j++] = rgbFloat[i + 2]; rgba[j++] = 255;
  }
  return jpeg.encode({ data: rgba, width: w, height: h }, quality).data;
}

const avg = (p, a, b) => {
  let x = 0, y = 0;
  for (let k = a; k <= b; k++) { x += p[k].x; y += p[k].y; }
  const n = b - a + 1;
  return [x / n, y / n];
};

/** Faces with eye/mouth centres, yaw proxy and size, largest first. */
async function detectFaces(tensor, minConfidence = 0.15) {
  await init();
  const dets = await faceapi.detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence })).withFaceLandmarks();
  return dets.map((d) => {
    const p = d.landmarks.positions;
    const le = avg(p, 36, 41), re = avg(p, 42, 47), mo = avg(p, 60, 67);
    const eyeMid = [(le[0] + re[0]) / 2, (le[1] + re[1]) / 2];
    const eyeDist = Math.hypot(re[0] - le[0], re[1] - le[1]);
    const nose = p[30];
    return {
      score: d.detection.score,
      pts: p.map((q) => [q.x, q.y]), // all 68 landmarks (source pixels)
      le, re, mo, eyeMid, eyeDist,
      yaw: (nose.x - eyeMid[0]) / eyeDist, // ~0 when the face looks at the camera
      roll: (Math.atan2(re[1] - le[1], re[0] - le[0]) * 180) / Math.PI,
    };
  }).sort((a, b) => b.eyeDist - a.eyeDist);
}

/** Landmark entry in landmarks.json format: [leX, leY, reX, reY, mouthX, mouthY] as 0..1 fractions. */
async function landmarksEntry(jpegBuf) {
  await init(); // the wasm backend must exist before any tensor is created
  const { w, h, tensor } = decodeImage(jpegBuf);
  try {
    const faces = await detectFaces(tensor);
    if (!faces.length) return null;
    const f = faces[0];
    const r4 = (v) => Math.round(v * 10000) / 10000;
    return [f.le[0] / w, f.le[1] / h, f.re[0] / w, f.re[1] / h, f.mo[0] / w, f.mo[1] / h].map(r4);
  } finally {
    tensor.dispose();
  }
}

/** Square crop framed like the existing heads, returned as a 256px JPEG plus how much of it lies outside the source. */
function cropHead(tensor, w, h, face) {
  const tf = faceapi.tf;
  return tf.tidy(() => {
    let img = tensor.toFloat().expandDims(0);
    let S = face.eyeDist / FRAME.eyeDist;
    let k = 1, iw = w, ih = h;
    while (S * k > FRAME.size * 2) { // area-average halving avoids aliasing on big downscales
      img = tf.avgPool(img, 2, 2, 'valid');
      k /= 2; iw = Math.floor(iw / 2); ih = Math.floor(ih / 2);
    }
    const Sk = S * k;
    let x1 = face.eyeMid[0] * k - FRAME.eyeMidX * Sk, y1 = face.eyeMid[1] * k - FRAME.eyeMidY * Sk;
    // slide the square back inside the photo (face slightly off-centre) instead of padding with black
    const slide = (v, size) => (Sk <= size ? Math.min(Math.max(v, 0), size - Sk) : v);
    x1 = slide(x1, iw); y1 = slide(y1, ih);
    const box = [[y1 / ih, x1 / iw, (y1 + Sk) / ih, (x1 + Sk) / iw]];
    const out = tf.image.cropAndResize(img, box, [0], [FRAME.size, FRAME.size], 'bilinear', 0).clipByValue(0, 255);
    const ix = Math.max(0, Math.min(iw, x1 + Sk) - Math.max(0, x1)), iy = Math.max(0, Math.min(ih, y1 + Sk) - Math.max(0, y1));
    const r4 = (v) => Math.round(v * 10000) / 10000;
    const toCrop = (p) => [(p[0] * k - x1) / Sk, (p[1] * k - y1) / Sk];
    return {
      jpeg: encodeJpeg(out.dataSync(), FRAME.size, FRAME.size),
      outside: 1 - (ix * iy) / (Sk * Sk),
      upscale: FRAME.size / S,
      // source landmarks mapped into the crop; used when re-detection on the small crop fails
      geoLandmarks: [...toCrop(face.le), ...toCrop(face.re), ...toCrop(face.mo)].map(r4),
    };
  });
}

/**
 * Rotates a tilted photo around the eye centre so the eyes are level, then re-detects.
 * Returns { tensor, face, rotated } (tensor is a new one when rotated; caller disposes it).
 */
async function levelFace(tensor, w, h, face) {
  if (Math.abs(face.roll) < 4) return { tensor, face, rotated: 0 };
  const tf = faceapi.tf;
  const near = (f) => Math.hypot(f.eyeMid[0] - face.eyeMid[0], f.eyeMid[1] - face.eyeMid[1]);
  let best = null;
  for (const sign of [1, -1]) { // tfjs' rotation sign convention is checked empirically
    const rot = tf.tidy(() => tf.image
      .rotateWithOffset(tensor.toFloat().expandDims(0), (sign * face.roll * Math.PI) / 180, 0, [face.eyeMid[0] / w, face.eyeMid[1] / h])
      .squeeze().round().toInt());
    const f = (await detectFaces(rot, 0.3)).sort((a, b) => near(a) - near(b))[0];
    if (f && near(f) < face.eyeDist && Math.abs(f.roll) < Math.abs(face.roll) && (!best || Math.abs(f.roll) < Math.abs(best.face.roll))) {
      if (best) best.tensor.dispose();
      best = { tensor: rot, face: f, rotated: +(sign * face.roll).toFixed(1) };
    } else rot.dispose();
  }
  return best || { tensor, face, rotated: 0 };
}

function readLandmarks() { return JSON.parse(fs.readFileSync(LANDMARKS, 'utf8')); }
function writeLandmarks(obj) {
  const sorted = {};
  for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
  fs.writeFileSync(LANDMARKS, JSON.stringify(sorted));
}

module.exports = { ROOT, HEADS, LANDMARKS, FRAME, init, decodeImage, detectFaces, landmarksEntry, cropHead, levelFace, readLandmarks, writeLandmarks };
