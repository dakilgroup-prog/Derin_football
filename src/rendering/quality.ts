/**
 * Render quality tier, decided once at start.
 * 'low' on phones and tablets (coarse pointer, small screen) or with ?quality=low; 'high' elsewhere or with ?quality=high.
 * Low: native-ish resolution capped at 1x (lowered further if the frame rate stays poor), no post-processing
 * (bloom, colour grade), no shadow maps (the players keep their soft contact shadows), fewer grass blades.
 */
export type QualityTier = 'high' | 'low';

function decide(): QualityTier {
  if (typeof window === 'undefined') return 'high';
  const forced = new URLSearchParams(window.location.search).get('quality');
  if (forced === 'low' || forced === 'high') return forced;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const longSide = Math.max(window.screen?.width ?? 0, window.screen?.height ?? 0);
  return coarse && longSide < 1600 ? 'low' : 'high';
}

export const QUALITY: QualityTier = decide();
export const IS_LOW_QUALITY = QUALITY === 'low';
