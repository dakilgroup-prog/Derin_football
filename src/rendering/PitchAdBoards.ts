import * as THREE from 'three';
import { assetUrl } from '../assetUrl';

/**
 * Pitch-side LED advertising boards of DERIN FIELD.
 *
 * All boards share one 1024x256 canvas holding two ad slots (current on top, next below). Every board has
 * its own texture clone so the ad keeps its 8:1 aspect on boards of any length (repeat.x = length / ad width).
 * Ads change every few seconds by sliding up (offset.y 0.5 -> 0); "ticker" ads also scroll sideways while shown.
 * Sponsors are fictional.
 */

const AD_W = 1024;
const AD_H = 128;
/** Board height in metres; one ad repeat is 8x as wide. */
export const AD_BOARD_HEIGHT = 1.25;
const AD_REPEAT_M = AD_BOARD_HEIGHT * (AD_W / AD_H);
const SHOW_SECONDS = 7;
const SLIDE_SECONDS = 0.55;

type AdKind = 'static' | 'ticker';
interface Ad {
  kind: AdKind;
  draw: (ctx: CanvasRenderingContext2D, y: number) => void;
}

interface TeamInfo {
  name: string;
  code: string;
  color: string;
  secondary: string;
}

const FONT = '"Rajdhani", "Arial Narrow", Arial, sans-serif';

export class PitchAdBoards {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly baseTex: THREE.CanvasTexture;
  private readonly boardTextures: THREE.CanvasTexture[] = [];
  private readonly logo = new Image();
  private logoReady = false;
  private ads: Ad[] = [];
  private current = 0;
  private clock = 0;
  private home: TeamInfo = { name: 'HOME', code: 'HOM', color: '#2563eb', secondary: '#facc15' };
  private away: TeamInfo = { name: 'AWAY', code: 'AWY', color: '#dc2626', secondary: '#ffffff' };

  constructor() {
    this.canvas.width = AD_W;
    this.canvas.height = AD_H * 2;
    this.ctx = this.canvas.getContext('2d')!;
    this.baseTex = new THREE.CanvasTexture(this.canvas);
    this.baseTex.colorSpace = THREE.SRGBColorSpace;
    this.baseTex.wrapS = THREE.RepeatWrapping;
    this.baseTex.anisotropy = 4;
    this.buildAds();
    this.logo.onload = () => {
      this.logoReady = true;
      this.redraw();
    };
    this.logo.src = assetUrl('/assets/branding/derin_field_logo.svg');
    this.redraw();
  }

  /** A board of `length` metres; `face` is the box face that looks at the pitch. */
  public createBoard(length: number, face: '+x' | '-x' | '+z' | '-z', depth = 0.22): THREE.Mesh {
    const tex = this.baseTex.clone();
    tex.repeat.set(Math.max(1, length / AD_REPEAT_M), 0.5);
    tex.offset.set(0, 0.5);
    tex.needsUpdate = true;
    this.boardTextures.push(tex as THREE.CanvasTexture);
    const screen = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.92, 0.92, 0.92) });
    const casing = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.6, metalness: 0.3 });
    const alongX = face === '+z' || face === '-z';
    const geom = new THREE.BoxGeometry(alongX ? length : depth, AD_BOARD_HEIGHT, alongX ? depth : length);
    // BoxGeometry material groups: +x, -x, +y, -y, +z, -z
    const faceIndex = { '+x': 0, '-x': 1, '+z': 4, '-z': 5 }[face];
    const mats: THREE.Material[] = [casing, casing, casing, casing, casing, casing];
    mats[faceIndex] = screen;
    return new THREE.Mesh(geom, mats);
  }

  public setTeams(home: TeamInfo, away: TeamInfo): void {
    const sig = (t: TeamInfo) => `${t.name}|${t.code}|${t.color}|${t.secondary}`;
    if (sig(home) === sig(this.home) && sig(away) === sig(this.away)) return;
    this.home = home;
    this.away = away;
    this.redraw();
  }

  public update(dt: number): void {
    this.clock += dt;
    const ad = this.ads[this.current];
    const t = this.clock - SHOW_SECONDS;
    let offY = 0.5;
    if (t >= 0) {
      const k = Math.min(1, t / SLIDE_SECONDS);
      offY = 0.5 * (1 - k * k * (3 - 2 * k));
      if (k >= 1) {
        this.current = (this.current + 1) % this.ads.length;
        this.clock = 0;
        offY = 0.5;
        this.redraw();
      }
    }
    // a ticker scrolls exactly one ad width while shown, so it ends where the next ad starts (no jump)
    const scrollX = ad.kind === 'ticker' ? Math.min(1, this.clock / SHOW_SECONDS) : 0;
    for (const tex of this.boardTextures) {
      tex.offset.y = offY;
      tex.offset.x = scrollX;
    }
  }

  private redraw(): void {
    const ctx = this.ctx;
    const cur = this.ads[this.current];
    const next = this.ads[(this.current + 1) % this.ads.length];
    ctx.clearRect(0, 0, AD_W, AD_H * 2);
    cur.draw(ctx, 0);
    next.draw(ctx, AD_H);
    // texture v runs bottom-up: offset.y 0.5 shows the top slot (current), 0 the bottom one (next)
    this.baseTex.needsUpdate = true;
    for (const tex of this.boardTextures) tex.needsUpdate = true;
  }

  // ---- ads -------------------------------------------------------------------------------------------

  private buildAds(): void {
    this.ads = [
      { kind: 'static', draw: (c, y) => this.drawDerinLockup(c, y) },
      { kind: 'static', draw: (c, y) => this.drawSponsor(c, y, '#c1121f', '#ffffff', 'ZEFIR', 'COLA', 'Taste the breeze', 'bubbles') },
      { kind: 'static', draw: (c, y) => this.drawMatch(c, y) },
      { kind: 'static', draw: (c, y) => this.drawSponsor(c, y, '#0b2545', '#8ecae6', 'VELORA', 'AIRLINES', 'Fly further · Daha uzağa', 'wing') },
      { kind: 'ticker', draw: (c, y) => this.drawTicker(c, y) },
      { kind: 'static', draw: (c, y) => this.drawSponsor(c, y, '#111111', '#ffd60a', 'LUMEN', 'ENERGY', 'Power the game', 'bolt') },
      { kind: 'static', draw: (c, y) => this.drawDerinLockup(c, y, 'HOŞ GELDİNİZ · WELCOME') },
      { kind: 'static', draw: (c, y) => this.drawSponsor(c, y, '#1b1b1b', '#ff7a00', 'ORBITA', 'TYRES', 'Grip every corner', 'tyre') },
      { kind: 'static', draw: (c, y) => this.drawSponsor(c, y, '#5a189a', '#ffffff', 'PIKSEL', 'MOBILE', '5G at DERIN FIELD', 'signal') },
      { kind: 'static', draw: (c, y) => this.drawRespect(c, y) },
    ];
  }

  private frame(c: CanvasRenderingContext2D, y: number, bg: string | CanvasGradient): void {
    c.fillStyle = bg;
    c.fillRect(0, y, AD_W, AD_H);
  }

  private drawLogo(c: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
    if (this.logoReady) {
      c.drawImage(this.logo, cx - size / 2, cy - size / 2, size, size);
      return;
    }
    // placeholder until the SVG has loaded
    c.fillStyle = '#071a33';
    c.beginPath();
    c.arc(cx, cy, size / 2, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#f5b301';
    c.lineWidth = size * 0.04;
    c.stroke();
  }

  private drawDerinLockup(c: CanvasRenderingContext2D, y: number, tagline = 'HOME OF FPO FOOTBALL'): void {
    const g = c.createLinearGradient(0, y, AD_W, y + AD_H);
    g.addColorStop(0, '#071a33');
    g.addColorStop(0.6, '#0a3d5c');
    g.addColorStop(1, '#0b6b3a');
    this.frame(c, y, g);
    c.fillStyle = '#f5b301';
    c.fillRect(0, y, AD_W, 6);
    c.fillRect(0, y + AD_H - 6, AD_W, 6);
    this.drawLogo(c, 92, y + AD_H / 2, 108);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillStyle = '#ffffff';
    c.font = `900 70px ${FONT}`;
    c.fillText('DERIN', 168, y + 54);
    const w = c.measureText('DERIN ').width;
    c.fillStyle = '#ffd76a';
    c.fillText('FIELD', 168 + w, y + 54);
    c.fillStyle = '#9fd8e6';
    c.font = `700 26px ${FONT}`;
    c.fillText(tagline, 170, y + 100);
    this.drawLogo(c, AD_W - 92, y + AD_H / 2, 108);
  }

  private drawMatch(c: CanvasRenderingContext2D, y: number): void {
    this.frame(c, y, '#050b16');
    const half = AD_W / 2;
    c.fillStyle = this.home.color;
    c.fillRect(0, y, 18, AD_H);
    c.fillStyle = this.away.color;
    c.fillRect(AD_W - 18, y, 18, AD_H);
    c.textBaseline = 'middle';
    c.font = `900 48px ${FONT}`;
    c.fillStyle = '#ffffff';
    c.textAlign = 'right';
    c.fillText(this.home.name.toUpperCase().slice(0, 18), half - 70, y + AD_H / 2, half - 110);
    c.textAlign = 'left';
    c.fillText(this.away.name.toUpperCase().slice(0, 18), half + 70, y + AD_H / 2, half - 110);
    this.drawLogo(c, half, y + AD_H / 2, 100);
  }

  private drawTicker(c: CanvasRenderingContext2D, y: number): void {
    // tiles seamlessly: four identical 256 px cells, scrolled by the board texture offset
    this.frame(c, y, '#06121f');
    for (let i = 0; i < 4; i++) {
      const x = i * 256;
      this.drawLogo(c, x + 50, y + AD_H / 2, 84);
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.fillStyle = i % 2 === 0 ? '#ffffff' : '#ffd76a';
      c.font = `900 40px ${FONT}`;
      c.fillText(i % 2 === 0 ? 'DERIN FIELD' : 'GOL! GOAL!', x + 98, y + AD_H / 2, 150);
    }
  }

  private drawRespect(c: CanvasRenderingContext2D, y: number): void {
    this.frame(c, y, '#0f3d2e');
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.fillStyle = '#ffffff';
    c.font = `900 60px ${FONT}`;
    c.fillText('RESPECT  ·  SAYGI  ·  FAIR PLAY', AD_W / 2, y + AD_H / 2);
  }

  private drawSponsor(
    c: CanvasRenderingContext2D,
    y: number,
    bg: string,
    fg: string,
    word1: string,
    word2: string,
    tagline: string,
    icon: 'bubbles' | 'wing' | 'bolt' | 'tyre' | 'signal'
  ): void {
    this.frame(c, y, bg);
    const cy = y + AD_H / 2;
    this.drawIcon(c, icon, 90, cy, fg);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillStyle = fg;
    c.font = `900 72px ${FONT}`;
    c.fillText(word1, 170, cy - 6);
    const w = c.measureText(word1 + ' ').width;
    c.font = `500 72px ${FONT}`;
    c.globalAlpha = 0.85;
    c.fillText(word2, 170 + w, cy - 6);
    c.globalAlpha = 1;
    c.textAlign = 'right';
    c.font = `600 28px ${FONT}`;
    c.fillText(tagline, AD_W - 40, cy + 34);
  }

  private drawIcon(c: CanvasRenderingContext2D, icon: string, x: number, y: number, col: string): void {
    c.save();
    c.fillStyle = col;
    c.strokeStyle = col;
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.beginPath();
    if (icon === 'bubbles') {
      for (const [dx, dy, r] of [[-18, 14, 20], [16, -8, 15], [-4, -30, 10], [26, 26, 9]]) {
        c.moveTo(x + dx + r, y + dy);
        c.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      }
      c.stroke();
    } else if (icon === 'wing') {
      c.moveTo(x - 46, y + 18);
      c.quadraticCurveTo(x, y - 40, x + 46, y - 30);
      c.quadraticCurveTo(x + 6, y - 6, x - 46, y + 18);
      c.fill();
    } else if (icon === 'bolt') {
      c.moveTo(x + 8, y - 46);
      c.lineTo(x - 26, y + 6);
      c.lineTo(x - 2, y + 6);
      c.lineTo(x - 10, y + 46);
      c.lineTo(x + 26, y - 8);
      c.lineTo(x + 2, y - 8);
      c.closePath();
      c.fill();
    } else if (icon === 'tyre') {
      c.lineWidth = 12;
      c.arc(x, y, 38, 0, Math.PI * 2);
      c.stroke();
      c.beginPath();
      c.lineWidth = 6;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        c.moveTo(x + Math.cos(a) * 10, y + Math.sin(a) * 10);
        c.lineTo(x + Math.cos(a) * 26, y + Math.sin(a) * 26);
      }
      c.stroke();
    } else {
      for (let i = 0; i < 4; i++) {
        c.fillRect(x - 40 + i * 22, y + 30 - (i + 1) * 15, 14, (i + 1) * 15);
      }
    }
    c.restore();
  }
}
