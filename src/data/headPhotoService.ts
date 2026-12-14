import { assetUrl } from '../assetUrl';
import { PlayerProfile } from '../types/game';
import { faceProjectionReady, getFaceLandmarks68 } from './faceProjection';

const STORAGE_KEY = 'fpo_wiki_headphotos_v3_local200';
const memoryPhotoCache = new Map<string, string>();
const instantPortraitCache = new Map<string, string>();
const loadedHeadImages = new Map<string, HTMLImageElement>();
const inFlightHeadImages = new Map<string, Promise<HTMLImageElement | null>>();
let fetchInFlight = false;

/**
 * Players with no free-licence photo on Wikimedia Commons. Their earlier photos had no known source
 * and were removed (see public/assets/heads/CREDITS.md); menus show the generated portrait and the
 * 3D head keeps its default skin.
 */
const NO_FREE_HEAD_PHOTO = new Set<string>(['ws_040', 'ws_061', 'ws_150', 'ws_159', 'ws_196']);

export function getLocalPlayerHeadPhotoUrl(playerId: string): string | undefined {
  if (/^ws_\d{3}$/.test(playerId) && !NO_FREE_HEAD_PHOTO.has(playerId)) {
    return assetUrl(`/assets/heads/${playerId}.jpg`);
  }
  return undefined;
}

const loadedFaceImages = new Map<string, HTMLImageElement>();
const inFlightFaceImages = new Map<string, Promise<HTMLImageElement | null>>();

/** High-resolution face crop for the 3D head (public/assets/faces/<id>.jpg), once loaded. */
export function getLoadedFaceTextureImage(playerId: string): HTMLImageElement | null {
  return getFaceLandmarks68(playerId) ? loadedFaceImages.get(playerId) || null : null;
}

/** Loads the player's high-resolution face crop; null when he has none (the 256px head photo is used instead). */
export function loadFaceTextureImage(playerId: string): Promise<HTMLImageElement | null> {
  const done = loadedFaceImages.get(playerId);
  if (done) return Promise.resolve(done);
  const pending = inFlightFaceImages.get(playerId);
  if (pending) return pending;
  const promise = faceProjectionReady.then(
    () =>
      new Promise<HTMLImageElement | null>((resolve) => {
        if (!getFaceLandmarks68(playerId) || typeof Image === 'undefined') return resolve(null);
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          inFlightFaceImages.delete(playerId);
          loadedFaceImages.set(playerId, img);
          resolve(img);
        };
        img.onerror = () => {
          inFlightFaceImages.delete(playerId);
          resolve(null);
        };
        img.src = assetUrl(`/assets/faces/${playerId}.jpg`);
      })
  );
  inFlightFaceImages.set(playerId, promise);
  return promise;
}

export function getLoadedHeadPhotoImage(playerId: string): HTMLImageElement | null {
  return loadedHeadImages.get(playerId) || null;
}

export function loadHeadPhotoImage(playerId: string): Promise<HTMLImageElement | null> {
  const existing = loadedHeadImages.get(playerId);
  if (existing) return Promise.resolve(existing);

  const pending = inFlightHeadImages.get(playerId);
  if (pending) return pending;

  const url = getCachedWikiHeadPhoto(playerId);
  if (!url || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      inFlightHeadImages.delete(playerId);
      if (img.naturalWidth > 16 && img.naturalHeight > 16) {
        loadedHeadImages.set(playerId, img);
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onerror = () => {
      inFlightHeadImages.delete(playerId);
      resolve(null);
    };
    img.src = url;
  });

  inFlightHeadImages.set(playerId, promise);
  return promise;
}

try {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    const parsed = JSON.parse(raw) as Record<string, string>;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('/assets/'))) {
        memoryPhotoCache.set(k, v.startsWith('/assets/') ? assetUrl(v) : v);
      }
    }
  }
} catch {
  // Ignore storage access warnings
}

export function getCachedWikiHeadPhoto(playerId: string): string | undefined {
  if (NO_FREE_HEAD_PHOTO.has(playerId)) return undefined; // an older live-fetched URL may still be in localStorage
  return getLocalPlayerHeadPhotoUrl(playerId) || memoryPhotoCache.get(playerId);
}

/**
 * Generates an instant, individualized high-detail portrait headshot DataURL matching the player's
 * skin complexion, hairstyle, hair color, beard/stubble/mask, eyes, and shirt number.
 */
export function getInstantPlayerPortraitUrl(
  player: PlayerProfile,
  kitPrimary = '#1d4ed8',
  kitSecondary = '#facc15'
): string {
  const key = `${player.id}|${kitPrimary}|${kitSecondary}`;
  const hit = instantPortraitCache.get(key);
  if (hit) return hit;

  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const ctx = c.getContext('2d')!;

  // Studio Spotlight Backdrop
  const bg = ctx.createRadialGradient(80, 68, 12, 80, 80, 96);
  bg.addColorStop(0, '#334155');
  bg.addColorStop(1, '#0f172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 160, 160);

  // Shoulders & Kit Collar
  ctx.fillStyle = kitPrimary;
  ctx.beginPath();
  ctx.moveTo(16, 160);
  ctx.quadraticCurveTo(32, 122, 80, 120);
  ctx.quadraticCurveTo(128, 122, 144, 160);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = kitSecondary;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(56, 124);
  ctx.quadraticCurveTo(80, 140, 104, 124);
  ctx.stroke();

  const skin = player.appearance.skinToneHex || '#e4b393';
  const hairCol = player.appearance.hairColorHex || '#1c1917';
  const hs = player.appearance.hairStyle;

  // Back hair volume for long / afro / curly hair
  if (hs === 'afro' || hs === 'curly') {
    ctx.fillStyle = hairCol;
    ctx.beginPath();
    ctx.arc(80, 56, hs === 'afro' ? 43 : 38, 0, Math.PI * 2);
    ctx.fill();
  } else if (hs === 'long') {
    ctx.fillStyle = hairCol;
    ctx.beginPath();
    ctx.roundRect(43, 36, 74, 78, 26);
    ctx.fill();
  }

  // Neck
  ctx.fillStyle = skin;
  ctx.fillRect(65, 102, 30, 26);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(65, 102, 30, 10);

  // Ears
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(47, 74, 6, 11, 0, 0, Math.PI * 2);
  ctx.ellipse(113, 74, 6, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Head Oval / Jawline
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.moveTo(49, 60);
  ctx.quadraticCurveTo(49, 28, 80, 28);
  ctx.quadraticCurveTo(111, 28, 111, 60);
  ctx.quadraticCurveTo(110, 96, 94, 108);
  ctx.quadraticCurveTo(80, 115, 66, 108);
  ctx.quadraticCurveTo(50, 96, 49, 60);
  ctx.closePath();
  ctx.fill();

  // Facial Hair (stubble, goatee, chin_strap, full_beard)
  const fh = player.appearance.facialHair || 'none';
  if (fh !== 'none') {
    ctx.save();
    ctx.fillStyle = hairCol;
    if (fh === 'stubble') {
      ctx.globalAlpha = 0.24;
      ctx.beginPath();
      ctx.moveTo(52, 78);
      ctx.quadraticCurveTo(53, 108, 80, 113);
      ctx.quadraticCurveTo(107, 108, 108, 78);
      ctx.quadraticCurveTo(95, 92, 80, 90);
      ctx.quadraticCurveTo(65, 92, 52, 78);
      ctx.fill();
    } else if (fh === 'full_beard' || fh === 'chin_strap') {
      ctx.globalAlpha = fh === 'full_beard' ? 0.85 : 0.72;
      ctx.beginPath();
      ctx.moveTo(50, 74);
      ctx.quadraticCurveTo(51, 109, 80, 114);
      ctx.quadraticCurveTo(109, 109, 110, 74);
      ctx.lineTo(104, 74);
      ctx.quadraticCurveTo(101, 99, 80, 102);
      ctx.quadraticCurveTo(59, 99, 56, 74);
      ctx.closePath();
      ctx.fill();
      if (fh === 'full_beard') {
        // Mustache + lower lip connection
        ctx.beginPath();
        ctx.roundRect(66, 86, 28, 6, 3);
        ctx.roundRect(72, 97, 16, 14, 5);
        ctx.fill();
      }
    } else if (fh === 'goatee') {
      ctx.globalAlpha = 0.82;
      ctx.beginPath();
      ctx.roundRect(67, 86, 26, 5, 2.5);
      ctx.arc(80, 107, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Protective Mask (e.g., Osimhen)
  if (player.appearance.faceAccessory === 'mask') {
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.roundRect(50, 58, 60, 24, 9);
    ctx.fill();
  }

  // Eyes & Irises
  const eyeCol =
    player.appearance.eyeTextureId?.includes('blue')
      ? '#3b82f6'
      : player.appearance.eyeTextureId?.includes('green')
      ? '#22c55e'
      : player.appearance.eyeTextureId?.includes('hazel')
      ? '#a16207'
      : '#3f2312';

  for (const ex of [66, 94]) {
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(ex, 68, 6.2, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = eyeCol;
    ctx.beginPath();
    ctx.arc(ex, 68, 3.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#020617';
    ctx.beginPath();
    ctx.arc(ex, 68, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eyebrows
  ctx.strokeStyle = hairCol;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(58, 61);
  ctx.quadraticCurveTo(66, 58, 73, 61);
  ctx.moveTo(87, 61);
  ctx.quadraticCurveTo(94, 58, 102, 61);
  ctx.stroke();

  // Nose & Mouth
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 68);
  ctx.lineTo(78, 81);
  ctx.lineTo(83, 82);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(136, 48, 48, 0.78)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(71, 94);
  ctx.quadraticCurveTo(80, 97, 89, 94);
  ctx.stroke();

  // Top Hair Crown
  if (hs !== 'bald') {
    ctx.fillStyle = hairCol;
    ctx.globalAlpha = hs === 'buzz' ? 0.52 : 1.0;
    ctx.beginPath();
    ctx.moveTo(48, 60);
    ctx.quadraticCurveTo(47, 24, 80, 23);
    ctx.quadraticCurveTo(113, 24, 112, 60);
    if (hs === 'fade' || hs === 'buzz') {
      ctx.quadraticCurveTo(100, 40, 80, 41);
      ctx.quadraticCurveTo(60, 40, 48, 60);
    } else {
      ctx.quadraticCurveTo(98, 35, 80, 38);
      ctx.quadraticCurveTo(62, 35, 48, 60);
    }
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1.0;
  }

  const url = c.toDataURL('image/png');
  instantPortraitCache.set(key, url);
  return url;
}

/**
 * Fetches real Wikimedia Commons head photos for all 200 world-famous players in 5 batched MediaWiki CORS requests (~350ms total),
 * caching them in localStorage and invoking `onBatchLoaded` so active `<img data-head-pid="...">` elements upgrade live!
 */
export async function prefetchWorldPlayerHeadPhotos(
  players: PlayerProfile[],
  onBatchLoaded?: (updatedIds: string[]) => void
): Promise<void> {
  if (fetchInFlight || typeof window === 'undefined') return;
  const missing = players.filter(
    // players on the no-free-photo list are not fetched live either: only credited photos are shown
    (p) => p.wikiSlug && !NO_FREE_HEAD_PHOTO.has(p.id) && !getLocalPlayerHeadPhotoUrl(p.id) && !memoryPhotoCache.has(p.id)
  );
  if (missing.length === 0) return;

  fetchInFlight = true;
  try {
    const chunkSize = 40;
    for (let i = 0; i < missing.length; i += chunkSize) {
      const slice = missing.slice(i, i + chunkSize);
      const slugToPlayers = new Map<string, PlayerProfile[]>();
      for (const p of slice) {
        const cleanTitle = decodeURIComponent(p.wikiSlug!).replace(/_/g, ' ');
        const list = slugToPlayers.get(cleanTitle) || [];
        list.push(p);
        slugToPlayers.set(cleanTitle, list);
      }

      const titlesParam = Array.from(slugToPlayers.keys()).join('|');
      const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=240&redirects=1&format=json&origin=*&titles=${encodeURIComponent(
        titlesParam
      )}`;

      try {
        const res = await fetch(apiUrl);
        if (!res.ok) continue;
        const data = (await res.json()) as {
          query?: {
            normalized?: Array<{ from: string; to: string }>;
            redirects?: Array<{ from: string; to: string }>;
            pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>;
          };
        };

        const forwardMap = new Map<string, string>();
        for (const n of data.query?.normalized || []) forwardMap.set(n.from, n.to);
        const redirectMap = new Map<string, string>();
        for (const r of data.query?.redirects || []) redirectMap.set(r.from, r.to);

        const resolveFinalTitle = (orig: string): string => {
          const step1 = forwardMap.get(orig) || orig;
          return redirectMap.get(step1) || step1;
        };

        const titleToThumb = new Map<string, string>();
        for (const pg of Object.values(data.query?.pages || {})) {
          if (pg.title && pg.thumbnail?.source) {
            titleToThumb.set(pg.title.toLowerCase(), pg.thumbnail.source);
          }
        }

        const updatedIds: string[] = [];
        for (const [origTitle, pList] of slugToPlayers.entries()) {
          const finalT = resolveFinalTitle(origTitle).toLowerCase();
          const thumb = titleToThumb.get(finalT) || titleToThumb.get(origTitle.toLowerCase());
          if (thumb) {
            for (const pl of pList) {
              memoryPhotoCache.set(pl.id, thumb);
              updatedIds.push(pl.id);
            }
          }
        }

        if (updatedIds.length > 0) {
          onBatchLoaded?.(updatedIds);
        }
      } catch {
        // Ignore single batch network hiccup; instant studio portraits remain displayed
      }
    }

    try {
      const serializable: Record<string, string> = {};
      for (const [k, v] of memoryPhotoCache.entries()) {
        serializable[k] = v;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // Ignore quota warning
    }
  } finally {
    fetchInFlight = false;
  }
}
