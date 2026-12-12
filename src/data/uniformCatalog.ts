import { KitPatternType, UniformConfig } from '../types/game';

/**
 * 50 Distinct World Football Uniforms across 12 Authentic Pro-Kit Graphic Patterns.
 * Used both in the Scrollable 50-Uniform Selection Panel AND baked directly onto 1024x1024 3D Jersey/Shorts/Socks UV Maps.
 */
export const UNIFORM_CATALOG: UniformConfig[] = [
  { id: 'kit_01', numberIndex: 1, name: 'Madrid Royal White & Gold', styleLabel: 'Tailored Pinstripes', pattern: 'pinstripes', primaryColor: '#f8fafc', secondaryColor: '#d97706', accentColor: '#1e293b', shortsColor: '#f8fafc', socksColor: '#f8fafc', gkColor: '#16a34a' },
  { id: 'kit_02', numberIndex: 2, name: 'Catalonia Blaugrana', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#1d4ed8', secondaryColor: '#be123c', accentColor: '#facc15', shortsColor: '#1e3a8a', socksColor: '#1d4ed8', gkColor: '#22c55e' },
  { id: 'kit_03', numberIndex: 3, name: 'Istanbul Red & Gold Halves', styleLabel: 'Classic Split Halves', pattern: 'halves', primaryColor: '#b91c1c', secondaryColor: '#f59e0b', accentColor: '#ffffff', shortsColor: '#f8fafc', socksColor: '#b91c1c', gkColor: '#16a34a' },
  { id: 'kit_04', numberIndex: 4, name: 'Kadikoy Navy & Canary', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#172554', secondaryColor: '#facc15', accentColor: '#ffffff', shortsColor: '#f8fafc', socksColor: '#172554', gkColor: '#10b981' },
  { id: 'kit_05', numberIndex: 5, name: 'Bosphorus Black Eagles', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#111827', secondaryColor: '#f8fafc', accentColor: '#dc2626', shortsColor: '#f8fafc', socksColor: '#111827', gkColor: '#22c55e' },
  { id: 'kit_06', numberIndex: 6, name: 'Black Sea Claret & Sky', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#7f1d1d', secondaryColor: '#38bdf8', accentColor: '#f8fafc', shortsColor: '#7f1d1d', socksColor: '#38bdf8', gkColor: '#eab308' },
  { id: 'kit_07', numberIndex: 7, name: 'Crescent National Crimson', styleLabel: 'Center Chest Band', pattern: 'hoops', primaryColor: '#dc2626', secondaryColor: '#ffffff', accentColor: '#f8fafc', shortsColor: '#dc2626', socksColor: '#dc2626', gkColor: '#0ea5e9' },
  { id: 'kit_08', numberIndex: 8, name: 'Manchester Sky Citizens', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#38bdf8', secondaryColor: '#ffffff', accentColor: '#1e3a8a', shortsColor: '#ffffff', socksColor: '#38bdf8', gkColor: '#f97316' },
  { id: 'kit_09', numberIndex: 9, name: 'Merseyside Anfield Red', styleLabel: 'Gold Pinstripes', pattern: 'pinstripes', primaryColor: '#b91c1c', secondaryColor: '#fde047', accentColor: '#ffffff', shortsColor: '#b91c1c', socksColor: '#b91c1c', gkColor: '#10b981' },
  { id: 'kit_10', numberIndex: 10, name: 'North London Cannon', styleLabel: 'Raglan White Sleeves', pattern: 'raglan_sleeves', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#fbbf24', shortsColor: '#f8fafc', socksColor: '#dc2626', gkColor: '#22c55e' },
  { id: 'kit_11', numberIndex: 11, name: 'West London Royal Blue', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#1d4ed8', secondaryColor: '#ffffff', accentColor: '#facc15', shortsColor: '#1d4ed8', socksColor: '#ffffff', gkColor: '#f59e0b' },
  { id: 'kit_12', numberIndex: 12, name: 'Old Trafford Red Devils', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#dc2626', secondaryColor: '#111827', accentColor: '#ffffff', shortsColor: '#ffffff', socksColor: '#111827', gkColor: '#16a34a' },
  { id: 'kit_13', numberIndex: 13, name: 'Tyneside Magpie Stripes', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#0f172a', secondaryColor: '#f8fafc', accentColor: '#38bdf8', shortsColor: '#0f172a', socksColor: '#0f172a', gkColor: '#22c55e' },
  { id: 'kit_14', numberIndex: 14, name: 'Midlands Claret & Blue', styleLabel: 'Raglan Sky Sleeves', pattern: 'raglan_sleeves', primaryColor: '#7f1d1d', secondaryColor: '#7dd3fc', accentColor: '#ffffff', shortsColor: '#ffffff', socksColor: '#7dd3fc', gkColor: '#22c55e' },
  { id: 'kit_15', numberIndex: 15, name: 'Bavaria Munich Crimson', styleLabel: 'Chevron Crest Weave', pattern: 'chevron', primaryColor: '#dc2626', secondaryColor: '#ffffff', accentColor: '#991b1b', shortsColor: '#dc2626', socksColor: '#dc2626', gkColor: '#06b6d4' },
  { id: 'kit_16', numberIndex: 16, name: 'Westphalia Cyber Volt', styleLabel: 'Diagonal Sash', pattern: 'sash', primaryColor: '#facc15', secondaryColor: '#0f172a', accentColor: '#0f172a', shortsColor: '#0f172a', socksColor: '#facc15', gkColor: '#f97316' },
  { id: 'kit_17', numberIndex: 17, name: 'Rhine Werkself Black & Red', styleLabel: 'Modern Gradient Fade', pattern: 'gradient', primaryColor: '#111827', secondaryColor: '#dc2626', accentColor: '#f8fafc', shortsColor: '#111827', socksColor: '#dc2626', gkColor: '#22c55e' },
  { id: 'kit_18', numberIndex: 18, name: 'Milano Rossoneri', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#dc2626', secondaryColor: '#090d16', accentColor: '#ffffff', shortsColor: '#090d16', socksColor: '#090d16', gkColor: '#eab308' },
  { id: 'kit_19', numberIndex: 19, name: 'Milano Nerazzurri', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#1d4ed8', secondaryColor: '#090d16', accentColor: '#facc15', shortsColor: '#090d16', socksColor: '#1d4ed8', gkColor: '#f97316' },
  { id: 'kit_20', numberIndex: 20, name: 'Torino Bianconeri', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#f8fafc', secondaryColor: '#0f172a', accentColor: '#eab308', shortsColor: '#0f172a', socksColor: '#f8fafc', gkColor: '#22c55e' },
  { id: 'kit_21', numberIndex: 21, name: 'Vesuvio Napoli Azure', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#0284c7', secondaryColor: '#ffffff', accentColor: '#38bdf8', shortsColor: '#ffffff', socksColor: '#0284c7', gkColor: '#eab308' },
  { id: 'kit_22', numberIndex: 22, name: 'Roma Imperial Lupo', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#881337', secondaryColor: '#f59e0b', accentColor: '#fde047', shortsColor: '#881337', socksColor: '#881337', gkColor: '#10b981' },
  { id: 'kit_23', numberIndex: 23, name: 'Paris Hechter Midnight', styleLabel: 'Center Hechter Band', pattern: 'center_band', primaryColor: '#172554', secondaryColor: '#dc2626', accentColor: '#ffffff', shortsColor: '#172554', socksColor: '#172554', gkColor: '#22c55e' },
  { id: 'kit_24', numberIndex: 24, name: 'Monte Carlo Principality', styleLabel: 'Diagonal Split Sash', pattern: 'sash', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#d97706', shortsColor: '#f8fafc', socksColor: '#f8fafc', gkColor: '#eab308' },
  { id: 'kit_25', numberIndex: 25, name: 'Marseille Riviera White', styleLabel: 'Nordic Sky Cross', pattern: 'cross', primaryColor: '#f8fafc', secondaryColor: '#38bdf8', accentColor: '#0284c7', shortsColor: '#f8fafc', socksColor: '#38bdf8', gkColor: '#f59e0b' },
  { id: 'kit_26', numberIndex: 26, name: 'Madrid Colchoneros', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#1d4ed8', shortsColor: '#1d4ed8', socksColor: '#dc2626', gkColor: '#22c55e' },
  { id: 'kit_27', numberIndex: 27, name: 'Amsterdam Lancer Red Band', styleLabel: 'Wide Center Band', pattern: 'center_band', primaryColor: '#f8fafc', secondaryColor: '#dc2626', accentColor: '#dc2626', shortsColor: '#f8fafc', socksColor: '#f8fafc', gkColor: '#0ea5e9' },
  { id: 'kit_28', numberIndex: 28, name: 'Rotterdam De Kuip Halves', styleLabel: 'Classic Split Halves', pattern: 'halves', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#0f172a', shortsColor: '#0f172a', socksColor: '#0f172a', gkColor: '#22c55e' },
  { id: 'kit_29', numberIndex: 29, name: 'Lisbon Eagles Red', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#e11d48', secondaryColor: '#ffffff', accentColor: '#facc15', shortsColor: '#ffffff', socksColor: '#e11d48', gkColor: '#06b6d4' },
  { id: 'kit_30', numberIndex: 30, name: 'Lisbon Emerald Hoops', styleLabel: 'Horizontal Hoops', pattern: 'hoops', primaryColor: '#16a34a', secondaryColor: '#f8fafc', accentColor: '#0f172a', shortsColor: '#0f172a', socksColor: '#16a34a', gkColor: '#eab308' },
  { id: 'kit_31', numberIndex: 31, name: 'Porto Dragao Stripes', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#1d4ed8', secondaryColor: '#f8fafc', accentColor: '#facc15', shortsColor: '#1d4ed8', socksColor: '#f8fafc', gkColor: '#f97316' },
  { id: 'kit_32', numberIndex: 32, name: 'Glasgow Clover Hoops', styleLabel: 'Horizontal Hoops', pattern: 'hoops', primaryColor: '#15803d', secondaryColor: '#ffffff', accentColor: '#facc15', shortsColor: '#ffffff', socksColor: '#ffffff', gkColor: '#f59e0b' },
  { id: 'kit_33', numberIndex: 33, name: 'Brasil Selecao Canary', styleLabel: 'Green Trim Pro', pattern: 'solid_pro', primaryColor: '#facc15', secondaryColor: '#15803d', accentColor: '#1d4ed8', shortsColor: '#1d4ed8', socksColor: '#ffffff', gkColor: '#0d9488' },
  { id: 'kit_34', numberIndex: 34, name: 'Argentina Albiceleste', styleLabel: 'Vertical Stripes', pattern: 'vertical_stripes', primaryColor: '#7dd3fc', secondaryColor: '#ffffff', accentColor: '#0f172a', shortsColor: '#0f172a', socksColor: '#ffffff', gkColor: '#16a34a' },
  { id: 'kit_35', numberIndex: 35, name: 'France Les Bleus Tricolore', styleLabel: 'Midnight & Gold', pattern: 'pinstripes', primaryColor: '#1e3a8a', secondaryColor: '#f59e0b', accentColor: '#ef4444', shortsColor: '#ffffff', socksColor: '#dc2626', gkColor: '#eab308' },
  { id: 'kit_36', numberIndex: 36, name: 'Germany Mannschaft Chevron', styleLabel: 'Chest V-Chevron', pattern: 'chevron', primaryColor: '#f8fafc', secondaryColor: '#0f172a', accentColor: '#dc2626', shortsColor: '#0f172a', socksColor: '#f8fafc', gkColor: '#ef4444' },
  { id: 'kit_37', numberIndex: 37, name: 'Croatia Vatreni Checkers', styleLabel: 'Red & White Checkers', pattern: 'checkered', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#1d4ed8', shortsColor: '#f8fafc', socksColor: '#1d4ed8', gkColor: '#10b981' },
  { id: 'kit_38', numberIndex: 38, name: 'Oranje Total Football', styleLabel: 'Geometric Gradient', pattern: 'gradient', primaryColor: '#f97316', secondaryColor: '#ea580c', accentColor: '#0f172a', shortsColor: '#f97316', socksColor: '#f97316', gkColor: '#06b6d4' },
  { id: 'kit_39', numberIndex: 39, name: 'Italia Azzurri Savoia', styleLabel: 'Pro Jacquard Solid', pattern: 'solid_pro', primaryColor: '#2563eb', secondaryColor: '#ffffff', accentColor: '#16a34a', shortsColor: '#ffffff', socksColor: '#2563eb', gkColor: '#eab308' },
  { id: 'kit_40', numberIndex: 40, name: 'Portugal Lusitano', styleLabel: 'Split Crimson & Pine', pattern: 'halves', primaryColor: '#b91c1c', secondaryColor: '#14532d', accentColor: '#facc15', shortsColor: '#14532d', socksColor: '#b91c1c', gkColor: '#0284c7' },
  { id: 'kit_41', numberIndex: 41, name: 'Buenos Aires Millionaires', styleLabel: 'Red Diagonal Sash', pattern: 'sash', primaryColor: '#f8fafc', secondaryColor: '#dc2626', accentColor: '#0f172a', shortsColor: '#0f172a', socksColor: '#f8fafc', gkColor: '#16a34a' },
  { id: 'kit_42', numberIndex: 42, name: 'La Bombonera Navy & Gold', styleLabel: 'Chest Gold Band', pattern: 'hoops', primaryColor: '#1e3a8a', secondaryColor: '#facc15', accentColor: '#facc15', shortsColor: '#1e3a8a', socksColor: '#1e3a8a', gkColor: '#22c55e' },
  { id: 'kit_43', numberIndex: 43, name: 'Maracana Mengao Hoops', styleLabel: 'Red & Black Hoops', pattern: 'hoops', primaryColor: '#dc2626', secondaryColor: '#0f172a', accentColor: '#ffffff', shortsColor: '#ffffff', socksColor: '#dc2626', gkColor: '#eab308' },
  { id: 'kit_44', numberIndex: 44, name: 'Miami Flamingo Vice', styleLabel: 'Pink & Onyx Pinstripes', pattern: 'pinstripes', primaryColor: '#f472b6', secondaryColor: '#0f172a', accentColor: '#0f172a', shortsColor: '#f472b6', socksColor: '#f472b6', gkColor: '#06b6d4' },
  { id: 'kit_45', numberIndex: 45, name: 'Riyadh Knights Gold & Blue', styleLabel: 'Raglan Royal Sleeves', pattern: 'raglan_sleeves', primaryColor: '#facc15', secondaryColor: '#1d4ed8', accentColor: '#1d4ed8', shortsColor: '#1d4ed8', socksColor: '#facc15', gkColor: '#16a34a' },
  { id: 'kit_46', numberIndex: 46, name: 'Samurai Blue Tokyo', styleLabel: 'Indigo Flame Gradient', pattern: 'gradient', primaryColor: '#1e3a8a', secondaryColor: '#0284c7', accentColor: '#f43f5e', shortsColor: '#172554', socksColor: '#1e3a8a', gkColor: '#22c55e' },
  { id: 'kit_47', numberIndex: 47, name: 'Parma Ducali Crusader', styleLabel: 'Bold Chest Cross', pattern: 'cross', primaryColor: '#f8fafc', secondaryColor: '#0f172a', accentColor: '#facc15', shortsColor: '#0f172a', socksColor: '#f8fafc', gkColor: '#10b981' },
  { id: 'kit_48', numberIndex: 48, name: 'Fiorentina Viola Lily', styleLabel: 'Imperial Violet Chevron', pattern: 'chevron', primaryColor: '#6d28d9', secondaryColor: '#f8fafc', accentColor: '#facc15', shortsColor: '#6d28d9', socksColor: '#6d28d9', gkColor: '#eab308' },
  { id: 'kit_49', numberIndex: 49, name: 'Boavista Panther Checkers', styleLabel: 'Black & White Checkers', pattern: 'checkered', primaryColor: '#0f172a', secondaryColor: '#f8fafc', accentColor: '#eab308', shortsColor: '#0f172a', socksColor: '#0f172a', gkColor: '#22c55e' },
  { id: 'kit_50', numberIndex: 50, name: 'Emerald Cyber Aurora', styleLabel: 'Neon Mint-to-Teal Fade', pattern: 'gradient', primaryColor: '#0f766e', secondaryColor: '#2dd4bf', accentColor: '#020617', shortsColor: '#042f2e', socksColor: '#0f766e', gkColor: '#f97316' },
];

export function getUniformById(id?: string): UniformConfig {
  return UNIFORM_CATALOG.find((u) => u.id === id) || UNIFORM_CATALOG[0];
}

export function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Picks an Away uniform for the Computer team with strong visual contrast against the User's selected uniform!
 */
export function pickContrastingComputerUniform(userUniformId: string): UniformConfig {
  const userKit = getUniformById(userUniformId);
  const uLum = hexLuminance(userKit.primaryColor);
  const parseRgb = (hex: string) => {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [ur, ug, ub] = parseRgb(userKit.primaryColor);

  let best = UNIFORM_CATALOG[1];
  let bestScore = -1;
  for (const cand of UNIFORM_CATALOG) {
    if (cand.id === userKit.id) continue;
    const [cr, cg, cb] = parseRgb(cand.primaryColor);
    const rgbDist = Math.hypot(cr - ur, cg - ug, cb - ub);
    const lumDiff = Math.abs(hexLuminance(cand.primaryColor) - uLum) * 240;
    const score = rgbDist + lumDiff;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

/**
 * Paints any of the 12 authentic kit patterns inside a rectangular torso UV island [x0, y0, w, h].
 */
export function paintTorsoPatternRect(
  ctx: CanvasRenderingContext2D,
  pattern: KitPatternType,
  primary: string,
  secondary: string,
  x0: number,
  y0: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();

  ctx.fillStyle = primary;
  ctx.fillRect(x0, y0, w, h);

  switch (pattern) {
    case 'vertical_stripes': {
      const stripeCount = 7;
      const sw = w / stripeCount;
      ctx.fillStyle = secondary;
      for (let i = 1; i < stripeCount; i += 2) {
        ctx.fillRect(x0 + i * sw, y0, sw, h);
      }
      break;
    }
    case 'halves': {
      ctx.fillStyle = secondary;
      ctx.fillRect(x0 + w * 0.5, y0, w * 0.5, h);
      break;
    }
    case 'hoops': {
      const hoopCount = 6;
      const hh = h / hoopCount;
      ctx.fillStyle = secondary;
      for (let i = 1; i < hoopCount; i += 2) {
        ctx.fillRect(x0, y0 + i * hh, w, hh);
      }
      break;
    }
    case 'sash': {
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.12, y0);
      ctx.lineTo(x0 + w * 0.34, y0);
      ctx.lineTo(x0 + w * 0.88, y0 + h);
      ctx.lineTo(x0 + w * 0.66, y0 + h);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'center_band': {
      ctx.fillStyle = secondary;
      ctx.fillRect(x0 + w * 0.36, y0, w * 0.28, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x0 + w * 0.34, y0, w * 0.02, h);
      ctx.fillRect(x0 + w * 0.64, y0, w * 0.02, h);
      break;
    }
    case 'chevron': {
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.12, y0 + h * 0.14);
      ctx.lineTo(x0 + w * 0.5, y0 + h * 0.48);
      ctx.lineTo(x0 + w * 0.88, y0 + h * 0.14);
      ctx.lineTo(x0 + w * 0.88, y0 + h * 0.32);
      ctx.lineTo(x0 + w * 0.5, y0 + h * 0.66);
      ctx.lineTo(x0 + w * 0.12, y0 + h * 0.32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'checkered': {
      const cols = 8;
      const rows = 6;
      const cw = w / cols;
      const ch = h / rows;
      ctx.fillStyle = secondary;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 === 1) {
            ctx.fillRect(x0 + c * cw, y0 + r * ch, cw + 0.5, ch + 0.5);
          }
        }
      }
      break;
    }
    case 'pinstripes': {
      ctx.fillStyle = secondary;
      const step = w / 12;
      for (let x = x0 + step; x < x0 + w - step * 0.5; x += step) {
        ctx.fillRect(x, y0, Math.max(2, w * 0.008), h);
      }
      break;
    }
    case 'gradient': {
      const grad = ctx.createLinearGradient(x0, y0, x0, y0 + h);
      grad.addColorStop(0, primary);
      grad.addColorStop(1, secondary);
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, w, h);
      break;
    }
    case 'cross': {
      ctx.fillStyle = secondary;
      ctx.fillRect(x0 + w * 0.43, y0, w * 0.14, h);
      ctx.fillRect(x0, y0 + h * 0.24, w, h * 0.15);
      break;
    }
    case 'raglan_sleeves':
    case 'solid_pro':
    default: {
      ctx.fillStyle = secondary;
      ctx.globalAlpha = 0.08;
      const step = w / 10;
      for (let x = x0 + step; x < x0 + w; x += step * 2) {
        ctx.fillRect(x, y0, step * 0.4, h);
      }
      ctx.globalAlpha = 1.0;
      break;
    }
  }

  ctx.restore();
}

const previewCache = new Map<string, string>();

/**
 * Generates a crisp Front+Shorts+Socks kit thumbnail DataURL for each of the 50 uniforms in the scrollable right panel.
 */
export function getUniformCardThumbnailUrl(u: UniformConfig): string {
  const cached = previewCache.get(u.id);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 176;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 160, 176);

  const sleeveCol = u.pattern === 'raglan_sleeves' ? u.secondaryColor : u.primaryColor;

  // Left & Right Sleeves
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(42, 20);
  ctx.lineTo(14, 46);
  ctx.lineTo(27, 64);
  ctx.lineTo(46, 48);
  ctx.closePath();
  ctx.moveTo(118, 20);
  ctx.lineTo(146, 46);
  ctx.lineTo(133, 64);
  ctx.lineTo(114, 48);
  ctx.closePath();
  ctx.fillStyle = sleeveCol;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();
  ctx.restore();

  // Torso Silhouette Clip
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(44, 18);
  ctx.lineTo(64, 14);
  ctx.quadraticCurveTo(80, 26, 96, 14);
  ctx.lineTo(116, 18);
  ctx.lineTo(114, 98);
  ctx.lineTo(46, 98);
  ctx.closePath();
  ctx.clip();

  paintTorsoPatternRect(ctx, u.pattern, u.primaryColor, u.secondaryColor, 44, 14, 72, 86);
  ctx.restore();

  // Torso outline & collar
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 14);
  ctx.quadraticCurveTo(80, 27, 96, 14);
  ctx.strokeStyle = u.accentColor;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Sample Jersey Number badge on torso
  const avgLum =
    u.pattern === 'vertical_stripes' || u.pattern === 'hoops' || u.pattern === 'checkered' || u.pattern === 'halves'
      ? 0.5 * (hexLuminance(u.primaryColor) + hexLuminance(u.secondaryColor))
      : hexLuminance(u.primaryColor);
  ctx.fillStyle = 'rgba(10, 15, 28, 0.35)';
  ctx.beginPath();
  ctx.roundRect(63, 41, 34, 34, 6);
  ctx.fill();
  ctx.font = '800 24px "Rajdhani", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = avgLum > 0.55 ? '#ffffff' : '#020617';
  ctx.fillStyle = avgLum > 0.55 ? '#0f172a' : '#ffffff';
  ctx.strokeText(String(u.numberIndex), 80, 59);
  ctx.fillText(String(u.numberIndex), 80, 59);

  // Shorts
  ctx.fillStyle = u.shortsColor;
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(49, 102);
  ctx.lineTo(111, 102);
  ctx.lineTo(115, 136);
  ctx.lineTo(84, 136);
  ctx.lineTo(80, 120);
  ctx.lineTo(76, 136);
  ctx.lineTo(45, 136);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Shorts side accent trim
  ctx.fillStyle = u.secondaryColor;
  ctx.fillRect(48, 103, 4, 32);
  ctx.fillRect(108, 103, 4, 32);

  // Left & Right Socks
  ctx.fillStyle = u.socksColor;
  ctx.fillRect(54, 141, 16, 28);
  ctx.fillRect(90, 141, 16, 28);
  ctx.fillStyle = u.secondaryColor;
  ctx.fillRect(54, 143, 16, 5);
  ctx.fillRect(90, 143, 16, 5);

  const url = c.toDataURL('image/png');
  previewCache.set(u.id, url);
  return url;
}
