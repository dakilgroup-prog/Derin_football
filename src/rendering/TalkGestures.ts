import * as THREE from 'three';
import type { FaceAnimator } from './FaceAnimator';

/**
 * Conversational body language layered over the current animation clip (applied after the mixer and head tracking).
 *
 * Arms are placed with two-bone IK: each gesture gives a wrist position relative to the shoulder and a palm direction,
 * both in the athlete's root space (+Z forward, +Y up, +X the player's left). The elbow bends about its anatomical
 * hinge, the elbow points down / out / back, the wrist stays in line with the forearm and the palm turns with a small
 * forearm twist, so the hands never curl or spin. Word starts give the gesturing hands a small dip (a beat), the
 * head nods, tilts and turns a little, and the upper spine leans and twists with the gesture. While the player is
 * listening the arms follow the clip and the head nods now and then.
 */

type Vec3 = [number, number, number];
/** x is "outward" (away from the body's midline); it is mirrored per side at run time */
interface ArmTarget { p: Vec3; palm: Vec3 }
interface Pose { L: ArmTarget | null; R: ArmTarget | null; lean: number; twist: number }

const GESTURES: Record<string, Pose> = {
  rest: { L: null, R: null, lean: 0, twist: 0 },
  /** one hand in front of the belly, palm up and in: explaining */
  explainR: { R: { p: [-0.05, -0.26, 0.26], palm: [-0.55, 0.8, 0.15] }, L: null, lean: 0.04, twist: -0.06 },
  explainL: { L: { p: [-0.05, -0.26, 0.26], palm: [-0.55, 0.8, 0.15] }, R: null, lean: 0.04, twist: 0.06 },
  /** both hands forward and apart, palms up */
  open: { L: { p: [0.1, -0.26, 0.26], palm: [0.35, 0.9, 0.15] }, R: { p: [0.1, -0.26, 0.26], palm: [0.35, 0.9, 0.15] }, lean: 0.05, twist: 0 },
  /** hands low in front, palms facing each other: "this much" */
  low: { L: { p: [-0.06, -0.34, 0.22], palm: [-1, 0.15, 0] }, R: { p: [-0.06, -0.34, 0.22], palm: [-1, 0.15, 0] }, lean: 0.03, twist: 0 },
  /** right hand forward at chest height, palm sideways: showing a direction */
  pointR: { R: { p: [-0.02, -0.2, 0.34], palm: [-1, -0.15, 0.05] }, L: null, lean: 0.06, twist: -0.1 },
  /** hands out to the sides, palms up */
  shrug: { L: { p: [0.19, -0.32, 0.16], palm: [0.3, 1, 0] }, R: { p: [0.19, -0.32, 0.16], palm: [0.3, 1, 0] }, lean: -0.02, twist: 0 },
  /** both hands at the chest holding a ball (keeper carrying a ball) */
  carry: { L: { p: [-0.075, -0.29, 0.24], palm: [-1, 0.15, 0] }, R: { p: [-0.075, -0.29, 0.24], palm: [-1, 0.15, 0] }, lean: 0.02, twist: 0 },
};
const SPEAK_CHOICES: Array<[string, number]> = [['explainR', 3], ['explainL', 2], ['open', 2.5], ['low', 1.5], ['pointR', 0.8], ['shrug', 0.5]];

function pick(): string {
  const total = SPEAK_CHOICES.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [n, w] of SPEAK_CHOICES) if ((r -= w) <= 0) return n;
  return 'explainR';
}

/** arm length (shoulder -> wrist, metres) the gesture offsets were made for */
const REF_ARM = 0.533;
const AX_X = new THREE.Vector3(1, 0, 0);
const AX_Y = new THREE.Vector3(0, 1, 0);
const AX_Z = new THREE.Vector3(0, 0, 1);

interface ArmBones {
  up: THREE.Bone; fore: THREE.Bone; hand: THREE.Bone; index: THREE.Bone | null; pinky: THREE.Bone | null;
  /** elbow hinge axis in the forearm's local frame (measured on the rig: the same in every clip) */
  hinge: THREE.Vector3;
  /** the hand's bind rotation (wrist straight) */
  handRest: THREE.Quaternion;
}
interface ArmState {
  /** smoothed wrist offset from the shoulder, root space, reference-arm units */
  pos: THREE.Vector3;
  palm: THREE.Vector3;
  w: number;
  beat: number;
  beatVel: number;
}

export class TalkGestures {
  /** set true while the player is in a conversation */
  public active = false;
  /** arms hold a ball at the chest (overrides the talk gestures) */
  public carry = false;
  /** testing: hold this gesture */
  public force: string | null = null;
  private weight = 0;
  private readonly spine: THREE.Bone | null;
  private readonly neck: THREE.Bone | null;
  private readonly head: THREE.Bone | null;
  private readonly arms: { L: ArmBones | null; R: ArmBones | null };
  private readonly st: { L: ArmState; R: ArmState };
  private lean = 0;
  private twist = 0;
  private gesture = 'rest';
  private gestureTimer = 0;
  private lastBeat = 0;
  private nod = 0;
  private nodVel = 0;
  private tilt = 0;
  private tiltT = 0;
  private yaw = 0;
  private yawT = 0;
  private headTimer = 0;
  private silentFor = 0;
  private listenNodTimer = 2;
  private time = Math.random() * 10;
  // scratch
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private readonly qc = new THREE.Quaternion();
  private readonly qp = new THREE.Quaternion();
  private readonly S = new THREE.Vector3();
  private readonly E = new THREE.Vector3();
  private readonly W = new THREE.Vector3();
  private readonly T = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly f = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly tgt = new THREE.Vector3();
  private readonly tgtPalm = new THREE.Vector3();

  constructor(private readonly root: THREE.Object3D, model: THREE.Object3D) {
    const find = (n: string) => (model.getObjectByName(`mixamorig${n}`) || model.getObjectByName(`mixamorig:${n}`)) as THREE.Bone | null;
    this.spine = find('Spine2');
    this.neck = find('Neck');
    this.head = find('Head');
    const arm = (s: 'Left' | 'Right'): ArmBones | null => {
      const up = find(`${s}Arm`), fore = find(`${s}ForeArm`), hand = find(`${s}Hand`);
      if (!up || !fore || !hand) return null;
      return {
        up, fore, hand, index: find(`${s}HandIndex1`), pinky: find(`${s}HandPinky1`),
        hinge: new THREE.Vector3(0.6, 0, s === 'Left' ? 0.8 : -0.8).normalize(),
        handRest: hand.quaternion.clone(),
      };
    };
    this.arms = { L: arm('Left'), R: arm('Right') };
    const state = (): ArmState => ({ pos: new THREE.Vector3(0, -0.5, 0.05), palm: new THREE.Vector3(0, 0, 1), w: 0, beat: 0, beatVel: 0 });
    this.st = { L: state(), R: state() };
  }

  /** orientation of the bone's parent in root space */
  private parentQuat(bone: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
    out.identity();
    for (let o = bone.parent; o && o !== this.root; o = o.parent) out.premultiply(o.quaternion);
    return out;
  }

  /** orientation of the bone in root space */
  private boneQuat(bone: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
    return this.parentQuat(bone, out).multiply(bone.quaternion);
  }

  /** apply a rotation given in root space to a bone */
  private rotRootQ(bone: THREE.Bone | null, q: THREE.Quaternion): void {
    if (!bone) return;
    this.parentQuat(bone, this.qp);
    this.qc.copy(this.qp).invert().multiply(q).multiply(this.qp);
    bone.quaternion.premultiply(this.qc);
  }

  private rotRoot(bone: THREE.Bone | null, axis: THREE.Vector3, angle: number): void {
    if (!bone || Math.abs(angle) < 1e-4) return;
    this.rotRootQ(bone, this.qa.setFromAxisAngle(axis, angle));
  }

  private rootPos(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    return this.root.worldToLocal(o.getWorldPosition(out));
  }

  update(dt: number, face: FaceAnimator | null): void {
    this.weight += ((this.active || this.carry ? 1 : 0) - this.weight) * Math.min(1, dt * (this.carry ? 8 : 3));
    if (this.weight < 0.005) {
      this.weight = 0;
      this.st.L.w = this.st.R.w = 0;
      return;
    }
    this.time += dt;
    const speaking = !!face?.speaking && !this.carry;
    this.silentFor = speaking ? 0 : this.silentFor + dt;

    // pick gestures
    this.gestureTimer -= dt;
    if (speaking && (this.gestureTimer <= 0 || this.gesture === 'rest')) {
      let g = pick();
      if (g === this.gesture) g = pick();
      this.gesture = g;
      this.gestureTimer = (g === 'shrug' ? 1.1 : 1.5) + Math.random() * 1.5;
    } else if (!speaking && this.silentFor > 0.8) {
      this.gesture = 'rest';
    }
    const pose = GESTURES[this.carry ? 'carry' : this.force ?? this.gesture] ?? GESTURES.rest;
    const k = 1 - Math.exp(-dt * (this.carry ? 9 : 4.5));
    this.lean += (pose.lean - this.lean) * k;
    this.twist += (pose.twist - this.twist) * k;

    // word beats: the gesturing hands dip a little, the head nods
    if (face && face.wordBeat !== this.lastBeat) {
      this.lastBeat = face.wordBeat;
      if (speaking) {
        if (pose.R) this.st.R.beatVel -= 0.35 + Math.random() * 0.2;
        if (pose.L) this.st.L.beatVel -= 0.35 + Math.random() * 0.2;
        if (Math.random() < 0.5) this.nodVel += 0.7 + Math.random() * 0.5;
      }
    }
    this.nodVel += (-this.nod * 120 - this.nodVel * 14) * dt;
    this.nod += this.nodVel * dt;

    // head tilt / turn drift; listening nods
    this.headTimer -= dt;
    if (this.headTimer <= 0) {
      this.headTimer = 1.2 + Math.random() * 1.8;
      this.tiltT = (Math.random() * 2 - 1) * (speaking ? 0.09 : 0.06);
      this.yawT = (Math.random() * 2 - 1) * (speaking ? 0.11 : 0.05);
    }
    if (!speaking && !this.carry) {
      this.listenNodTimer -= dt;
      if (this.listenNodTimer <= 0) {
        this.listenNodTimer = 2.5 + Math.random() * 3;
        this.nodVel += 1.2;
      }
    }
    this.tilt += (this.tiltT - this.tilt) * Math.min(1, dt * 2.2);
    this.yaw += (this.yawT - this.yaw) * Math.min(1, dt * 2.2);

    const w = this.weight;
    // upper body first: it moves the shoulders the arms are solved from
    this.rotRoot(this.spine, AX_X, this.lean * w);
    this.rotRoot(this.spine, AX_Y, this.twist * w);
    this.root.updateMatrixWorld(true);

    for (const side of ['L', 'R'] as const) {
      const bones = this.arms[side];
      if (!bones) continue;
      const st = this.st[side];
      // beat spring (a quick dip that settles)
      st.beatVel += (-st.beat * 90 - st.beatVel * 13) * dt;
      st.beat += st.beatVel * dt;
      this.armUpdate(bones, st, pose[side], side === 'L' ? 1 : -1, k, w, speaking);
    }

    if (!this.active) return;
    this.rotRoot(this.neck, AX_Y, this.yaw * 0.4 * w);
    this.rotRoot(this.head, AX_Y, this.yaw * 0.6 * w);
    this.rotRoot(this.head, AX_Z, this.tilt * w);
    this.rotRoot(this.head, AX_X, (this.nod * 0.07 + (speaking ? 0.015 : 0)) * w);
  }

  private armUpdate(b: ArmBones, st: ArmState, target: ArmTarget | null, sx: number, k: number, weight: number, speaking: boolean): void {
    const S = this.rootPos(b.up, this.S);
    const E = this.rootPos(b.fore, this.E);
    const W = this.rootPos(b.hand, this.W);
    const l1 = S.distanceTo(E), l2 = E.distanceTo(W);
    if (l1 < 1e-4 || l2 < 1e-4) return;
    const scale = (l1 + l2) / REF_ARM;

    // smoothed targets; an arm that starts a gesture starts from where the clip has its hand
    if (st.w < 0.02) st.pos.subVectors(W, S).divideScalar(scale);
    st.w += ((target ? 1 : 0) - st.w) * k;
    if (target) {
      this.tgt.set(target.p[0] * sx, target.p[1], target.p[2]);
      this.tgtPalm.set(target.palm[0] * sx, target.palm[1], target.palm[2]).normalize();
      st.pos.lerp(this.tgt, k);
      st.palm.lerp(this.tgtPalm, k).normalize();
    }
    const w = st.w * weight;
    if (w < 0.01) return;

    // wrist target: smoothed position + beat dip + a slow drift while talking
    const T = this.T.copy(st.pos);
    T.y += st.beat * 0.12;
    T.z -= st.beat * 0.04;
    if (speaking) {
      T.x += Math.sin(this.time * 1.3 + sx) * 0.008;
      T.y += Math.sin(this.time * 1.7 + 2 * sx) * 0.01;
    }
    T.multiplyScalar(scale).add(S);

    // 1) bend the elbow about its hinge so that the shoulder-wrist distance matches
    const u = this.u.subVectors(E, S).divideScalar(l1);
    const f = this.f.subVectors(W, E).divideScalar(l2);
    const d = THREE.MathUtils.clamp(S.distanceTo(T), Math.abs(l1 - l2) + 0.02 * scale, (l1 + l2) * 0.985);
    const phi = Math.acos(THREE.MathUtils.clamp((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1));
    const phi0 = Math.acos(THREE.MathUtils.clamp(u.dot(f), -1, 1));
    const hinge = this.n.copy(b.hinge).applyQuaternion(this.boneQuat(b.fore, this.qb));
    const dBend = Math.min(phi, 2.45) - phi0;
    this.rotRoot(b.fore, hinge, dBend * w);
    f.applyAxisAngle(hinge, dBend);
    const W1 = this.v1.copy(f).multiplyScalar(l2).add(E);

    // 2) swing the upper arm so the wrist points at the target
    const from = this.v2.subVectors(W1, S).normalize();
    const to = this.v3.subVectors(T, S).normalize();
    const swing = this.qb.setFromUnitVectors(from, to);
    // 3) roll the arm about the shoulder->target line so the elbow points down, out and back
    const E1 = this.E.sub(S).applyQuaternion(swing);
    const pole = this.W.set(sx * 0.4, -1, -0.6).normalize();
    E1.addScaledVector(to, -E1.dot(to));
    pole.addScaledVector(to, -pole.dot(to));
    let roll = 0;
    if (E1.lengthSq() > 1e-8 && pole.lengthSq() > 1e-8) {
      E1.normalize();
      pole.normalize();
      roll = Math.atan2(this.u.crossVectors(E1, pole).dot(to), E1.dot(pole));
    }
    this.qa.setFromAxisAngle(to, roll).multiply(swing);
    this.qb.identity().slerp(this.qa, w);
    this.rotRootQ(b.up, this.qb);

    // 4) wrist straight (bind pose), then turn the palm with the forearm (60 %) and the hand (40 %)
    b.hand.quaternion.slerp(b.handRest, w * 0.7);
    if (!b.index || !b.pinky) return;
    b.up.updateMatrixWorld(true);
    const Wn = this.rootPos(b.hand, this.W);
    const I = this.rootPos(b.index, this.v1).sub(Wn);
    const P = this.rootPos(b.pinky, this.v2).sub(Wn);
    const palm = this.n.crossVectors(I, P).multiplyScalar(sx > 0 ? -1 : 1);
    const axis = this.f.subVectors(Wn, this.rootPos(b.fore, this.E)).normalize();
    palm.addScaledVector(axis, -palm.dot(axis));
    const want = this.v3.copy(st.palm).addScaledVector(axis, -st.palm.dot(axis));
    if (palm.lengthSq() < 1e-8 || want.lengthSq() < 1e-8) return;
    palm.normalize();
    want.normalize();
    const turn = THREE.MathUtils.clamp(Math.atan2(this.u.crossVectors(palm, want).dot(axis), palm.dot(want)), -1.4, 1.4) * w;
    this.rotRoot(b.fore, axis, turn * 0.6);
    this.rotRoot(b.hand, axis, turn * 0.4);
  }
}
