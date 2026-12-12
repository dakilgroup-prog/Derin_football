import * as THREE from 'three';
import type { SpawnedAthlete } from '../rendering/AthleteModelManager';

/**
 * Instant replay. The match is not deterministic (random AI, variable dt), so instead of re-simulating we
 * record what was drawn: every body's root transform, jump height and active animation actions, plus the
 * ball mesh. Playback writes those back (interpolated) while the simulation is paused, with its own camera.
 */

interface AnimSnap { action: THREE.AnimationAction; time: number; weight: number }
interface BodySnap { a: SpawnedAthlete; x: number; z: number; yaw: number; airY: number; anims: AnimSnap[] }
interface Frame {
  t: number;
  bodies: BodySnap[];
  ball: [number, number, number, number, number, number, number]; // pos xyz + quaternion xyzw
  shadow: [number, number, number, number]; // x, y, z, scale
}

const MAX_SECONDS = 14;

export class ReplaySystem {
  private frames: Frame[] = [];
  private clock = 0;
  private active = false;
  private playT = 0;
  private endT = 0;
  private speed = 1;
  private liveState: Frame | null = null;
  private onDone: (() => void) | null = null;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private liveFov = 39;
  private banner: HTMLDivElement | null = null;

  constructor(
    private bodies: () => SpawnedAthlete[],
    private ballMesh: THREE.Object3D,
    private shadowMesh: THREE.Object3D,
    private camera: THREE.PerspectiveCamera
  ) {}

  public get isActive(): boolean { return this.active; }
  /** Recorder time of the latest frame (used to mark moments such as goals). */
  public get now(): number { return this.clock; }
  public get recordedSeconds(): number { return this.frames.length ? this.clock - this.frames[0].t : 0; }

  /** Call once per simulated frame, after the scene was updated and before rendering. */
  public record(dt: number): void {
    if (this.active || dt <= 0) return;
    this.clock += dt;
    this.frames.push(this.capture(this.clock));
    const minT = this.clock - MAX_SECONDS;
    while (this.frames.length > 2 && this.frames[0].t < minT) this.frames.shift();
  }

  /**
   * Play recorder time [from, to] at `speed` (0.6 = slow motion). Returns false when nothing is recorded.
   * `onDone` runs after the live scene has been restored.
   */
  public start(from: number, to: number, speed: number, onDone?: () => void): boolean {
    if (this.active || this.frames.length < 10) return false;
    const first = this.frames[0].t;
    this.playT = Math.max(first, from);
    this.endT = Math.min(this.clock, to);
    if (this.endT - this.playT < 1) return false;
    this.speed = speed;
    this.onDone = onDone ?? null;
    this.liveState = this.capture(this.clock);
    this.liveFov = this.camera.fov;
    const f = this.frameAt(this.playT);
    this.camLook.set(f.ball[0], 0.6, f.ball[2]);
    this.camPos.copy(this.cameraSpot(this.camLook));
    this.active = true;
    this.showBanner(true);
    return true;
  }

  /** Stop early (key / click). */
  public skip(): void {
    if (this.active) this.finish();
  }

  /** Advance playback; returns true while the replay owns the frame (caller then only renders). */
  public step(dt: number): boolean {
    if (!this.active) return false;
    this.playT += dt * this.speed;
    if (this.playT >= this.endT) {
      this.finish();
      return false;
    }
    const f = this.frameAt(this.playT);
    this.apply(f);
    // broadcast-style low side angle that tracks the ball
    const target = new THREE.Vector3(f.ball[0], Math.max(0.6, f.ball[1] * 0.6), f.ball[2]);
    const k = 1 - Math.exp(-dt * 4);
    this.camLook.lerp(target, k);
    this.camPos.lerp(this.cameraSpot(this.camLook), 1 - Math.exp(-dt * 2.5));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - 30) > 0.05) {
      this.camera.fov += (30 - this.camera.fov) * k;
      this.camera.updateProjectionMatrix();
    }
    return true;
  }

  private finish(): void {
    if (this.liveState) this.apply(this.liveState);
    this.liveState = null;
    this.active = false;
    this.camera.fov = this.liveFov;
    this.camera.updateProjectionMatrix();
    this.showBanner(false);
    const done = this.onDone;
    this.onDone = null;
    done?.();
  }

  /** Camera 13 m to the near touchline side and 4.5 m up, slightly behind the ball's x. */
  private cameraSpot(look: THREE.Vector3): THREE.Vector3 {
    return new THREE.Vector3(look.x * 0.92 - Math.sign(look.x || 1) * 6, 4.5, look.z + 13);
  }

  private capture(t: number): Frame {
    const bodies = this.bodies().map((a) => {
      const anims: AnimSnap[] = [];
      for (const act of Object.values(a.actions)) {
        if (!act) continue;
        const w = act.getEffectiveWeight();
        if (act.enabled && w > 0.002) anims.push({ action: act, time: act.time, weight: w });
      }
      return { a, x: a.root.position.x, z: a.root.position.z, yaw: a.root.rotation.y, airY: a.model.position.y, anims };
    });
    const b = this.ballMesh, s = this.shadowMesh;
    return {
      t,
      bodies,
      ball: [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w],
      shadow: [s.position.x, s.position.y, s.position.z, s.scale.x],
    };
  }

  /** Frame at time t; positions/rotations are interpolated with the next frame. */
  private frameAt(t: number): Frame {
    const fr = this.frames;
    let lo = 0, hi = fr.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fr[mid].t <= t) lo = mid; else hi = mid - 1; }
    const a = fr[lo], b = fr[Math.min(lo + 1, fr.length - 1)];
    if (a === b || b.t <= a.t) return a;
    const u = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
    const lerp = (x: number, y: number) => x + (y - x) * u;
    const lerpYaw = (x: number, y: number) => {
      let d = y - x;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return x + d * u;
    };
    const qa = new THREE.Quaternion(a.ball[3], a.ball[4], a.ball[5], a.ball[6]);
    const qb = new THREE.Quaternion(b.ball[3], b.ball[4], b.ball[5], b.ball[6]);
    qa.slerp(qb, u);
    return {
      t,
      bodies: a.bodies.map((ba, i) => {
        const bb = b.bodies[i] ?? ba;
        return { a: ba.a, x: lerp(ba.x, bb.x), z: lerp(ba.z, bb.z), yaw: lerpYaw(ba.yaw, bb.yaw), airY: lerp(ba.airY, bb.airY), anims: u < 0.5 ? ba.anims : bb.anims };
      }),
      ball: [lerp(a.ball[0], b.ball[0]), lerp(a.ball[1], b.ball[1]), lerp(a.ball[2], b.ball[2]), qa.x, qa.y, qa.z, qa.w],
      shadow: [lerp(a.shadow[0], b.shadow[0]), lerp(a.shadow[1], b.shadow[1]), lerp(a.shadow[2], b.shadow[2]), lerp(a.shadow[3], b.shadow[3])],
    };
  }

  private apply(f: Frame): void {
    f.bodies.forEach((s) => {
      const a = s.a;
      a.root.position.set(s.x, 0, s.z);
      a.root.rotation.y = s.yaw;
      a.model.position.y = s.airY;
      if (a.mixer) {
        for (const act of Object.values(a.actions)) act?.setEffectiveWeight(0);
        for (const an of s.anims) {
          an.action.enabled = true;
          if (!an.action.isRunning()) an.action.play();
          an.action.time = an.time;
          an.action.setEffectiveWeight(an.weight);
        }
        a.mixer.update(0);
      }
    });
    this.ballMesh.position.set(f.ball[0], f.ball[1], f.ball[2]);
    this.ballMesh.quaternion.set(f.ball[3], f.ball[4], f.ball[5], f.ball[6]);
    this.shadowMesh.position.set(f.shadow[0], f.shadow[1], f.shadow[2]);
    this.shadowMesh.scale.setScalar(f.shadow[3]);
    const shMat = (this.shadowMesh as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (shMat && 'opacity' in shMat) shMat.opacity = 0.36 / Math.max(1, f.shadow[3]); // same rule as BallPhysics
  }

  private showBanner(show: boolean): void {
    if (typeof document === 'undefined') return;
    if (!this.banner) {
      const el = document.createElement('div');
      el.id = 'replay-banner';
      el.innerHTML = '<span class="replay-dot"></span>REPLAY<small>V</small>';
      document.body.appendChild(el);
      this.banner = el;
    }
    this.banner.classList.toggle('visible', show);
  }
}
