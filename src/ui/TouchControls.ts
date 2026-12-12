import { InputController } from '../engine/InputController';

/**
 * On-screen controls for phones and tablets: a floating joystick on the left half of the screen
 * (full deflection = sprint) and action buttons on the right. Only shown on touch devices during a match.
 * Shoot keeps the keyboard rule: one tap = low shot, two quick taps = high shot.
 */

type Action = 'pass' | 'through' | 'cross' | 'shoot' | 'switch';

const LABELS: Record<Action, { tr: string; en: string }> = {
  shoot: { tr: 'ŞUT', en: 'SHOOT' },
  pass: { tr: 'PAS', en: 'PASS' },
  through: { tr: 'ARA', en: 'THRU' },
  cross: { tr: 'ORTA', en: 'CROSS' },
  switch: { tr: 'DEĞİŞ', en: 'SWITCH' },
};

const RADIUS = 56; // px the knob can travel from the joystick centre
const SPRINT_AT = 0.86;

export function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
}

export class TouchControls {
  private root: HTMLDivElement;
  private base: HTMLDivElement;
  private knob: HTMLDivElement;
  private pointerId: number | null = null;
  private origin = { x: 0, y: 0 };
  private visible = false;
  private labelButtons: Array<[HTMLButtonElement, Action]> = [];

  constructor(private input: InputController, private language: () => 'tr' | 'en') {
    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.root.className = 'hidden';

    const stickZone = document.createElement('div');
    stickZone.className = 'tc-stick-zone';
    this.base = document.createElement('div');
    this.base.className = 'tc-stick-base';
    this.knob = document.createElement('div');
    this.knob.className = 'tc-stick-knob';
    this.base.appendChild(this.knob);
    stickZone.appendChild(this.base);
    this.root.appendChild(stickZone);

    const pad = document.createElement('div');
    pad.className = 'tc-buttons';
    for (const action of ['switch', 'cross', 'through', 'pass', 'shoot'] as Action[]) {
      const b = document.createElement('button');
      b.className = `tc-btn tc-${action}`;
      b.type = 'button';
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('pressed');
        navigator.vibrate?.(12);
        this.input.touchAction(action);
      });
      const up = () => b.classList.remove('pressed');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
      pad.appendChild(b);
      this.labelButtons.push([b, action]);
    }
    this.root.appendChild(pad);
    this.relabel();

    stickZone.addEventListener('pointerdown', this.onDown);
    stickZone.addEventListener('pointermove', this.onMove);
    stickZone.addEventListener('pointerup', this.onUp);
    stickZone.addEventListener('pointercancel', this.onUp);
    // no browser gestures (scroll, pinch zoom, long-press menu) on the controls
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    document.body.appendChild(this.root);
  }

  /** Call when a match starts or ends (and on language change). */
  public setVisible(show: boolean): void {
    if (show === this.visible) return;
    this.visible = show;
    this.root.classList.toggle('hidden', !show);
    document.body.classList.toggle('touch-match', show);
    if (show) this.relabel();
    else this.release();
  }

  private relabel(): void {
    const lang = this.language();
    for (const [b, action] of this.labelButtons) b.textContent = LABELS[action][lang];
  }

  private onDown = (e: PointerEvent): void => {
    if (this.pointerId !== null) return;
    e.preventDefault();
    this.pointerId = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // the joystick appears under the thumb, wherever it lands in the left zone
    this.origin = { x: e.clientX, y: e.clientY };
    const zone = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.base.style.left = `${e.clientX - zone.left}px`;
    this.base.style.top = `${e.clientY - zone.top}px`;
    this.base.classList.add('active');
    this.update(e.clientX, e.clientY);
  };

  private onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    e.preventDefault();
    this.update(e.clientX, e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.release();
  };

  private update(px: number, py: number): void {
    let dx = px - this.origin.x;
    let dy = py - this.origin.y;
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) {
      dx = (dx / len) * RADIUS;
      dy = (dy / len) * RADIUS;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = Math.min(1, len / RADIUS);
    if (mag < 0.18) {
      this.input.setTouchMove(0, 0, false);
      return;
    }
    // screen right = D (+x), screen down = S (+z), the same as the keys
    this.input.setTouchMove(dx / RADIUS, dy / RADIUS, mag >= SPRINT_AT);
  }

  private release(): void {
    this.pointerId = null;
    this.knob.style.transform = 'translate(0px, 0px)';
    this.base.classList.remove('active');
    this.input.setTouchMove(0, 0, false);
  }
}
