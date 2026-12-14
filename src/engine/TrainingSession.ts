import * as THREE from 'three';
import { GOAL_DEPTH, GOAL_HEIGHT, GOAL_WIDTH, PITCH_LENGTH, StadiumRenderer } from '../rendering/StadiumRenderer';
import { AnimClipName, AthleteModelManager, SpawnedAthlete } from '../rendering/AthleteModelManager';
import { OpenDomainAiEngine, cleanAndCapWords, withTimeout } from '../voice/OpenDomainAiEngine';
import { matchName, withoutName, type NameCandidate } from '../voice/NameMatcher';
import { getAliases } from '../voice/nameAliases';
import { playerFactsPrompt } from '../data/playerFacts';
import type { VoiceCoachSystem } from '../voice/VoiceCoachSystem';
import type { PlayerProfile, TeamConfig, VoiceLanguage, VoiceSettings } from '../types/game';

/**
 * Training mode at DERIN FIELD. The user's starting eleven train without a pause:
 *   - finishing circuit: shooters collect a ball, dribble into the shooting zone, shoot at the keeper and jog back
 *     round a cone to collect the next ball;
 *   - keeper: tracks the shooter, dives / catches; a caught ball is carried out and punted back to the shooters,
 *     a parried, missed or conceded ball is fetched (out of the net too), picked up, carried out and punted back;
 *   - pass and follow: two queues facing each other, pass to the front of the other queue and run after the pass;
 *   - dribbling slalom: a loop through a line of cones and back at pace, each player with his own ball.
 * Calling a player by name (matched by sound, so names from any language work; the AI resolves the rest) brings him
 * to the camera for a close-up voice chat: the AI answers in character and also reads instructions in the coach's
 * words ("go back", "work with the goalkeeper", "do some passing" …), which send him back or to another drill,
 * or over to a teammate ("go and talk to Saka", "tell Rice to press higher"): he walks to him, passes the message
 * on, the teammate answers, and both go back to their drills.
 * Lip sync, blinks, expressions, hand and head gestures animate him while he talks. The match engine
 * is idle meanwhile; this class owns its own athletes, balls and the camera, and renders through StadiumRenderer.
 */

type Drill = 'keeper' | 'shoot' | 'pass' | 'slalom';
type TraineeState = 'drill' | 'coming' | 'talking' | 'leaving' | 'visiting' | 'meeting';
type ShooterState = 'toBall' | 'dribble' | 'hold' | 'shoot' | 'return';
type KeeperState = 'ready' | 'dive' | 'hold' | 'getup' | 'fetch' | 'pickup' | 'carry' | 'punt' | 'return';

interface TrainingBall {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  inNet: boolean;
  kind: 'shoot' | 'pass' | 'slalom';
  /** player who has it (at his feet or in his hands); null = loose / flying */
  holderId: string | null;
  inHands: boolean;
  /** a shooter on his way to collect it */
  reservedBy: string | null;
  lastPos: THREE.Vector3;
}

interface Trainee {
  profile: PlayerProfile;
  athlete: SpawnedAthlete;
  pos: THREE.Vector3;
  yaw: number;
  drill: Drill;
  /** keeper: his spot on the line */
  home: THREE.Vector3;
  state: TraineeState;
  handL: THREE.Object3D | null;
  handR: THREE.Object3D | null;
  /** distance run with the ball at his feet (drives the touch rhythm) */
  touch: number;
  // finishing
  sState: ShooterState;
  sBall: TrainingBall | null;
  sTarget: THREE.Vector3;
  sTimer: number;
  sWaypoint: number;
  holdSince: number;
  // slalom
  loopS: number;
  ownBall: TrainingBall | null;
  rejoining: boolean;
  // passing
  passRunTo: 'A' | 'B' | null;
}

/** a player sent over to a teammate by the coach */
interface Visit {
  from: Trainee;
  to: Trainee;
  /** what he says to the teammate (the coach's words passed on); null: a greeting */
  message: string | null;
  phase: 'walk' | 'talk';
  startedAt: number;
  talkAt: number;
  said: boolean;
  replyAsked: boolean;
  repliedAt: number;
}

interface PassDrill {
  coneA: THREE.Vector3;
  coneB: THREE.Vector3;
  qA: Trainee[];
  qB: Trainee[];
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
const GRAVITY = 9.81;
/** rolling deceleration on grass (m/s²) */
const ROLL_DECEL = 2.65;
const BOUNCE = 0.55;
const BOUNCE_GRIP = 0.8;
const TALK_SPOT = new THREE.Vector3(24, 0, -27);
const GK_LINE_X = HALF_L - 0.6;
/** where shooters collect balls and where the keeper punts them back to */
const BAG = new THREE.Vector3(23, 0, 4);
/** balls this close to the goal are the keeper's to fetch */
const KEEPER_ZONE_X = HALF_L - 12;
const PASS_A = new THREE.Vector3(17, 0, -16);
const PASS_B = new THREE.Vector3(31, 0, -16);
const SLALOM_Z = -5;
const SLALOM_BACK_Z = -1;
const SLALOM_X0 = 2.5;
const SLALOM_X1 = 17.5;

/** Where a ball kicked with horizontal speed vh and vertical speed vy from height y0 comes to rest (same model as stepBall). */
function restDistance(vh: number, vy: number, y0: number): number {
  let x = 0, y = y0, v = vh, w = vy;
  const h = 1 / 90;
  for (let i = 0; i < 90 * 20 && (v > 0.01 || y > BALL_R + 1e-3 || w > 0); i++) {
    w -= GRAVITY * h;
    x += v * h;
    y += w * h;
    if (y <= BALL_R) {
      y = BALL_R;
      if (w < -0.6) { w = -w * BOUNCE; v *= BOUNCE_GRIP; } else w = 0;
      v = Math.max(0, v - ROLL_DECEL * h);
    }
  }
  return x;
}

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

/** the whole utterance is just "go back" (anything longer goes to the AI, which also reads instructions) */
const QUICK_DISMISS_RX =
  /^(?:(?:ok|okay|alright|right|good|great|thanks|tamam|hadi|peki|evet|tesekkurler)\s+)*(?:go back|go back to training|back to training|back to work|carry on|you can go|off you go|dismissed|that s all|thats all|don|geri don|antrenmana don|antrenmana devam|devam et|gidebilirsin|hadi git|tamam git)(?:\s+(?:now|please|then|thanks|thank you|hocam|simdi|lutfen))*$/;
const CALL_WORDS_RX = /\b(gel|buraya gel|yanima gel|bakar misin|come|come here|over here|here)\b/g;
const CALL_WORD_RX = /\b(gel|gelsene|buraya|yanima|bakar misin|come|over here|here|hey)\b/;
const KEEPER_RX = /\b(kaleci|keeper|goalkeeper|goalie|gk)\b/;
/** words that call a player over to the coach (not "hey", which also starts other sentences) */
const SUMMON_RX = /\b(come|gel|gelsene|buraya|yanima)\b/;
/** "go and talk to …", "tell … to …", "X ile konuş", "X'in yanına git" (with a teammate's name in the words) */
const GO_TO_RX =
  /\b(go|walk|run|head|jog|pop)\b.*\b(to|with|see|over)\b|\b(talk|speak|chat)\s+(to|with)\b|\b(tell|ask|help|remind|show)\b|\b(konus|konuss|soyle|sor|yardim)\w*|\byanina\b|\bgit\b/;

type DrillWord = 'finishing' | 'passing' | 'dribbling';
const DRILL_OF: Record<DrillWord, Drill> = { finishing: 'shoot', passing: 'pass', dribbling: 'slalom' };

/** Instruction words, for when no AI answers (offline, or the free tier's rate limit). */
function localIntent(norm: string): { action: 'none' | 'go_back' | 'drill'; drill: DrillWord | null } {
  if (/\b(goalkeeper|keeper|goalie|shoot|shooting|finishing|shots|kaleci|kaleciyle|sut|bitiricilik)\b/.test(norm)) return { action: 'drill', drill: 'finishing' };
  if (/\b(pass|passing|passes|one twos?|pas|paslas\w*)\b/.test(norm)) return { action: 'drill', drill: 'passing' };
  if (/\b(dribbl\w*|cones?|slalom|ball control|top surme|dripling|cubuk|huni)\b/.test(norm)) return { action: 'drill', drill: 'dribbling' };
  if (/\b(go back|get back|back to (training|work|the drill)|carry on|that s all|thats all|you can go|dismissed|off you go|don|geri don|antrenmana|devam et|gidebilirsin)\b/.test(norm)) {
    return { action: 'go_back', drill: null };
  }
  return { action: 'none', drill: null };
}

/** the first {...} in an AI answer, parsed */
function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const v = JSON.parse(text.slice(a, b + 1));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Closed slalom loop: weave through the cones (x = 4, 6 … 16 at z = SLALOM_Z), turn, run back on the side lane. */
function buildSlalomPath(): { pts: THREE.Vector3[]; cum: number[]; weave: boolean[]; length: number } {
  const pts: THREE.Vector3[] = [];
  const weave: boolean[] = [];
  const A = 0.85;
  for (let x = SLALOM_X0; x <= SLALOM_X1 + 1e-6; x += 0.25) {
    // offset is largest at each cone (alternate sides) and fades in / out at the ends
    const env = THREE.MathUtils.smoothstep(x, SLALOM_X0, 4) * (1 - THREE.MathUtils.smoothstep(x, 16, SLALOM_X1));
    pts.push(new THREE.Vector3(x, 0, SLALOM_Z + A * env * Math.cos((Math.PI * (x - 4)) / 2)));
    weave.push(true);
  }
  const r = (SLALOM_BACK_Z - SLALOM_Z) / 2;
  const cz = (SLALOM_BACK_Z + SLALOM_Z) / 2;
  for (let a = -Math.PI / 2 + 0.2; a < Math.PI / 2; a += 0.2) {
    pts.push(new THREE.Vector3(SLALOM_X1 + Math.cos(a) * r * 1.2, 0, cz + Math.sin(a) * r));
    weave.push(false);
  }
  for (let x = SLALOM_X1; x >= SLALOM_X0 - 1e-6; x -= 0.5) {
    pts.push(new THREE.Vector3(x, 0, SLALOM_BACK_Z));
    weave.push(false);
  }
  for (let a = Math.PI / 2 + 0.2; a < (Math.PI * 3) / 2; a += 0.2) {
    pts.push(new THREE.Vector3(SLALOM_X0 + Math.cos(a) * r * 1.2, 0, cz + Math.sin(a) * r));
    weave.push(false);
  }
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) cum.push(cum[i - 1] + pts[i - 1].distanceTo(pts[i % pts.length]));
  return { pts, cum, weave, length: cum[pts.length] };
}
const SLALOM = buildSlalomPath();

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
  private passDrill: PassDrill | null = null;
  private keeper: Trainee | null = null;
  private gkState: KeeperState = 'ready';
  private gkTimer = 0;
  /** the shot the keeper is dealing with (until he has punted it back) */
  private gkBall: TrainingBall | null = null;
  private gkReacted = false;
  private shotInFlight: TrainingBall | null = null;
  private shotSaved = false;
  private shotTarget = new THREE.Vector3();
  private clock = 0;
  private teamName = '';

  private talker: Trainee | null = null;
  private ai = new OpenDomainAiEngine();
  /** separate engine (no conversation memory) for working out which player a misheard name means */
  private nameAi = new OpenDomainAiEngine();
  private nameAsking = false;
  private pendingQuestion: string | null = null;
  private aiBusy = false;
  private aiBusySince = 0;
  /** bumps on every question and on every change of talker: an answer that arrives late for an old one is dropped */
  private askSeq = 0;
  /** what the coach said while the player was still thinking (answered next, not dropped) */
  private queuedAsk: string | null = null;
  /** the talker goes back to training once his answer is said (clock time; -1 = stays) */
  private leaveAt = -1;
  /** where the talker goes when he leaves: a teammate the coach sent him to */
  private pendingVisit: { target: Trainee; message: string | null } | null = null;
  /** a teammate named in "go and talk to …" (the AI is told; without an AI he goes anyway) */
  private goToHint: Trainee | null = null;
  private visit: Visit | null = null;
  /** the visited teammate's answers (no memory) */
  private pairAi = new OpenDomainAiEngine();

  // camera
  private camPos = new THREE.Vector3(18, 16, -44);
  private camLook = new THREE.Vector3(26, 0, -8);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();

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

  /** the selected language: speech recognition, replies and the players' voices all use it */
  private get lang(): VoiceLanguage {
    return this.getSettings().language === 'tr' ? 'tr' : 'en';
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
      this.keeper = this.spawn(gk, team, true, 'keeper', new THREE.Vector3(GK_LINE_X, 0, 0), -Math.PI / 2);
      this.gkState = 'ready';
    }
    // finishing: 3 attackers; passing: the next 4 (2 at least); the rest dribble the slalom
    const shooters = outfield.slice(0, 3);
    const rest = outfield.slice(3);
    const passers = rest.length >= 2 ? rest.slice(0, 4) : [];
    const dribblers = rest.slice(passers.length);

    shooters.forEach((p, i) => {
      const t = this.spawn(p, team, false, 'shoot', new THREE.Vector3(BAG.x + 1 + i * 1.5, 0, BAG.z + 2 + i), Math.PI / 2);
      t.sState = 'toBall';
      t.sTimer = i * 1.2; // staggered start
      t.loopS = i * 2.1; // phase on the jog round the bag while no ball is free
    });

    if (passers.length >= 2) {
      const ball = this.makeBall('pass');
      const pd: PassDrill = { coneA: PASS_A.clone(), coneB: PASS_B.clone(), qA: [], qB: [], ball, timer: 1, kickAt: -1, passer: null };
      passers.forEach((p, i) => {
        const t = this.spawn(p, team, false, 'pass', new THREE.Vector3(), 0);
        (i % 2 === 0 ? pd.qA : pd.qB).push(t);
      });
      pd.qA.forEach((t, k) => { t.pos.copy(this.queueSlot(pd, 'A', k)); t.yaw = Math.PI / 2; });
      pd.qB.forEach((t, k) => { t.pos.copy(this.queueSlot(pd, 'B', k)); t.yaw = -Math.PI / 2; });
      ball.holderId = pd.qA[0].profile.id;
      this.passDrill = pd;
    }

    dribblers.forEach((p, i) => {
      const t = this.spawn(p, team, false, 'slalom', new THREE.Vector3(), 0);
      t.loopS = (i / Math.max(1, dribblers.length)) * SLALOM.length;
      const at = this.slalomAt(t.loopS);
      t.pos.copy(at.pos);
      t.yaw = at.yaw;
      t.ownBall = this.makeBall('slalom');
      t.ownBall.holderId = t.profile.id;
    });

    // shooting balls lie by the bag
    for (let i = 0; i < 6; i++) {
      const b = this.makeBall('shoot');
      b.pos.set(BAG.x - 1 + (i % 3) * 0.5, BALL_R, BAG.z - 1.2 - Math.floor(i / 3) * 0.5);
    }
    for (const b of this.balls) b.lastPos.copy(b.pos);
    this.addCones();
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(this.hintText());
    // work out how every name sounds now, not when the coach first calls someone
    matchName('warm up', this.nameCandidates());
  }

  public stop(): void {
    for (const t of this.trainees) {
      this.group.remove(t.athlete.root);
      t.athlete.dispose();
    }
    this.trainees = [];
    for (const b of this.balls) this.group.remove(b.mesh);
    this.balls = [];
    this.passDrill = null;
    this.keeper = null;
    this.gkBall = null;
    this.shotInFlight = null;
    this.talker = null;
    this.pendingQuestion = null;
    this.pendingVisit = null;
    this.goToHint = null;
    this.visit = null;
    this.resetAsk();
    this.group.clear();
    this.stadium.scene.remove(this.group);
    this.active = false;
  }

  private spawn(profile: PlayerProfile, team: TeamConfig, isGK: boolean, drill: Drill, home: THREE.Vector3, yaw: number): Trainee {
    const athlete = this.models.spawnAthlete(profile, team, isGK);
    this.group.add(athlete.root);
    const find = (n: string) => athlete.model.getObjectByName(`mixamorig${n}`) || athlete.model.getObjectByName(`mixamorig:${n}`) || null;
    const t: Trainee = {
      profile,
      athlete,
      pos: home.clone(),
      yaw,
      drill,
      home: home.clone(),
      state: 'drill',
      handL: find('LeftHand'),
      handR: find('RightHand'),
      touch: Math.random() * 2,
      sState: 'toBall',
      sBall: null,
      sTarget: new THREE.Vector3(),
      sTimer: 0,
      sWaypoint: 0,
      holdSince: 0,
      loopS: 0,
      ownBall: null,
      rejoining: false,
      passRunTo: null,
    };
    athlete.root.position.copy(t.pos);
    athlete.root.rotation.y = yaw;
    athlete.setClip(isGK ? 'KeeperReady' : 'Idle', 1, false);
    this.trainees.push(t);
    return t;
  }

  private makeBall(kind: TrainingBall['kind']): TrainingBall {
    const mesh = this.ballTemplate.clone();
    mesh.visible = true;
    this.group.add(mesh);
    const b: TrainingBall = {
      mesh,
      pos: new THREE.Vector3(0, BALL_R, 0),
      vel: new THREE.Vector3(),
      inNet: false,
      kind,
      holderId: null,
      inHands: false,
      reservedBy: null,
      lastPos: new THREE.Vector3(),
    };
    this.balls.push(b);
    return b;
  }

  private addCones(): void {
    const geo = new THREE.ConeGeometry(0.11, 0.3, 12);
    const mat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.6 });
    const matY = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.6 });
    const spots: Array<[number, number, THREE.Material]> = [];
    for (let x = 4; x <= 16; x += 2) spots.push([x, SLALOM_Z, mat]);
    spots.push([PASS_A.x, PASS_A.z, matY], [PASS_B.x, PASS_B.z, matY]);
    // shooting zone corners and the cone the shooters run round
    spots.push([35, -7.5, mat], [35, 7.5, mat], [31, 13, matY], [31, -13, matY]);
    for (const [x, z, m] of spots) {
      const c = new THREE.Mesh(geo, m);
      c.position.set(x, 0.15, z);
      c.castShadow = true;
      this.group.add(c);
    }
  }

  // ---------------------------------------------------------------------------------------------------------
  // frame

  public update(dt: number): void {
    if (!this.active) return;
    this.clock += dt;

    this.stepKeeper(dt);
    for (const t of this.trainees) {
      if (t.state !== 'drill') this.stepVisit(t, dt);
      else if (t.drill === 'shoot') this.stepShooter(t, dt);
      else if (t.drill === 'slalom') this.stepSlalom(t, dt);
    }
    if (this.passDrill) this.stepPassing(this.passDrill, dt);
    for (const b of this.balls) if (!b.holderId) this.stepBall(b, dt);

    const camPos = this.stadium.camera.position;
    for (const t of this.trainees) {
      t.athlete.root.position.copy(t.pos);
      t.athlete.root.rotation.y = t.yaw;
      t.athlete.update(dt, this.lookTarget(t, camPos));
    }
    // balls at feet / in hands follow their holder (hands need the posed bones)
    for (const b of this.balls) {
      if (b.holderId) this.placeHeldBall(b);
      b.mesh.position.copy(b.pos);
      const mx = b.pos.x - b.lastPos.x;
      const mz = b.pos.z - b.lastPos.z;
      const moved = Math.hypot(mx, mz);
      if (moved > 1e-4 && !b.inHands && b.pos.y < BALL_R + 0.05) {
        b.mesh.rotateOnWorldAxis(this.tmpV2.set(mz, 0, -mx).normalize(), moved / BALL_R);
      }
      b.lastPos.copy(b.pos);
    }
    this.updateFace();
    this.stepVisitTalk();
    // an instruction was answered: he leaves when he has finished saying so (to his drill, or to a teammate)
    const tk = this.talker;
    if (tk && this.leaveAt > 0 && this.clock > this.leaveAt && ((!this.voice.speakingTts && !tk.athlete.isSpeaking) || this.clock > this.leaveAt + 9)) {
      this.leaveAt = -1;
      const pv = this.pendingVisit;
      if (pv && this.trainees.includes(pv.target) && pv.target !== tk) this.startVisit(tk, pv.target, pv.message);
      else this.dismiss(false);
    }
    this.updateCamera(dt);
    this.stadium.updateAndRender(dt, this.shotInFlight?.pos ?? this.gkBall?.pos ?? BAG);
  }

  private lookTarget(t: Trainee, camPos: THREE.Vector3): THREE.Vector3 | null {
    if (t === this.talker && (t.state === 'talking' || t.state === 'coming')) return camPos;
    const v = this.visit;
    if (v && (t === v.from || t === v.to) && (t.state === 'visiting' || t.state === 'meeting')) {
      const o = t === v.from ? v.to : v.from;
      if (t === v.to && v.from.pos.distanceTo(t.pos) > 9) return null;
      return new THREE.Vector3(o.pos.x, 1.6, o.pos.z);
    }
    if (t.state !== 'drill') return null;
    if (t.drill === 'keeper') {
      if (this.gkBall && this.gkState !== 'carry' && this.gkState !== 'punt') return this.gkBall.pos;
      const s = this.trainees.find((x) => x.drill === 'shoot' && x.sBall && x.sState !== 'toBall' && x.sState !== 'return');
      return s?.sBall?.pos ?? null;
    }
    if (t.drill === 'shoot') return t.sBall?.pos ?? null;
    if (t.drill === 'pass') return this.passDrill?.ball.pos ?? null;
    return t.ownBall?.pos ?? null;
  }

  private moveToward(t: Trainee, target: THREE.Vector3, speed: number, dt: number, turnRate = 10): number {
    const dx = target.x - t.pos.x;
    const dz = target.z - t.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      const step = Math.min(d, speed * dt);
      t.pos.x += (dx / d) * step;
      t.pos.z += (dz / d) * step;
      if (d > 0.08) this.turnToward(t, Math.atan2(dx, dz), dt, turnRate);
    }
    return d;
  }

  private turnToward(t: Trainee, yaw: number, dt: number, rate = 8): void {
    let diff = yaw - t.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    t.yaw += diff * Math.min(1, dt * rate);
  }

  private faceToward(t: Trainee, p: THREE.Vector3, dt: number, rate = 6): void {
    this.turnToward(t, Math.atan2(p.x - t.pos.x, p.z - t.pos.z), dt, rate);
  }

  private locomotion(t: Trainee, speed: number, withBall = false): void {
    if (t.athlete.isOneShotActive) return;
    if (withBall && speed > 0.3) t.athlete.setClip('Dribble', Math.max(0.8, speed / 3.4), false);
    else if (speed > 5) t.athlete.setClip('Sprint', speed / 4.85, false);
    else if (speed > 1.8) t.athlete.setClip('Jog', Math.max(0.85, speed / 3.3), false);
    else if (speed > 0.2) t.athlete.setClip('Walk', Math.max(0.8, speed / 1.32), false);
    else t.athlete.setClip(t.drill === 'keeper' ? 'KeeperReady' : 'Idle', 1, false);
  }

  /** Ball at a player's feet (with a touch every ~1.4 m while running) or in his hands. */
  private placeHeldBall(b: TrainingBall): void {
    const t = this.trainees.find((x) => x.profile.id === b.holderId);
    if (!t) {
      b.holderId = null;
      return;
    }
    b.vel.set(0, 0, 0);
    if (b.inHands) {
      const a = t.athlete;
      a.root.updateMatrixWorld(true);
      if (t.handL && t.handR) {
        t.handL.getWorldPosition(this.tmpV3);
        b.pos.copy(t.handR.getWorldPosition(this.tmpV2)).add(this.tmpV3).multiplyScalar(0.5);
        // the ball sits between the palms, a little in front of the wrists
        b.pos.x += Math.sin(t.yaw) * 0.06;
        b.pos.z += Math.cos(t.yaw) * 0.06;
      } else {
        b.pos.set(t.pos.x + Math.sin(t.yaw) * 0.3, 1.15, t.pos.z + Math.cos(t.yaw) * 0.3);
      }
      return;
    }
    const f = t.touch / 1.4 - Math.floor(t.touch / 1.4);
    const ahead = 0.36 + 0.26 * (1 - f) * (1 - f);
    b.pos.set(t.pos.x + Math.sin(t.yaw) * ahead, BALL_R, t.pos.z + Math.cos(t.yaw) * ahead);
  }

  /** The player lets go of whatever ball he has (called away). */
  private releaseBalls(t: Trainee): void {
    for (const b of this.balls) {
      if (b.holderId === t.profile.id) {
        b.holderId = null;
        if (b.inHands) {
          b.inHands = false;
          b.vel.set(0, 0, 0);
        }
      }
      if (b.reservedBy === t.profile.id) b.reservedBy = null;
    }
    t.athlete.setCarryPose?.(false);
    if (t.drill === 'shoot') {
      t.sBall = null;
      t.sState = 'toBall';
    }
  }

  // ---- finishing circuit (shooters) ----
  private freeShootBall(t: Trainee): TrainingBall | null {
    let best: TrainingBall | null = null;
    let bd = Infinity;
    for (const b of this.balls) {
      if (b.kind !== 'shoot' || b.holderId || b.inNet || b === this.gkBall || b === this.shotInFlight) continue;
      if (b.reservedBy && b.reservedBy !== t.profile.id) continue;
      if (b.pos.x > KEEPER_ZONE_X || b.vel.lengthSq() > 2.5 || b.pos.y > 0.5) continue;
      const d = b.pos.distanceTo(t.pos);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  private stepShooter(t: Trainee, dt: number): void {
    t.sTimer -= dt;
    switch (t.sState) {
      case 'toBall': {
        if (t.sTimer > 0) {
          this.locomotion(t, 0);
          return;
        }
        const ball = t.sBall && !t.sBall.holderId ? t.sBall : this.freeShootBall(t);
        if (!ball) {
          // no ball yet: jog gently round the bag while the keeper brings one back
          const a = this.clock * 0.6 + t.loopS;
          const d = this.moveToward(t, this.tmpV.set(BAG.x + Math.cos(a) * 2.5, 0, BAG.z + 2 + Math.sin(a) * 2.5), 2.4, dt);
          this.locomotion(t, d > 0.1 ? 2.4 : 0);
          return;
        }
        t.sBall = ball;
        ball.reservedBy = t.profile.id;
        const d = this.moveToward(t, ball.pos, 4.0, dt);
        this.locomotion(t, 4.0);
        if (d < 0.55) {
          ball.holderId = t.profile.id;
          ball.inHands = false;
          ball.reservedBy = null;
          t.sState = 'dribble';
          t.sTarget.set(35.8 + Math.random() * 1.6, 0, (Math.random() * 2 - 1) * 6.5);
        }
        return;
      }
      case 'dribble': {
        const d = this.moveToward(t, t.sTarget, 4.2, dt, 6);
        t.touch += 4.2 * dt;
        this.locomotion(t, 4.2, true);
        if (d < 0.3) {
          t.sState = 'hold';
          t.holdSince = this.clock;
          t.sTimer = 0;
        }
        return;
      }
      case 'hold': {
        const goal = this.tmpV2.set(HALF_L, 0, 0);
        const first = this.trainees
          .filter((x) => x.drill === 'shoot' && x.state === 'drill' && x.sState === 'hold')
          .sort((a, b) => a.holdSince - b.holdSince)[0];
        const gkReady = !this.keeper || (this.keeper.state === 'drill' && this.gkState === 'ready');
        if (first === t && gkReady && !this.shotInFlight && t.sTimer <= 0 && Math.abs(this.angleTo(t, goal)) < 0.25) {
          t.sState = 'shoot';
          t.sTimer = 0.21;
          t.athlete.setClip('Shoot', 1.08, true);
          return;
        }
        // waiting for the keeper: keep the ball moving round the spot, then face the goal
        if (t.sTimer <= 0 && (first !== t || !gkReady || this.shotInFlight)) {
          t.sTimer = 1.2 + Math.random() * 0.8;
          t.sWaypoint = (t.sWaypoint + 1) % 4;
        }
        const wiggle = this.tmpV.set(t.sTarget.x + [0, -1.4, 0, 1.0][t.sWaypoint], 0, t.sTarget.z + [1.2, 0, -1.2, 0][t.sWaypoint]);
        const ready = first === t && gkReady && !this.shotInFlight;
        if (ready) {
          wiggle.copy(t.sTarget);
          t.sTimer = Math.min(t.sTimer, 0.35);
        }
        const d = this.moveToward(t, wiggle, 1.8, dt, 6);
        if (d > 0.1) {
          t.touch += 1.8 * dt;
          this.locomotion(t, 1.8, true);
        } else {
          this.faceToward(t, goal, dt, 7);
          this.locomotion(t, 0);
        }
        return;
      }
      case 'shoot': {
        if (t.sTimer <= 0 && t.sBall && t.sBall.holderId === t.profile.id) {
          this.strike(t, t.sBall);
          t.sTimer = 0.75;
          t.sBall = null;
        } else if (t.sTimer <= 0 && !t.athlete.isOneShotActive) {
          t.sState = 'return';
          t.sWaypoint = 0;
        }
        return;
      }
      case 'return': {
        const side = t.pos.z >= 0 ? 1 : -1;
        const target = t.sWaypoint === 0 ? this.tmpV.set(31, 0, 13 * side) : this.tmpV.set(BAG.x + 1.5, 0, BAG.z + 1);
        const d = this.moveToward(t, target, 4.3, dt);
        this.locomotion(t, 4.3);
        if (d < 1.0) {
          if (t.sWaypoint === 0) t.sWaypoint = 1;
          else {
            t.sState = 'toBall';
            t.sTimer = 0;
          }
        }
        return;
      }
    }
  }

  private angleTo(t: Trainee, p: THREE.Vector3): number {
    let diff = Math.atan2(p.x - t.pos.x, p.z - t.pos.z) - t.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  private strike(s: Trainee, ball: TrainingBall): void {
    const power = s.profile.attributes.shotPower ?? 75;
    const finishing = s.profile.attributes.finishing ?? 75;
    ball.holderId = null;
    ball.inHands = false;
    const miss = Math.random() < 0.12 - (finishing - 75) * 0.003; // now and then wide or over
    const side = Math.random() < 0.5 ? -1 : 1;
    const z = miss ? side * (GOAL_WIDTH / 2 + 0.4 + Math.random() * 1.6) : side * (0.6 + Math.random() * 2.8);
    const y = 0.25 + Math.random() * (GOAL_HEIGHT - 0.6);
    this.shotTarget.set(HALF_L + 0.4, y, z);
    const spd = 19 + (power / 100) * 7;
    const dir = this.tmpV.set(this.shotTarget.x - ball.pos.x, 0, this.shotTarget.z - ball.pos.z);
    const flatDist = dir.length();
    dir.normalize();
    const tFlight = flatDist / spd;
    const vy = (y - BALL_R + 0.5 * GRAVITY * tFlight * tFlight) / tFlight;
    ball.vel.set(dir.x * spd, vy, dir.z * spd);
    // corners beat the keeper more often; good finishers more still
    const cornerness = Math.min(1, Math.abs(z) / (GOAL_WIDTH / 2));
    this.shotSaved = !miss && Math.random() > 0.35 + cornerness * 0.3 + (finishing - 75) * 0.006;
    this.shotInFlight = ball;
    if (this.keeper && this.keeper.state === 'drill') {
      this.gkBall = ball;
      this.gkState = 'dive';
      this.gkTimer = 0;
      this.gkReacted = false;
    }
  }

  // ---- keeper ----
  private stepKeeper(dt: number): void {
    const gk = this.keeper;
    const shot = this.shotInFlight;
    if (!gk || gk.state !== 'drill') {
      // no keeper on the line: a finished shot ends up back with the shooters
      if (shot && (shot.inNet || shot.pos.x > HALF_L + 1 || shot.vel.lengthSq() < 0.5)) {
        this.shotInFlight = null;
        if (!gk) this.respawnShootBall(shot);
      }
      return;
    }
    this.gkTimer += dt;
    const ball = this.gkBall;
    switch (this.gkState) {
      case 'ready': {
        // a ball left in the net or by the goal (it arrived while he was busy with another): he collects it before the
        // next shot, otherwise the shooters would run out of balls
        if (!this.shotInFlight && !this.trainees.some((x) => x.drill === 'shoot' && x.sState === 'shoot')) {
          const stray = this.balls.find(
            (b) => b.kind === 'shoot' && !b.holderId && (b.inNet || (b.pos.x > KEEPER_ZONE_X && b.vel.lengthSq() < 1))
          );
          if (stray) {
            stray.reservedBy = null;
            this.gkBall = stray;
            this.gkState = 'fetch';
            this.gkTimer = 0;
            return;
          }
        }
        // follow the ball of the shooter who is up next, a third of the way across
        const s = this.trainees.find((x) => x.drill === 'shoot' && x.state === 'drill' && x.sBall && (x.sState === 'hold' || x.sState === 'dribble'));
        const z = s?.sBall ? THREE.MathUtils.clamp(s.sBall.pos.z * 0.3, -1.6, 1.6) : 0;
        const d = this.moveToward(gk, this.tmpV.set(GK_LINE_X, 0, z), 2.2, dt);
        this.turnToward(gk, -Math.PI / 2, dt, 6);
        if (!gk.athlete.isOneShotActive) gk.athlete.setClip(d > 0.08 ? 'KeeperShuffle' : 'KeeperReady', 1, false);
        return;
      }
      case 'dive': {
        if (!ball) { this.gkState = 'return'; return; }
        if (!this.gkReacted && this.gkTimer > 0.17) {
          this.gkReacted = true;
          const dz = this.shotTarget.z - gk.pos.z;
          const isLeft = dz > 0; // keeper faces -x
          const high = this.shotTarget.y > 0.95;
          const clip: AnimClipName =
            Math.abs(dz) < 0.7
              ? this.shotTarget.y > 1.6 ? 'KeeperJumpHigh' : this.shotTarget.y > 0.72 ? 'KeeperCatchChest' : 'KeeperSaveLowCenter'
              : high ? (isLeft ? 'DiveLeft' : 'DiveRight') : isLeft ? 'KeeperDiveLowLeft' : 'KeeperDiveLowRight';
          gk.athlete.setClip(clip, 1.08, true);
          const reach = this.shotSaved ? dz : dz * 0.55;
          this.diveVz = Math.abs(dz) < 0.7 ? 0 : reach * 2.6;
        }
        gk.pos.z = THREE.MathUtils.clamp(gk.pos.z + this.diveVz * dt, -GOAL_WIDTH / 2, GOAL_WIDTH / 2);
        this.diveVz *= Math.max(0, 1 - dt * 2.2);
        if (this.shotSaved && ball.pos.x > HALF_L - 1.1 && !ball.inNet && !ball.holderId) {
          this.shotInFlight = null;
          const dz = Math.abs(this.shotTarget.z - gk.pos.z);
          if (dz < 1.4 && this.shotTarget.y < 2.0 && Math.random() < 0.75) {
            // held: the ball is his
            ball.holderId = gk.profile.id;
            ball.inHands = true;
            this.gkState = 'hold';
            this.gkTimer = 0;
            this.speakShort(gk, this.lang === 'tr' ? ['Benim!', 'Yakaladım!', 'Tamam!'] : ['Mine!', 'Got it!', 'Keeper!']);
          } else {
            // parried: it drops in front of him, he goes after it
            ball.vel.set(-2.5 - Math.random() * 2.5, 1.6 + Math.random(), (Math.random() - 0.5) * 5);
            this.gkState = 'getup';
            this.gkTimer = 0;
          }
          return;
        }
        if (ball.inNet || this.gkTimer > 2.0) {
          this.shotInFlight = null;
          this.gkState = 'getup';
          this.gkTimer = 0;
          const shooter = this.trainees.find((x) => x.drill === 'shoot' && x.sState === 'shoot');
          if (ball.inNet) this.speakShort(shooter ?? null, this.lang === 'tr' ? ['Gooool!', 'İşte bu!', 'Köşeye!'] : ['Goal!', 'Top bin!', 'Yes!']);
        }
        return;
      }
      case 'hold': {
        if (!gk.athlete.isOneShotActive && this.gkTimer > 0.8) this.startCarry();
        else if (!gk.athlete.isOneShotActive) gk.athlete.setClip('KeeperReady', 1, false);
        return;
      }
      case 'getup': {
        if (!ball) { this.gkState = 'return'; return; }
        // up off the ground, then after the ball once it has slowed down
        if (!gk.athlete.isOneShotActive && this.gkTimer > 0.5 && (ball.inNet || ball.vel.lengthSq() < 9)) {
          this.gkState = 'fetch';
          this.gkTimer = 0;
        } else if (!gk.athlete.isOneShotActive) gk.athlete.setClip('KeeperReady', 1, false);
        return;
      }
      case 'fetch': {
        if (!ball) { this.gkState = 'return'; return; }
        if (ball.holderId && ball.holderId !== gk.profile.id) { this.gkBall = null; this.gkState = 'return'; return; }
        const target = this.tmpV.set(Math.min(ball.pos.x, HALF_L + GOAL_DEPTH - 0.45), 0, ball.pos.z);
        // a wide ball beside the goal is reached round the post, not through the side netting
        if (target.x > HALF_L && Math.abs(target.z) > GOAL_WIDTH / 2 && gk.pos.x < HALF_L && Math.abs(gk.pos.z) < Math.abs(target.z) - 0.4) {
          target.set(HALF_L - 0.4, 0, target.z);
        }
        // stand just short of the ball, on the side he comes from
        const dx = target.x - gk.pos.x, dz = target.z - gk.pos.z;
        const dist = Math.hypot(dx, dz);
        const speed = dist > 3 ? 4.2 : 1.8;
        if (dist > 0.5) {
          target.x -= (dx / dist) * 0.45;
          target.z -= (dz / dist) * 0.45;
          this.moveToward(gk, target, speed, dt);
          this.locomotion(gk, speed);
        } else if (ball.vel.lengthSq() < 1) {
          this.faceToward(gk, ball.pos, dt, 10);
          gk.athlete.setClip('KeeperSaveLowCenter', 1.3, true);
          this.gkState = 'pickup';
          this.gkTimer = 0;
        }
        return;
      }
      case 'pickup': {
        if (!ball) { this.gkState = 'return'; return; }
        if (this.gkTimer > 0.4 && !ball.holderId) {
          ball.holderId = gk.profile.id;
          ball.inHands = true;
          ball.inNet = false;
        }
        if (this.gkTimer > 0.75) this.startCarry();
        return;
      }
      case 'carry': {
        // walk out with the ball to the edge of the six-yard box, turn to the shooters
        const out = this.tmpV.set(HALF_L - 5.5, 0, THREE.MathUtils.clamp(gk.pos.z, -5, 5));
        const d = this.moveToward(gk, out, 2.6, dt, 7);
        if (d > 0.15) gk.athlete.setClip('Jog', 0.8, false);
        else {
          gk.athlete.setClip('Idle', 1, false);
          this.faceToward(gk, BAG, dt, 7);
          if (Math.abs(this.angleTo(gk, BAG)) < 0.15) {
            gk.athlete.setCarryPose?.(false);
            gk.athlete.setClip('KeeperPunt', 1.06, true);
            this.gkState = 'punt';
            this.gkTimer = 0;
          }
        }
        return;
      }
      case 'punt': {
        if (ball && ball.holderId === gk.profile.id && this.gkTimer > 0.47) {
          ball.holderId = null;
          ball.inHands = false;
          // a lofted punt back to the shooters' bag: pace chosen so that after the bounces and the roll it stops there
          const target = this.tmpV.set(BAG.x + (Math.random() - 0.5) * 4, BALL_R, BAG.z + (Math.random() - 0.5) * 4);
          ball.pos.y = Math.max(ball.pos.y, 0.5);
          const dx = target.x - ball.pos.x, dz = target.z - ball.pos.z;
          const D = Math.hypot(dx, dz);
          const vy = 9.5;
          let lo = 0, hi = 40;
          for (let i = 0; i < 18; i++) {
            const mid = (lo + hi) / 2;
            if (restDistance(mid, vy, ball.pos.y) > D) hi = mid; else lo = mid;
          }
          const vh = (lo + hi) / 2;
          ball.vel.set((dx / D) * vh, vy, (dz / D) * vh);
          this.gkBall = null;
        }
        if (this.gkTimer > 0.95 && !gk.athlete.isOneShotActive) {
          this.gkState = 'return';
          this.gkTimer = 0;
        }
        return;
      }
      case 'return': {
        const d = this.moveToward(gk, gk.home, 3.0, dt);
        this.locomotion(gk, d > 0.1 ? 3.0 : 0);
        if (d < 0.1) {
          this.gkState = 'ready';
          this.gkTimer = 0;
        }
        return;
      }
    }
  }
  private diveVz = 0;

  private startCarry(): void {
    this.keeper?.athlete.setCarryPose?.(true);
    this.gkState = 'carry';
    this.gkTimer = 0;
  }

  /** without a keeper the shot ball reappears by the bag after a moment */
  private respawnShootBall(b: TrainingBall): void {
    b.inNet = false;
    b.vel.set(0, 0, 0);
    b.pos.set(BAG.x - 1 + Math.random() * 2, BALL_R, BAG.z - 1.5 + Math.random());
    b.lastPos.copy(b.pos);
  }

  // ---- pass and follow ----
  private queueSlot(pd: PassDrill, side: 'A' | 'B', k: number): THREE.Vector3 {
    const cone = side === 'A' ? pd.coneA : pd.coneB;
    const dir = side === 'A' ? -1 : 1; // the queue stands behind its cone
    return new THREE.Vector3(cone.x + dir * (0.6 + k * 1.3), 0, cone.z);
  }

  private stepPassing(pd: PassDrill, dt: number): void {
    const ball = pd.ball;
    // called-away players leave the queues; players back from a chat join the shorter queue
    pd.qA = pd.qA.filter((t) => t.state === 'drill');
    pd.qB = pd.qB.filter((t) => t.state === 'drill');
    for (const t of this.trainees) {
      if (t.drill !== 'pass' || t.state !== 'drill') continue;
      if (!pd.qA.includes(t) && !pd.qB.includes(t) && !t.passRunTo) t.passRunTo = pd.qA.length <= pd.qB.length ? 'A' : 'B';
    }

    // runners (after their pass) jog round to the back of the other queue
    for (const t of this.trainees) {
      if (t.drill !== 'pass' || t.state !== 'drill' || !t.passRunTo || t === pd.passer) continue;
      const q = t.passRunTo === 'A' ? pd.qA : pd.qB;
      const slot = this.queueSlot(pd, t.passRunTo, q.length);
      // run outside the passing lane
      const lane = this.tmpV.set(slot.x, 0, pd.coneA.z + 2.2);
      const target = Math.abs(t.pos.x - slot.x) > 2.5 ? lane : slot;
      const d = this.moveToward(t, target, 4.4, dt);
      this.locomotion(t, 4.4);
      if (target === slot && d < 0.3) {
        q.push(t);
        t.passRunTo = null;
      }
    }

    // queues: step up to the slots, face the other cone
    const holder = this.trainees.find((t) => t.profile.id === ball.holderId) ?? null;
    for (const [side, q] of [['A', pd.qA], ['B', pd.qB]] as const) {
      const other = side === 'A' ? pd.coneB : pd.coneA;
      q.forEach((t, k) => {
        if (t === pd.passer) return;
        const slot = this.queueSlot(pd, side, k);
        // the front player of the receiving queue moves onto the ball's line to take it
        if (k === 0 && !ball.holderId && ball.vel.lengthSq() > 0.5 && this.isComingTo(ball, t)) slot.z = ball.pos.z;
        // waiting players stay on their toes: a small side-to-side shuffle in a ready stance
        const waiting = t !== holder && !(k === 0 && !ball.holderId);
        if (waiting) slot.z += Math.sin(this.clock * 2.2 + t.touch * 3) * 0.45;
        const d = this.moveToward(t, slot, t === holder ? 2.0 : 2.4, dt, waiting ? 2 : 10);
        if (waiting && d < 0.6) {
          this.faceToward(t, other, dt, 6);
          if (!t.athlete.isOneShotActive) t.athlete.setClip('Jockey', 1.0, false);
          return;
        }
        if (d < 0.08) this.faceToward(t, other, dt, 6);
        if (t === holder) t.touch += d > 0.08 ? 2.0 * dt : 0;
        this.locomotion(t, d > 0.08 ? 2.2 : 0, t === holder);
      });
    }

    if (holder) {
      const side = pd.qA[0] === holder ? 'A' : pd.qB[0] === holder ? 'B' : null;
      if (!side) {
        // holder is not at the front of a queue (rejoined with it): play it to a front player
        if (pd.kickAt < 0) holder.touch += dt;
      }
      const mates = side === 'A' ? pd.qB : side === 'B' ? pd.qA : pd.qA.length ? pd.qA : pd.qB;
      const mate = mates[0];
      if (!mate) return;
      const atSlot = side ? holder.pos.distanceTo(this.queueSlot(pd, side, 0)) < 0.2 : true;
      if (atSlot) pd.timer -= dt;
      if (pd.timer <= 0 && pd.kickAt < 0 && Math.abs(this.angleTo(holder, mate.pos)) < 0.3) {
        holder.athlete.setClip('Pass', 1.1, true);
        pd.passer = holder;
        pd.kickAt = 0.3;
      }
      if (pd.kickAt >= 0) {
        this.faceToward(holder, mate.pos, dt, 8);
        pd.kickAt -= dt;
        if (pd.kickAt < 0) {
          const dir = this.tmpV2.set(mate.pos.x - ball.pos.x, 0, mate.pos.z - ball.pos.z);
          const dist = dir.length();
          dir.normalize();
          const spd = Math.sqrt(2 * ROLL_DECEL * (dist + 1.0)) + Math.random() * 0.5;
          ball.holderId = null;
          ball.vel.set(dir.x * spd, 0, dir.z * spd);
          // pass and follow: he runs after his pass to the back of the other queue
          if (side) {
            const q = side === 'A' ? pd.qA : pd.qB;
            q.splice(q.indexOf(holder), 1);
            holder.passRunTo = side === 'A' ? 'B' : 'A';
          }
          pd.passer = null;
          pd.timer = 0.35 + Math.random() * 0.5;
        }
      }
      return;
    }
    // loose ball: the front player it reaches controls it; a dead ball is collected by the nearest front player
    const fronts = [pd.qA[0], pd.qB[0]].filter((t): t is Trainee => !!t);
    for (const t of fronts) {
      if (Math.hypot(ball.pos.x - t.pos.x, ball.pos.z - t.pos.z) < 0.7 && ball.pos.y < 0.6) {
        ball.holderId = t.profile.id;
        ball.vel.set(0, 0, 0);
        return;
      }
    }
    if (ball.vel.lengthSq() < 0.02 && fronts.length) {
      const near = fronts.sort((x, y) => x.pos.distanceTo(ball.pos) - y.pos.distanceTo(ball.pos))[0];
      this.moveToward(near, ball.pos, 3.0, dt);
      this.locomotion(near, 3.0);
    }
  }

  private isComingTo(ball: TrainingBall, t: Trainee): boolean {
    return (t.pos.x - ball.pos.x) * ball.vel.x + (t.pos.z - ball.pos.z) * ball.vel.z > 0;
  }

  // ---- dribbling slalom ----
  private slalomAt(s: number): { pos: THREE.Vector3; yaw: number; weave: boolean } {
    const L = SLALOM.length;
    const u = ((s % L) + L) % L;
    let i = 0;
    while (i < SLALOM.pts.length - 1 && SLALOM.cum[i + 1] < u) i++;
    const a = SLALOM.pts[i];
    const b = SLALOM.pts[(i + 1) % SLALOM.pts.length];
    const seg = Math.max(1e-6, SLALOM.cum[i + 1] - SLALOM.cum[i]);
    const f = (u - SLALOM.cum[i]) / seg;
    return {
      pos: new THREE.Vector3(a.x + (b.x - a.x) * f, 0, a.z + (b.z - a.z) * f),
      yaw: Math.atan2(b.x - a.x, b.z - a.z),
      weave: SLALOM.weave[i],
    };
  }

  private stepSlalom(t: Trainee, dt: number): void {
    const ball = t.ownBall;
    const at = this.slalomAt(t.loopS);
    if (t.rejoining || (ball && ball.holderId !== t.profile.id)) {
      // back from a chat: run to his ball / his place on the loop first
      const target = ball && !ball.holderId ? ball.pos : at.pos;
      const d = this.moveToward(t, target, 4.4, dt);
      this.locomotion(t, 4.4);
      if (d < 0.45) {
        t.rejoining = false;
        if (ball) {
          ball.holderId = t.profile.id;
          ball.vel.set(0, 0, 0);
        }
      }
      return;
    }
    const speed = at.weave ? 2.9 : 4.5;
    t.loopS += speed * dt;
    t.touch += speed * dt * (at.weave ? 1.6 : 1);
    const next = this.slalomAt(t.loopS);
    t.pos.copy(next.pos);
    this.turnToward(t, next.yaw, dt, at.weave ? 9 : 7);
    this.locomotion(t, speed, true);
  }

  // ---- ball physics (simple: gravity, grass, rolling; the goal net catches shots) ----
  private stepBall(b: TrainingBall, dt: number): void {
    const sub = 3;
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      b.vel.y -= GRAVITY * h;
      b.pos.addScaledVector(b.vel, h);
      if (b.pos.y <= BALL_R) {
        b.pos.y = BALL_R;
        if (b.vel.y < -0.6) {
          // a bounce: grass takes some of the pace too
          b.vel.y = -b.vel.y * BOUNCE;
          b.vel.x *= BOUNCE_GRIP;
          b.vel.z *= BOUNCE_GRIP;
        } else b.vel.y = 0;
        const hs = Math.hypot(b.vel.x, b.vel.z);
        if (hs > 0.01) {
          const k = Math.max(0, hs - ROLL_DECEL * h) / hs;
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
      else if (b.pos.x > HALF_L + 1.2) {
        // wide: it stops on the grass just behind the goal line, beside the goal
        b.vel.x = -Math.abs(b.vel.x) * 0.15;
        b.vel.z *= 0.3;
        b.pos.x = HALF_L + 1.2;
      }
    }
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
        t.athlete.setTalkGestures?.(true);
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
    } else if (t.state === 'visiting') {
      this.stepVisitor(t, dt);
    } else if (t.state === 'meeting') {
      const v = this.visit;
      if (!v || v.to !== t) {
        t.state = 'leaving';
        return;
      }
      this.faceToward(t, v.from.pos, dt, 5);
      if (!t.athlete.isOneShotActive) t.athlete.setClip('Idle', 0.9, false);
    } else if (t.state === 'leaving') {
      const back = this.drillSpot(t);
      const d = this.moveToward(t, back, 4.8, dt);
      this.locomotion(t, d > 0.05 ? 4.8 : 0);
      if (d < 0.8) {
        t.state = 'drill';
        t.athlete.setFaceExpression?.(0, 0);
        if (t.drill === 'slalom') t.rejoining = true;
        if (t.drill === 'shoot') { t.sState = 'toBall'; t.sTimer = 0; }
        if (t.drill === 'keeper') {
          this.gkState = this.gkBall && this.gkBall.holderId !== t.profile.id ? 'fetch' : 'return';
          this.gkTimer = 0;
        }
        this.callbacks.onRosterChanged();
      }
    }
  }

  /** where a player goes back to after a chat */
  private drillSpot(t: Trainee): THREE.Vector3 {
    if (t.drill === 'keeper') return t.home;
    if (t.drill === 'shoot') return BAG;
    if (t.drill === 'slalom') return t.ownBall && !t.ownBall.holderId ? t.ownBall.pos : this.slalomAt(t.loopS).pos;
    return this.passDrill ? (this.passDrill.qA.length <= this.passDrill.qB.length ? this.passDrill.coneA : this.passDrill.coneB) : BAG;
  }

  /** Calls the player over (button in the panel or by voice). */
  public callPlayer(id: string, question: string | null = null): void {
    const t = this.trainees.find((x) => x.profile.id === id);
    if (!t) return;
    if (this.talker && this.talker !== t) this.dismiss(false);
    // called away from a visit: the visit ends, the other one goes back to his drill
    if (this.visit && (this.visit.from === t || this.visit.to === t)) this.endVisit();
    this.talker = t;
    this.leaveAt = -1;
    this.pendingVisit = null;
    this.goToHint = null;
    this.resetAsk();
    this.ai = new OpenDomainAiEngine(); // fresh conversation memory per player
    this.pendingQuestion = question;
    if (t.state === 'talking') {
      if (question) void this.askTalker(question);
      return;
    }
    t.state = 'coming';
    this.pullOut(t);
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
    t.athlete.setTalkGestures?.(false);
    t.state = 'leaving';
    this.talker = null;
    this.leaveAt = -1;
    this.pendingVisit = null;
    this.goToHint = null;
    this.resetAsk();
    this.pendingQuestion = null;
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(this.hintText());
  }

  /** whatever he is doing, he leaves the ball where it is (called over, or visited by a teammate) */
  private pullOut(t: Trainee): void {
    this.releaseBalls(t);
    t.passRunTo = null;
    if (this.passDrill?.passer === t) {
      this.passDrill.passer = null;
      this.passDrill.kickAt = -1;
    }
  }

  // ---- sent to a teammate ----

  /** The talker walks over to a teammate to pass on the coach's words. */
  private startVisit(t: Trainee, target: Trainee, message: string | null): void {
    t.athlete.setTalkGestures?.(false);
    this.talker = null;
    this.leaveAt = -1;
    this.pendingVisit = null;
    this.goToHint = null;
    this.pendingQuestion = null;
    this.resetAsk();
    if (this.visit) this.endVisit();
    if (target.state !== 'drill' && target.state !== 'leaving') {
      // the teammate is busy (with the coach): back to work instead
      t.state = 'leaving';
      this.callbacks.onRosterChanged();
      this.callbacks.onStatus(this.hintText());
      return;
    }
    t.state = 'visiting';
    this.visit = { from: t, to: target, message, phase: 'walk', startedAt: this.clock, talkAt: -1, said: false, replyAsked: false, repliedAt: -1 };
    this.callbacks.onRosterChanged();
    this.callbacks.onStatus(
      this.lang === 'tr'
        ? `${t.profile.fullName}, ${target.profile.fullName} ile konuşmaya gidiyor…`
        : `${t.profile.fullName} is going over to talk to ${target.profile.fullName}…`
    );
  }

  private stepVisitor(t: Trainee, dt: number): void {
    const v = this.visit;
    if (!v || v.from !== t) {
      t.state = 'leaving';
      return;
    }
    const to = v.to;
    if (v.phase === 'walk') {
      // stand 1.15 m in front of him, on the side he comes from
      const dx = t.pos.x - to.pos.x, dz = t.pos.z - to.pos.z;
      const dl = Math.hypot(dx, dz) || 1;
      const spot = this.tmpV3.set(to.pos.x + (dx / dl) * 1.15, 0, to.pos.z + (dz / dl) * 1.15);
      const d = this.moveToward(t, spot, dl > 5 ? 4.2 : 1.5, dt);
      this.locomotion(t, d > 0.08 ? (dl > 5 ? 4.2 : 1.5) : 0);
      // close by: the teammate stops what he is doing and waits for him
      if (to.state === 'drill' && dl < 7) {
        this.pullOut(to);
        to.state = 'meeting';
        this.callbacks.onRosterChanged();
      }
      if (d < 0.1 && to.state === 'meeting') {
        v.phase = 'talk';
        v.talkAt = this.clock;
      }
      if (this.clock - v.startedAt > 40) this.endVisit(); // could not reach him
    } else {
      this.faceToward(t, to.pos, dt, 5);
      if (!t.athlete.isOneShotActive) t.athlete.setClip('Idle', 0.9, false);
    }
  }

  /** The two talk: the message, the teammate's answer, then both go back to their drills. */
  private stepVisitTalk(): void {
    const v = this.visit;
    if (!v || v.phase !== 'talk') return;
    const busy = this.voice.speakingTts || v.from.athlete.isSpeaking || v.to.athlete.isSpeaking;
    const tr = this.lang === 'tr';
    if (!v.said) {
      if (this.clock - v.talkAt < 0.5) return;
      v.said = true;
      v.from.athlete.setTalkGestures?.(true);
      const first = v.to.profile.firstName || v.to.profile.lastName;
      this.say(
        v.from,
        v.message || (tr ? `${first}, hoca seninle konuşmamı istedi. Nasıl gidiyor?` : `Hey ${first}, the coach sent me over. How's it going?`),
        0.45
      );
    } else if (!v.replyAsked && !busy && this.clock - v.talkAt > 1.5) {
      v.replyAsked = true;
      void this.teammateReply(v);
    } else if (v.repliedAt > 0 && !busy && this.clock - v.repliedAt > 1.5) {
      this.endVisit();
    }
    if (v === this.visit && this.clock - v.talkAt > 35) this.endVisit();
  }

  private async teammateReply(v: Visit): Promise<void> {
    const tr = this.lang === 'tr';
    const p = v.to.profile;
    const heard = v.message || (tr ? 'Hoca seninle konuşmamı istedi.' : 'The coach sent me over to talk to you.');
    const system =
      `You are ${p.fullName}, a ${p.age}-year-old ${p.nationality} footballer (${p.primaryPosition}, personality: ${p.personality}), ` +
      `at training with ${this.teamName}. Your teammate ${v.from.profile.fullName} has just come over from the coach and says what is in ` +
      `the user message. Answer him in character, in ${tr ? 'Turkish (Türkçe)' : 'English'}, 5 to 14 words, plain spoken words, no emojis, ` +
      `nothing but your words. ` +
      playerFactsPrompt(p);
    const out = await withTimeout(this.pairAi.askRaw(system, heard, this.getSettings(), false), 10000);
    if (this.visit !== v) return;
    let reply = out && !out.includes('{') ? cleanAndCapWords(out.replace(/^["“]|["”]$/g, ''), 16) : '';
    if (!reply) reply = this.pick(tr ? ['Tamam, anladım. Sağ ol!', 'Olur, hemen hallederim.', 'Tamamdır, hocaya selam söyle!'] : ['Got it, thanks mate!', "Okay, I'll sort it out.", 'Cheers, tell the coach no problem.']);
    v.from.athlete.setTalkGestures?.(false);
    v.to.athlete.setTalkGestures?.(true);
    this.say(v.to, reply, 0.5);
    v.repliedAt = this.clock;
  }

  private endVisit(): void {
    const v = this.visit;
    if (!v) return;
    this.visit = null;
    for (const t of [v.from, v.to]) {
      t.athlete.setTalkGestures?.(false);
      if (t.state === 'visiting' || t.state === 'meeting') t.state = 'leaving';
    }
    this.callbacks.onRosterChanged();
    if (!this.talker) this.callbacks.onStatus(this.hintText());
  }

  public get talkingPlayer(): PlayerProfile | null {
    return this.talker?.profile ?? null;
  }

  /** Voice or typed text. Returns true when the training session used it. */
  public handleSpeech(raw: string, alternatives: string[] = []): boolean {
    if (!this.active) return false;
    const norm = normalize(raw);
    if (norm.length < 2) return true;
    const talker = this.talker;
    const calling = CALL_WORD_RX.test(norm);
    const heard = [raw, ...alternatives];
    // "go and talk to Saka": a teammate's name in an instruction for the player at the camera is not a call
    if (talker && (talker.state === 'talking' || talker.state === 'coming') && !SUMMON_RX.test(norm) && GO_TO_RX.test(norm)) {
      const mt = matchName(heard, this.nameCandidates(talker), 0.8, this.lang);
      const target = mt ? this.trainees.find((t) => t.profile.id === mt.id) ?? null : KEEPER_RX.test(norm) && this.keeper !== talker ? this.keeper : null;
      if (target) {
        this.goToHint = target;
        // still on his way over: he hears it when he gets here
        if (talker.state === 'coming') this.pendingQuestion = raw;
        else void this.askTalker(raw);
        return true;
      }
    }
    // a name by sound; while someone is talking it has to be clearer (or come with "come here")
    const m = matchName(heard, this.nameCandidates(), talker ? (calling ? 0.84 : 0.88) : 0.8, this.lang);
    let named = m ? this.trainees.find((t) => t.profile.id === m.id) ?? null : null;
    if (!named && calling && KEEPER_RX.test(norm) && norm.split(' ').length <= 5) named = this.keeper;

    if (named && named !== talker) {
      const rest = (m ? withoutName(m) : norm).replace(CALL_WORDS_RX, ' ').replace(KEEPER_RX, ' ').replace(/\s+/g, ' ').trim();
      this.callPlayer(named.profile.id, rest.split(' ').filter((w) => w.length > 1).length >= 3 ? raw : null);
      return true;
    }
    if (!talker) {
      // no name heard clearly: for a call ("… come here", or just a word or two) the AI compares the words with the
      // squad list (other talk the open microphone picks up is left alone)
      const n = norm.split(' ').length;
      if ((calling && n <= 8) || n <= 3) void this.resolveNameWithAi(raw);
      else this.callbacks.onStatus(this.hintText());
      return true;
    }
    if (QUICK_DISMISS_RX.test(norm)) {
      this.dismiss(true);
      return true;
    }
    if (talker.state === 'coming') {
      this.pendingQuestion = raw;
      return true;
    }
    void this.askTalker(raw);
    return true;
  }

  nameCandidates(except: Trainee | null = null): NameCandidate[] {
    return this.trainees
      .filter((t) => t !== except)
      .map((t) => ({
        id: t.profile.id,
        names: [t.profile.lastName, t.profile.firstName, t.profile.fullName],
        shirtNumber: t.profile.appearance.shirtNumber,
        nationality: t.profile.nationality,
        lang: t.profile.voice?.lang,
        aliases: getAliases(t.profile.id),
      }));
  }

  /** Asks the AI which player a misheard name means, then calls him. */
  private async resolveNameWithAi(raw: string): Promise<void> {
    if (this.nameAsking) return;
    this.nameAsking = true;
    try {
      await this.resolveNameWithAiNow(raw);
    } finally {
      this.nameAsking = false;
    }
  }

  private async resolveNameWithAiNow(raw: string): Promise<void> {
    const tr = this.lang === 'tr';
    this.callbacks.onStatus(tr ? `“${raw}” … kim çağrıldı?` : `“${raw}” … who was called?`);
    const roster = this.trainees
      .map((t, i) => `${i + 1}: ${t.profile.fullName} (#${t.profile.appearance.shirtNumber}, ${t.profile.primaryPosition}, ${t.profile.nationality})`)
      .join('; ');
    const system =
      'A football coach talks to his players at training. Speech recognition wrote down his words, so player names ' +
      '(from many languages) may be spelled the way they sound, split into several words, or misheard. ' +
      `Players: ${roster}. ` +
      'If the coach calls or addresses one of these players (by name, nickname, shirt number, or as the goalkeeper), ' +
      'answer with that player\'s number from the list. Answer ONLY with JSON: {"player": <number>} or {"player": 0} when no player is meant.';
    const out = await withTimeout(this.nameAi.askRaw(system, raw, this.getSettings(), false), 15000);
    if (!this.active || this.talker) return;
    const n = Number(parseJsonObject(out)?.player);
    const t = Number.isInteger(n) && n >= 1 ? this.trainees[n - 1] : undefined;
    if (!t) {
      this.callbacks.onStatus(this.hintText());
      return;
    }
    this.callPlayer(t.profile.id, raw.split(/\s+/).length >= 5 ? raw : null);
  }

  /** drills this player may be sent to (the keeper stays in goal; the passing drill needs two players) */
  private allowedDrills(t: Trainee): DrillWord[] {
    if (t.drill === 'keeper') return [];
    const passers = this.trainees.filter((x) => x.drill === 'pass').length;
    if (t.drill === 'pass' && passers <= 2) return [];
    const out: DrillWord[] = ['finishing', 'dribbling'];
    if (this.passDrill) out.push('passing');
    return out;
  }

  /** Moves a player (who is with the coach) to another drill; he goes there when he leaves. */
  private assignDrill(t: Trainee, drill: Drill): void {
    if (t.drill === drill || t.drill === 'keeper' || drill === 'keeper') return;
    if (drill === 'pass' && !this.passDrill) return;
    if (t.drill === 'slalom') t.ownBall = null; // his ball stays on the slalom lane for the next dribbler
    t.passRunTo = null;
    t.sBall = null;
    t.drill = drill;
    if (drill === 'shoot') {
      t.sState = 'toBall';
      t.sTimer = 0;
      t.loopS = Math.random() * 6;
    } else if (drill === 'slalom') {
      let ball = this.balls.find((b) => b.kind === 'slalom' && !b.holderId && !this.trainees.some((x) => x.ownBall === b));
      let s: number;
      if (ball) {
        // join the loop where the spare ball lies
        let bi = 0, bd = Infinity;
        SLALOM.pts.forEach((p, i) => {
          const d = p.distanceToSquared(ball!.pos);
          if (d < bd) { bd = d; bi = i; }
        });
        s = SLALOM.cum[bi];
      } else {
        // a free stretch of the loop, away from the other dribblers
        const others = this.trainees.filter((x) => x.drill === 'slalom' && x !== t).map((x) => x.loopS % SLALOM.length);
        s = 0;
        let bestGap = -1;
        for (let k = 0; k < 24; k++) {
          const c = (k / 24) * SLALOM.length;
          const gap = Math.min(...others.map((o) => Math.min(Math.abs(o - c), SLALOM.length - Math.abs(o - c))), SLALOM.length);
          if (gap > bestGap) { bestGap = gap; s = c; }
        }
        ball = this.makeBall('slalom');
        ball.pos.copy(this.slalomAt(s).pos).setY(BALL_R);
        ball.lastPos.copy(ball.pos);
      }
      t.loopS = s;
      t.ownBall = ball;
    }
    this.callbacks.onRosterChanged();
  }

  private resetAsk(): void {
    this.askSeq++;
    this.aiBusy = false;
    this.queuedAsk = null;
  }

  /**
   * Sends the coach's words to the talking player's AI. While an answer is on its way a newer remark waits and is
   * answered next; a request can never hold the conversation for more than ~25 s.
   */
  private async askTalker(text: string): Promise<void> {
    const t = this.talker;
    if (!t) return;
    if (this.aiBusy && this.clock - this.aiBusySince < 30) {
      this.queuedAsk = text;
      return;
    }
    const seq = ++this.askSeq;
    this.aiBusy = true;
    this.aiBusySince = this.clock;
    try {
      await this.answerTalker(t, text, seq);
    } finally {
      if (seq === this.askSeq) {
        this.aiBusy = false;
        const q = this.queuedAsk;
        this.queuedAsk = null;
        if (q && this.talker === t) void this.askTalker(q);
      }
    }
  }

  private async answerTalker(t: Trainee, text: string, seq: number): Promise<void> {
    this.leaveAt = -1;
    const lang = this.lang;
    t.athlete.showSpeechBubble('…', 1.2);
    const p = t.profile;
    const others = this.trainees.filter((x) => x !== t);
    const mates = others.map((x, i) => `${i + 1}: ${x.profile.fullName} (${x.profile.primaryPosition}${x.drill === 'keeper' ? ', goalkeeper' : ''})`).join('; ');
    const hint = this.goToHint && others.includes(this.goToHint) ? this.goToHint : null;
    const drillText =
      t.drill === 'shoot' ? 'finishing practice against the keeper' : t.drill === 'pass' ? 'the pass-and-follow drill' : t.drill === 'keeper' ? 'goalkeeper shot-stopping' : 'the dribbling slalom through cones';
    const allowed = this.allowedDrills(t);
    const langName = lang === 'tr' ? 'Turkish (Türkçe)' : 'English';
    const system = [
      `You are ${p.fullName}, a ${p.age}-year-old ${p.nationality} footballer (${p.primaryPosition}, personality: ${p.personality}).`,
      `It is a training session at DERIN FIELD with ${this.teamName}. Your coach called you over from ${drillText} and talks to you face to face;`,
      `his words come from speech recognition, so expect small mistakes (names especially). Teammates at training, numbered: ${mates}.`,
      hint ? `He mentioned your teammate ${hint.profile.fullName} (number ${others.indexOf(hint) + 1}).` : '',
      `First decide whether his words are an instruction for you, then answer him in character.`,
      `Reply with ONLY one JSON object and nothing else: {"action": "none" | "go_back" | "drill" | "go_to", "drill": ${allowed.length ? allowed.map((d) => `"${d}"`).join(' | ') + ' | null' : 'null'}, "player": <teammate number> | null, "message": "..." | null, "reply": "..."}.`,
      `"go_to": he sends you over to a teammate (go and talk to him, tell or ask him something, help him, give him a message); ` +
        `"player" is that teammate's number and "message" what you say to him when you get there: start with his first name and pass on the coach's words, in ${langName}, 5 to 15 words.`,
      `"go_back": he sends you back to training, tells you to carry on or get back to work, or ends the chat.`,
      allowed.length
        ? `"drill": he tells you to do a particular exercise; pick the closest drill: "finishing" = shooting, finishing, working with or testing the goalkeeper; ` +
          `"dribbling" = dribbling, the cones, slalom, ball control, running with the ball` +
          (allowed.includes('passing') ? `; "passing" = passing, pass and move, one-twos.` : '.')
        : `You stay in your current drill: never use "drill" (if he asks, explain why you stay).`,
      `"none": anything else (a question, a remark, small talk): answer it directly, with real facts and wit.`,
      playerFactsPrompt(p),
      `"reply": what you say back, in ${langName}, 6 to 18 words, plain spoken words, no emojis; for an instruction, acknowledge it naturally.`,
      `If his words are unintelligible or clearly not meant for you, reply exactly {"action": "none", "drill": null, "reply": "[SKIP]"}.`,
    ].join(' ');
    const raw = await withTimeout(this.ai.askRaw(system, text, this.getSettings(), true), 25000);
    if (seq !== this.askSeq || this.talker !== t) return;
    // let him finish the line he is saying (greeting, previous answer) before the next one
    for (let i = 0; i < 40 && this.voice.speakingTts; i++) await new Promise((r) => window.setTimeout(r, 250));
    if (seq !== this.askSeq || this.talker !== t) return;
    const cmd = parseJsonObject(raw);
    let reply: string | null = null;
    let action = 'none';
    let drill: DrillWord | null = null;
    let goTo: Trainee | null = null;
    let message: string | null = null;
    if (cmd) {
      action = String(cmd.action ?? 'none');
      drill = typeof cmd.drill === 'string' && cmd.drill in DRILL_OF ? (cmd.drill as DrillWord) : null;
      const n = Number(cmd.player);
      if (action === 'go_to' && Number.isInteger(n) && n >= 1 && n <= others.length) goTo = others[n - 1];
      if (typeof cmd.message === 'string' && cmd.message.trim()) message = cleanAndCapWords(cmd.message, 18) || null;
      const r = typeof cmd.reply === 'string' ? cmd.reply : '';
      if (r.includes('[SKIP]')) return; // not meant for him (the "…" bubble fades by itself)
      reply = cleanAndCapWords(r, 20) || null;
    } else if (raw && !raw.includes('{') && !raw.includes('[SKIP]')) {
      reply = cleanAndCapWords(raw, 20) || null; // a model that answered in plain words
    } else if (!raw) {
      // no AI available: instructions still work
      const li = localIntent(normalize(text));
      action = li.action;
      drill = li.drill && allowed.includes(li.drill) ? li.drill : null;
      if (hint) {
        action = 'go_to';
        goTo = hint;
        reply = lang === 'tr' ? `Tamam hocam, hemen ${hint.profile.lastName} ile konuşuyorum.` : `Sure coach, I'll go and talk to ${hint.profile.lastName}.`;
      } else if (action === 'go_back') reply = this.pick(lang === 'tr' ? ['Tamam hocam, antrenmana dönüyorum!', 'Emredersiniz hocam!'] : ['Okay coach, back to work!', 'Sure thing, boss!']);
      else if (action === 'drill' && drill) {
        const what = lang === 'tr'
          ? { finishing: 'bitiricilik çalışmasına', passing: 'pas çalışmasına', dribbling: 'top sürme çalışmasına' }[drill]
          : { finishing: 'finishing with the keeper', passing: 'the passing drill', dribbling: 'the dribbling slalom' }[drill];
        reply = lang === 'tr' ? `Tamam hocam, hemen ${what} geçiyorum!` : `Got it, coach, I'm on ${what} now!`;
      }
    }
    if (!reply && !raw) {
      // no AI answered (offline, or the free tier allows one reply every ~45 s)
      reply = lang === 'tr' ? 'Hocam bir saniye, kafam karıştı. Birazdan tekrar sorar mısın?' : "Give me a second, coach. Ask me again in a moment?";
      this.say(t, reply, 0.2, lang);
      this.callbacks.onStatus(
        lang === 'tr'
          ? 'Yapay zekâ şu an yanıt vermiyor (ücretsiz sınır: ~45 sn’de bir yanıt). Ses ayarlarına bir API anahtarı (Gemini / Groq) eklersen sınır kalkar.'
          : 'The AI is not answering right now (free limit: about one reply per 45 s). Add an API key (Gemini / Groq) in the voice settings to lift it.'
      );
      return;
    }
    if (!reply) {
      reply = lang === 'tr' ? 'Kusura bakma hocam, tam anlayamadım. Bir daha söyler misin?' : "Sorry coach, I didn't catch that. Say it again?";
    } else {
      this.ai.remember(text, reply);
    }
    this.say(t, reply, 0.35, lang);
    // "go and talk to X" heard with X's name: he goes even if the AI only answered
    if (!goTo && hint && (action === 'none' || action === 'go_to')) {
      action = 'go_to';
      goTo = hint;
    }
    this.goToHint = null;
    this.applyIntent(t, action, drill, allowed, goTo, message);
  }

  /** an instruction in the coach's words: another drill, a teammate to go to, or back to training once the answer is said */
  private applyIntent(t: Trainee, action: string, drill: DrillWord | null, allowed: DrillWord[], goTo: Trainee | null = null, message: string | null = null): void {
    if (action === 'go_to' && goTo && goTo !== t) {
      this.pendingVisit = { target: goTo, message };
      this.leaveAt = this.clock + 1.2;
    } else if (action === 'drill' && drill && allowed.includes(drill)) {
      this.assignDrill(t, DRILL_OF[drill]);
      this.leaveAt = this.clock + 1.2;
    } else if (action === 'go_back') {
      this.leaveAt = this.clock + 1.2;
    }
  }

  private say(t: Trainee | null, text: string, smile: number, lang: VoiceLanguage = this.lang): void {
    if (!t) return;
    const words = text.split(/\s+/).length;
    const dur = Math.max(1.6, Math.min(9, words * 0.4 + 0.6));
    t.athlete.showSpeechBubble(text, dur);
    t.athlete.setFaceExpression?.(smile, 0.2);
    const ll = lang === 'tr' ? 'tr' : 'en';
    void this.voice.speakPlayerVoice(t.profile, text, lang, `#${t.profile.appearance.shirtNumber} ${t.profile.lastName}`, (spoken, rate) =>
      t.athlete.speak?.(spoken, ll, rate) ?? null
    );
    if (t === this.talker) this.callbacks.onStatus(`💬 ${t.profile.fullName}: “${text}”`);
    else if (!this.talker && this.visit && (t === this.visit.from || t === this.visit.to)) this.callbacks.onStatus(`🗣️ ${t.profile.fullName}: “${text}”`);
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
      ? 'Bir oyuncuyu adıyla çağır (ör. “Haaland, gel”) ya da listeden seç. Ona soru sor, görev ver (ör. “kaleciyle çalış”) ya da bir arkadaşına gönder (ör. “git Saka ile konuş”); bitince “dön” de.'
      : 'Call a player by name (e.g. “Haaland, come here”) or pick one below. Ask him anything, give him a task (e.g. “work with the goalkeeper”) or send him to a teammate (e.g. “go and talk to Saka”); say “go back” when done.';
  }

  /** the talker's face: friendly while listening, thoughtful while the AI answers, lively while he speaks */
  private updateFace(): void {
    const t = this.talker;
    if (!t || t.state !== 'talking') return;
    if (this.aiBusy) t.athlete.setFaceExpression?.(0.05, 0.45);
    else if (t.athlete.isSpeaking) t.athlete.setFaceExpression?.(0.35, 0.12);
    else t.athlete.setFaceExpression?.(0.3, 0.06);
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
      // close-up: head, shoulders and hands, the player looking into the lens
      const head = t.athlete.headBone.getWorldPosition(new THREE.Vector3());
      wantLook.set(t.pos.x, head.y - 0.12, t.pos.z);
      wantPos.set(TALK_SPOT.x, head.y + 0.02, TALK_SPOT.z - 1.85);
      fov = 34;
    } else if (t && t.state === 'coming') {
      // he walks toward us
      wantPos.set(TALK_SPOT.x - 0.6, 1.65, TALK_SPOT.z - 3.2);
      wantLook.set(t.pos.x, 1.3, t.pos.z);
      fov = 42;
    } else if (this.visit) {
      const v = this.visit;
      const a = v.from.pos, b = v.to.pos;
      if (v.phase === 'talk') {
        // the two side by side in the frame, from the stand side of the pitch
        const ax = b.x - a.x, az = b.z - a.z;
        const al = Math.hypot(ax, az) || 1;
        let px = -az / al, pz = ax / al;
        if (pz > 0) { px = -px; pz = -pz; }
        wantLook.set((a.x + b.x) / 2, 1.45, (a.z + b.z) / 2);
        wantPos.set(wantLook.x + px * 4.4, 1.8, wantLook.z + pz * 4.4);
        fov = 38;
      } else {
        // following him on his way over, the teammate in view
        wantLook.set(a.x + (b.x - a.x) * 0.25, 1.2, a.z + (b.z - a.z) * 0.25);
        wantPos.set(a.x - 4, 4.2, a.z - 10.5);
        fov = 42;
      }
    } else {
      // the camera visits the drills in turn (finishing, passing, slalom, the whole session), drifting slowly
      const shots: Array<[number, number, number, number, number, number]> = [
        [33, 8.5, -19, 43, 0.5, 1],
        [22, 7, -31, 24, 0.5, -15],
        [7, 7, -16, 10, 0.5, -3],
        [26, 15, -38, 27, 0, -3],
      ];
      const i = Math.floor(this.clock / 9) % shots.length;
      const [px, py, pz, lx, ly, lz] = shots[i];
      const drift = Math.sin(this.clock * 0.25) * 2.5;
      wantPos.set(px + drift, py, pz);
      wantLook.set(lx, ly, lz);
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
