import fs from 'node:fs';
import path from 'node:path';

const STAGING = path.resolve('assets_staging');
const PUBLIC_TEX = path.resolve('public', 'assets', 'textures');
const PUBLIC_HDR = path.resolve('public', 'assets', 'hdri');

fs.mkdirSync(STAGING, { recursive: true });
fs.mkdirSync(PUBLIC_TEX, { recursive: true });
fs.mkdirSync(PUBLIC_HDR, { recursive: true });

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function downloadFile(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    console.log(`[CACHED] ${path.basename(dest)}`);
    return true;
  }
  try {
    const buf = await fetchBuffer(url);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    console.log(`[OK] ${path.basename(dest)} (${(buf.length / 1024).toFixed(1)} KB)`);
    return true;
  } catch (err) {
    console.warn(`[WARN] Failed ${url}: ${err.message}`);
    return false;
  }
}

async function fetchPolyhavenHdri(assetId, outName) {
  try {
    const metaRes = await fetch(`https://api.polyhaven.com/files/${assetId}`, {
      headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' },
    });
    if (!metaRes.ok) return false;
    const meta = await metaRes.json();
    const hdrUrl = meta?.hdri?.['2k']?.hdr?.url || meta?.hdri?.['1k']?.hdr?.url;
    if (hdrUrl) {
      return await downloadFile(hdrUrl, path.join(PUBLIC_HDR, outName));
    }
  } catch (e) {
    console.warn(`[WARN] Polyhaven HDRI ${assetId}:`, e.message);
  }
  return false;
}

async function fetchPolyhavenTextureSet(assetId, prefix, resKey = '1k') {
  try {
    const metaRes = await fetch(`https://api.polyhaven.com/files/${assetId}`, {
      headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' },
    });
    if (!metaRes.ok) return false;
    const meta = await metaRes.json();
    const pickUrl = (mapObj) =>
      mapObj?.[resKey]?.jpg?.url ||
      mapObj?.[resKey]?.png?.url ||
      mapObj?.['1k']?.jpg?.url ||
      mapObj?.['2k']?.jpg?.url;

    const diffUrl = pickUrl(meta.Diffuse) || pickUrl(meta.col_1) || pickUrl(meta.Color);
    const normUrl = pickUrl(meta.nor_gl);
    const roughUrl = pickUrl(meta.Rough);

    if (diffUrl) await downloadFile(diffUrl, path.join(PUBLIC_TEX, `${prefix}_diff.jpg`));
    if (normUrl) await downloadFile(normUrl, path.join(PUBLIC_TEX, `${prefix}_norm.jpg`));
    if (roughUrl) await downloadFile(roughUrl, path.join(PUBLIC_TEX, `${prefix}_rough.jpg`));
    return Boolean(diffUrl);
  } catch (e) {
    console.warn(`[WARN] Polyhaven Tex ${assetId}:`, e.message);
    return false;
  }
}

async function main() {
  console.log('--- 1. Fetching Real Photographic Stadium HDRIs (Poly Haven CC0) ---');
  await fetchPolyhavenHdri('orlando_stadium', 'stadium_day_2k.hdr');
  await fetchPolyhavenHdri('stadium_01', 'stadium_dusk_2k.hdr');
  await fetchPolyhavenHdri('Preller_Drive', 'stadium_night_2k.hdr');

  console.log('--- 2. Finding & Fetching Scanned PBR Grass, Concrete, Fabric & Leather Maps ---');
  // Query Polyhaven grass textures list to pick valid asset IDs
  try {
    const texListRes = await fetch('https://api.polyhaven.com/assets?t=textures', {
      headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' },
    });
    if (texListRes.ok) {
      const allTex = await texListRes.json();
      const keys = Object.keys(allTex);
      const grassKey =
        keys.find((k) => /leave|lawn|grass/i.test(k) && !/rock|dead|path|brick/i.test(k)) ||
        keys.find((k) => /grass/i.test(k));
      const concreteKey =
        keys.find((k) => /^concrete_layers|^concrete_wall|^concrete_floor/i.test(k)) ||
        keys.find((k) => /concrete/i.test(k));
      const fabricKey =
        keys.find((k) => /fabric_pattern|knitted|cotton|denim/i.test(k)) ||
        keys.find((k) => /fabric/i.test(k));
      const leatherKey = keys.find((k) => /leather_white|leather_red|leather/i.test(k));

      console.log('Selected PolyHaven PBR sets:', { grassKey, concreteKey, fabricKey, leatherKey });
      if (grassKey) await fetchPolyhavenTextureSet(grassKey, 'turf', '2k');
      if (concreteKey) await fetchPolyhavenTextureSet(concreteKey, 'concrete', '1k');
      if (fabricKey) await fetchPolyhavenTextureSet(fabricKey, 'fabric', '1k');
      if (leatherKey) await fetchPolyhavenTextureSet(leatherKey, 'leather', '1k');
    }
  } catch (e) {
    console.warn('Polyhaven list error:', e.message);
  }

  console.log('--- 3. Fetching Candidate Realistic Human 3D Models & Head Scans ---');
  const candidates = [
    [
      'https://readyplayerme.github.io/visage/male.glb',
      path.join(STAGING, 'rpm_male.glb'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/LeePerrySmith/LeePerrySmith.glb',
      path.join(STAGING, 'LeePerrySmith.glb'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/LeePerrySmith/Map-COL.jpg',
      path.join(STAGING, 'LPS_Col.jpg'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/LeePerrySmith/Infinite-Level_02_Tangent_SmoothUV.jpg',
      path.join(STAGING, 'LPS_Norm.jpg'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/LeePerrySmith/Map-SPEC.jpg',
      path.join(STAGING, 'LPS_Spec.jpg'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb',
      path.join(STAGING, 'Soldier.glb'),
    ],
    [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Michelle.glb',
      path.join(STAGING, 'Michelle.glb'),
    ],
  ];

  for (const [url, dest] of candidates) {
    await downloadFile(url, dest);
  }

  // Also check ReadyPlayerMe open-source animation-library locomotion FBX/GLB list via GitHub API
  try {
    const ghRes = await fetch(
      'https://api.github.com/repos/readyplayerme/animation-library/contents/masculine/glb/locomotion',
      { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } }
    );
    if (ghRes.ok) {
      const items = await ghRes.json();
      console.log('RPM Masculine GLB Locomotion clips:', items.map((x) => x.name).slice(0, 20));
      for (const item of items) {
        if (/Idle|Jog|Run|Sprint|Walk|Jump|Strafe/i.test(item.name) && item.download_url) {
          await downloadFile(item.download_url, path.join(STAGING, 'mocap', item.name));
        }
      }
    } else {
      // Check root contents of animation-library
      const rootRes = await fetch(
        'https://api.github.com/repos/readyplayerme/animation-library/contents/masculine',
        { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } }
      );
      if (rootRes.ok) {
        const rootItems = await rootRes.json();
        console.log('RPM Masculine folders:', rootItems.map((x) => `${x.name} (${x.type})`));
      }
    }
  } catch (e) {
    console.warn('GitHub animation-library probe:', e.message);
  }
}

main();
