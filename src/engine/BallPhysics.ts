import { assetUrl } from '../assetUrl';
import * as THREE from 'three';
import {
  GOAL_DEPTH,
  GOAL_HEIGHT,
  GOAL_WIDTH,
  PITCH_LENGTH,
  PITCH_WIDTH,
} from '../rendering/StadiumRenderer';

export type BoundaryEvent =
  | { type: 'GOAL'; scoringSide: 'home' | 'away'; impactPos: THREE.Vector3 }
  | { type: 'THROW_IN'; x: number; z: number }
  | { type: 'CORNER_Or_GOALKICK'; endSign: -1 | 1; z: number };

export class BallPhysics {
  public mesh: THREE.Mesh;
  public shadowBlob: THREE.Mesh;
  public position = new THREE.Vector3(0, 0.14, 0);
  public velocity = new THREE.Vector3(0, 0, 0);
  /** Angular velocity rad/s for Magnus curve & topspin/backspin */
  public spin = new THREE.Vector3(0, 0, 0);

  public readonly radius = 0.14;
  public lastTouchPlayerId: string | null = null;
  public lastTouchTeam: 'home' | 'away' | null = null;
  /** Seconds the touchline is not checked: a throw-in leaves the taker's hands from behind the line. */
  public touchlineGrace = 0;
  public previousTouchPlayerId: string | null = null;

  private readonly gravity = -9.81;
  private readonly airDrag = 0.018;
  private readonly magnusCoeff = 0.026;
  private readonly grassRestitution = 0.58;
  private readonly rollingFriction = 2.65;

  private onPostHit?: () => void;

  /**
   * After a goal the ball keeps flying inside that goal (+1 / -1 = end of the pitch) and the net catches it;
   * no boundary events are raised. 0 = normal play. resetAt() clears it.
   */
  public netGoalSign: -1 | 0 | 1 = 0;
  /** Called when the ball hits the net hard enough to bulge it: contact point, outward direction, speed into the net. */
  public onNetHit?: (pos: THREE.Vector3, outward: THREE.Vector3, speed: number) => void;
  private netHitCooldown = 0;

  constructor(scene: THREE.Scene, onPostHit?: () => void) {
    this.onPostHit = onPostHit;

    // Classic high-contrast stitched match ball PBR texture
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 512, 256);

    // Modern Champions-style geometric star/pentagon panels
    ctx.fillStyle = '#0f172a';
    const spots = [
      [64, 64], [192, 64], [320, 64], [448, 64],
      [128, 180], [256, 180], [384, 180], [0, 180], [512, 180],
    ];
    for (const [sx, sy] of spots) {
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
        const px = sx + Math.cos(a) * 28;
        const py = sy + Math.sin(a) * 28;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 128);
    ctx.bezierCurveTo(140, 40, 360, 210, 512, 128);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;

    const texLoader = new THREE.TextureLoader();
    const leatherNorm = texLoader.load(assetUrl('/assets/textures/leather_norm.jpg'));
    const leatherRough = texLoader.load(assetUrl('/assets/textures/leather_rough.jpg'));
    for (const lt of [leatherNorm, leatherRough]) {
      lt.wrapS = THREE.RepeatWrapping;
      lt.wrapT = THREE.RepeatWrapping;
      lt.repeat.set(4, 2);
    }

    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(this.radius, 32, 24),
      new THREE.MeshPhysicalMaterial({
        map: tex,
        normalMap: leatherNorm,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: leatherRough,
        roughness: 0.24,
        metalness: 0.04,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
      })
    );
    this.mesh.castShadow = true;
    this.mesh.position.copy(this.position);
    scene.add(this.mesh);

    const shadowGeom = new THREE.CircleGeometry(this.radius * 1.25, 16);
    shadowGeom.rotateX(-Math.PI / 2);
    this.shadowBlob = new THREE.Mesh(
      shadowGeom,
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 })
    );
    this.shadowBlob.position.set(0, 0.015, 0);
    scene.add(this.shadowBlob);
  }

  public resetAt(x: number, z: number): void {
    this.position.set(x, this.radius, z);
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.netGoalSign = 0;
    this.syncVisuals();
  }

  public recordTouch(playerId: string, team: 'home' | 'away'): void {
    if (this.lastTouchPlayerId && this.lastTouchPlayerId !== playerId) {
      this.previousTouchPlayerId = this.lastTouchPlayerId;
    }
    this.lastTouchPlayerId = playerId;
    this.lastTouchTeam = team;
  }

  /**
   * Where the ball will cross the plane x = planeX, simulated with the same gravity, drag, Magnus curl,
   * spin decay and turf bounce as step() (no posts, players or net). Null if it does not get there in maxT.
   */
  public predictPlaneCrossing(planeX: number, maxT = 1.6): { t: number; y: number; z: number } | null {
    let px = this.position.x, py = this.position.y, pz = this.position.z;
    let vx = this.velocity.x, vy = this.velocity.y, vz = this.velocity.z;
    let sx = this.spin.x, sy = this.spin.y, sz = this.spin.z;
    const side = Math.sign(planeX - px);
    if (side === 0) return { t: 0, y: py, z: pz };
    if (vx * side <= 0.05) return null;
    const h = 1 / 240;
    for (let t = 0; t < maxT; t += h) {
      const speed = Math.hypot(vx, vy, vz);
      vy += this.gravity * h;
      if (speed > 0.01) {
        const k = -this.airDrag * speed * h;
        vx += vx * k;
        vy += vy * k;
        vz += vz * k;
        const m = this.magnusCoeff * h;
        const mx = (sy * vz - sz * vy) * m;
        const my = (sz * vx - sx * vz) * m;
        const mz = (sx * vy - sy * vx) * m;
        vx += mx;
        vy += my;
        vz += mz;
      }
      const nx = px + vx * h;
      if ((nx - planeX) * side >= 0) {
        const f = (planeX - px) / (nx - px || 1e-6);
        return { t: t + h * f, y: py + vy * h * f, z: pz + vz * h * f };
      }
      px = nx;
      py += vy * h;
      pz += vz * h;
      if (py <= this.radius) {
        py = this.radius;
        vy = vy < -0.45 ? -vy * this.grassRestitution : 0;
        const hs = Math.hypot(vx, vz);
        if (hs > 0.005) {
          const r = Math.max(0, hs - this.rollingFriction * h) / hs;
          vx *= r;
          vz *= r;
        }
      }
      const decay = Math.max(0, 1 - 1.4 * h);
      sx *= decay;
      sy *= decay;
      sz *= decay;
    }
    return null;
  }

  public step(dt: number, homeAttacksPositiveX: boolean): BoundaryEvent | null {
    this.touchlineGrace = Math.max(0, this.touchlineGrace - dt);
    const subSteps = 4;
    const h = dt / subSteps;
    const halfL = PITCH_LENGTH / 2;
    const halfW = PITCH_WIDTH / 2;
    const magnusVec = new THREE.Vector3();

    for (let s = 0; s < subSteps; s++) {
      const speed = this.velocity.length();

      // Gravity + Quadratic Aerodynamic Drag + Magnus Curve (omega x v)
      this.velocity.y += this.gravity * h;
      if (speed > 0.01) {
        this.velocity.addScaledVector(this.velocity, -this.airDrag * speed * h);
        magnusVec.crossVectors(this.spin, this.velocity).multiplyScalar(this.magnusCoeff * h);
        this.velocity.add(magnusVec);
      }

      this.position.addScaledVector(this.velocity, h);

      // Turf ground contact
      if (this.position.y <= this.radius) {
        this.position.y = this.radius;
        if (this.velocity.y < -0.45) {
          this.velocity.y = -this.velocity.y * this.grassRestitution;
        } else {
          this.velocity.y = 0;
        }
        // Turf rolling deceleration
        const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
        if (horizSpeed > 0.005) {
          const drop = Math.max(0, horizSpeed - this.rollingFriction * h);
          const ratio = drop / horizSpeed;
          this.velocity.x *= ratio;
          this.velocity.z *= ratio;
        }
      }

      // Spin decay
      this.spin.multiplyScalar(Math.max(0, 1 - 1.4 * h));

      if (this.netGoalSign !== 0) {
        this.constrainInsideNet(h);
        continue;
      }

      // Goalpost & Crossbar cylindrical collisions
      for (const side of [-1, 1] as const) {
        const gx = side * halfL;
        if (Math.abs(this.position.x - gx) < 0.45) {
          // Left & right vertical posts
          for (const postZ of [-GOAL_WIDTH / 2, GOAL_WIDTH / 2]) {
            if (this.position.y <= GOAL_HEIGHT + this.radius) {
              const dx = this.position.x - gx;
              const dz = this.position.z - postZ;
              const dist = Math.hypot(dx, dz);
              const minDist = this.radius + 0.065;
              if (dist < minDist && dist > 0.0001) {
                const nx = dx / dist;
                const nz = dz / dist;
                this.position.x = gx + nx * minDist;
                this.position.z = postZ + nz * minDist;
                const dot = this.velocity.x * nx + this.velocity.z * nz;
                if (dot < 0) {
                  this.velocity.x -= 1.72 * dot * nx;
                  this.velocity.z -= 1.72 * dot * nz;
                  this.onPostHit?.();
                }
              }
            }
          }
          // Crossbar
          if (Math.abs(this.position.z) <= GOAL_WIDTH / 2 + 0.1) {
            const dx = this.position.x - gx;
            const dy = this.position.y - GOAL_HEIGHT;
            const dist = Math.hypot(dx, dy);
            const minDist = this.radius + 0.065;
            if (dist < minDist && dist > 0.0001) {
              const nx = dx / dist;
              const ny = dy / dist;
              this.position.x = gx + nx * minDist;
              this.position.y = GOAL_HEIGHT + ny * minDist;
              const dot = this.velocity.x * nx + this.velocity.y * ny;
              if (dot < 0) {
                this.velocity.x -= 1.72 * dot * nx;
                this.velocity.y -= 1.72 * dot * ny;
                this.onPostHit?.();
              }
            }
          }
        }
      }

      // Check Goal Line Crossing (Goal vs Corner/Goal Kick)
      if (Math.abs(this.position.x) > halfL + this.radius) {
        const endSign: -1 | 1 = this.position.x > 0 ? 1 : -1;
        const inGoalMouth =
          Math.abs(this.position.z) < GOAL_WIDTH / 2 - this.radius * 0.4 &&
          this.position.y < GOAL_HEIGHT - this.radius * 0.3;

        if (inGoalMouth) {
          // Dampen inside goal net and emit GOAL!
          const backWall = endSign * (halfL + GOAL_DEPTH - 0.25);
          if (Math.abs(this.position.x) >= Math.abs(backWall)) {
            this.position.x = backWall;
            this.velocity.multiplyScalar(0.18);
          }
          const scoredOnPositiveGoal = endSign === 1;
          const scoringSide: 'home' | 'away' =
            scoredOnPositiveGoal === homeAttacksPositiveX ? 'home' : 'away';
          this.syncVisuals(dt);
          return {
            type: 'GOAL',
            scoringSide,
            impactPos: this.position.clone(),
          };
        } else {
          this.syncVisuals(dt);
          return {
            type: 'CORNER_Or_GOALKICK',
            endSign,
            z: Math.max(-halfW, Math.min(halfW, this.position.z)),
          };
        }
      }

      // Check Touchline Crossing (Throw-in); a thrown-in ball leaves the taker's hands behind the line
      if (Math.abs(this.position.z) > halfW + this.radius && this.touchlineGrace <= 0) {
        this.syncVisuals(dt);
        return {
          type: 'THROW_IN',
          x: Math.max(-halfL + 1, Math.min(halfL - 1, this.position.x)),
          z: Math.sign(this.position.z) * (halfW - 0.2),
        };
      }
    }

    this.syncVisuals(dt);
    return null;
  }

  /**
   * Keeps a scored ball inside the goal frame. The net is soft: the ball loses almost all of its speed into the
   * net (back, sides, roof) and drops, instead of bouncing like off a wall.
   */
  private constrainInsideNet(h: number): void {
    const s = this.netGoalSign;
    const r = this.radius;
    const halfL = PITCH_LENGTH / 2;
    this.netHitCooldown = Math.max(0, this.netHitCooldown - h);
    let hitSpeed = 0;
    const outward = new THREE.Vector3();

    const back = halfL + GOAL_DEPTH - r;
    if (s * this.position.x > back) {
      const into = s * this.velocity.x;
      this.position.x = s * back;
      if (into > 0) {
        if (into > hitSpeed) {
          hitSpeed = into;
          outward.set(s, 0, 0);
        }
        this.velocity.x = -s * into * 0.08;
        this.velocity.y *= 0.55;
        this.velocity.z *= 0.55;
      }
    }
    const sideZ = GOAL_WIDTH / 2 - r;
    if (Math.abs(this.position.z) > sideZ) {
      const zs = Math.sign(this.position.z);
      const into = zs * this.velocity.z;
      this.position.z = zs * sideZ;
      if (into > 0) {
        if (into > hitSpeed) {
          hitSpeed = into;
          outward.set(0, 0, zs);
        }
        this.velocity.z = -zs * into * 0.12;
        this.velocity.x *= 0.6;
        this.velocity.y *= 0.6;
      }
    }
    const roof = GOAL_HEIGHT - r;
    if (this.position.y > roof) {
      const into = this.velocity.y;
      this.position.y = roof;
      if (into > 0) {
        if (into > hitSpeed) {
          hitSpeed = into;
          outward.set(0, 1, 0);
        }
        this.velocity.y = -into * 0.1;
        this.velocity.x *= 0.6;
        this.velocity.z *= 0.6;
      }
    }
    // no net at the front: keep a ball that bounces back from rolling out onto the pitch
    const front = halfL + r * 0.3;
    if (s * this.position.x < front) {
      this.position.x = s * front;
      if (s * this.velocity.x < 0) this.velocity.x = -this.velocity.x * 0.3;
    }

    if (hitSpeed > 1.2 && this.netHitCooldown <= 0) {
      this.netHitCooldown = 0.15;
      this.onNetHit?.(this.position.clone(), outward, hitSpeed);
    }
  }

  public syncVisuals(dt = 0.016): void {
    this.mesh.position.copy(this.position);
    // Visual rolling rotation proportional to ground velocity
    const rollAxis = new THREE.Vector3(this.velocity.z, 0, -this.velocity.x);
    const speed = rollAxis.length();
    if (speed > 0.02) {
      rollAxis.normalize();
      this.mesh.rotateOnWorldAxis(rollAxis, (speed / this.radius) * dt);
    }

    this.shadowBlob.position.set(this.position.x, 0.015, this.position.z);
    const heightFade = Math.max(0.25, 1 - (this.position.y - this.radius) * 0.14);
    this.shadowBlob.scale.setScalar(1 / heightFade);
    (this.shadowBlob.material as THREE.MeshBasicMaterial).opacity = 0.36 * heightFade;
  }
}
