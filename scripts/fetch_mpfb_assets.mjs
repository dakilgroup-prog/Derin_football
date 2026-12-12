import fs from 'node:fs';
import path from 'node:path';

const STAGING_MH = path.resolve('assets_staging', 'makehuman');

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function download(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 256) return;
  const res = await fetch(url, { headers: { 'User-Agent': 'FPO-3D-Soccer-Builder/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  console.log(`[OK] ${path.relative(process.cwd(), dest)} (${(buf.length / 1024).toFixed(1)} KB)`);
}

async function main() {
  // Check both makehuman/data and mpfb2/src/mpfb/data!
  const mhData = await fetchJson('https://api.github.com/repos/makehumancommunity/makehuman/contents/makehuman/data');
  console.log('makehuman/data folders:', mhData.map((x) => x.name));

  let mpfbRootUrl = 'https://api.github.com/repos/makehumancommunity/mpfb2/contents/src/mpfb/data';
  try {
    const mpfbData = await fetchJson(mpfbRootUrl);
    console.log('mpfb2/data folders:', mpfbData.map((x) => x.name));

    // 1. Check rigs & pre-authored vertex weights for base.obj!
    const rigs = await fetchJson(`${mpfbRootUrl}/rigs/standard`);
    console.log('mpfb2 standard rigs:', rigs.map((x) => x.name));
    for (const r of rigs) {
      if (/game_engine|mixamo|default/i.test(r.name) && r.download_url) {
        await download(r.download_url, path.join(STAGING_MH, 'rigs', r.name));
      }
    }

    // 2. Check skins in mpfb2 or makehuman/data/textures
    for (const skinBase of [`${mpfbRootUrl}/skins`, 'https://api.github.com/repos/makehumancommunity/makehuman/contents/makehuman/data/textures']) {
      try {
        const list = await fetchJson(skinBase);
        console.log(`Listing ${skinBase.split('/').slice(-2).join('/')}:`, list.map((x) => `${x.name}(${x.type})`));
        for (const item of list) {
          if (item.type === 'dir' && /male|default|eye|skin|young/i.test(item.name)) {
            const sub = await fetchJson(item.url);
            for (const f of sub) {
              if (f.type === 'file' && /\.(png|jpg|mhmat)$/i.test(f.name) && f.download_url) {
                await download(f.download_url, path.join(STAGING_MH, 'skins', item.name, f.name));
              }
            }
          } else if (item.type === 'file' && /\.(png|jpg)$/i.test(item.name) && item.download_url) {
            await download(item.download_url, path.join(STAGING_MH, 'textures', item.name));
          }
        }
      } catch (e) {
        console.warn('Skin check:', e.message);
      }
    }

    // 3. Download male + muscularity + facial morph targets!
    for (const tBase of [
      `${mpfbRootUrl}/targets/macrodetails`,
      `${mpfbRootUrl}/targets/macrodetails/height`,
      `${mpfbRootUrl}/targets/macrodetails/proportions`,
      'https://api.github.com/repos/makehumancommunity/makehuman/contents/makehuman/data/targets/macrodetails',
    ]) {
      try {
        const list = await fetchJson(tBase);
        console.log(`Targets in ${tBase.split('/').slice(-2).join('/')}:`, list.slice(0, 18).map((x) => x.name));
        for (const f of list) {
          if (f.type === 'file' && /male-young|universal-male|muscle|weight|caucasian-male|african-male|asian-male/i.test(f.name) && f.download_url) {
            await download(f.download_url, path.join(STAGING_MH, 'targets', f.name));
          }
        }
      } catch {
        // ignore missing sub-path
      }
    }
  } catch (e) {
    console.warn('MPFB2 probe error:', e.message);
  }
}

main();
