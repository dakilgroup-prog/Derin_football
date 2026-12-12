import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    rawScanlines[rowStart] = 0; // Filter type None
    rgba.copy(rawScanlines, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(rawScanlines, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// 5x7 crisp bitmap font glyphs for "F", "P", "O"
const GLYPHS = {
  F: [
    '11111',
    '11000',
    '11000',
    '11110',
    '11000',
    '11000',
    '11000',
  ],
  P: [
    '11110',
    '11011',
    '11011',
    '11110',
    '11000',
    '11000',
    '11000',
  ],
  O: [
    '01110',
    '11011',
    '11011',
    '11011',
    '11011',
    '11011',
    '01110',
  ],
};

function renderFpoCrest(size, raw = false) {
  const rgba = Buffer.alloc(size * size * 4, 0);

  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = (y * size + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  // Draw rounded stadium shield crest
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1; // -1..+1
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1; // -1..+1

      // Shield taper curve
      const maxW = ny < 0.15 ? 0.86 : Math.max(0, 0.86 * (1 - Math.pow((ny - 0.15) / 0.82, 1.55)));
      const inTop = ny >= -0.88 && ny <= 0.94;
      if (!inTop || Math.abs(nx) > maxW) continue;

      const edgeDist = Math.min(maxW - Math.abs(nx), ny - -0.88, 0.94 - ny);
      if (edgeDist < 0.095) {
        // Metallic gold crest border
        const sheen = Math.round(35 * (1 - (nx + ny) * 0.5));
        setPx(x, y, Math.min(255, 235 + sheen), Math.min(255, 185 + sheen), 38, 255);
      } else {
        // Deep Champions Stadium navy-to-emerald turf gradient
        const t = (ny + 0.88) / 1.82;
        const stripe = Math.floor(((nx + 1) * 6)) % 2 === 0 ? 10 : 0;
        const r = Math.round(12 + t * 14);
        const g = Math.round(36 + t * (108 + stripe));
        const b = Math.round(82 - t * 44);
        setPx(x, y, r, g, b, 255);
      }
    }
  }

  // Draw glowing mini soccer ball emblem in upper shield
  const ballCx = size * 0.5;
  const ballCy = size * 0.30;
  const ballR = size * 0.145;
  for (let y = Math.floor(ballCy - ballR - 2); y <= Math.ceil(ballCy + ballR + 2); y++) {
    for (let x = Math.floor(ballCx - ballR - 2); x <= Math.ceil(ballCx + ballR + 2); x++) {
      const dx = x - ballCx;
      const dy = y - ballCy;
      const d = Math.hypot(dx, dy);
      if (d <= ballR) {
        const shade = 1 - (d / ballR) * 0.28;
        // Classic pentagon center + radial spokes
        const ang = Math.atan2(dy, dx);
        const spoke = Math.abs(Math.sin(ang * 2.5)) < 0.16 && d > ballR * 0.36;
        const isPent = d < ballR * 0.38 || spoke || d > ballR * 0.86;
        if (isPent) {
          setPx(x, y, 15, 23, 42, 255);
        } else {
          setPx(x, y, Math.round(248 * shade), Math.round(250 * shade), Math.round(252 * shade), 255);
        }
      }
    }
  }

  // Draw bold "FPO" typography across center-lower shield with dark drop shadow
  const letters = ['F', 'P', 'O'];
  const scale = Math.max(1, Math.round(size / 26));
  const charW = 5 * scale;
  const charH = 7 * scale;
  const gap = Math.max(1, Math.round(scale * 1.15));
  const totalW = letters.length * charW + (letters.length - 1) * gap;
  const startX = Math.round((size - totalW) / 2);
  const startY = Math.round(size * 0.51);

  const stampText = (ox, oy, r, g, b) => {
    letters.forEach((ch, idx) => {
      const glyph = GLYPHS[ch];
      const baseX = startX + idx * (charW + gap) + ox;
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                setPx(baseX + gx * scale + sx, startY + gy * scale + sy + oy, r, g, b, 255);
              }
            }
          }
        }
      }
    });
  };

  const shadowOff = Math.max(1, Math.round(scale * 0.45));
  stampText(shadowOff, shadowOff, 8, 12, 24);
  stampText(0, 0, 250, 252, 255);

  return raw ? rgba : encodeRgbaToPng(size, size, rgba);
}

function buildIcoFile(sizes) {
  const pngBuffers = sizes.map((s) => ({ size: s, buf: renderFpoCrest(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1 = ICO
  header.writeUInt16LE(pngBuffers.length, 4);

  const dirEntries = Buffer.alloc(16 * pngBuffers.length);
  let dataOffset = 6 + 16 * pngBuffers.length;

  pngBuffers.forEach((item, i) => {
    const pos = i * 16;
    dirEntries[pos] = item.size >= 256 ? 0 : item.size;
    dirEntries[pos + 1] = item.size >= 256 ? 0 : item.size;
    dirEntries[pos + 2] = 0;
    dirEntries[pos + 3] = 0;
    dirEntries.writeUInt16LE(1, pos + 4); // Color planes
    dirEntries.writeUInt16LE(32, pos + 6); // 32 bpp
    dirEntries.writeUInt32LE(item.buf.length, pos + 8);
    dirEntries.writeUInt32LE(dataOffset, pos + 12);
    dataOffset += item.buf.length;
  });

  return Buffer.concat([header, dirEntries, ...pngBuffers.map((x) => x.buf)]);
}

const outPath = path.resolve('public', 'fpo.ico');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const icoBuf = buildIcoFile([32, 48, 64, 256]);
fs.writeFileSync(outPath, icoBuf);
console.log(`[SUCCESS] Created custom multi-res FPO icon at ${outPath} (${icoBuf.length} bytes)`);

// Android / PWA home-screen icons (manifest.webmanifest) and the iOS touch icon.
// "maskable": crest at 72% on a solid navy square, so Android's circle/squircle crop never cuts it.
function renderMaskable(size) {
  const inner = Math.round(size * 0.72);
  const crest = renderFpoCrest(inner, true);
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) out.set([12, 26, 58, 255], i * 4);
  const off = Math.round((size - inner) / 2);
  for (let y = 0; y < inner; y++) {
    for (let x = 0; x < inner; x++) {
      const s = (y * inner + x) * 4;
      const a = crest[s + 3] / 255;
      const d = ((y + off) * size + (x + off)) * 4;
      for (let c = 0; c < 3; c++) out[d + c] = Math.round(crest[s + c] * a + out[d + c] * (1 - a));
    }
  }
  return encodeRgbaToPng(size, size, out);
}
const iconDir = path.resolve('public', 'icons');
fs.mkdirSync(iconDir, { recursive: true });
for (const s of [192, 512]) {
  fs.writeFileSync(path.join(iconDir, `icon-${s}.png`), renderFpoCrest(s));
  fs.writeFileSync(path.join(iconDir, `icon-maskable-${s}.png`), renderMaskable(s));
}
fs.writeFileSync(path.join(iconDir, 'apple-touch-icon.png'), renderMaskable(180));
console.log(`[SUCCESS] Wrote PWA icons to ${iconDir}`);
