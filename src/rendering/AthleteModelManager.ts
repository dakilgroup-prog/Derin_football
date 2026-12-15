import { assetUrl } from '../assetUrl';
import { IS_LOW_QUALITY } from './quality';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { FaceAnimator, type SpeechSync } from './FaceAnimator';
import { TalkGestures } from './TalkGestures';
import { initFaceShapeFrame, shapedFaceGeometry } from './faceShape';
import { KitPatternType, PlayerProfile, TeamConfig } from '../types/game';
import { getUniformById, hexLuminance, paintTorsoPatternRect } from '../data/uniformCatalog';
import { getLoadedFaceTextureImage, getLoadedHeadPhotoImage, loadFaceTextureImage, loadHeadPhotoImage } from '../data/headPhotoService';
import {
  faceProjectionReady,
  getFaceLandmarks68,
  getPhotoFaceLandmarks,
  isFaceProjectionReady,
  paintProjectedFace,
  paintProjectedFace68,
} from '../data/faceProjection';

export type AnimClipName =
  | 'Idle'
  | 'Walk'
  | 'Jog'
  | 'Sprint'
  | 'Dribble'
  | 'TurnPivot'
  | 'Jockey'
  | 'KeeperReady'
  | 'KeeperShuffle'
  | 'KeeperDiveLowLeft'
  | 'KeeperDiveLowRight'
  | 'KeeperSaveLowCenter'
  | 'KeeperCatchChest'
  | 'KeeperJumpHigh'
  | 'KeeperPunt'
  | 'KeeperGoalKick'
  | 'RefPointFoul'
  | 'RefShowCard'
  | 'RefSignalIndirect'
  | 'LinesmanFlagAcross'
  | 'ThrowIn'
  | 'PlayerFallFoul'
  | 'PlayerProtest'
  | 'WallGuard'
  | 'Pass'
  | 'CrossLofted'
  | 'Shoot'
  | 'Tackle'
  | 'Header'
  | 'DiveLeft'
  | 'DiveRight'
  | 'CallForBall'
  | 'Celebrate'
  | 'KeeperGetUpLeft'
  | 'KeeperGetUpRight'
  | 'KeeperGetUpLowLeft'
  | 'KeeperGetUpLowRight'
  | 'KeeperGetUpCenter';

/**
 * Keeper saves that end on the grass: the GLB clip is cut where he lands (its own 0.2 s stand-up looked like
 * a jump cut), he lies there for `delay` s, then the get-up clip built in buildKeeperRecoveryClips() plays.
 */
const KEEPER_RECOVERY: Partial<
  Record<AnimClipName, { cutAt: number; getUp: AnimClipName; delay: number; fallTo?: AnimClipName; fallS?: number }>
> = {
  // the high dive lands half on his side: it then falls flat (fallS) into the low dive's lying pose
  DiveLeft: { cutAt: 0.74, getUp: 'KeeperGetUpLeft', delay: 0.22, fallTo: 'KeeperDiveLowLeft', fallS: 0.2 },
  DiveRight: { cutAt: 0.74, getUp: 'KeeperGetUpRight', delay: 0.22, fallTo: 'KeeperDiveLowRight', fallS: 0.2 },
  KeeperDiveLowLeft: { cutAt: 0.69, getUp: 'KeeperGetUpLowLeft', delay: 0.3 },
  KeeperDiveLowRight: { cutAt: 0.69, getUp: 'KeeperGetUpLowRight', delay: 0.3 },
  KeeperSaveLowCenter: { cutAt: 0.58, getUp: 'KeeperGetUpCenter', delay: 0.18 },
};

const PALM_BONES = [
  'mixamorigLeftHand',
  'mixamorigLeftHandMiddle1',
  'mixamorigRightHand',
  'mixamorigRightHandMiddle1',
];

/**
 * Stride speed (m/s) of each locomotion clip at time scale 1: update() scales the clip to how fast the player
 * really moves, so the feet keep up whatever moved him (open play, set pieces, collisions, scripted walks).
 */
const STRIDE_SPEED: Partial<Record<AnimClipName, number>> = {
  Walk: 1.32,
  Jog: 3.3,
  Sprint: 4.85,
  Dribble: 3.85,
  KeeperShuffle: 2.2,
  Jockey: 1.8,
};
/** Standing poses: a player moved while in one of these walks or runs instead of gliding over the grass. */
const STANDING_CLIPS: ReadonlySet<AnimClipName> = new Set<AnimClipName>([
  'Idle',
  'KeeperReady',
  'CallForBall',
  'WallGuard',
  'PlayerProtest',
  'RefPointFoul',
  'RefSignalIndirect',
  'RefShowCard',
  'LinesmanFlagAcross',
]);
/** Clips whose feet step: shown only while the player really moves over the ground. */
const STEPPING_CLIPS: ReadonlySet<AnimClipName> = new Set<AnimClipName>(Object.keys(STRIDE_SPEED) as AnimClipName[]);

export interface SpawnedAthlete {
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<AnimClipName, THREE.AnimationAction>>;
  currentClip: AnimClipName;
  readonly isOneShotActive: boolean;
  headBone: THREE.Bone | null;
  speechSprite: THREE.Sprite;
  setClip: (clip: AnimClipName, speedScale?: number, once?: boolean) => void;
  setAirborneOffset: (yOffsetMeters: number) => void;
  setBallCarrierNameVisible: (visible: boolean, camera?: THREE.Camera) => void;
  setRefereeCard?: (card: 'none' | 'yellow' | 'red') => void;
  /** Face expression targets 0..1 (eased): smile and raised brows. Blinking runs on its own. */
  setFaceExpression?: (smile: number, brow: number) => void;
  /**
   * Lip sync for a spoken line (GLB viseme morphs). Hand the returned handle to the TTS so the mouth follows the
   * audio; it starts by itself if the TTS never reports a start. rate = TTS speech rate.
   */
  speak?: (text: string, lang?: 'tr' | 'en', rate?: number) => SpeechSync | null;
  /** Conversation body language (hand / arm gestures, head nods and tilts) on or off. */
  setTalkGestures?: (on: boolean) => void;
  /** Arms hold a ball at the chest (keeper carrying a ball back). */
  setCarryPose?: (on: boolean) => void;
  /** Plays `clip` from `fromTime` s into it; speed 0 holds that pose (a throw-in taker waiting with the ball up). */
  setClipAt?: (clip: AnimClipName, fromTime: number, speedScale: number, once?: boolean) => void;
  /** World point between the palms, where the centre of a ball held in both hands goes; false without hand bones. */
  getHeldBallPoint?: (out: THREE.Vector3) => boolean;
  /** the gesture layer itself (tests force a gesture through it) */
  readonly talkGestures?: TalkGestures;
  readonly isSpeaking?: boolean;
  update: (dt: number, lookTargetWorld?: THREE.Vector3 | null) => void;
  showSpeechBubble: (text: string, durationSec?: number) => void;
  dispose: () => void;
}

/**
 * SkeletonUtils.clone gives every skinned mesh its own Skeleton copy, even when the
 * source meshes shared one armature. Each copy is then recomputed and uploaded as a
 * bone texture every frame (about ten per player). Meshes driven by the same cloned
 * bones with the same inverse bind matrices are pointed at one Skeleton instead.
 */
function shareClonedSkeletons(root: THREE.Object3D): void {
  const shared: THREE.Skeleton[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const sk = mesh.skeleton;
    const match = shared.find(
      (s) =>
        s.bones.length === sk.bones.length &&
        s.bones.every((b, i) => b === sk.bones[i]) &&
        s.boneInverses.every((m, i) => m.equals(sk.boneInverses[i]))
    );
    if (match) mesh.skeleton = match;
    else shared.push(sk);
  });
}

export class AthleteModelManager {
  private loader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();
  private baseScene: THREE.Group | null = null;
  private animations: Map<string, THREE.AnimationClip> = new Map();

  /** Pose of a clip at time t: one value array per track (every GLB clip has the same tracks in the same order). */
  private sampleClipPose(clip: THREE.AnimationClip, t: number): Float32Array[] {
    const tt = Math.max(0, Math.min(clip.duration, t));
    return clip.tracks.map((tr) => {
      const interp = tr.InterpolantFactoryMethodLinear(new Float32Array(tr.getValueSize()));
      return Float32Array.from(interp.evaluate(tt) as ArrayLike<number>);
    });
  }

  /** Blend two poses: quaternions slerped (shortest arc), positions lerped. */
  private blendPoses(tracks: THREE.KeyframeTrack[], a: Float32Array[], b: Float32Array[], w: number): Float32Array[] {
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    return tracks.map((tr, i) => {
      const out = new Float32Array(a[i].length);
      if (tr instanceof THREE.QuaternionKeyframeTrack) {
        qa.fromArray(a[i]);
        qb.fromArray(b[i]);
        qa.slerp(qb, w).toArray(out);
      } else {
        for (let k = 0; k < out.length; k++) out[k] = a[i][k] + (b[i][k] - a[i][k]) * w;
      }
      return out;
    });
  }

  /** Build a clip from per-sample poses (30 a second), keeping the template's track names and types. */
  private clipFromSamples(name: string, template: THREE.AnimationClip, samples: { t: number; pose: Float32Array[] }[]): THREE.AnimationClip {
    const n = samples.length;
    const times = new Float32Array(samples.map((k) => k.t));
    const tracks = template.tracks.map((tr, i) => {
      const size = tr.getValueSize();
      const v = new Float32Array(n * size);
      samples.forEach((k, s) => v.set(k.pose[i], s * size));
      return tr instanceof THREE.QuaternionKeyframeTrack
        ? new THREE.QuaternionKeyframeTrack(tr.name, times, v)
        : new THREE.VectorKeyframeTrack(tr.name, times, v);
    });
    return new THREE.AnimationClip(name, samples[n - 1].t, tracks);
  }

  /** A clip through timed key poses, eased over the whole move: slow off the grass, quick through the middle, soft into the stance. */
  private bakePoseClip(name: string, template: THREE.AnimationClip, keys: { t: number; pose: Float32Array[] }[]): THREE.AnimationClip {
    const total = keys[keys.length - 1].t;
    const n = Math.max(2, Math.round(total * 30) + 1);
    const samples = [];
    for (let s = 0; s < n; s++) {
      const t = (s / (n - 1)) * total;
      const u = t / total;
      const te = u * u * (3 - 2 * u) * 0.6 * total + t * 0.4;
      let k = 0;
      while (k < keys.length - 2 && te > keys[k + 1].t) k++;
      const span = Math.max(1e-4, keys[k + 1].t - keys[k].t);
      const w = Math.max(0, Math.min(1, (te - keys[k].t) / span));
      samples.push({ t, pose: this.blendPoses(template.tracks, keys[k].pose, keys[k + 1].pose, w) });
    }
    return this.clipFromSamples(name, template, samples);
  }

  /**
   * The keeper's set stance in the GLB holds both gloves up at chest height, pointing forward, all the time; it read
   * as arms frozen in front of him. The arm and forearm rotations of the stance clips are blended part of the way
   * toward the relaxed idle arms (every key, so the stance keeps its breathing and shuffle): gloves at waist height,
   * a little in front. Runs before the get-ups are built, so they end in the same stance.
   */
  private softenKeeperStanceArms(): void {
    const idle = this.animations.get('Idle');
    if (!idle) return;
    const idlePose = this.sampleClipPose(idle, 0);
    const toward: Record<string, number> = { Arm: 0.5, ForeArm: 0.55 };
    const q = new THREE.Quaternion();
    const qi = new THREE.Quaternion();
    for (const name of ['KeeperReady', 'KeeperShuffle']) {
      const clip = this.animations.get(name);
      if (!clip || clip.tracks.length !== idle.tracks.length) continue;
      clip.tracks.forEach((tr, i) => {
        if (tr.name !== idle.tracks[i].name || !(tr instanceof THREE.QuaternionKeyframeTrack)) return;
        const m = /^mixamorig(?:Left|Right)(Arm|ForeArm)\.quaternion$/.exec(tr.name);
        if (!m) return;
        qi.fromArray(idlePose[i]);
        const v = tr.values;
        for (let k = 0; k < v.length; k += 4) {
          q.fromArray(v, k).slerp(qi, toward[m[1]]).toArray(v, k);
        }
      });
    }
  }

  /**
   * Keeper get-ups, made from poses already in the GLB: lying where the dive landed -> rolled onto one knee
   * (low centre save, knee down) -> pushing up off the knee (end of the foul fall) -> ready stance.
   * The dives themselves are cut where he lands (KEEPER_RECOVERY).
   */
  private buildKeeperRecoveryClips(): void {
    const ready = this.animations.get('KeeperReady');
    const kneel = this.animations.get('KeeperSaveLowCenter');
    const fall = this.animations.get('PlayerFallFoul');
    if (!ready || !kneel || !fall) return;
    const same = (c: THREE.AnimationClip) =>
      c.tracks.length === ready.tracks.length && c.tracks.every((t, i) => t.name === ready.tracks[i].name);
    if (![kneel, fall].every(same)) return;
    const readyPose = this.sampleClipPose(ready, 0);
    const kneelPose = this.sampleClipPose(kneel, 0.29);
    const risePose = this.sampleClipPose(fall, 3.2);
    const names = Object.keys(KEEPER_RECOVERY) as AnimClipName[];
    // every lying pose first, from the uncut clips
    const landed = new Map<AnimClipName, Float32Array[]>();
    for (const n of names) {
      const c = this.animations.get(n);
      if (c && same(c)) landed.set(n, this.sampleClipPose(c, KEEPER_RECOVERY[n]!.cutAt));
    }
    for (const diveName of names) {
      const rec = KEEPER_RECOVERY[diveName]!;
      const dive = this.animations.get(diveName);
      const landPose = landed.get(diveName);
      if (!dive || !landPose || rec.cutAt >= dive.duration) continue;
      const fallPose = rec.fallTo ? landed.get(rec.fallTo) : undefined;
      const lying = fallPose ?? landPose;
      const keys =
        diveName === 'KeeperSaveLowCenter'
          ? [
              { t: 0, pose: lying },
              { t: 0.38, pose: risePose },
              { t: 0.72, pose: readyPose },
            ]
          : [
              { t: 0, pose: lying },
              { t: 0.42, pose: kneelPose },
              { t: 0.74, pose: risePose },
              { t: 1.05, pose: readyPose },
            ];
      this.animations.set(rec.getUp, this.bakePoseClip(rec.getUp, ready, keys));
      const n = Math.max(2, Math.round(rec.cutAt * 30) + 1);
      const cut = [];
      for (let s = 0; s < n; s++) {
        const t = (s / (n - 1)) * rec.cutAt;
        cut.push({ t, pose: this.sampleClipPose(dive, t) });
      }
      if (fallPose && rec.fallS) {
        // dropping flat onto the grass: accelerating, like a fall
        const m = Math.max(2, Math.round(rec.fallS * 30));
        for (let s = 1; s <= m; s++) {
          const u = s / m;
          cut.push({ t: rec.cutAt + u * rec.fallS, pose: this.blendPoses(dive.tracks, landPose, fallPose, u * u) });
        }
      }
      this.animations.set(diveName, this.clipFromSamples(diveName, dive, cut));
    }
  }

  private skinTextures = new Map<string, THREE.Texture>();
  private eyeTextures = new Map<string, THREE.Texture>();
  /** Mean linear colour of each hair/eyebrow texture (keyed by material name), to tint hair to its true colour. */
  private hairTextureMean = new Map<string, THREE.Color>();
  /** Extra hairstyles (hair_extra.glb), geometry already in head-bone space; attached to the head bone per player. */
  private extraHair = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }>();
  private skinPoreNormal: THREE.Texture | null = null;
  private fabricNormal: THREE.Texture | null = null;
  private fabricRough: THREE.Texture | null = null;
  private leatherNormal: THREE.Texture | null = null;
  private contactShadowTex: THREE.CanvasTexture | null = null;
  private contactShadowGeom: THREE.PlaneGeometry | null = null;
  private facePhotoMetrics = new Map<
    string,
    { cxNorm: number; cyNorm: number; zoom: number; skinRgb: [number, number, number] }
  >();
  private bakedHeadSkinCache = new Map<string, THREE.CanvasTexture>();
  private loaded = false;

  private ensureContactShadowAssets(): void {
    if (this.contactShadowTex && this.contactShadowGeom) return;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0.0, 'rgba(3, 8, 5, 0.56)');
    grad.addColorStop(0.45, 'rgba(3, 8, 5, 0.30)');
    grad.addColorStop(0.78, 'rgba(3, 8, 5, 0.08)');
    grad.addColorStop(1.0, 'rgba(3, 8, 5, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    this.contactShadowTex = new THREE.CanvasTexture(c);
    this.contactShadowGeom = new THREE.PlaneGeometry(1.18, 0.96);
    this.contactShadowGeom.rotateX(-Math.PI / 2);
  }

  private async loadTex(url: string, isSRGB: boolean, repeat = 1): Promise<THREE.Texture | null> {
    try {
      const t = await this.texLoader.loadAsync(url);
      t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.flipY = false; // glTF UV convention
      if (repeat > 1) {
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(repeat, repeat);
      }
      return t;
    } catch {
      return null;
    }
  }

  public async loadBaseAssets(): Promise<void> {
    if (this.loaded) return;
    try {
      const skinFiles = [
        'skin_light_1.jpg',
        'skin_light_2.jpg',
        'skin_olive_mature.jpg',
        'skin_asian_1.jpg',
        'skin_dark_1.jpg',
        'skin_dark_2.jpg',
      ];
      const eyeFiles = [
        'eye_brown.png',
        'eye_hazel.png',
        'eye_green.png',
        'eye_blue.png',
        'eye_grey.png',
      ];

      const [gltf, poreNorm, fabNorm, fabRough, leathNorm] = await Promise.all([
        this.loader.loadAsync(assetUrl('/assets/models/soccer_athlete.glb')),
        this.loadTex(assetUrl('/assets/textures/human/skin_pore_norm.jpg'), false, 14),
        this.loadTex(assetUrl('/assets/textures/fabric_norm.jpg'), false, 16),
        this.loadTex(assetUrl('/assets/textures/fabric_rough.jpg'), false, 16),
        this.loadTex(assetUrl('/assets/textures/leather_norm.jpg'), false, 6),
        ...skinFiles.map(async (f) => {
          const t = await this.loadTex(assetUrl(`/assets/textures/human/${f}`), true, 1);
          if (t) this.skinTextures.set(f, t);
        }),
        ...eyeFiles.map(async (f) => {
          const t = await this.loadTex(assetUrl(`/assets/textures/human/${f}`), true, 1);
          if (t) this.eyeTextures.set(f, t);
        }),
      ]);

      this.baseScene = gltf.scene;
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.name === 'AthleteEyes') initFaceShapeFrame((o as THREE.Mesh).geometry);
      });
      await this.loadExtraHair(gltf.scene);
      this.skinPoreNormal = poreNorm;
      this.fabricNormal = fabNorm;
      this.fabricRough = fabRough;
      this.leatherNormal = leathNorm;

      for (const clip of gltf.animations) {
        // Every bone scale track in the GLB is a constant 1. Dropping them lets per-player bone scales
        // (head counter-scale for the body build) survive the mixer, and saves work every frame.
        clip.tracks = clip.tracks.filter((t) => !t.name.endsWith('.scale'));
        const cleanName = clip.name.replace(/\.\d+$/, '');
        clip.name = cleanName;
        this.animations.set(cleanName, clip);
      }

      // Optional drop-in external mocap clips (/assets/mocap/manifest.json)
      try {
        const res = await fetch(assetUrl('/assets/mocap/manifest.json'));
        if (res.ok) {
          const manifest = (await res.json()) as { clips?: Record<string, string> };
          if (manifest.clips) {
            for (const [clipName, url] of Object.entries(manifest.clips)) {
              const extGltf = await this.loader.loadAsync(url.startsWith('/') ? assetUrl(url) : url);
              if (extGltf.animations[0]) {
                const c = extGltf.animations[0].clone();
                c.tracks = c.tracks.filter((t) => !t.name.endsWith('.scale'));
                c.name = clipName;
                this.animations.set(clipName, c);
              }
            }
          }
        }
      } catch {
        // Built-in retargeted optical mocap clips active
      }

      this.softenKeeperStanceArms();
      this.buildKeeperRecoveryClips();
      this.loaded = true;
    } catch (err) {
      console.warn('Photoreal GLB load warning:', err);
      this.loaded = true;
    }
  }

  private buildJerseyTexture(
    primaryHex: string,
    secondaryHex: string,
    accentHex: string,
    pattern: KitPatternType,
    shortCode: string,
    teamFullName: string,
    number: number,
    lastName: string
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = primaryHex;
    ctx.fillRect(0, 0, 1024, 1024);

    // 1. Paint Selected Uniform Pattern onto Back Torso Island (y: 108..565) & Front Torso Island (y: 575..990)!
    paintTorsoPatternRect(ctx, pattern, primaryHex, secondaryHex, 96, 108, 832, 458);
    paintTorsoPatternRect(ctx, pattern, primaryHex, secondaryHex, 96, 576, 832, 412);

    // 2. Dedicated Sleeve Island (y: 0..104): raglan sleeves use secondaryHex, others use primaryHex + secondary cuff!
    const sleeveBase = pattern === 'raglan_sleeves' ? secondaryHex : primaryHex;
    const sleeveCuff = pattern === 'raglan_sleeves' ? primaryHex : secondaryHex;
    ctx.fillStyle = sleeveBase;
    ctx.fillRect(0, 0, 1024, 104);
    ctx.fillStyle = sleeveCuff;
    ctx.fillRect(0, 76, 1024, 24);

    // Collar & waist accent trim bands
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 106, 1024, 15);
    ctx.fillRect(0, 566, 1024, 15);

    const isMultiTonePattern =
      pattern === 'vertical_stripes' ||
      pattern === 'hoops' ||
      pattern === 'checkered' ||
      pattern === 'halves' ||
      pattern === 'cross' ||
      pattern === 'center_band';

    const lum = isMultiTonePattern
      ? 0.5 * (hexLuminance(primaryHex) + hexLuminance(secondaryHex))
      : this.computeLuminance(primaryHex);
    const textCol = lum > 0.56 ? '#0f172a' : '#f8fafc';
    const outlineCol = lum > 0.56 ? '#ffffff' : '#020617';

    // --- BACK OF JERSEY (y: 115..545): Optional UEFA Number-Box Backing + Player Surname + Large Uniform Number ---
    if (isMultiTonePattern) {
      ctx.save();
      ctx.fillStyle = this.computeLuminance(primaryHex) > 0.56 ? 'rgba(248, 250, 252, 0.80)' : 'rgba(9, 13, 22, 0.74)';
      ctx.beginPath();
      ctx.roundRect(272, 124, 480, 390, 26);
      ctx.fill();
      ctx.restore();
    }

    const backLum = isMultiTonePattern ? this.computeLuminance(primaryHex) : lum;
    const backTextCol = backLum > 0.56 ? '#0f172a' : '#f8fafc';
    const backOutlineCol = backLum > 0.56 ? '#ffffff' : '#020617';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const displaySurname = lastName.toUpperCase().slice(0, 13);
    ctx.font = '800 64px "Rajdhani", "Arial Narrow", sans-serif';
    ctx.lineWidth = 9;
    ctx.strokeStyle = backOutlineCol;
    ctx.strokeText(displaySurname, 512, 168);
    ctx.fillStyle = backTextCol;
    ctx.fillText(displaySurname, 512, 168);

    const numStr = String(number);
    ctx.font = '900 252px "Rajdhani", Impact, sans-serif';
    ctx.lineWidth = 14;
    ctx.strokeText(numStr, 512, 358);
    ctx.fillText(numStr, 512, 358);

    // --- FRONT OF JERSEY (y: 580..980): Left-Chest Club Crest (x=630) + Right-Chest Front Uniform Number (x=392)! ---
    ctx.save();
    ctx.translate(632, 686);
    ctx.fillStyle = secondaryHex;
    ctx.strokeStyle = outlineCol;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, -38);
    ctx.lineTo(34, -24);
    ctx.lineTo(28, 18);
    ctx.lineTo(0, 40);
    ctx.lineTo(-28, 18);
    ctx.lineTo(-34, -24);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = this.computeLuminance(secondaryHex) > 0.5 ? '#0f172a' : '#ffffff';
    ctx.font = '800 22px "Rajdhani", sans-serif';
    ctx.fillText(shortCode, 0, 2);
    ctx.restore();

    // Right-chest official pro/national front squad number!
    ctx.font = '900 76px "Rajdhani", Impact, sans-serif';
    ctx.lineWidth = 8;
    ctx.strokeStyle = outlineCol;
    ctx.fillStyle = textCol;
    ctx.strokeText(numStr, 392, 690);
    ctx.fillText(numStr, 392, 690);

    // Front-Chest Stylized Graphical Team Name Banner (y: 780..872, centered across chest at x=512)!
    const chestClubLabel = (teamFullName || shortCode).trim().toUpperCase().slice(0, 18);
    if (chestClubLabel) {
      ctx.save();
      ctx.fillStyle = lum > 0.56 ? 'rgba(15, 23, 42, 0.16)' : 'rgba(2, 6, 23, 0.34)';
      ctx.beginPath();
      ctx.roundRect(272, 774, 480, 86, 18);
      ctx.fill();

      ctx.fillStyle = accentHex;
      ctx.fillRect(306, 778, 412, 5);
      ctx.fillRect(306, 851, 412, 5);

      ctx.font = '900 50px "Rajdhani", "Arial Narrow", sans-serif';
      ctx.lineWidth = 7;
      ctx.strokeStyle = outlineCol;
      ctx.fillStyle = textCol;
      ctx.strokeText(chestClubLabel, 512, 819, 444);
      ctx.fillText(chestClubLabel, 512, 819, 444);
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.flipY = false; // glTF UVs: v=0 is the canvas top (kit layouts above are drawn top-down)
    return tex;
  }

  private analyzeFacePhoto(
    playerId: string,
    headImg: HTMLImageElement,
    fallbackSkinHex: string
  ): { cxNorm: number; cyNorm: number; zoom: number; skinRgb: [number, number, number] } {
    const cached = this.facePhotoMetrics.get(playerId);
    if (cached) return cached;

    const fb = new THREE.Color(fallbackSkinHex || '#d8a07c');
    let skinR = Math.round(fb.r * 255);
    let skinG = Math.round(fb.g * 255);
    let skinB = Math.round(fb.b * 255);
    let cxNorm = 0.5;
    let cyNorm = 0.49;
    let zoom = 1.05;

    try {
      const S = 64;
      const sc = document.createElement('canvas');
      sc.width = S;
      sc.height = S;
      const sctx = sc.getContext('2d')!;
      sctx.drawImage(headImg, 0, 0, S, S);
      const data = sctx.getImageData(0, 0, S, S).data;

      let wSum = 0;
      let wx = 0;
      let wy = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const xs: number[] = [];
      const ys: number[] = [];

      for (let y = 8; y < 56; y++) {
        for (let x = 12; x < 52; x++) {
          const i = (y * S + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const cb = -0.1687 * r - 0.3313 * g + 0.5 * b + 128;
          const cr = 0.5 * r - 0.4187 * g - 0.0813 * b + 128;

          if (
            cr > 133 &&
            cr < 176 &&
            cb > 76 &&
            cb < 127 &&
            r > g + 4 &&
            r > b + 8 &&
            luma > 20 &&
            luma < 236
          ) {
            const dx = (x - 32) / 18;
            const dy = (y - 31) / 20;
            const w = Math.exp(-(dx * dx + dy * dy) * 0.5);
            wSum += w;
            wx += x * w;
            wy += y * w;
            rSum += r * w;
            gSum += g * w;
            bSum += b * w;
            xs.push(x);
            ys.push(y);
          }
        }
      }

      if (wSum > 6 && xs.length >= 16) {
        const cx = wx / wSum;
        const cy = wy / wSum;
        cxNorm = THREE.MathUtils.clamp(cx / S, 0.38, 0.62);
        cyNorm = THREE.MathUtils.clamp(cy / S, 0.36, 0.60);
        skinR = Math.round(rSum / wSum);
        skinG = Math.round(gSum / wSum);
        skinB = Math.round(bSum / wSum);

        let varX = 0;
        let varY = 0;
        for (let k = 0; k < xs.length; k++) {
          varX += (xs[k] - cx) * (xs[k] - cx);
          varY += (ys[k] - cy) * (ys[k] - cy);
        }
        const stdX = Math.sqrt(varX / xs.length) / S;
        const stdY = Math.sqrt(varY / ys.length) / S;
        const estFaceSpan = Math.max(stdX * 3.2, stdY * 3.0);
        zoom = THREE.MathUtils.clamp(0.66 / Math.max(0.28, estFaceSpan), 0.88, 1.48);
      }
    } catch {
      // Fallback defaults if canvas read is restricted
    }

    const res = { cxNorm, cyNorm, zoom, skinRgb: [skinR, skinG, skinB] as [number, number, number] };
    this.facePhotoMetrics.set(playerId, res);
    return res;
  }

  /**
   * Projects the player's real face photograph (or high-detail complexion/beard traits if photo is still loading)
   * onto MakeHuman's 90°-CCW-rotated 3D Face UV Island with exact landmark alignment (Forehead x=826, Eyes x=858 y=496/563,
   * Nose x=893 y=529, Mouth x=938 y=529, Chin x=974 y=529) and harmonized neck/ear skin tone!
   */
  private readonly baseSkinLuma = new WeakMap<object, number>();

  /** Brightness factor that lifts a base skin texture's median luminance toward a brighter photo skin (partly). */
  private skinBrightnessMatch(img: HTMLImageElement | HTMLCanvasElement, rgb: [number, number, number]): number {
    let base = this.baseSkinLuma.get(img);
    if (base === undefined) {
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const cx = c.getContext('2d', { willReadFrequently: true })!;
      cx.drawImage(img, 0, 0, 48, 48);
      const d = cx.getImageData(0, 0, 48, 48).data;
      const ls: number[] = [];
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (l > 12) ls.push(l);
      }
      ls.sort((a, b) => a - b);
      base = ls.length ? ls[ls.length >> 1] : 128;
      this.baseSkinLuma.set(img, base);
    }
    const photo = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    // only brightens: sports photos are often in shade, and darkening light skin made faces dull
    const k = THREE.MathUtils.clamp(Math.pow(photo / Math.max(10, base), 0.6), 0.85, 1.6);
    return Math.abs(k - 1) < 0.03 ? 1 : k;
  }

  private buildPersonalizedHeadSkinTexture(
    player: PlayerProfile,
    baseSkinTex: THREE.Texture | null,
    headPhotoImg?: HTMLImageElement | null
  ): THREE.CanvasTexture | null {
    const img = baseSkinTex?.image as HTMLImageElement | HTMLCanvasElement | undefined;
    if (!img || !('width' in img) || img.width === 0) {
      return null;
    }

    const faceImg = headPhotoImg ? getLoadedFaceTextureImage(player.id) : null;
    const cacheKey = `${player.id}|${headPhotoImg ? (isFaceProjectionReady() ? (faceImg ? 'face68' : 'proj') : 'photo') : 'base'}|${player.appearance.faceAccessory || 'none'}`;
    const hit = this.bakedHeadSkinCache.get(cacheKey);
    if (hit) return hit;

    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 1024, 1024);

    const hairCol = player.appearance.hairColorHex || '#1c1917';
    const hs = player.appearance.hairStyle;
    const fh = player.appearance.facialHair || 'none';

    if (headPhotoImg && headPhotoImg.naturalWidth > 16) {
      // 1. Measure exact face centroid, scale & true cheek complexion from the player's real photo
      const metrics = this.analyzeFacePhoto(player.id, headPhotoImg, player.appearance.skinToneHex);
      const [sr, sg, sb] = metrics.skinRgb;
      const photoSkinCss = `rgb(${sr}, ${sg}, ${sb})`;

      // Brighten or darken the whole body skin toward the photo's skin, so the face photo needs little colour gain
      // (a dark preset under a lit photo used to darken the face until its features were lost)
      const lumK = this.skinBrightnessMatch(img, metrics.skinRgb);
      if (lumK !== 1) {
        ctx.save();
        ctx.filter = `brightness(${lumK.toFixed(3)})`;
        ctx.drawImage(img, 0, 0, 1024, 1024);
        ctx.restore();
      }

      // Harmonize entire 3D body/neck/ears base skin tone with the player's real face photo so there is zero seam!
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.globalAlpha = 0.38;
      ctx.fillStyle = photoSkinCss;
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = player.appearance.skinToneHex || photoSkinCss;
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.restore();

      // 2. Precise photo projection: every face texel samples the photo pixel over the same 3D surface point,
      //    with eyes & mouth aligned exactly via detected photo landmarks (see faceProjection.ts)
      //    High-resolution face crop + 68 landmarks when the player has one (faces/<id>.jpg), else the menu photo.
      const photoLm = getPhotoFaceLandmarks(player.id);
      const lm68 = getFaceLandmarks68(player.id);
      if (faceImg && lm68 && paintProjectedFace68(ctx, 1024, faceImg, lm68)) {
        // done
      } else if (photoLm && paintProjectedFace(ctx, 1024, headPhotoImg, photoLm)) {
        // done
      } else {
      // Legacy fallback: Build a 256x256 normalized, background-cleaned, elliptically feathered Face Patch
      const P = 256;
      const patch = document.createElement('canvas');
      patch.width = P;
      patch.height = P;
      const pctx = patch.getContext('2d')!;

      const srcW = headPhotoImg.naturalWidth;
      const srcH = headPhotoImg.naturalHeight;
      const boxW = srcW / metrics.zoom;
      const boxH = srcH / metrics.zoom;
      const sx = metrics.cxNorm * srcW - boxW * 0.5;
      const sy = metrics.cyNorm * srcH - boxH * 0.49;

      // Pre-fill with matched skin color so out-of-bounds edges never introduce black borders
      pctx.fillStyle = photoSkinCss;
      pctx.fillRect(0, 0, P, P);
      pctx.drawImage(headPhotoImg, sx, sy, boxW, boxH, 0, 0, P, P);

      // Clean non-face background pixels in the outer halo & apply smooth elliptical alpha feathering
      const pImg = pctx.getImageData(0, 0, P, P);
      const pd = pImg.data;
      for (let py = 0; py < P; py++) {
        const ny = (py - 129) / 108; // -1 (forehead hairline) to +1 (under chin)
        for (let px = 0; px < P; px++) {
          const nx = (px - 128) / 90; // -1 (left temple/cheek) to +1 (right temple/cheek)
          const r2 = nx * nx + ny * ny;
          const idx = (py * P + px) * 4;

          if (r2 >= 1.0) {
            pd[idx + 3] = 0;
            continue;
          }

          const r = pd[idx];
          const g = pd[idx + 1];
          const b = pd[idx + 2];

          // Smooth cosine feather from r=0.58 (core eyes/nose/mouth/cheeks = 100% opaque) to r=1.0 (0% at temples/jaw)
          const dist = Math.sqrt(r2);
          let alpha = dist <= 0.58 ? 1.0 : 0.5 * (1.0 + Math.cos(((dist - 0.58) / 0.42) * Math.PI));

          // In the outer transition band (dist > 0.62), suppress grass/sky/bright-jersey background pixels
          if (dist > 0.62) {
            const isGrassOrCyan = g > r + 10 || b > r + 14;
            const isStarkBackdrop = r > 232 && g > 232 && b > 232;
            if (isGrassOrCyan || isStarkBackdrop) {
              // Replace background spill pixel with player's matched skin tone and fade out smoothly
              pd[idx] = sr;
              pd[idx + 1] = sg;
              pd[idx + 2] = sb;
              alpha *= 0.35;
            }
          }

          pd[idx + 3] = Math.round(alpha * 255);
        }
      }
      pctx.putImageData(pImg, 0, 0);

      // 3. Project onto MakeHuman's 90°-CCW Face UV Island centered on verified 3D Nose_Tip (893, 529.2)!
      // Upright Forehead (-Y) -> Left (X ~ 780..830), Chin (+Y) -> Right (X ~ 974..996),
      // Left/Right Eyes -> X = 857.5, Y = 485 & 573 (exact match to 3D eyeball sockets!)
      ctx.save();
      ctx.translate(893.5, 529.2);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(patch, -118, -114, 236, 228);
      ctx.restore();
      }
    } else {
      // Fallback procedural complexion + eyebrows + micro-strand facial hair while image decodes
      if (player.appearance.skinToneHex) {
        ctx.save();
        ctx.globalCompositeOperation = 'soft-light';
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = player.appearance.skinToneHex;
        ctx.fillRect(0, 0, 1024, 1024);
        ctx.restore();
      }

      ctx.save();
      ctx.strokeStyle = hairCol;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(841, 444);
      ctx.quadraticCurveTo(833, 470, 840, 495);
      ctx.moveTo(840, 561);
      ctx.quadraticCurveTo(833, 586, 841, 612);
      ctx.stroke();
      ctx.restore();

      if (fh !== 'none') {
        ctx.save();
        ctx.fillStyle = hairCol;
        ctx.globalAlpha = fh === 'stubble' ? 0.28 : 0.72;
        ctx.beginPath();
        ctx.ellipse(914, 529, 9, 34, 0, 0, Math.PI * 2);
        ctx.ellipse(974, 529, 23, 43, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 4. Barbered Scalp / Hairline Temple Shading on Head Back/Crown UV Island (x: 660..795) so hair mesh blends cleanly
    if (hs !== 'bald') {
      ctx.save();
      const scalpGrad = ctx.createRadialGradient(732, 529, 26, 742, 529, 205);
      scalpGrad.addColorStop(0, hairCol);
      scalpGrad.addColorStop(0.72, hairCol);
      scalpGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = hs === 'buzz' ? 0.46 : 0.32;
      ctx.fillStyle = scalpGrad;
      ctx.beginPath();
      ctx.ellipse(732, 529, 76, 215, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Protective Carbon-Black Cheekbone & Nasal Mask (e.g. Victor Osimhen!)
    if (player.appearance.faceAccessory === 'mask') {
      ctx.save();
      ctx.fillStyle = '#111827';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(838, 416, 66, 226, 24);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(858, 482, 14, 22, 0, 0, Math.PI * 2);
      ctx.ellipse(858, 576, 14, 22, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 0, 0, 1024, 1024);
      ctx.restore();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.flipY = baseSkinTex ? baseSkinTex.flipY : false;
    this.bakedHeadSkinCache.set(cacheKey, tex);
    return tex;
  }

  private buildShortsTexture(shortsHex: string, accentHex: string, number: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = shortsHex;
    ctx.fillRect(0, 0, 256, 256);

    // Side seam racing stripes & bottom hem trim
    ctx.fillStyle = accentHex;
    ctx.fillRect(8, 0, 14, 256);
    ctx.fillRect(234, 0, 14, 256);
    ctx.fillRect(0, 236, 256, 10);
    ctx.fillRect(0, 114, 256, 8);

    // Printed front right-thigh squad number (front island v in [0.04..0.48] -> canvas y in [133..245])
    const lum = this.computeLuminance(shortsHex);
    ctx.fillStyle = lum > 0.55 ? '#0f172a' : '#f8fafc';
    ctx.strokeStyle = lum > 0.55 ? '#ffffff' : '#020617';
    ctx.lineWidth = 3;
    ctx.font = '800 36px "Rajdhani", sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeText(String(number), 76, 214);
    ctx.fillText(String(number), 76, 214);

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false; // glTF UVs: v=0 is the canvas top (kit layouts above are drawn top-down)
    return t;
  }

  private buildSocksTexture(primaryHex: string, accentHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = primaryHex;
    ctx.fillRect(0, 0, 128, 256);
    // Turnover top athletic hoop bands
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 14, 128, 18);
    ctx.fillRect(0, 42, 128, 10);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false; // glTF UVs: v=0 is the canvas top (kit layouts above are drawn top-down)
    return t;
  }

  private computeLuminance(hex: string): number {
    const c = new THREE.Color(hex);
    return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  }

  private pickFallbackSkinTex(skinHex: string): string {
    const lum = this.computeLuminance(skinHex);
    if (lum < 0.34) return 'skin_dark_1.jpg';
    if (lum < 0.56) return 'skin_olive_mature.jpg';
    return 'skin_light_1.jpg';
  }

  /** Hair / eyebrow material tinted to the player's hair colour (shared by the GLB hairs and hair_extra.glb). */
  private makeHairMaterial(src: THREE.MeshStandardMaterial, hairHex: string): THREE.MeshStandardMaterial {
    const baseMat = src.clone();
    // The strand textures are dark brown (mean ~5-30 % grey), so a plain tint turned blond and red hair
    // brown. Divide by the texture's mean colour: the hair's average then matches the player's hair colour
    // (x0.75: strands shade each other, so real hair reads darker than its colour swatch).
    const tint = new THREE.Color(hairHex);
    const mean = this.textureMeanColor(baseMat);
    if (mean) {
      tint.setRGB(
        Math.min(40, (0.75 * tint.r) / mean.r),
        Math.min(40, (0.75 * tint.g) / mean.g),
        Math.min(40, (0.75 * tint.b) / mean.b)
      );
    }
    baseMat.color.copy(tint);
    baseMat.roughness = 0.65;
    baseMat.alphaTest = 0.22;
    baseMat.transparent = true;
    baseMat.side = THREE.DoubleSide;
    return baseMat;
  }

  /** Mean linear RGB of a material's colour map over its opaque texels (cached per material name). */
  private textureMeanColor(mat: THREE.MeshStandardMaterial): THREE.Color | null {
    const cached = this.hairTextureMean.get(mat.name);
    if (cached) return cached;
    const img = mat.map?.image as CanvasImageSource | undefined;
    if (!img || typeof document === 'undefined') return null;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(img, 0, 0, 64, 64);
      const d = x.getImageData(0, 0, 64, 64).data;
      const toLin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) continue; // strands only, not the alpha-cut gaps
        r += toLin(d[i]); g += toLin(d[i + 1]); b += toLin(d[i + 2]); n++;
      }
      if (n < 16) return null;
      const floor = 0.002;
      // half-desaturated: fully cancelling the strands' warm cast pushed blond towards green
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / n;
      const half = (c: number) => Math.max(floor, 0.5 * luma + 0.5 * (c / n));
      const mean = new THREE.Color().setRGB(half(r), half(g), half(b));
      this.hairTextureMean.set(mat.name, mean);
      return mean;
    } catch {
      return null;
    }
  }

  /**
   * hair_extra.glb (scripts/hair/build_extra_hair.cjs) holds more MakeHuman hairs fitted in the same bind space as the
   * GLB. The built-in hairs are skinned 100 % to the head, i.e. world = head.matrixWorld * boneInverse * bindMatrix * v,
   * so baking boneInverse * bindMatrix into the geometry lets an extra hair simply ride on the head bone.
   */
  private async loadExtraHair(baseScene: THREE.Object3D): Promise<void> {
    let headLocal: THREE.Matrix4 | null = null;
    baseScene.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (headLocal || !sm.isSkinnedMesh || !sm.name.startsWith('Hair_')) return;
      const i = sm.skeleton.bones.findIndex((b) => b.name === 'mixamorigHead');
      if (i >= 0) headLocal = sm.skeleton.boneInverses[i].clone().multiply(sm.bindMatrix);
    });
    if (!headLocal) return;
    try {
      const gltf = await this.loader.loadAsync(assetUrl('/assets/models/hair_extra.glb'));
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geometry = mesh.geometry.clone();
        geometry.applyMatrix4(headLocal!);
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        this.extraHair.set(mesh.name, { geometry, material: mesh.material as THREE.MeshStandardMaterial });
      });
    } catch {
      // optional asset: players with these styles fall back to no extra hair mesh
    }
  }

  public spawnAthlete(player: PlayerProfile, team: TeamConfig, isGK: boolean): SpawnedAthlete {
    const root = new THREE.Group();
    let model: THREE.Object3D;
    let mixer: THREE.AnimationMixer | null = null;
    const actions: Partial<Record<AnimClipName, THREE.AnimationAction>> = {};
    let headBone: THREE.Bone | null = null;
    // wrist and middle knuckle of each hand: their average is the middle of the palm
    const palmBones: Array<THREE.Object3D | null> = [null, null, null, null];
    let neckBone: THREE.Bone | null = null;
    // body skin, teeth and eyebrows carry the same face morph targets (scripts/face/build_face_morphs.cjs)
    const faceMeshes: THREE.Mesh[] = [];
    const shapeMeshes: THREE.Mesh[] = []; // bent to the player's face proportions (faceShape.ts)

    const uni = team.uniformId ? getUniformById(team.uniformId) : null;
    const kitPrimary = isGK ? (uni?.gkColor || team.gkColor) : (uni?.primaryColor || team.primaryColor);
    const kitSecondary = isGK ? '#0f172a' : (uni?.secondaryColor || team.secondaryColor);
    const kitAccent = isGK ? '#ffffff' : (uni?.accentColor || team.secondaryColor);
    const kitPattern: KitPatternType = isGK ? 'solid_pro' : (uni?.pattern || 'solid_pro');
    const shortsHex = isGK ? kitPrimary : (uni?.shortsColor || team.shortsColor);
    const socksHex = isGK ? kitPrimary : (uni?.socksColor || kitPrimary);

    const jerseyTex = this.buildJerseyTexture(
      kitPrimary,
      kitSecondary,
      kitAccent,
      kitPattern,
      team.shortName,
      team.name,
      player.appearance.shirtNumber,
      player.lastName
    );
    const shortsTex = this.buildShortsTexture(shortsHex, kitSecondary, player.appearance.shirtNumber);
    const socksTex = this.buildSocksTexture(socksHex, kitSecondary);

    const skinId = player.appearance.skinTextureId || this.pickFallbackSkinTex(player.appearance.skinToneHex);
    const baseSkinMap = this.skinTextures.get(skinId) || this.skinTextures.get('skin_light_1.jpg') || null;
    const loadedHeadImg = getLoadedHeadPhotoImage(player.id);
    const personalizedSkinTex = this.buildPersonalizedHeadSkinTexture(player, baseSkinMap, loadedHeadImg);
    const skinMap = personalizedSkinTex || baseSkinMap;
    const spawnedSkinMaterials: THREE.MeshPhysicalMaterial[] = [];
    let isDisposed = false;
    const eyeId = player.appearance.eyeTextureId || 'eye_brown.png';
    const eyeMap = this.eyeTextures.get(eyeId) || this.eyeTextures.get('eye_brown.png') || null;

    // Map player's hairStyle to exact 3D sculpted hair mesh name in GLB
    const desiredHairMeshName =
      player.appearance.hairStyle === 'bald'
        ? 'NONE'
        : player.appearance.hairStyle === 'buzz'
        ? 'Hair_fade'
        : `Hair_${player.appearance.hairStyle}`;
    // Extra styles live in hair_extra.glb; if it failed to load, fall back to the closest built-in hair
    const extraHair = this.extraHair.get(desiredHairMeshName) || null;
    const builtInHairName =
      extraHair || !(desiredHairMeshName === 'Hair_bun' || desiredHairMeshName === 'Hair_ponytail')
        ? desiredHairMeshName
        : 'Hair_short';

    if (this.baseScene) {
      model = SkeletonUtils.clone(this.baseScene);
      shareClonedSkeletons(model);
      model.traverse((child) => {
        if ((child as THREE.Bone).isBone) {
          // GLTFLoader strips ':' from node names ('mixamorig:Head' -> 'mixamorigHead')
          if (child.name === 'mixamorigHead' || child.name === 'mixamorig:Head' || child.name === 'Head') {
            headBone = child as THREE.Bone;
          } else if (child.name === 'mixamorigNeck' || child.name === 'mixamorig:Neck' || child.name === 'Neck') {
            neckBone = child as THREE.Bone;
          } else if (PALM_BONES.includes(child.name)) {
            palmBones[PALM_BONES.indexOf(child.name)] = child;
          }
        }

        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          // Phones skip players outside the camera view. Skinned bounds come from the
          // bind-pose geometry with room for running limbs: three's own skinned bounds
          // would be computed lazily from bone matrices that may not be posed yet.
          mesh.frustumCulled = IS_LOW_QUALITY;
          if (IS_LOW_QUALITY && (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
            const geo = mesh.geometry;
            if (!geo.boundingSphere) geo.computeBoundingSphere();
            const bounds = geo.boundingSphere!.clone();
            bounds.radius *= 1.6;
            (mesh as THREE.SkinnedMesh).boundingSphere = bounds;
          }

          // Toggle 3D hairstyle meshes
          if (mesh.name.startsWith('Hair_')) {
            const match = mesh.name.startsWith(builtInHairName);
            mesh.visible = match;
            if (!match) return;
          }

          if (mesh.morphTargetDictionary && mesh.morphTargetInfluences && mesh.morphTargetDictionary.Blink_L !== undefined) {
            faceMeshes.push(mesh);
          }
          if (mesh.name === 'AthleteBodySkin' || mesh.name === 'AthleteEyebrows' || mesh.name === 'AthleteTeeth') {
            shapeMeshes.push(mesh);
          }
          if (mesh.name.includes('BodySkin') && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
            // Face_African / Face_Asian / Face_Mature are not used: measured on the GLB they do not reshape the face,
            // they shift the whole face region up or down (+5.6 / -10.4 / -2.5 cm at the eyes and mouth) while the
            // separate eye, eyebrow and teeth meshes stay put, so eyes showed on the cheeks and teeth under the chin.
            // Faces get their look from the photo projection and the skin texture instead.
          }

          const origName = Array.isArray(mesh.material)
            ? mesh.material[0]?.name || ''
            : mesh.material?.name || '';

          if (origName.includes('Mat_Skin') || mesh.name.includes('BodySkin')) {
            // Smooth Photorealistic Human Skin Shader (2K photo skin + fine seamless micro-pore normal + natural dermal sheen)
            const physSkin = new THREE.MeshPhysicalMaterial({
              map: skinMap || (mesh.material as THREE.MeshStandardMaterial).map,
              color: new THREE.Color('#ffffff'),
              normalMap: this.skinPoreNormal,
              normalScale: new THREE.Vector2(0.11, 0.11),
              roughness: 0.46,
              metalness: 0.0,
              sheen: 0.35,
              sheenRoughness: 0.58,
              sheenColor: new THREE.Color('#e07a5f'),
              clearcoat: 0.07,
              clearcoatRoughness: 0.42,
            });
            mesh.material = physSkin;
            spawnedSkinMaterials.push(physSkin);
          } else if (origName.includes('Mat_Eyes') || mesh.name.includes('Eyes')) {
            // Wet reflective human cornea & photographic iris
            mesh.material = new THREE.MeshPhysicalMaterial({
              map: eyeMap || (mesh.material as THREE.MeshStandardMaterial).map,
              roughness: 0.04,
              metalness: 0.0,
              ior: 1.4,
              clearcoat: 1.0,
              clearcoatRoughness: 0.02,
              envMapIntensity: 1.45,
            });
          } else if (origName.includes('Mat_Hair') || mesh.name.startsWith('Hair_') || origName.includes('Eyebrows')) {
            mesh.material = this.makeHairMaterial(mesh.material as THREE.MeshStandardMaterial, player.appearance.hairColorHex);
          } else if (origName.includes('Mat_Jersey') || mesh.name.includes('Jersey')) {
            mesh.material = new THREE.MeshPhysicalMaterial({
              map: jerseyTex,
              normalMap: this.fabricNormal,
              normalScale: new THREE.Vector2(0.16, 0.16),
              roughnessMap: this.fabricRough,
              roughness: 0.68,
              sheen: 0.28,
              sheenRoughness: 0.72,
              sheenColor: new THREE.Color(kitPrimary).lerp(new THREE.Color('#ffffff'), 0.4),
            });
          } else if (origName.includes('Mat_Shorts') || mesh.name.includes('Shorts')) {
            mesh.material = new THREE.MeshPhysicalMaterial({
              map: shortsTex,
              normalMap: this.fabricNormal,
              normalScale: new THREE.Vector2(0.16, 0.16),
              roughnessMap: this.fabricRough,
              roughness: 0.70,
              sheen: 0.22,
              sheenRoughness: 0.75,
            });
          } else if (origName.includes('Mat_Socks') || mesh.name.includes('Socks')) {
            mesh.material = new THREE.MeshStandardMaterial({
              map: socksTex,
              normalMap: this.fabricNormal,
              normalScale: new THREE.Vector2(0.20, 0.20),
              roughness: 0.76,
            });
          } else if (origName.includes('Mat_Boots') || mesh.name.includes('Boots')) {
            const origBootMat = mesh.material as THREE.MeshStandardMaterial;
            const bootTint = new THREE.Color(player.appearance.bootColorHex).lerp(new THREE.Color('#ffffff'), 0.28);
            mesh.material = new THREE.MeshPhysicalMaterial({
              map: origBootMat?.map || null,
              color: bootTint,
              normalMap: origBootMat?.normalMap || this.leatherNormal,
              normalScale: new THREE.Vector2(0.42, 0.42),
              roughness: 0.26,
              metalness: 0.10,
              clearcoat: 0.55,
              clearcoatRoughness: 0.22,
            });
          }
        }
      });

      mixer = new THREE.AnimationMixer(model);
      const clipNames: AnimClipName[] = [
        'Idle',
        'Walk',
        'Jog',
        'Sprint',
        'Dribble',
        'TurnPivot',
        'Jockey',
        'KeeperReady',
        'KeeperShuffle',
        'KeeperDiveLowLeft',
        'KeeperDiveLowRight',
        'KeeperSaveLowCenter',
        'KeeperCatchChest',
        'KeeperJumpHigh',
        'KeeperPunt',
        'KeeperGoalKick',
        'RefPointFoul',
        'RefShowCard',
        'RefSignalIndirect',
        'LinesmanFlagAcross',
        'ThrowIn',
        'PlayerFallFoul',
        'PlayerProtest',
        'WallGuard',
        'Pass',
        'CrossLofted',
        'Shoot',
        'Tackle',
        'Header',
        'DiveLeft',
        'DiveRight',
        'CallForBall',
        'Celebrate',
        'KeeperGetUpLeft',
        'KeeperGetUpRight',
        'KeeperGetUpLowLeft',
        'KeeperGetUpLowRight',
        'KeeperGetUpCenter',
      ];
      for (const name of clipNames) {
        const clip = this.animations.get(name);
        if (clip) {
          actions[name] = mixer.clipAction(clip);
        }
      }
    } else {
      model = new THREE.Group();
    }

    const heightScale = player.appearance.heightCm / 180.0;
    const widthScale = heightScale * player.appearance.buildMorph;
    model.scale.set(widthScale, heightScale, widthScale);
    // The build widens the body; keep the head (and hair, skinned to it) at its natural width
    // GLTFLoader strips ':' from node names, so the bone is 'mixamorigHead'
    const buildHeadBone = model.getObjectByName('mixamorigHead');
    if (buildHeadBone) {
      const inv = 1 / player.appearance.buildMorph;
      buildHeadBone.scale.set(inv, 1, inv);
    }
    if (IS_LOW_QUALITY) {
      // Phones: drop the per-pixel detail layers (pore/fabric normal maps, sheen, clearcoat) and the teeth.
      // From the broadcast camera they are a few pixels wide; on a phone GPU they cost the most.
      model.traverse((obj) => {
        // teeth are ~7k triangles per player and never visible from the match cameras
        if (obj.name === 'AthleteTeeth') obj.visible = false;
        const mat = (obj as THREE.Mesh).material;
        if (!mat) return;
        for (const m of Array.isArray(mat) ? mat : [mat]) {
          const std = m as THREE.MeshPhysicalMaterial;
          if (std.normalMap) std.normalMap = null;
          if (std.isMeshPhysicalMaterial) {
            std.sheen = 0;
            std.clearcoat = 0;
            std.transmission = 0;
            std.iridescence = 0;
          }
          m.needsUpdate = true;
        }
      });
    }
    const hairHead = headBone as THREE.Bone | null;
    if (extraHair && hairHead) {
      const hairMesh = new THREE.Mesh(extraHair.geometry, this.makeHairMaterial(extraHair.material, player.appearance.hairColorHex));
      hairMesh.name = desiredHairMeshName;
      hairMesh.castShadow = !IS_LOW_QUALITY;
      hairHead.add(hairMesh);
    }
    root.add(model);
    const applyFaceShape = () => {
      if (isDisposed) return;
      for (const m of shapeMeshes) m.geometry = shapedFaceGeometry(player.id, m.name, m.geometry);
    };
    if (isFaceProjectionReady()) applyFaceShape();
    else void faceProjectionReady.then(applyFaceShape);

      // Grounded soft turf Ambient-Occlusion contact shadow directly beneath player cleats
    if ((!loadedHeadImg || !isFaceProjectionReady() || (getFaceLandmarks68(player.id) && !getLoadedFaceTextureImage(player.id))) && spawnedSkinMaterials.length > 0) {
      Promise.all([loadHeadPhotoImage(player.id), faceProjectionReady, loadFaceTextureImage(player.id)]).then(([asyncHeadImg]) => {
        if (isDisposed || !asyncHeadImg) return;
        const upgradedSkin = this.buildPersonalizedHeadSkinTexture(player, baseSkinMap, asyncHeadImg);
        if (upgradedSkin) {
          for (const mat of spawnedSkinMaterials) {
            mat.map = upgradedSkin;
            mat.needsUpdate = true;
          }
        }
      });
    }
    void isDisposed;
    this.ensureContactShadowAssets();
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const contactShadow = new THREE.Mesh(this.contactShadowGeom!, shadowMat);
    contactShadow.position.y = 0.016;
    root.add(contactShadow);

    const headCrownY = 1.92 * heightScale;
    const baseNameY = 2.08 * heightScale;
    const baseSpeechY = 2.52 * heightScale;
    const NAME_ASPECT = 640 / 136;

    // Overhead Ball-Carrier Nameplate Sprite (semi-transparent white surface with bold dark font & distance-compensated scaling!)
    const nameCanvas = document.createElement('canvas');
    nameCanvas.width = 640;
    nameCanvas.height = 136;
    const nameCtx = nameCanvas.getContext('2d')!;
    const displayName = (player.fullName || player.lastName || 'Player').trim();

    let fontPx = 56;
    nameCtx.font = `800 ${fontPx}px "Inter", "Rajdhani", sans-serif`;
    while (fontPx > 38 && nameCtx.measureText(displayName).width > 566) {
      fontPx -= 2;
      nameCtx.font = `800 ${fontPx}px "Inter", "Rajdhani", sans-serif`;
    }
    const measuredW = Math.min(572, nameCtx.measureText(displayName).width);
    const pillW = Math.min(624, Math.max(236, measuredW + 58));
    const pillH = 104;
    const pillX = (640 - pillW) * 0.5;
    const pillY = (136 - pillH) * 0.5;

    nameCtx.save();
    nameCtx.shadowColor = 'rgba(0, 0, 0, 0.30)';
    nameCtx.shadowBlur = 10;
    nameCtx.shadowOffsetY = 3;
    nameCtx.fillStyle = 'rgba(255, 255, 255, 0.84)';
    nameCtx.beginPath();
    nameCtx.roundRect(pillX, pillY, pillW, pillH, 22);
    nameCtx.fill();
    nameCtx.restore();

    nameCtx.strokeStyle = 'rgba(15, 23, 42, 0.36)';
    nameCtx.lineWidth = 3;
    nameCtx.beginPath();
    nameCtx.roundRect(pillX, pillY, pillW, pillH, 22);
    nameCtx.stroke();

    nameCtx.fillStyle = '#090d16';
    nameCtx.textAlign = 'center';
    nameCtx.textBaseline = 'middle';
    nameCtx.fillText(displayName, 320, 69, pillW - 34);

    const nameTex = new THREE.CanvasTexture(nameCanvas);
    nameTex.colorSpace = THREE.SRGBColorSpace;
    const nameTagSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: nameTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
    );
    nameTagSprite.position.set(0, baseNameY, 0);
    nameTagSprite.scale.set(3.25 * NAME_ASPECT * 0.22, 0.72, 1);
    nameTagSprite.renderOrder = 12;
    nameTagSprite.visible = false;
    nameTagSprite.userData.prewarmShader = true;
    root.add(nameTagSprite);

    let currentNameScaleY = 0.72;

    // Floating on-pitch voice callout speech sprite (persistent reusable canvas & GPU texture avoids per-foul allocation stalls!)
    const speechCanvas = document.createElement('canvas');
    speechCanvas.width = 512;
    speechCanvas.height = 132;
    const speechCtx = speechCanvas.getContext('2d')!;
    const speechTex = new THREE.CanvasTexture(speechCanvas);
    speechTex.colorSpace = THREE.SRGBColorSpace;

    const speechSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: speechTex, transparent: true, depthTest: false })
    );
    speechSprite.position.set(0, baseSpeechY, 0);
    speechSprite.scale.set(2.7, 0.68, 1);
    speechSprite.renderOrder = 13;
    speechSprite.visible = false;
    speechSprite.userData.prewarmShader = true;
    root.add(speechSprite);

    const setAirborneOffset = (yOffsetMeters: number) => {
      const y = Math.max(0, yOffsetMeters);
      model.position.y = y;
      nameTagSprite.position.y = headCrownY + y + currentNameScaleY * 0.52;
      speechSprite.position.y =
        (nameTagSprite.visible ? headCrownY + currentNameScaleY * 1.12 : baseNameY + 0.08) + y;
      const spread = 1.0 + y * 0.65;
      contactShadow.scale.set(spread, 1, spread);
      shadowMat.opacity = Math.max(0.18, 0.85 / (1 + y * 2.1));
    };

    const setBallCarrierNameVisible = (visible: boolean, camera?: THREE.Camera) => {
      nameTagSprite.visible = visible;
      if (visible && camera) {
        // Compensate for camera distance & zoom FOV so the name above the player NEVER shrinks too small from a distance!
        const dist = Math.max(2.0, camera.position.distanceTo(root.position));
        const fovDeg = (camera as THREE.PerspectiveCamera).fov || 40;
        const visibleWorldH = 2 * dist * Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
        currentNameScaleY = Math.max(0.14, visibleWorldH * 0.036);
        nameTagSprite.scale.set(currentNameScaleY * NAME_ASPECT, currentNameScaleY, 1);
      }
      nameTagSprite.position.y = headCrownY + model.position.y + currentNameScaleY * 0.52;
      speechSprite.position.y =
        (visible ? headCrownY + currentNameScaleY * 1.12 : baseNameY + 0.08) + model.position.y;
    };

    let speechTimer = 0;
    // face: blinks, smile / brows, viseme lip sync; talk gestures on the arms and head
    const face = faceMeshes.length ? new FaceAnimator(faceMeshes) : null;
    const gestures = new TalkGestures(root, model);
    const setFaceExpression = (smile: number, brow: number) => face?.setExpression(smile, brow);
    const speak = (text: string, lang?: 'tr' | 'en', rate?: number): SpeechSync | null =>
      face ? face.speak(text, lang, rate) : null;
    const setTalkGestures = (on: boolean) => {
      gestures.active = on;
    };
    const setCarryPose = (on: boolean) => {
      gestures.carry = on;
    };
    let oneShotReturnTimer = 0;
    // a keeper lying after a dive: the get-up clip that follows, and how long he stays down first
    let followClip: AnimClipName | null = null;
    let followTimer = 0;
    // the time scale the game asked for (its sign: the walk clip runs backwards for a backstep)
    let requestedScale = 1;
    // measured ground speed of the root (m/s) and the locomotion clip shown instead of a standing pose while moving
    let prevRootX = NaN;
    let prevRootZ = NaN;
    let moveSpeed = 0;
    let autoClip: AnimClipName | null = null;
    // how long a walk/run clip has been asked for while the player is not really moving (held by a collision,
    // a jockey stance with no ground speed): he is shown standing instead of running on the spot
    let stillTimer = 0;

    // Deterministic per-clip blend weights (avoids Three.js crossFadeTo _weightInterpolant bug that freezes players!)
    const allClipNames: AnimClipName[] = [
      'Idle',
      'Walk',
      'Jog',
      'Sprint',
      'Dribble',
      'TurnPivot',
      'Jockey',
      'KeeperReady',
      'KeeperShuffle',
      'KeeperDiveLowLeft',
      'KeeperDiveLowRight',
      'KeeperSaveLowCenter',
      'KeeperCatchChest',
      'KeeperJumpHigh',
      'KeeperPunt',
      'KeeperGoalKick',
      'RefPointFoul',
      'RefShowCard',
      'RefSignalIndirect',
      'LinesmanFlagAcross',
      'ThrowIn',
      'PlayerFallFoul',
      'PlayerProtest',
      'WallGuard',
      'Pass',
      'CrossLofted',
      'Shoot',
      'Tackle',
      'Header',
      'DiveLeft',
      'DiveRight',
      'CallForBall',
      'Celebrate',
      'KeeperGetUpLeft',
      'KeeperGetUpRight',
      'KeeperGetUpLowLeft',
      'KeeperGetUpLowRight',
      'KeeperGetUpCenter',
    ];
    const initialClip: AnimClipName = isGK && actions.KeeperReady ? 'KeeperReady' : 'Idle';
    let currentClip: AnimClipName = initialClip;
    const idleTempoJitter = 0.88 + Math.random() * 0.24;
    const clipWeights: Partial<Record<AnimClipName, number>> = {};
    for (const cn of allClipNames) {
      const act = actions[cn];
      if (act) {
        clipWeights[cn] = cn === initialClip ? 1.0 : 0.0;
        act.enabled = true;
        act.setEffectiveWeight(cn === initialClip ? 1.0 : 0.0);
        if (cn === initialClip) {
          act.setEffectiveTimeScale(idleTempoJitter);
          act.play();
          // Randomize starting animation phase so waiting players never sway in robotic sync!
          act.time = Math.random() * Math.max(0.1, act.getClip().duration);
        }
      }
    }

    const isLocomotionClip = (c: AnimClipName) =>
      c === 'Walk' ||
      c === 'Jog' ||
      c === 'Sprint' ||
      c === 'Dribble' ||
      c === 'Jockey' ||
      c === 'KeeperReady' ||
      c === 'KeeperShuffle';

    const setClip = (nextClip: AnimClipName, speedScale = 1.0, once = false) => {
      if (!mixer) return;
      const resolvedClip: AnimClipName = actions[nextClip]
        ? nextClip
        : nextClip === 'KeeperReady' && actions.Jockey
        ? 'Jockey'
        : nextClip === 'Walk' && actions.Jog
        ? 'Jog'
        : 'Idle';
      const nextAct = actions[resolvedClip];
      if (!nextAct) return;
      followClip = null;
      followTimer = 0;

      const effSpeed = resolvedClip === 'Idle' ? speedScale * idleTempoJitter : speedScale;
      requestedScale = effSpeed;
      if (currentClip === resolvedClip && !once) {
        nextAct.setEffectiveTimeScale(effSpeed);
        return;
      }

      const prevAct = actions[currentClip];
      const locoToLoco = prevAct && isLocomotionClip(currentClip) && isLocomotionClip(resolvedClip);
      if (once) {
        nextAct.reset();
      } else if (!nextAct.isRunning() || locoToLoco) {
        // Re-sync the stride phase on every locomotion switch, also when the next clip is still fading out;
        // otherwise it kept its stale phase and the legs went out of step during the blend.
        if (!nextAct.isRunning()) nextAct.reset();
        if (locoToLoco) {
          const prevDur = Math.max(0.01, prevAct.getClip().duration);
          const nextDur = Math.max(0.01, nextAct.getClip().duration);
          nextAct.time = (prevAct.time / prevDur) * nextDur;
        } else if (resolvedClip === 'Idle') {
          nextAct.time = Math.random() * Math.max(0.1, nextAct.getClip().duration);
        }
      }
      nextAct.enabled = true;
      nextAct.setEffectiveTimeScale(effSpeed);

      if (once) {
        nextAct.setLoop(THREE.LoopOnce, 1);
        nextAct.clampWhenFinished = true;
        oneShotReturnTimer = nextAct.getClip().duration / Math.max(0.35, speedScale);
      } else {
        nextAct.setLoop(THREE.LoopRepeat, Infinity);
        oneShotReturnTimer = 0;
      }

      nextAct.play();
      currentClip = resolvedClip;
    };

    const setClipAt = (clip: AnimClipName, fromTime: number, speedScale: number, once = false) => {
      setClip(clip, speedScale, once);
      const act = actions[clip];
      if (!act || currentClip !== clip) return;
      const dur = act.getClip().duration;
      act.time = Math.max(0, Math.min(dur - 0.001, fromTime));
      act.setEffectiveTimeScale(speedScale);
      if (once) oneShotReturnTimer = (dur - act.time) / Math.max(0.35, speedScale);
    };

    const palmTmp = new THREE.Vector3();
    const getHeldBallPoint = (out: THREE.Vector3): boolean => {
      if (palmBones.some((b) => !b)) return false;
      out.set(0, 0, 0);
      for (const b of palmBones as THREE.Object3D[]) {
        b.updateWorldMatrix(true, false);
        out.add(palmTmp.setFromMatrixPosition(b.matrixWorld));
      }
      out.multiplyScalar(0.25);
      return true;
    };

    const showSpeechBubble = (text: string, durationSec = 3.2) => {
      speechCtx.clearRect(0, 0, 512, 132);

      speechCtx.fillStyle = 'rgba(10, 16, 32, 0.90)';
      speechCtx.strokeStyle = '#38bdf8';
      speechCtx.lineWidth = 4;
      speechCtx.beginPath();
      speechCtx.roundRect(12, 10, 488, 96, 20);
      speechCtx.fill();
      speechCtx.stroke();

      speechCtx.fillStyle = '#38bdf8';
      speechCtx.font = 'bold 21px sans-serif';
      speechCtx.fillText(`#${player.appearance.shirtNumber} ${player.lastName}`, 32, 42);

      speechCtx.fillStyle = '#f8fafc';
      speechCtx.font = '22px sans-serif';
      const clipped = text.length > 40 ? text.slice(0, 39) + '…' : text;
      speechCtx.fillText(clipped, 32, 78);

      speechTex.needsUpdate = true;
      speechSprite.visible = true;
      speechTimer = durationSec;
      // the mouth follows the bubble text; a TTS line replaces this with speak() and its audio timing
      face?.speak(text, undefined, 1, 0);
    };

    const tempLocalTarget = new THREE.Vector3();
    const lookQuat = new THREE.Quaternion();
    const lookCorr = new THREE.Quaternion();
    const lookNeck = new THREE.Quaternion();
    const lookParent = new THREE.Quaternion();
    const lookTmp = new THREE.Quaternion();
    const lookFwd = new THREE.Vector3();
    const lookDir = new THREE.Vector3();
    const IDENTITY_Q = new THREE.Quaternion();
    // face centre in root space (heads sit lower in the crouched ready stances; this is close enough for aiming)
    const headHeight = 1.5 * (player.appearance.heightCm / 180.0);
    let lookYaw = 0;
    let lookPitch = 0;
    let lookWeight = 0;
    /** Orientation of a bone in root space, from the local rotations up the chain (scales ignored). */
    const chainQuat = (obj: THREE.Object3D | null, out: THREE.Quaternion): THREE.Quaternion => {
      out.identity();
      for (let o = obj; o && o !== root; o = o.parent) out.premultiply(o.quaternion);
      return out;
    };
    /** Rotate a bone by q, given in root space: local' = (P^-1 q P) local, P = parent orientation in root space. */
    const rotateBoneInRootSpace = (bone: THREE.Bone, q: THREE.Quaternion) => {
      chainQuat(bone.parent, lookParent);
      lookTmp.copy(lookParent).invert().multiply(q).multiply(lookParent);
      bone.quaternion.premultiply(lookTmp);
    };

    const update = (dt: number, lookTargetWorld?: THREE.Vector3 | null) => {
      // How fast the player really moves (whatever moved him); a jump of more than 14 m/s is a teleport
      if (dt > 0) {
        if (Number.isFinite(prevRootX)) {
          const inst = Math.hypot(root.position.x - prevRootX, root.position.z - prevRootZ) / dt;
          moveSpeed = inst < 14 ? moveSpeed + (inst - moveSpeed) * Math.min(1, dt * 8) : 0;
        }
        prevRootX = root.position.x;
        prevRootZ = root.position.z;
      }
      if (mixer) {
        // Moving in a standing pose (walking to a set-piece spot, pushed aside, a keeper stepping across): walk or
        // run instead of gliding. Hysteresis keeps it from flickering at the threshold.
        const oneShot = oneShotReturnTimer > 0;
        // Asked to walk or run but going nowhere: stand (after a moment, so a player setting off is not affected)
        if (!oneShot && STEPPING_CLIPS.has(currentClip)) {
          stillTimer = moveSpeed < (autoClip ? 0.6 : 0.3) ? stillTimer + dt : 0;
        } else {
          stillTimer = 0;
        }
        if (stillTimer > 0.3) {
          autoClip = isGK && actions.KeeperReady ? 'KeeperReady' : 'Idle';
        } else if (!oneShot && STANDING_CLIPS.has(currentClip) && moveSpeed > (autoClip ? 0.35 : 0.7)) {
          autoClip =
            isGK && currentClip === 'KeeperReady' && moveSpeed < 3.0 && actions.KeeperShuffle
              ? 'KeeperShuffle'
              : moveSpeed < 2.0
              ? 'Walk'
              : moveSpeed < 5.0
              ? 'Jog'
              : 'Sprint';
          const a = actions[autoClip];
          if (a && !a.isRunning()) {
            a.reset();
            a.setLoop(THREE.LoopRepeat, Infinity);
            a.play();
          }
        } else {
          autoClip = null;
        }
        const shownClip = autoClip ?? currentClip;
        // a clip faded out while the walk was shown was stopped; start it again when it comes back
        const shownAct = actions[shownClip];
        if (shownAct && !shownAct.isRunning()) shownAct.play();
        // Stride to the real ground speed, so the feet never slide (the walk keeps the game's sign: backsteps)
        const stride = STRIDE_SPEED[shownClip];
        if (stride && !oneShot && moveSpeed > 0.3) {
          const lo = shownClip === 'Walk' ? 0.5 : 0.65;
          const k = Math.max(lo, Math.min(2.4, moveSpeed / stride));
          actions[shownClip]?.setEffectiveTimeScale(shownClip === currentClip && requestedScale < 0 ? -k : k);
        }
        // Smooth deterministic normalized weight blending across active skeletal clips
        let weightSum = 0;
        const blendRate = Math.min(1, dt * 10.5);
        for (const cn of allClipNames) {
          const act = actions[cn];
          if (!act) continue;
          const targetW = cn === shownClip ? 1.0 : 0.0;
          const curW = clipWeights[cn] ?? 0;
          const nextW = curW + (targetW - curW) * blendRate;
          if (nextW < 0.004 && targetW === 0) {
            clipWeights[cn] = 0;
            if (act.isRunning()) act.stop();
            act.setEffectiveWeight(0);
          } else {
            clipWeights[cn] = nextW;
            weightSum += nextW;
          }
        }
        if (weightSum > 0.0001) {
          for (const cn of allClipNames) {
            const act = actions[cn];
            const w = clipWeights[cn] ?? 0;
            if (act && w > 0) {
              act.enabled = true;
              act.setEffectiveWeight(w / weightSum);
            }
          }
        }
        mixer.update(dt);
      }
      if (oneShotReturnTimer > 0) {
        oneShotReturnTimer -= dt;
        if (oneShotReturnTimer <= 0) {
          const rec = KEEPER_RECOVERY[currentClip];
          if (rec && actions[rec.getUp]) {
            // stay down on the grass for a moment, then get up
            followClip = rec.getUp;
            followTimer = rec.delay;
          } else {
            setClip(isGK ? 'KeeperReady' : 'Idle', 1.0, false);
          }
        }
      } else if (followClip) {
        followTimer -= dt;
        if (followTimer <= 0) setClip(followClip, 1.0, true);
      }

      // Head tracking toward the ball (or the camera in the inspector), applied over the animated pose:
      // the head's animated facing is measured and turned toward the target, the neck takes 40 % of it.
      if (headBone && mixer) {
        let wantWeight = 0;
        if (lookTargetWorld) {
          tempLocalTarget.copy(lookTargetWorld);
          root.worldToLocal(tempLocalTarget);
          tempLocalTarget.y -= headHeight;
          const yaw = Math.atan2(tempLocalTarget.x, tempLocalTarget.z);
          // a target behind the player is not followed (avoids snapping from one shoulder to the other)
          if (Math.abs(yaw) < 2.0) {
            wantWeight = 1;
            const flat = Math.hypot(tempLocalTarget.x, tempLocalTarget.z);
            const pitch = Math.atan2(tempLocalTarget.y, Math.max(0.05, flat));
            const k = Math.min(1, dt * 6);
            lookYaw += (Math.max(-1.0, Math.min(1.0, yaw)) - lookYaw) * k;
            lookPitch += (Math.max(-0.6, Math.min(0.35, pitch)) - lookPitch) * k;
          }
        }
        lookWeight += (wantWeight - lookWeight) * Math.min(1, dt * 4);
        if (lookWeight > 0.01) {
          lookFwd.set(0, 0, 1).applyQuaternion(chainQuat(headBone, lookQuat));
          const cp = Math.cos(lookPitch);
          lookDir.set(Math.sin(lookYaw) * cp, Math.sin(lookPitch), Math.cos(lookYaw) * cp);
          // (slerpQuaternions copies its first argument into the target first, so it must not also be the second)
          lookTmp.setFromUnitVectors(lookFwd, lookDir);
          lookCorr.slerpQuaternions(IDENTITY_Q, lookTmp, lookWeight);
          if (neckBone) {
            lookNeck.slerpQuaternions(IDENTITY_Q, lookCorr, 0.4);
            rotateBoneInRootSpace(neckBone, lookNeck);
            lookCorr.multiply(lookNeck.invert()); // the head turns with the neck; it takes the remainder
          }
          rotateBoneInRootSpace(headBone, lookCorr);
        }
      }

      // Face (blinks, expressions, lip sync) and conversation gestures over the animated pose
      face?.update(dt);
      gestures.update(dt, face);

      if (speechTimer > 0) {
        speechTimer -= dt;
        if (speechTimer <= 0) speechSprite.visible = false;
      }
    };

    const dispose = () => {
      isDisposed = true;
      jerseyTex.dispose();
      shortsTex.dispose();
      socksTex.dispose();
      nameTex.dispose();
      nameTagSprite.material.dispose();
      speechTex.dispose();
      speechSprite.material.dispose();
      shadowMat.dispose();
    };

    return {
      root,
      model,
      mixer,
      actions,
      get currentClip() {
        return currentClip;
      },
      get isOneShotActive() {
        return oneShotReturnTimer > 0 || followClip !== null;
      },
      headBone,
      speechSprite,
      setClip,
      setAirborneOffset,
      setBallCarrierNameVisible,
      update,
      showSpeechBubble,
      setFaceExpression,
      speak,
      setTalkGestures,
      setCarryPose,
      setClipAt,
      getHeldBallPoint,
      talkGestures: gestures,
      get isSpeaking() {
        return !!face?.speaking;
      },
      dispose,
    };
  }

  private buildRefereeJerseyTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    // Official UEFA Pro Fluorescent Volt-Yellow Referee Shirt with Black Collar, Sleeve Cuffs & Card Pocket
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle horizontal referee technical micro-pinstripes
    ctx.fillStyle = 'rgba(15, 23, 42, 0.10)';
    for (let y = 56; y < 512; y += 18) {
      ctx.fillRect(0, y, 512, 5);
    }

    // Black sleeve cuffs (y: 36..50) & black polo collar bands (y: 54..66 and y: 282..294)
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 35, 512, 14);
    ctx.fillRect(0, 54, 512, 12);
    ctx.fillRect(0, 282, 512, 12);

    // Back "REFEREE / FIFA PRO" subtle badge
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 24px "Rajdhani", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MATCH OFFICIAL', 256, 112);

    // Front left-chest black referee pocket + yellow/red card tips + circular FIFA/UEFA badge (front y: 295..490)
    ctx.fillStyle = '#facc15';
    ctx.fillRect(306, 330, 14, 10);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(322, 330, 14, 10);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(302, 338, 38, 44);

    // Right-chest official shield badge
    ctx.beginPath();
    ctx.arc(192, 355, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.font = '800 11px "Rajdhani", sans-serif';
    ctx.fillText('PRO', 192, 359);

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false; // glTF UVs: v=0 is the canvas top (kit layouts above are drawn top-down)
    return t;
  }

  public spawnReferee(role: 'REF' | 'AR1' | 'AR2'): SpawnedAthlete {
    const skins = ['skin_olive_mature.jpg', 'skin_light_2.jpg', 'skin_dark_1.jpg'];
    const hairs: Array<PlayerProfile['appearance']['hairStyle']> = ['short', 'fade', 'curly'];
    const idx = role === 'REF' ? 0 : role === 'AR1' ? 1 : 2;

    const refProfile = {
      id: `official_${role}`,
      firstName: 'Match',
      lastName: role === 'REF' ? 'Referee' : 'Linesman',
      fullName: role === 'REF' ? 'Match Referee' : `Assistant ${role}`,
      appearance: {
        heightCm: role === 'REF' ? 183 : 179,
        weightKg: 77,
        buildMorph: 0.98,
        skinToneHex: '#d4a373',
        skinTextureId: skins[idx],
        eyeTextureId: 'eye_brown.png',
        faceMorphs: { african: idx === 2 ? 0.8 : 0.1, asian: 0.1, mature: 0.45 },
        hairStyle: hairs[idx],
        hairColorHex: '#1c1917',
        shirtNumber: 0,
        bootColorHex: '#090d16',
      },
    } as unknown as PlayerProfile;

    const refTeam = {
      id: 'officials',
      name: 'Match Officials',
      shortName: 'REF',
      primaryColor: '#eab308',
      secondaryColor: '#0f172a',
      shortsColor: '#0f172a',
      gkColor: '#eab308',
    } as unknown as TeamConfig;

    const spawned = this.spawnAthlete(refProfile, refTeam, false);
    const refJerseyTex = this.buildRefereeJerseyTexture();

    let rightHandBone: THREE.Bone | null = null;
    let leftHandBone: THREE.Bone | null = null;
    spawned.model.traverse((ch) => {
      if ((ch as THREE.Bone).isBone) {
        if (ch.name === 'mixamorigRightHand' || ch.name === 'mixamorig:RightHand' || ch.name === 'RightHand') {
          rightHandBone = ch as THREE.Bone;
        } else if (ch.name === 'mixamorigLeftHand' || ch.name === 'mixamorig:LeftHand' || ch.name === 'LeftHand') {
          leftHandBone = ch as THREE.Bone;
        }
      }
      if ((ch as THREE.Mesh).isMesh) {
        const m = ch as THREE.Mesh;
        if (m.name.includes('Jersey')) {
          const mat = m.material as THREE.MeshPhysicalMaterial;
          if (mat.map) mat.map.dispose();
          mat.map = refJerseyTex;
          mat.needsUpdate = true;
        } else if (m.name.includes('Shorts')) {
          const mat = m.material as THREE.MeshPhysicalMaterial;
          if (mat.map) mat.map.dispose();
          mat.map = null;
          mat.color.set('#0f172a');
          mat.needsUpdate = true;
        }
      }
    });

    // Attach 3D Yellow/Red Booking Card & Metallic Pea-Whistle to Center Referee (REF)!
    if (role === 'REF' && rightHandBone) {
      const cardMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        side: THREE.DoubleSide,
      });
      const cardMesh = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.14, 0.006), cardMat);
      cardMesh.position.set(0.0, 0.14, 0.01);
      cardMesh.visible = false;
      cardMesh.userData.prewarmShader = true;
      (rightHandBone as THREE.Bone).add(cardMesh);

      spawned.setRefereeCard = (card: 'none' | 'yellow' | 'red') => {
        if (card === 'none') {
          cardMesh.visible = false;
        } else {
          cardMesh.visible = true;
          cardMat.color.setHex(card === 'red' ? 0xef4444 : 0xfacc15);
        }
      };

      if (leftHandBone) {
        const whistle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.012, 0.045, 8),
          new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 })
        );
        whistle.position.set(0.0, 0.08, 0.02);
        (leftHandBone as THREE.Bone).add(whistle);
      }
    }

    // Attach 3D Checkered Red-and-Yellow Assistant Referee Linesman Flag to AR1 & AR2!
    if ((role === 'AR1' || role === 'AR2') && rightHandBone) {
      const flagGroup = new THREE.Group();
      const stick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 0.62, 6),
        new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 })
      );
      // Hand bone axes (measured): +Y runs along the fingers, +Z points to the front of the body.
      // The stick follows the fingers; the cloth hangs at its tip, facing forward so the pitch cameras see it.
      stick.position.y = 0.26;
      flagGroup.add(stick);

      const fc = document.createElement('canvas');
      fc.width = 64;
      fc.height = 64;
      const fctx = fc.getContext('2d')!;
      fctx.fillStyle = '#ef4444';
      fctx.fillRect(0, 0, 64, 64);
      fctx.fillStyle = '#facc15';
      fctx.fillRect(0, 0, 32, 32);
      fctx.fillRect(32, 32, 32, 32);
      const fTex = new THREE.CanvasTexture(fc);
      fTex.colorSpace = THREE.SRGBColorSpace;

      const cloth = new THREE.Mesh(
        new THREE.PlaneGeometry(0.44, 0.34),
        new THREE.MeshStandardMaterial({ map: fTex, side: THREE.DoubleSide, roughness: 0.6 })
      );
      cloth.position.set(0.22, 0.4, 0);
      flagGroup.add(cloth);
      (rightHandBone as THREE.Bone).add(flagGroup);
    }

    const origDispose = spawned.dispose;
    spawned.dispose = () => {
      refJerseyTex.dispose();
      origDispose();
    };
    return spawned;
  }
}
