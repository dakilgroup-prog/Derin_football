import fs from 'node:fs';
import path from 'node:path';

const STAGING_MH = path.resolve('assets_staging', 'makehuman');
const PUBLIC_TEX = path.resolve('public', 'assets', 'textures');
fs.mkdirSync(STAGING_MH, { recursive: true });

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  console.log(`[OK] ${path.relative(process.cwd(), dest)} (${(buf.length / 1024).toFixed(1)} KB)`);
}

async function main() {
  // 1. Replace turf_* with lush green PolyHaven grass ('sparse_grass' or 'forrest_ground_01')
  for (const slug of ['sparse_grass', 'grass_path_2']) {
    try {
      const meta = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
      const pick = (m) => m?.['2k']?.jpg?.url || m?.['1k']?.jpg?.url;
      const d = pick(meta.Diffuse) || pick(meta.col_1);
      const n = pick(meta.nor_gl);
      const r = pick(meta.Rough);
      if (d) {
        await download(d, path.join(PUBLIC_TEX, 'turf_diff.jpg'));
        if (n) await download(n, path.join(PUBLIC_TEX, 'turf_norm.jpg'));
        if (r) await download(r, path.join(PUBLIC_TEX, 'turf_rough.jpg'));
        console.log(`[TURF] Installed green grass PBR set from ${slug}`);
        break;
      }
    } catch (e) {
      console.warn(`Polyhaven ${slug}:`, e.message);
    }
  }

  // 2. Inspect & download MakeHuman CC0 realistic anatomical human mesh, photographic skins, eyes & male morphs!
  const ghBase = 'https://api.github.com/repos/makehumancommunity/makehuman/contents/makehuman/data';
  const rawBase = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/master/makehuman/data';

  await download(`${rawBase}/3dobjs/base.obj`, path.join(STAGING_MH, 'base.obj'));

  // List skins directory
  const skins = await fetchJson(`${ghBase}/skins`);
  console.log('Available MakeHuman Photographic Skins:', skins.map((s) => s.name));
  for (const s of skins) {
    if (/male/i.test(s.name) || /default/i.test(s.name)) {
      const files = await fetchJson(s.url);
      for (const f of files) {
        if (/\.(png|jpg|mhmat)$/i.test(f.name) && f.download_url) {
          await download(f.download_url, path.join(STAGING_MH, 'skins', s.name, f.name));
        }
      }
    }
  }

  // List eyes directory
  try {
    const eyes = await fetchJson(`${ghBase}/eyes`);
    console.log('MakeHuman Eyes folders:', eyes.map((e) => e.name));
    for (const e of eyes.slice(0, 4)) {
      if (e.type === 'dir') {
        const files = await fetchJson(e.url);
        for (const f of files) {
          if (/\.(png|jpg)$/i.test(f.name) && f.download_url) {
            await download(f.download_url, path.join(STAGING_MH, 'eyes', e.name, f.name));
          }
        }
      } else if (/\.(png|jpg)$/i.test(e.name) && e.download_url) {
        await download(e.download_url, path.join(STAGING_MH, 'eyes', e.name));
      }
    }
  } catch (e) {
    console.warn('Eyes probe:', e.message);
  }

  // Fetch key male + muscularity morph targets (.target) so base.obj morphs into an athletic male footballer!
  try {
    const macroTargets = await fetchJson(`${ghBase}/targets/macrodetails`);
    console.log('Macro targets:', macroTargets.map((t) => t.name));
    for (const t of macroTargets) {
      if (/male|muscle|weight|proportion|african|asian|caucasian/i.test(t.name) && t.download_url) {
        await download(t.download_url, path.join(STAGING_MH, 'targets', t.name));
      }
    }
  } catch (e) {
    console.warn('Macro targets probe:', e.message);
  }

  // Also check hair & eyebrows in MakeHuman data
  for (const folder of ['hair', 'eyebrows']) {
    try {
      const list = await fetchJson(`${ghBase}/${folder}`);
      console.log(`MakeHuman ${folder}:`, list.map((x) => x.name));
      for (const item of list.slice(0, 3)) {
        if (item.type === 'dir') {
          const sub = await fetchJson(item.url);
          for (const f of sub) {
            if (/\.(obj|mhclo|png|jpg)$/i.test(f.name) && f.download_url) {
              await download(f.download_url, path.join(STAGING_MH, folder, item.name, f.name));
            }
          }
        }
      }
    } catch (e) {
      console.warn(`${folder} probe:`, e.message);
    }
  }
}

main();
