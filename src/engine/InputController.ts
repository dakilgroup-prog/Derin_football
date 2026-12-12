import { CameraMode } from '../types/game';

export interface FrameInputActions {
  moveX: number; // -1..+1 (pitch X)
  moveZ: number; // -1..+1 (pitch Z)
  sprint: boolean;
  passTriggered: boolean;
  throughTriggered: boolean;
  crossTriggered: boolean;
  shootTriggered: boolean;
  /** true = double press (rising shot), false = single press (low shot). Only meaningful with shootTriggered. */
  shootHigh: boolean;
  shootReleasedPower: number | null;
  shootChargingPower: number;
  switchOrTackleTriggered: boolean;
}

export interface InputCallbacks {
  onToggleControlMode: () => void;
  onSelectCamera: (mode: CameraMode) => void;
}

/** A second shoot press within this window makes a high shot; a lone press fires a low shot when it closes. */
const DOUBLE_PRESS_MS = 260;

export class InputController {
  private keys = new Set<string>();
  private passQueued = false;
  private throughQueued = false;
  private crossQueued = false;
  private shootQueued = false;
  private shootQueuedHigh = false;
  /** first shoot press waiting to see whether a second one turns it into a high shot */
  private shootPendingAt: number | null = null;
  private switchQueued = false;
  private lastShootFlashAt = 0;
  private prevGamepadButtons: boolean[] = [];
  /** on-screen joystick (TouchControls): same axes as the keys, -1..+1 */
  private touchMove = { x: 0, z: 0, sprint: false };

  private callbacks: InputCallbacks;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private isTypingInInput(e: KeyboardEvent): boolean {
    const tag = (e.target as HTMLElement)?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingInInput(e)) return;
    const code = e.code;

    // Shoot: one press = low shot, two quick presses = high shot
    if (code === 'Enter' || code === 'NumpadEnter' || code === 'KeyL' || code === 'KeyF') {
      if (!e.repeat) {
        e.preventDefault();
        // Prevent a focused HUD button from being "clicked" by Enter
        (document.activeElement as HTMLElement | null)?.blur?.();
        this.registerShootPress();
      }
      this.keys.add(code);
      return;
    }

    if (this.keys.has(code)) return;
    this.keys.add(code);

    if (code === 'Space' || code === 'KeyJ') {
      e.preventDefault();
      this.passQueued = true;
    } else if (code === 'KeyK' || code === 'KeyE') {
      this.throughQueued = true;
    } else if (code === 'KeyU' || code === 'KeyR') {
      this.crossQueued = true;
    } else if (code === 'KeyQ' || code === 'Tab') {
      e.preventDefault();
      this.switchQueued = true;
    } else if (code === 'KeyC') {
      this.callbacks.onToggleControlMode();
    } else if (code === 'Digit1') {
      this.callbacks.onSelectCamera('broadcast');
    } else if (code === 'Digit2') {
      this.callbacks.onSelectCamera('follow');
    } else if (code === 'Digit3') {
      this.callbacks.onSelectCamera('tactical');
    } else if (code === 'Digit4') {
      this.callbacks.onSelectCamera('sideline');
    } else if (code === 'Digit5') {
      this.callbacks.onSelectCamera('closeup');
    }
  };

/** On-screen joystick: x = right (D), z = down (S), like the keyboard axes. */
  public setTouchMove(x: number, z: number, sprint: boolean): void {
    this.touchMove.x = x;
    this.touchMove.z = z;
    this.touchMove.sprint = sprint;
  }

  /** On-screen buttons. 'shoot' follows the key rule: one tap = low shot, two quick taps = high shot. */
  public touchAction(action: 'pass' | 'through' | 'cross' | 'shoot' | 'switch'): void {
    if (action === 'pass') this.passQueued = true;
    else if (action === 'through') this.throughQueued = true;
    else if (action === 'cross') this.crossQueued = true;
    else if (action === 'switch') this.switchQueued = true;
    else this.registerShootPress();
  }

  private registerShootPress(): void {
    const now = performance.now();
    if (this.shootPendingAt !== null && now - this.shootPendingAt <= DOUBLE_PRESS_MS) {
      this.shootPendingAt = null;
      this.queueShot(true);
    } else {
      this.shootPendingAt = now;
    }
  }

  private queueShot(high: boolean): void {
    this.shootQueued = true;
    this.shootQueuedHigh = high;
    this.lastShootFlashAt = performance.now();
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  public pollFrame(): FrameInputActions {
    let mx = 0;
    let mz = 0;

    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;

    let sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (mx === 0 && mz === 0 && (this.touchMove.x !== 0 || this.touchMove.z !== 0)) {
      mx = this.touchMove.x;
      mz = this.touchMove.z;
      sprint = sprint || this.touchMove.sprint;
    }

    // Poll HTML5 Gamepad if connected
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[0];
    if (gp) {
      const lx = Math.abs(gp.axes[0]) > 0.16 ? gp.axes[0] : 0;
      const ly = Math.abs(gp.axes[1]) > 0.16 ? gp.axes[1] : 0;
      if (lx !== 0 || ly !== 0) {
        mx = lx;
        mz = ly;
      }
      if (gp.buttons[7]?.pressed) sprint = true; // RT Sprint

      const justPressed = (idx: number) =>
        Boolean(gp.buttons[idx]?.pressed) && !this.prevGamepadButtons[idx];

      if (justPressed(0)) this.passQueued = true; // A: Pass
      if (justPressed(3)) this.throughQueued = true; // Y: Through ball
      if (justPressed(2)) this.crossQueued = true; // X: Lob / Cross
      if (justPressed(4)) this.switchQueued = true; // LB: Switch player
      if (justPressed(1)) {
        this.registerShootPress(); // B: Shoot (double tap = high)
      }

      this.prevGamepadButtons = gp.buttons.map((b) => b.pressed);
    }

    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    if (this.shootPendingAt !== null && performance.now() - this.shootPendingAt > DOUBLE_PRESS_MS) {
      this.shootPendingAt = null;
      this.queueShot(false);
    }

    const shootNow = this.shootQueued;
    const flashElapsed = performance.now() - this.lastShootFlashAt;
    const flashBar = flashElapsed < 320 ? Math.max(0, 0.82 * (1 - flashElapsed / 320)) : 0;

    const out: FrameInputActions = {
      moveX: mx,
      moveZ: mz,
      sprint,
      passTriggered: this.passQueued,
      throughTriggered: this.throughQueued,
      crossTriggered: this.crossQueued,
      shootTriggered: shootNow,
      shootHigh: shootNow && this.shootQueuedHigh,
      shootReleasedPower: shootNow ? 0.80 : null,
      shootChargingPower: flashBar,
      switchOrTackleTriggered: this.switchQueued,
    };

    this.passQueued = false;
    this.throughQueued = false;
    this.crossQueued = false;
    this.shootQueued = false;
    this.shootQueuedHigh = false;
    this.switchQueued = false;
    return out;
  }
}
