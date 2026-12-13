import * as THREE from 'three';
import { GOAL_DEPTH, GOAL_HEIGHT, GOAL_WIDTH, PITCH_LENGTH, StadiumRenderer } from '../rendering/StadiumRenderer';
import { AnimClipName, AthleteModelManager, SpawnedAthlete } from '../rendering/AthleteModelManager';
import { OpenDomainAiEngine } from '../voice/OpenDomainAiEngine';
import type { VoiceCoachSystem } from '../voice/VoiceCoachSystem';
import type { PlayerProfile, TeamConfig, VoiceLanguage, VoiceSettings } from '../types/game';

/**
 * Training mode at DERIN FIELD: the user's starting eleven run drills (finishing against the keeper, passing pairs,
 * a jogging loop). Calling a player by name brings him to the camera for a close-up voice chat (AI replies in
 * character, lip-sync, blinks, smiles); "dön" / "go back" sends him back to his drill. The match engine is idle
 * meanwhile; this class owns its own athletes, balls and the camera, and renders through StadiumRenderer.
 */

type Drill = 'keeper' | 'shoot' | 'pass' | 'jog';
type TraineeState = 'drill' | 'coming' | 'talking' | 'leaving';

interface Trainee {
  profile: PlayerProfile;
  athlete: SpawnedAthlete;
  pos: THREE.Vector3;
  yaw: number;
  drill: Drill;
  /** drill station (where he goes back to) */
  home: THREE.Vector3;
  homeYaw: number;
  state: TraineeState;
  pairIndex: number;
  lapOffset: number;
  /** keeper: sideways dive speed */
  diveVz: number;
}

interface TrainingBall {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  inNet: boolean;
  /** passing pair that owns this ball (-1 = shooting balls) */
  pair: number;
  /** player who has it at his feet (null = loose / flying) */
  holderId: string | null;
}

interface PassPair {
  a: Trainee;
  b: Trainee;
  ball: TrainingBall;
  timer: number;
  kickAt: number;
  passer: Trainee | null;
}

export interface TrainingCallbacks {
  /** text the panel shows under the title (who is talking, hints) */
  onStatus: (text: string) => void;
  /** the list of players changed state (to refresh call buttons) */
  onRosterChanged: () => void;
}

const HALF_L = PITCH_LENGTH / 2;
const BALL_R = 0.14;
const SHOT_SPOT = new THREE.Vector3(36, BALL_R, 0);
const TALK_SPOT = new THREE.Vector3(24, 0, -27);
const JOG_LOOP: Array<[number, number]> = [
  [4, -10],
  [16, -10],
  [16, 2],
  [4, 2],
];

function normalize(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLang(raw: string, fallback: VoiceLanguage): VoiceLanguage {
  if (/[çğıöşüİ]/i.test(raw)) return 'tr';
  const n = normalize(raw);
  const tr = (n.match(/\b(bir|ve|bu|ne|mi|misin|nasil|neden|kim|nerede|var|yok|icin|ile|cok|bana|sen|ben|hocam|gel|don|evet|hayir|merhaba|selam|bugun|iyi)\b/g) || []).length;
  const en = (n.match(/\b(the|is|are|what|why|how|who|where|can|do|you|your|me|my|to|for|hello|hi|come|here|go|back|good|today)\b/g) || []).length;
  return tr > en ? 'tr' : en > tr ? 'en' : fallback;
}

const DISMISS_RX =
  /\b(don|geri don|antrenmana (don|devam|git)|devam et|hadi git|tamam git|gidebilirsin|go back|back to training|carry on|you can go|off you go|dismissed|that s all)\b/;
const CALL_WORDS_RX = /\b(gel|buraya gel|yanima gel|bakar misin|come|come here|over here|here)\b/g;

export class TrainingSession {
  public active = false;
  private stadium: StadiumRenderer;
  private models: AthleteModelManager;
  private voice: VoiceCoachSystem;
  private getSettings: () => VoiceSettings;
  private callbacks: TrainingCallbacks;
  private ballTemplate: THREE.Mesh;

  private group = new THREE.Group();
  public trainees: Trainee[] = [];
  private balls: TrainingBall[] = [];
  private pairs: PassPair[] = [];
  private keeper: Trainee | null = null;
  private shooterQueue: Trainee[] = [];
  private activeShooter: Trainee | null = null;
  private shotPhase: 'idle' | 'walkup' | 'runup' | 'flight' | 'after' = 'idle';
  private shotTimer = 2.0;
  private shotBall: TrainingBall | null = null;
  private shotSaved = false;
  private shotTarget = new THREE.Vector3();
  private keeperReacted = false;
  private clock = 0;
  private teamName = '';

  private talker: Trainee | null = null;
  private ai = new OpenDomainAiEngine();
  private pendingQuestion: string | null = null;
  private aiBusy = false;
  private browPulse = 0;

  // camera
  private camPos = new THREE.Vector3(18, 16, -44);
  private camLook = new THREE.Vector3(26, 0, -8);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();

  constructor(
    stadium: StadiumRenderer,
    models: AthleteModelManager,
    voice: VoiceCoachSystem,
    getSettings: () => VoiceSettings,
    ballTemplate: THREE.Mesh,
    callbacks: TrainingCallbacks
  ) {
    this.stadium = stadium;
    this.models = models;
    this.voice = voice;
    this.getSettings = getSettings;
    this.ballTemplate = ballTemplate;
    this.callbacks = callbacks;
  }

  /** language of the coach's last words (falls back to the settings) - canned lines follow it */
  private spokenLang: VoiceLanguage | null = null;

  private get lang(): VoiceLanguage {
    return this.spokenLang ?? (this.getSettings().language === 'tr' ? 'tr' : 'en');
  }

  // ---------------------------------------------------------------------------------------------------------
  // lifecycle

  public start(team: TeamConfig, allPlayers: PlayerProfile[]): void {
    this.stop();
    this.active = true;
    this.teamName = team.name;
    this.stadium.scene.add(this.group);
    const byId = new Map(allPlayers.map((p) => [p.id, p] as const));
    const squad = team.starterIds.map((id) => byId.get(id)).filter((p): p is PlayerProfile => !!p).slice(0, 11);

    const gk = squad.find((p) => p.primaryPosition === 'GK') || null;
    const outfield = squad.filter((p) => p !== gk);
    const attackFirst = ['ST', 'CF', 'LW', 'RW', 'CAM', 'LM', 'RM', 'CM', 'CDM', 'LB', 'RB', 'LWB', 'RWB', 'CB'];
    outfield.sort(
      (a, b) =>
        (attackFirst.indexOf(a.primaryPosition) + 99) % 99 - (attackFirst.indexOf(b.primaryPosition) + 99) % 99
    );

    if (gk) {
      this.keeper = this.spawn(gk, team, true, 'keeper', new THREE.Vector3(HALF_L - 0.6, 0, 0), -Math.PI / 2);
    }
    const shooters = outfield.slice(0, 3);
    shooters.forEach((p, i) => {
      const t = this.spawn(p, team, false, 'shoot', this.queueSpot(i), Math.PI / 2);
      this.shooterQueue.push(t);
    });
    const passers = outfield.slice(3, 7);
    for (let k = 0; k + 1 < passers.length; k += 2) {
      const pi = k / 2;
      const z = -14 - pi * 7;
      const a = this.spawn(passers[k], team, false, 'pass', new THREE.Vector3(20, 0, z), Math.PI / 2);
      const b = this.spawn(passers[k + 1], team, false, 'pass', new THREE.Vector3(32, 0, z), -Math.PI / 2);
      a.pairIndex = b.pairIndex = pi;
      const ball = this.makeBall(pi);
      ball.holderId = a.profile.id;
      this.pairs.push({ a, b, ball, timer: 1 + Math.random(), kickAt: -1, passer: null });
    }
    const joggers = outfield.slice(7);
    joggers.forEach((p, i) => {
      const t = this.spawn(p, team, false, 'jog', new THREE.Vector3(JOG_LOOP[0][0], 0, JOG_LOOP[0][1]), 0);
      t.lapOffset = i / Math.max(1, joggers.length);
      const start = this.jogPoint(this.clock * 0 + t.lapOffset);
      t.pos.copy(start.pos);
      t.home.copy(start.pos);
    });

    // shooting balls: a small bag next to the spot
    for (let i = 0; i < 6; i++) {
      const b = this.makeBall(-1);
      b.pos.set(SHOT_SPOT.x - 3 + (i % 3) * 0.32, BALL_R, -3.2 - Math.floor(i / 3) * 0.32);
      this.balls.push(b);
    }
    this.addCones();
    this.shotTimer = 2.5;
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(this.hintText());
  }

  public stop(): void {
    for (const t of this.trainees) {
      this.group.remove(t.athlete.root);
      t.athlete.dispose();
    }
    this.trainees = [];
    for (const b of this.balls) this.group.remove(b.mesh);
    this.balls = [];
    this.pairs = [];
    this.shooterQueue = [];
    this.activeShooter = null;
    this.shotPhase = 'idle';
    this.shotBall = null;
    this.keeper = null;
    this.talker = null;
    this.pendingQuestion = null;
    this.group.clear();
    this.stadium.scene.remove(this.group);
    this.active = false;
  }

  private spawn(
    profile: PlayerProfile,
    team: TeamConfig,
    isGK: boolean,
    drill: Drill,
    home: THREE.Vector3,
    yaw: number
  ): Trainee {
    const athlete = this.models.spawnAthlete(profile, team, isGK);
    this.group.add(athlete.root);
    const t: Trainee = {
      profile,
      athlete,
      pos: home.clone(),
      yaw,
      drill,
      home: home.clone(),
      homeYaw: yaw,
      state: 'drill',
      pairIndex: -1,
      lapOffset: 0,
      diveVz: 0,
    };
    athlete.root.position.copy(t.pos);
    athlete.root.rotation.y = yaw;
    athlete.setClip(isGK ? 'KeeperReady' : 'Idle', 1, false);
    this.trainees.push(t);
    return t;
  }

  private makeBall(pair: number): TrainingBall {
    const mesh = this.ballTemplate.clone();
    mesh.visible = true;
    this.group.add(mesh);
    const b: TrainingBall = {
      mesh,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      inNet: false,
      pair,
      holderId: null,
    };
    if (pair >= 0) this.balls.push(b);
    return b;
  }

  private addCones(): void {
    const geo = new THREE.ConeGeometry(0.11, 0.3, 12);
    const mat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.6 });
    const spots: Array<[number, number]> = [
      ...JOG_LOOP,
      [SHOT_SPOT.x - 2.6, -0.8],
      [SHOT_SPOT.x - 2.6, 0.8],
      [19, -14],
      [33, -14],
      [19, -21],
      [33, -21],
    ];
    for (const [x, z] of spots) {
      const c = new THREE.Mesh(geo, mat);
      c.position.set(x, 0.15, z);
      c.castShadow = true;
      this.group.add(c);
    }
  }

  private queueSpot(i: number): THREE.Vector3 {
    return new THREE.Vector3(SHOT_SPOT.x - 6 - i * 1.4, 0, -1.8);
  }

  private jogPoint(u: number): { pos: THREE.Vector3; yaw: number } {
    const segLens = JOG_LOOP.map((p, i) => {
      const q = JOG_LOOP[(i + 1) % JOG_LOOP.length];
      return Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    const total = segLens.reduce((a, b) => a + b, 0);
    let d = (((u % 1) + 1) % 1) * total;
    for (let i = 0; i < JOG_LOOP.length; i++) {
      if (d <= segLens[i]) {
        const p = JOG_LOOP[i];
        const q = JOG_LOOP[(i + 1) % JOG_LOOP.length];
        const f = d / segLens[i];
        return {
          pos: new THREE.Vector3(p[0] + (q[0] - p[0]) * f, 0, p[1] + (q[1] - p[1]) * f),
          yaw: Math.atan2(q[0] - p[0], q[1] - p[1]),
        };
      }
      d -= segLens[i];
    }
    return { pos: new THREE.Vector3(JOG_LOOP[0][0], 0, JOG_LOOP[0][1]), yaw: 0 };
  }

  // ---------------------------------------------------------------------------------------------------------
  // frame

  public update(dt: number): void {
    if (!this.active) return;
    this.clock += dt;

    this.stepShooting(dt);
    for (const pair of this.pairs) this.stepPair(pair, dt);
    for (const t of this.trainees) {
      if (t.state !== 'drill') this.stepVisit(t, dt);
      else if (t.drill === 'jog') this.stepJogger(t, dt);
    }
    for (const b of this.balls) this.stepBall(b, dt);
    if (this.shotBall && !this.balls.includes(this.shotBall)) this.stepBall(this.shotBall, dt);

    const camPos = this.stadium.camera.position;
    for (const t of this.trainees) {
      t.athlete.root.position.copy(t.pos);
      t.athlete.root.rotation.y = t.yaw;
      const look =
        t === this.talker && (t.state === 'talking' || t.state === 'coming')
          ? camPos
          : t.drill === 'keeper' || t.drill === 'shoot'
          ? this.shotBall?.pos ?? SHOT_SPOT
          : t.drill === 'pass'
          ? this.pairs[t.pairIndex]?.ball.pos ?? null
          : null;
      t.athlete.update(dt, look);
    }
    this.updateFace(dt);
    this.updateCamera(dt);
    this.stadium.updateAndRender(dt, this.shotBall?.pos ?? SHOT_SPOT);
  }

  private moveToward(t: Trainee, target: THREE.Vector3, speed: number, dt: number): number {
    const dx = target.x - t.pos.x;
    const dz = target.z - t.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      const step = Math.min(d, speed * dt);
      t.pos.x += (dx / d) * step;
      t.pos.z += (dz / d) * step;
      this.turnToward(t, Math.atan2(dx, dz), dt, 10);
    }
    return d;
  }

  private turnToward(t: Trainee, yaw: number, dt: number, rate = 8): void {
    let diff = yaw - t.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    t.yaw += diff * Math.min(1, dt * rate);
  }

  private locomotion(t: Trainee, speed: number): void {
    if (speed > 5) t.athlete.setClip('Sprint', speed / 4.85, false);
    else if (speed > 1.8) t.athlete.setClip('Jog', Math.max(0.85, speed / 3.3), false);
    else if (speed > 0.2) t.athlete.setClip('Walk', Math.max(0.8, speed / 1.32), false);
    else t.athlete.setClip(t.drill === 'keeper' ? 'KeeperReady' : 'Idle', 1, false);
  }

  // ---- jogging loop ----
  private stepJogger(t: Trainee, dt: number): void {
    const LOOP_SPEED = 3.1;
    const perimeter = 48;
    const want = this.jogPoint(this.clock * (LOOP_SPEED / perimeter) + t.lapOffset);
    const d = Math.hypot(want.pos.x - t.pos.x, want.pos.z - t.pos.z);
    if (d > 1.0) {
      // catching up with his place in the loop (after a chat)
      this.moveToward(t, want.pos, 4.6, dt);
      this.locomotion(t, 4.6);
    } else {
      t.pos.lerp(want.pos, Math.min(1, dt * 6));
      this.turnToward(t, want.yaw, dt, 8);
      t.athlete.setClip('Jog', 0.95, false);
    }
  }

  // ---- passing pairs ----
  private stepPair(p: PassPair, dt: number): void {
    const ball = p.ball;
    const available = (t: Trainee) => t.state === 'drill';
    for (const t of [p.a, p.b]) {
      if (!available(t)) continue;
      const other = t === p.a ? p.b : p.a;
      // stand at the station facing the partner (step toward the ball when it is coming to him)
      const target = ball.holderId === null && ball.vel.lengthSq() > 0.5 && this.isComingTo(ball, t) ? this.tmpV.set(t.home.x, 0, ball.pos.z) : t.home;
      const d = this.moveToward(t, target, 2.2, dt);
      if (d < 0.05) this.turnToward(t, Math.atan2(other.pos.x - t.pos.x, other.pos.z - t.pos.z), dt, 6);
      if (p.passer !== t && !t.athlete.isOneShotActive) this.locomotion(t, d > 0.05 ? 1.2 : 0);
    }

    const holder = ball.holderId === p.a.profile.id ? p.a : ball.holderId === p.b.profile.id ? p.b : null;
    if (holder) {
      const fx = Math.sin(holder.yaw);
      const fz = Math.cos(holder.yaw);
      ball.pos.set(holder.pos.x + fx * 0.42, BALL_R, holder.pos.z + fz * 0.42);
      ball.vel.set(0, 0, 0);
      const mate = holder === p.a ? p.b : p.a;
      if (holder.state !== 'drill') {
        // he was called away with the ball: leave it at his station
        ball.holderId = null;
        return;
      }
      if (!available(mate)) return; // partner is away: wait with the ball
      p.timer -= dt;
      if (p.timer <= 0 && p.kickAt < 0) {
        holder.athlete.setClip('Pass', 1.1, true);
        p.passer = holder;
        p.kickAt = 0.3;
      }
      if (p.kickAt >= 0) {
        p.kickAt -= dt;
        if (p.kickAt < 0) {
          const dir = this.tmpV2.set(mate.pos.x - ball.pos.x, 0, mate.pos.z - ball.pos.z);
          const dist = dir.length();
          dir.normalize();
          const spd = Math.sqrt(2 * 2.65 * (dist + 1.2)) + Math.random() * 0.6;
          ball.vel.set(dir.x * spd, 0, dir.z * spd);
          ball.holderId = null;
          p.passer = null;
          p.timer = 0.8 + Math.random() * 1.0;
        }
      }
      return;
    }
    // loose ball: whoever it reaches (and is training) controls it
    for (const t of [p.a, p.b]) {
      if (!available(t)) continue;
      if (Math.hypot(ball.pos.x - t.pos.x, ball.pos.z - t.pos.z) < 0.75) {
        ball.holderId = t.profile.id;
        ball.vel.set(0, 0, 0);
        return;
      }
    }
    // a ball resting between them: the nearer free player walks over to it
    if (ball.vel.lengthSq() < 0.01) {
      const cands = [p.a, p.b].filter(available);
      const near = cands.sort((x, y) => x.pos.distanceTo(ball.pos) - y.pos.distanceTo(ball.pos))[0];
      if (near) {
        this.moveToward(near, ball.pos, 2.5, dt);
        this.locomotion(near, 2.5);
      }
    }
  }

  private isComingTo(ball: TrainingBall, t: Trainee): boolean {
    return (t.pos.x - ball.pos.x) * ball.vel.x + (t.pos.z - ball.pos.z) * ball.vel.z > 0;
  }

  // ---- finishing drill ----
  private stepShooting(dt: number): void {
    const gk = this.keeper;
    if (gk && gk.state === 'drill') {
      // keeper: back on his line between shots, dives on a shot
      if (this.shotPhase !== 'flight' && this.shotPhase !== 'after') {
        gk.diveVz = 0;
        const d = this.moveToward(gk, gk.home, 2.0, dt);
        if (d < 0.05) this.turnToward(gk, -Math.PI / 2, dt, 6);
        if (!gk.athlete.isOneShotActive) gk.athlete.setClip(d > 0.1 ? 'KeeperShuffle' : 'KeeperReady', 1, false);
      } else {
        gk.pos.z += gk.diveVz * dt;
        gk.diveVz *= Math.max(0, 1 - dt * 2.2);
        gk.pos.z = Math.max(-GOAL_WIDTH / 2, Math.min(GOAL_WIDTH / 2, gk.pos.z));
      }
    }

    // shooters waiting in the queue
    this.shooterQueue.forEach((s, i) => {
      if (s.state !== 'drill' || s === this.activeShooter) return;
      const spot = this.queueSpot(i);
      const d = this.moveToward(s, spot, 3.0, dt);
      if (d < 0.05) this.turnToward(s, Math.atan2(SHOT_SPOT.x - s.pos.x, SHOT_SPOT.z - s.pos.z), dt, 6);
      if (!s.athlete.isOneShotActive) this.locomotion(s, d > 0.05 ? 3.0 : 0);
    });

    switch (this.shotPhase) {
      case 'idle': {
        this.shotTimer -= dt;
        if (this.shotTimer > 0) return;
        const shooter = this.shooterQueue.find((s) => s.state === 'drill');
        const ball = this.nextShotBall();
        if (!shooter || !ball) {
          this.shotTimer = 1;
          return;
        }
        this.activeShooter = shooter;
        this.shotBall = ball;
        ball.inNet = false;
        ball.vel.set(0, 0, 0);
        ball.pos.copy(SHOT_SPOT);
        this.shotPhase = 'walkup';
        return;
      }
      case 'walkup': {
        const s = this.activeShooter!;
        if (s.state !== 'drill') return this.abortShot();
        const runStart = this.tmpV.set(SHOT_SPOT.x - 2.4, 0, SHOT_SPOT.z - 0.7);
        const d = this.moveToward(s, runStart, 3.2, dt);
        this.locomotion(s, d > 0.05 ? 3.2 : 0);
        if (d < 0.05) {
          this.turnToward(s, Math.atan2(SHOT_SPOT.x - s.pos.x, SHOT_SPOT.z - s.pos.z), dt, 8);
          this.shotTimer += dt;
          if (this.shotTimer > 0.7) {
            this.shotTimer = 0;
            this.shotPhase = 'runup';
            s.athlete.setClip('Jog', 1.15, false);
          }
        }
        return;
      }
      case 'runup': {
        const s = this.activeShooter!;
        this.shotTimer += dt;
        const plant = this.tmpV.set(SHOT_SPOT.x - 0.45, 0, SHOT_SPOT.z - 0.25);
        this.moveToward(s, plant, 4.4, dt);
        if (this.shotTimer > 0.36 && !s.athlete.isOneShotActive && s.athlete.currentClip !== 'Shoot') {
          s.athlete.setClip('Shoot', 1.08, true);
        }
        if (this.shotTimer > 0.57) this.strike(s);
        return;
      }
      case 'flight': {
        const ball = this.shotBall!;
        this.shotTimer += dt;
        if (gk && gk.state === 'drill' && !this.keeperReacted && this.shotTimer > 0.17) {
          this.keeperReacted = true;
          const dz = this.shotTarget.z - gk.pos.z;
          const isLeft = dz > 0; // keeper faces -x
          const high = this.shotTarget.y > 0.95;
          const clip: AnimClipName =
            Math.abs(dz) < 0.7
              ? this.shotTarget.y > 1.6
                ? 'KeeperJumpHigh'
                : this.shotTarget.y > 0.72
                ? 'KeeperCatchChest'
                : 'KeeperSaveLowCenter'
              : high
              ? isLeft
                ? 'DiveLeft'
                : 'DiveRight'
              : isLeft
              ? 'KeeperDiveLowLeft'
              : 'KeeperDiveLowRight';
          gk.athlete.setClip(clip, 1.08, true);
          const reach = this.shotSaved ? dz : dz * 0.55;
          gk.diveVz = Math.abs(dz) < 0.7 ? 0 : reach * 2.6;
        }
        if (this.shotSaved && ball.pos.x > HALF_L - 1.1 && !ball.inNet) {
          // parried / caught: the ball drops in front of him
          ball.vel.set(-2.5 - Math.random() * 2, 1.6, (Math.random() - 0.5) * 3);
          this.shotPhase = 'after';
          this.shotTimer = 0;
          this.speakShort(this.keeper, this.lang === 'tr' ? ['Benim!', 'Yakaladım!', 'Hadi tekrar!'] : ['Mine!', 'Got it!', 'Again!']);
        }
        if (ball.inNet || this.shotTimer > 2.2) {
          this.shotPhase = 'after';
          this.shotTimer = 0;
          if (ball.inNet) {
            this.speakShort(this.activeShooter, this.lang === 'tr' ? ['Gooool!', 'İşte bu!', 'Köşeye!'] : ['Goal!', 'Top bin!', 'Yes!']);
          }
        }
        return;
      }
      case 'after': {
        this.shotTimer += dt;
        if (this.shotTimer > 1.6) {
          // shooter goes to the back of the queue
          const s = this.activeShooter;
          if (s) {
            this.shooterQueue = this.shooterQueue.filter((x) => x !== s);
            this.shooterQueue.push(s);
          }
          this.activeShooter = null;
          this.shotPhase = 'idle';
          this.shotTimer = 1.2 + Math.random() * 1.2;
        }
        return;
      }
    }
  }

  private abortShot(): void {
    this.activeShooter = null;
    this.shotPhase = 'idle';
    this.shotTimer = 1.0;
  }

  private nextShotBall(): TrainingBall | null {
    const bag = this.balls.filter((b) => b.pair < 0);
    let b = bag.find((x) => !x.inNet && x !== this.shotBall && x.pos.x < SHOT_SPOT.x);
    if (!b) {
      // bag empty: the balls in the net go back to the bag
      bag.forEach((x, i) => {
        x.inNet = false;
        x.vel.set(0, 0, 0);
        x.pos.set(SHOT_SPOT.x - 3 + (i % 3) * 0.32, BALL_R, -3.2 - Math.floor(i / 3) * 0.32);
      });
      b = bag[0];
    }
    return b ?? null;
  }

  private strike(s: Trainee): void {
    const ball = this.shotBall!;
    const power = s.profile.attributes.shotPower ?? 75;
    const finishing = s.profile.attributes.finishing ?? 75;
    const z = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 2.4);
    const y = 0.25 + Math.random() * (GOAL_HEIGHT - 0.6);
    this.shotTarget.set(HALF_L + 0.4, y, z);
    const spd = 19 + (power / 100) * 7;
    const dir = this.tmpV.set(this.shotTarget.x - ball.pos.x, 0, this.shotTarget.z - ball.pos.z);
    const flatDist = dir.length();
    dir.normalize();
    const t = flatDist / spd;
    const vy = (y - BALL_R + 0.5 * 9.81 * t * t) / t;
    ball.vel.set(dir.x * spd, vy, dir.z * spd);
    // corners beat the keeper more often; good finishers more still
    const cornerness = Math.min(1, Math.abs(z) / (GOAL_WIDTH / 2));
    this.shotSaved = Math.random() > 0.35 + cornerness * 0.3 + (finishing - 75) * 0.006;
    this.keeperReacted = false;
    this.shotPhase = 'flight';
    this.shotTimer = 0;
  }

  // ---- ball physics (simple: gravity, grass, rolling; the goal net catches shots) ----
  private stepBall(b: TrainingBall, dt: number): void {
    if (b.holderId) {
      b.mesh.position.copy(b.pos);
      return;
    }
    const sub = 3;
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      b.vel.y -= 9.81 * h;
      b.pos.addScaledVector(b.vel, h);
      if (b.pos.y <= BALL_R) {
        b.pos.y = BALL_R;
        b.vel.y = b.vel.y < -0.6 ? -b.vel.y * 0.55 : 0;
        const hs = Math.hypot(b.vel.x, b.vel.z);
        if (hs > 0.01) {
          const k = Math.max(0, hs - 2.65 * h) / hs;
          b.vel.x *= k;
          b.vel.z *= k;
        } else {
          b.vel.x = b.vel.z = 0;
        }
      }
      // goal at +x: into the net?
      if (!b.inNet && b.pos.x > HALF_L + BALL_R && Math.abs(b.pos.z) < GOAL_WIDTH / 2 && b.pos.y < GOAL_HEIGHT) {
        b.inNet = true;
      }
      if (b.inNet) this.netConstrain(b);
      else if (b.pos.x > HALF_L + 1.5) {
        // wide shot: stop behind the line
        b.vel.multiplyScalar(0.2);
        b.pos.x = HALF_L + 1.5;
      }
    }
    b.mesh.position.copy(b.pos);
    const roll = Math.hypot(b.vel.x, b.vel.z);
    if (roll > 0.05) b.mesh.rotateOnWorldAxis(this.tmpV2.set(b.vel.z, 0, -b.vel.x).normalize(), (roll / BALL_R) * dt);
  }

  private netConstrain(b: TrainingBall): void {
    const back = HALF_L + GOAL_DEPTH - BALL_R;
    const side = GOAL_WIDTH / 2 - BALL_R;
    const roof = GOAL_HEIGHT - BALL_R;
    let hit = 0;
    const out = new THREE.Vector3();
    if (b.pos.x > back) {
      if (b.vel.x > hit) {
        hit = b.vel.x;
        out.set(1, 0, 0);
      }
      b.pos.x = back;
      b.vel.set(-Math.max(0, b.vel.x) * 0.08, b.vel.y * 0.55, b.vel.z * 0.55);
    }
    if (Math.abs(b.pos.z) > side) {
      const s = Math.sign(b.pos.z);
      if (s * b.vel.z > hit) {
        hit = s * b.vel.z;
        out.set(0, 0, s);
      }
      b.pos.z = s * side;
      b.vel.z *= -0.12;
    }
    if (b.pos.y > roof) {
      if (b.vel.y > hit) {
        hit = b.vel.y;
        out.set(0, 1, 0);
      }
      b.pos.y = roof;
      b.vel.y *= -0.1;
    }
    if (b.pos.x < HALF_L + BALL_R * 0.3) {
      b.pos.x = HALF_L + BALL_R * 0.3;
      b.vel.x = Math.abs(b.vel.x) * 0.3;
    }
    if (hit > 1.2) this.stadium.triggerGoalNetRipple('right', b.pos, out, hit);
  }

  // ---------------------------------------------------------------------------------------------------------
  // calling a player over and talking

  private stepVisit(t: Trainee, dt: number): void {
    if (t.state === 'coming') {
      const d = this.moveToward(t, TALK_SPOT, t.pos.distanceTo(TALK_SPOT) > 6 ? 4.8 : 1.6, dt);
      this.locomotion(t, d > 6 ? 4.8 : d > 0.05 ? 1.6 : 0);
      if (d < 0.05) {
        t.state = 'talking';
        t.athlete.setClip('Idle', 1, false);
        this.callbacks.onRosterChanged();
        if (this.pendingQuestion) {
          const q = this.pendingQuestion;
          this.pendingQuestion = null;
          void this.askTalker(q);
        } else {
          this.say(t, this.pick(this.lang === 'tr' ? ['Buyur hocam?', 'Emredin hocam!', 'Dinliyorum hocam.'] : ['Yes, coach?', "What's up, coach?", "I'm listening, boss."]), 0.6);
        }
      }
    } else if (t.state === 'talking') {
      // face the camera
      const cam = this.stadium.camera.position;
      this.turnToward(t, Math.atan2(cam.x - t.pos.x, cam.z - t.pos.z), dt, 4);
      if (!t.athlete.isOneShotActive) t.athlete.setClip('Idle', 0.85, false);
    } else if (t.state === 'leaving') {
      const back = t.drill === 'jog' ? this.jogPoint(this.clock * (3.1 / 48) + t.lapOffset).pos : t.home;
      const d = this.moveToward(t, back, 4.8, dt);
      this.locomotion(t, d > 0.05 ? 4.8 : 0);
      if (d < 0.6) {
        t.state = 'drill';
        t.athlete.setFaceExpression?.(0, 0);
        this.callbacks.onRosterChanged();
      }
    }
  }

  /** Calls the player over (button in the panel or by voice). */
  public callPlayer(id: string, question: string | null = null): void {
    const t = this.trainees.find((x) => x.profile.id === id);
    if (!t) return;
    if (this.talker && this.talker !== t) this.dismiss(false);
    this.talker = t;
    this.ai = new OpenDomainAiEngine(); // fresh conversation memory per player
    this.pendingQuestion = question;
    if (t.state === 'talking') {
      if (question) void this.askTalker(question);
      return;
    }
    t.state = 'coming';
    // a passer with the ball plays it to his partner before he walks over
    const pair = t.pairIndex >= 0 ? this.pairs[t.pairIndex] : null;
    if (pair && pair.ball.holderId === t.profile.id) pair.ball.holderId = null;
    if (this.activeShooter === t) this.abortShot();
    this.say(t, this.pick(this.lang === 'tr' ? ['Geliyorum hocam!', 'Hemen geliyorum!'] : ['Coming, coach!', 'On my way!']), 0.3);
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(this.lang === 'tr' ? `${t.profile.fullName} geliyor…` : `${t.profile.fullName} is coming over…`);
  }

  /** Sends the current player back to his drill. */
  public dismiss(withReply = true): void {
    const t = this.talker;
    if (!t) return;
    if (withReply) {
      this.say(t, this.pick(this.lang === 'tr' ? ['Tamam hocam, antrenmana dönüyorum!', 'Emredersiniz hocam!', 'Hemen devam ediyorum!'] : ['Okay coach, back to work!', 'Sure thing, boss!', 'Back to training!']), 0.5);
    }
    t.state = 'leaving';
    this.talker = null;
    this.pendingQuestion = null;
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(this.hintText());
  }

  public get talkingPlayer(): PlayerProfile | null {
    return this.talker?.profile ?? null;
  }

  /** Voice or typed text. Returns true when the training session used it. */
  public handleSpeech(raw: string): boolean {
    if (!this.active) return false;
    const norm = normalize(raw);
    if (norm.length < 2) return true;
    this.spokenLang = detectLang(raw, this.getSettings().language === 'tr' ? 'tr' : 'en');
    const named = this.findNamed(norm);

    if (named && named !== this.talker) {
      const rest = norm
        .replace(new RegExp(`\\b(${this.nameTokens(named.profile).join('|')})\\b`, 'g'), ' ')
        .replace(CALL_WORDS_RX, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      this.callPlayer(named.profile.id, rest.split(' ').length >= 3 ? raw : null);
      return true;
    }
    if (!this.talker) {
      this.callbacks.onStatus(this.hintText());
      return true;
    }
    if (DISMISS_RX.test(norm) && norm.split(' ').length <= 6) {
      this.dismiss(true);
      return true;
    }
    if (this.talker.state === 'coming') {
      this.pendingQuestion = raw;
      return true;
    }
    void this.askTalker(raw);
    return true;
  }

  private nameTokens(p: PlayerProfile): string[] {
    const toks = [normalize(p.lastName), normalize(p.firstName)]
      .flatMap((s) => [s, ...s.split(' ')])
      .filter((s) => s.length >= 3);
    return [...new Set(toks)];
  }

  private findNamed(norm: string): Trainee | null {
    const num = norm.match(/(?:numara|number|no)\s*(\d{1,2})\b/) || norm.match(/\b(\d{1,2})\s*numara\b/);
    if (num) {
      const byNum = this.trainees.find((t) => t.profile.appearance.shirtNumber === Number(num[1]));
      if (byNum) return byNum;
    }
    let best: Trainee | null = null;
    let bestLen = 0;
    for (const t of this.trainees) {
      for (const tok of this.nameTokens(t.profile)) {
        if (tok.length > bestLen && new RegExp(`\\b${tok}\\b`).test(norm)) {
          best = t;
          bestLen = tok.length;
        }
      }
    }
    if (!best && /\b(kaleci|keeper|goalkeeper)\b/.test(norm)) best = this.keeper;
    return best;
  }

  private async askTalker(text: string): Promise<void> {
    const t = this.talker;
    if (!t || this.aiBusy) return;
    this.aiBusy = true;
    const lang = detectLang(text, this.lang);
    t.athlete.showSpeechBubble('…', 1.2);
    t.athlete.setFaceExpression?.(0.1, 0.45); // thinking
    const mates = this.trainees.filter((x) => x !== t).map((x) => `${x.profile.fullName} (${x.profile.primaryPosition})`).join(', ');
    const context =
      `No match now: training session at DERIN FIELD with ${this.teamName}. Your coach (the user) called you over and talks to you face to face; ` +
      `answer him personally as yourself. You were doing ${t.drill === 'shoot' ? 'finishing practice' : t.drill === 'pass' ? 'passing drills' : t.drill === 'keeper' ? 'goalkeeper shot-stopping' : 'a jogging warm-up'}. ` +
      `Teammates at training: ${mates}`;
    let reply: string | null = null;
    try {
      reply = await this.ai.askGeneralAi(text, lang, this.getSettings(), context, t.profile);
    } catch {
      reply = null;
    }
    this.aiBusy = false;
    if (this.talker !== t) return;
    if (!reply) {
      reply = lang === 'tr' ? 'Kusura bakma hocam, tam anlayamadım. Bir daha söyler misin?' : "Sorry coach, I didn't catch that. Say it again?";
    }
    this.say(t, reply, 0.35, lang);
  }

  private say(t: Trainee | null, text: string, smile: number, lang: VoiceLanguage = this.lang): void {
    if (!t) return;
    const words = text.split(/\s+/).length;
    const dur = Math.max(1.6, Math.min(9, words * 0.4 + 0.6));
    t.athlete.showSpeechBubble(text, dur);
    t.athlete.setFaceExpression?.(smile, 0.2);
    this.browPulse = 0.6;
    void this.voice.speakPlayerVoice(t.profile, text, lang, `#${t.profile.appearance.shirtNumber} ${t.profile.lastName}`);
    if (t === this.talker) this.callbacks.onStatus(`💬 ${t.profile.fullName}: “${text}”`);
  }

  private speakShort(t: Trainee | null, lines: string[]): void {
    if (!t || t === this.talker) return;
    t.athlete.showSpeechBubble(this.pick(lines), 1.6);
  }

  private pick<T>(arr: T[]): T {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  private hintText(): string {
    return this.lang === 'tr'
      ? 'Bir oyuncuyu adıyla çağır (ör. “Haaland, gel”) ya da listeden seç. Konuştuktan sonra “dön” de.'
      : 'Call a player by name (e.g. “Haaland, come here”) or pick one below. Say “go back” when you are done.';
  }

  private updateFace(dt: number): void {
    const t = this.talker;
    if (!t || t.state !== 'talking') return;
    // small brow lifts while he talks, a friendly look while listening
    this.browPulse = Math.max(0, this.browPulse - dt);
    const speaking = this.browPulse > 0 || this.aiBusy;
    const brow = this.aiBusy ? 0.45 : speaking ? 0.25 + 0.25 * Math.max(0, Math.sin(this.clock * 5.3)) : 0.08;
    t.athlete.setFaceExpression?.(this.aiBusy ? 0.1 : 0.3, brow);
  }

  // ---------------------------------------------------------------------------------------------------------
  // camera

  private updateCamera(dt: number): void {
    const cam = this.stadium.camera;
    const t = this.talker;
    const wantPos = this.tmpV;
    const wantLook = this.tmpV2;
    let fov = 40;
    if (t && t.state === 'talking' && t.athlete.headBone) {
      // close-up: head and shoulders, the player looking into the lens
      const head = t.athlete.headBone.getWorldPosition(new THREE.Vector3());
      wantLook.set(t.pos.x, head.y + 0.02, t.pos.z);
      wantPos.set(TALK_SPOT.x, head.y + 0.04, TALK_SPOT.z - 1.45);
      fov = 30;
    } else if (t && t.state === 'coming') {
      // he walks toward us
      wantPos.set(TALK_SPOT.x - 0.6, 1.65, TALK_SPOT.z - 3.2);
      wantLook.set(t.pos.x, 1.3, t.pos.z);
      fov = 42;
    } else {
      // slow drift over the training area
      const a = -Math.PI / 2 + Math.sin(this.clock * 0.05) * 0.55;
      wantPos.set(26 + Math.cos(a) * 34, 15 + Math.sin(this.clock * 0.07) * 2, -6 + Math.sin(a) * 34);
      wantLook.set(28, 0, -9);
    }
    const k = Math.min(1, dt * (t && t.state === 'talking' ? 2.2 : 1.4));
    this.camPos.lerp(wantPos, k);
    this.camLook.lerp(wantLook, Math.min(1, dt * 3));
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 2.5);
      cam.updateProjectionMatrix();
    }
  }
}
