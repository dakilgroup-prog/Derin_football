import * as THREE from 'three';
import {
  ControlMode,
  MatchFormat,
  MatchSettings,
  PlayerProfile,
  PositionGroup,
  TacticalCommand,
  TacticalIntentType,
  TeamConfig,
} from '../types/game';
import {
  GOAL_HEIGHT,
  GOAL_WIDTH,
  PITCH_LENGTH,
  PITCH_WIDTH,
  StadiumRenderer,
} from '../rendering/StadiumRenderer';
import { AnimClipName, AthleteModelManager, SpawnedAthlete } from '../rendering/AthleteModelManager';
import { BallPhysics } from './BallPhysics';
import { ReplaySystem } from './ReplaySystem';
import { computeDynamicWorldAnchor, FormationSlot, getFormationSlots } from './Formations';
import { FrameInputActions } from './InputController';
import { MatchSoundEngine } from '../audio/MatchSoundEngine';
import { SkillLearningEngine } from '../progression/SkillLearningEngine';

export interface ActiveCommandOverride {
  intent: TacticalIntentType;
  expiresAt: number;
  markOpponentNumber?: number;
}

export interface MatchPlayerEntity {
  profile: PlayerProfile;
  teamSide: 'home' | 'away';
  slot: FormationSlot;
  athlete: SpawnedAthlete;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  airborneY: number;
  airborneVelY: number;
  facingYaw: number;
  stamina: number; // 0..100
  actionCooldown: number;
  aiThinkTimer: number;
  targetPos: THREE.Vector3;
  activeOverride: ActiveCommandOverride | null;
  positionalOffset: { dx: number; dz: number };
  wanderTimer: number;
  wanderOffset: { x: number; z: number };
  gkPhase:
    | 'READY'
    | 'HOLDING_SAVE'
    | 'PUNTING'
    | 'THROWING'
    | 'GOALKICK_SETUP'
    | 'GOALKICK_BACKSTEP'
    | 'GOALKICK_STRIKE';
  /** Goal kick / throw: the team-mate the keeper plays a short ball to (null = long ball). */
  gkShortTargetId?: string | null;
  gkPhaseTimer: number;
  gkSavedClip: AnimClipName;
  gkKickImmunity: number;
  headerPreJumpTimer: number;
}

export interface MatchOfficialEntity {
  role: 'REF' | 'AR1' | 'AR2';
  athlete: SpawnedAthlete;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  facingYaw: number;
  signalTimer: number;
  signalClip: AnimClipName;
}

interface PendingOffsideSnapshot {
  attackingSide: 'home' | 'away';
  offsidePlayerIds: Set<string>;
  offsideLineX: number;
  expiresAt: number;
}

interface ActiveSetPieceScene {
  kind: 'KICKOFF' | 'FREE_KICK' | 'PENALTY' | 'OFFSIDE' | 'THROW_IN' | 'CORNER';
  awardedSide: 'home' | 'away';
  spot: THREE.Vector3;
  elapsed: number;
  setupDuration: number;
  totalDuration: number;
  whistleBlownForRestart: boolean;
  strikeAnimStarted?: boolean;
  kickoffPartnerId?: string;
  sprayApplied: boolean;
  cardShown: 'none' | 'yellow' | 'red';
  takerId: string;
  victimId?: string;
  culpritId?: string;
  wallPlayerIds: string[];
  /** Seconds the restart was held because the taker was still walking up. */
  waitExtension?: number;
  /** Throw-in: 0..1 progress of lifting the ball over the head (fallback without hand bones). */
  liftT?: number;
  /** Throw-in: the teammate the taker turned to when he reached the line. */
  throwTargetId?: string;
  /** Teammates of the booked player who walk up to the referee and protest the card. */
  protesterIds?: string[];
  wallCenterPos?: THREE.Vector3;
  wallNormalYaw?: number;
  playerTargets: Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>;
  refTarget: { pos: THREE.Vector3; yaw: number; clip: AnimClipName };
  arRole: 'AR1' | 'AR2';
  arTarget: { pos: THREE.Vector3; yaw: number; clip: AnimClipName };
}

export interface MatchTelemetryCallbacks {
  onScoreOrClockUpdate: (
    homeScore: number,
    awayScore: number,
    matchMinute: number,
    possessionHomePct: number
  ) => void;
  onGoalBanner: (scorer: PlayerProfile, team: TeamConfig) => void;
  onMatchEnded: () => void;
}

/** No-input time after which the AI plays the human-controlled player (hybrid mode). */
const HUMAN_AUTOPILOT_S = 0.6;
/** How long the booked player (and teammates who join him) protest a card. */
const PROTEST_SECONDS = 3.0;
/**
 * Throw-in clip timing (s into 'ThrowIn', measured on the rig): at HOLD the ball is up over the head with the palms
 * ~0.4 m apart, the pose the taker holds until the whistle; at RELEASE the arms swing forward and start to open.
 */
const THROW_HOLD_T = 0.28;
const THROW_RELEASE_T = 0.46;
const THROW_CLIP_SPEED = 1.05;

/** Keeper save clips, and the get-ups that follow the ones ending on the grass (AthleteModelManager KEEPER_RECOVERY). */
const GK_SAVE_CLIPS: ReadonlySet<AnimClipName> = new Set<AnimClipName>([
  'DiveLeft',
  'DiveRight',
  'KeeperDiveLowLeft',
  'KeeperDiveLowRight',
  'KeeperSaveLowCenter',
  'KeeperCatchChest',
  'KeeperJumpHigh',
]);
const GK_GETUP_CLIPS: ReadonlySet<AnimClipName> = new Set<AnimClipName>([
  'KeeperGetUpLeft',
  'KeeperGetUpRight',
  'KeeperGetUpLowLeft',
  'KeeperGetUpLowRight',
  'KeeperGetUpCenter',
]);
/**
 * Save clip timing, measured on the rig (clip time scale 1): `peak` = seconds until the gloves are furthest out,
 * `reach` = how far they are then to the side of his feet (m). The dive is started so the peak meets the ball.
 */
const GK_SAVE_REACH: Partial<Record<AnimClipName, { peak: number; reach: number }>> = {
  DiveLeft: { peak: 0.47, reach: 2.2 },
  DiveRight: { peak: 0.47, reach: 2.2 },
  KeeperDiveLowLeft: { peak: 0.4, reach: 2.28 },
  KeeperDiveLowRight: { peak: 0.4, reach: 2.28 },
  KeeperSaveLowCenter: { peak: 0.29, reach: 0 },
  KeeperCatchChest: { peak: 0.32, reach: 0 },
  KeeperJumpHigh: { peak: 0.46, reach: 0 },
};
const GK_SAVE_CLIP_SPEED = 1.06;
/** Velocity damping (1/s) while a save clip runs: the dive push fades out as he flies and lands. */
const GK_DIVE_DAMPING = 2.6;

export class MatchEngine {
  public entities: MatchPlayerEntity[] = [];
  public officials: MatchOfficialEntity[] = [];
  public ball: BallPhysics;
  public controlledPlayerId: string | null = null;
  public voiceHighlightedPlayerId: string | null = null;
  public voiceHighlightExpires = 0;

  public homeScore = 0;
  public awayScore = 0;
  public matchSecondsElapsed = 0;
  public totalRealMatchSeconds = 240;
  public isPaused = false;
  public isFinished = false;
  public celebrationTimer = 0;
  /** The team that conceded the last goal kicks off after it (not "whoever touched the ball last"). */
  private kickoffAfterGoalSide: 'home' | 'away' = 'home';
  /** Instant replay recorder/player (V key, and automatically after every goal). */
  public replay!: ReplaySystem;
  /** Recorder time of the last goal, replayed once the celebration ends. */
  private goalReplayAt: number | null = null;

  public homePossessionTime = 1;
  public awayPossessionTime = 1;
  public homeShots = 0;
  public awayShots = 0;

  private stadium: StadiumRenderer;
  private modelManager: AthleteModelManager;
  private sound: MatchSoundEngine;
  public learning: SkillLearningEngine;
  private callbacks: MatchTelemetryCallbacks;

  public homeTeam!: TeamConfig;
  public awayTeam!: TeamConfig;
  public settings!: MatchSettings;

  // Dynamic team-wide coached modifiers for user's team (home)
  private coachedPressBonus = 0;
  private coachedLineBonus = 0;
  private coachedTempoBonus = 0;
  private smoothedHomePossession = 0.5;
  private consecutiveHeaders = 0;
  private activeSetPiece: ActiveSetPieceScene | null = null;
  private pendingOffside: PendingOffsideSnapshot | null = null;
  private foulCooldown = 0;
  private offsideCooldown = 0;
  private vanishingSprayTimer = 0;
  private bufferedShootTimer = 0;
  /** Seconds since the human last touched any control; past HUMAN_AUTOPILOT_S the AI plays the controlled player. */
  private humanIdleSeconds = 99;
  /** Human shot height (single press = low, double press = high) waiting for the next home shot. */
  private humanShotHeight: 'low' | 'high' | null = null;
  private humanShotHeightUntil = 0;
  private dribbleCarrierId: string | null = null;
  private dribbleCarrierExpires = 0;
  private dribbleContestTimer = 0;
  /** One save-or-beaten roll per keeper per shot, so a shot is not re-rolled every frame. */
  private gkShotRolls = new Map<string, { until: number; saved: boolean; chance?: number; touched?: boolean }>();
  /** Per-player smoothed speed used only to choose locomotion clips and their tempo. */
  private animSpeedSmooth = new WeakMap<MatchPlayerEntity, number>();
  /** Set while a penalty kick is travelling; keeperReadIt = the keeper dived the right way. */
  private penaltyShot: { until: number; keeperReadIt: boolean } | null = null;
  private bufferedPassKind: 'ground' | 'through' | 'lofted' | null = null;
  private bufferedPassTimer = 0;

  constructor(
    stadium: StadiumRenderer,
    modelManager: AthleteModelManager,
    sound: MatchSoundEngine,
    learning: SkillLearningEngine,
    callbacks: MatchTelemetryCallbacks
  ) {
    this.stadium = stadium;
    this.modelManager = modelManager;
    this.sound = sound;
    this.learning = learning;
    this.callbacks = callbacks;
    this.ball = new BallPhysics(stadium.scene, () => {
      this.sound.playPostClang();
      this.sound.triggerCrowdReaction('gasp');
      this.stadium.triggerCrowdEvent('NEAR_MISS', this.ball.lastTouchTeam || 'home');
    });
    // a scored ball flies on into the net; the net bulges where it is hit
    this.ball.onNetHit = (pos, outward, speed) =>
      this.stadium.triggerGoalNetRipple(pos.x < 0 ? 'left' : 'right', pos, outward, speed);
    this.replay = this.createReplay();
  }

  private createReplay(): ReplaySystem {
    return new ReplaySystem(
      () => [...this.entities.map((e) => e.athlete), ...this.officials.map((o) => o.athlete)],
      this.ball.mesh,
      this.ball.shadowBlob,
      this.stadium.camera
    );
  }

  /** Replays the last 8 seconds (V key / REPLAY button). Returns false if not possible right now. */
  public requestReplay(): boolean {
    if (this.isPaused || this.isFinished || this.replay.isActive || this.celebrationTimer > 0) return false;
    return this.replay.start(this.replay.now - 8, this.replay.now, 0.8);
  }

  public skipReplay(): void {
    this.replay.skip();
  }

  public clearEntities(): void {
    for (const ent of this.entities) {
      this.stadium.scene.remove(ent.athlete.root);
      ent.athlete.dispose();
    }
    this.entities = [];
    for (const off of this.officials) {
      this.stadium.scene.remove(off.athlete.root);
      off.athlete.dispose();
    }
    this.officials = [];
    this.replay = this.createReplay(); // drop frames that point at the disposed athletes
    this.goalReplayAt = null;
  }

  public startMatch(
    homeTeam: TeamConfig,
    awayTeam: TeamConfig,
    allPlayers: PlayerProfile[],
    settings: MatchSettings
  ): void {
    this.clearEntities();
    this.homeTeam = homeTeam;
    this.awayTeam = awayTeam;
    this.settings = settings;

    this.homeScore = 0;
    this.awayScore = 0;
    this.homeShots = 0;
    this.awayShots = 0;
    this.homePossessionTime = 1;
    this.awayPossessionTime = 1;
    this.matchSecondsElapsed = 0;
    this.totalRealMatchSeconds = Math.max(120, settings.halfDurationMinutes * 60);
    this.isFinished = false;
    this.isPaused = false;
    this.celebrationTimer = 0;
    this.coachedPressBonus = 0;
    this.coachedLineBonus = 0;
    this.coachedTempoBonus = 0;
    this.smoothedHomePossession = 0.5;
    this.consecutiveHeaders = 0;
    this.activeSetPiece = null;
    this.pendingOffside = null;
    this.foulCooldown = 4.0;
    this.offsideCooldown = 6.0;
    this.vanishingSprayTimer = 0;
    this.stadium.hideVanishingSpray();

    this.stadium.applyLightingPreset(settings.lighting);
    this.stadium.resetCrowdForMatch();

    const spawnSide = (team: TeamConfig, side: 'home' | 'away') => {
      const slots = getFormationSlots(team.formation, settings.format);
      const attackDir: 1 | -1 = side === 'home' ? 1 : -1;

      slots.forEach((slot, idx) => {
        const pid = team.starterIds[idx];
        const profile =
          allPlayers.find((p) => p.id === pid) ||
          allPlayers.find((p) => p.primaryPosition === slot.role) ||
          allPlayers[idx];

        const isGK = slot.role === 'GK';
        const athlete = this.modelManager.spawnAthlete(profile, team, isGK);
        this.stadium.scene.add(athlete.root);

        const anchor = computeDynamicWorldAnchor(
          slot,
          attackDir,
          0,
          0,
          side === 'home',
          team.tactics.defensiveLine,
          team.tactics.width
        );
        // Start everyone at their natural tactical anchor clamped to their own half (no artificial compression that forces everyone to backpedal at kickoff!)
        const startX = side === 'home' ? Math.min(-1.5, anchor.x) : Math.max(1.5, anchor.x);

        const ent: MatchPlayerEntity = {
          profile,
          teamSide: side,
          slot,
          athlete,
          position: new THREE.Vector3(startX, 0, anchor.z),
          velocity: new THREE.Vector3(),
          airborneY: 0,
          airborneVelY: 0,
          facingYaw: side === 'home' ? Math.PI / 2 : -Math.PI / 2,
          stamina: 100,
          actionCooldown: 0,
          aiThinkTimer: Math.random() * 0.12,
          targetPos: new THREE.Vector3(startX, 0, anchor.z),
          activeOverride: null,
          positionalOffset: { dx: 0, dz: 0 },
          wanderTimer: 2.0 + Math.random() * 5.0,
          wanderOffset: { x: 0, z: 0 },
          gkPhase: 'READY',
          gkPhaseTimer: 0,
          gkSavedClip: 'KeeperReady',
          gkKickImmunity: 0,
          headerPreJumpTimer: 0,
        };
        athlete.root.position.copy(ent.position);
        athlete.root.rotation.y = ent.facingYaw;
        this.entities.push(ent);
      });
    };

    spawnSide(homeTeam, 'home');
    spawnSide(awayTeam, 'away');

    // Spawn 3 Match Officials: 1 Center Referee (REF) + 2 Touchline Assistant Referees with Flags (AR1, AR2)
    const officialSpecs: Array<{ role: 'REF' | 'AR1' | 'AR2'; x: number; z: number; yaw: number }> = [
      { role: 'REF', x: -3.5, z: -6.5, yaw: 0 },
      { role: 'AR1', x: 16.0, z: -(PITCH_WIDTH / 2 + 0.85), yaw: 0 },
      { role: 'AR2', x: -16.0, z: PITCH_WIDTH / 2 + 0.85, yaw: Math.PI },
    ];
    for (const spec of officialSpecs) {
      const refAth = this.modelManager.spawnReferee(spec.role);
      refAth.root.position.set(spec.x, 0, spec.z);
      refAth.root.rotation.y = spec.yaw;
      this.stadium.scene.add(refAth.root);
      this.officials.push({
        role: spec.role,
        athlete: refAth,
        position: new THREE.Vector3(spec.x, 0, spec.z),
        velocity: new THREE.Vector3(),
        facingYaw: spec.yaw,
        signalTimer: 0,
        signalClip: 'CallForBall',
      });
    }

    this.learning.beginMatchSession(this.entities.map((e) => e.profile));
    this.resetForKickoff('home', true);
    this.stadium.prewarmMatchShaders();
    this.sound.startCrowdAmbience();
  }

  public recoverFromFrameError(): void {
    this.activeSetPiece = null;
    this.pendingOffside = null;
    this.stadium.hideVanishingSpray();
    for (const off of this.officials) {
      off.athlete.setRefereeCard?.('none');
    }
  }

  private resetForKickoff(kickingOffSide: 'home' | 'away', startScene = true): void {
    this.activeSetPiece = null;
    this.pendingOffside = null;
    this.stadium.hideVanishingSpray();
    for (const off of this.officials) {
      off.athlete.setRefereeCard?.('none');
      off.signalTimer = 0;
    }
    this.ball.resetAt(0, 0);
    this.ball.lastTouchPlayerId = null;
    this.ball.previousTouchPlayerId = null;

    for (const ent of this.entities) {
      const attackDir: 1 | -1 = ent.teamSide === 'home' ? 1 : -1;
      const team = ent.teamSide === 'home' ? this.homeTeam : this.awayTeam;
      const anchor = computeDynamicWorldAnchor(
        ent.slot,
        attackDir,
        0,
        0,
        ent.teamSide === kickingOffSide,
        team.tactics.defensiveLine,
        team.tactics.width
      );
      const sx =
        ent.teamSide === 'home'
          ? Math.min(-1.5, anchor.x)
          : Math.max(1.5, anchor.x);
      ent.position.set(sx, 0, anchor.z);
      ent.velocity.set(0, 0, 0);
      ent.airborneY = 0;
      ent.airborneVelY = 0;
      ent.gkPhase = 'READY';
      ent.gkPhaseTimer = 0;
      ent.gkKickImmunity = 0;
      ent.headerPreJumpTimer = 0;
      ent.athlete.setAirborneOffset(0);
      ent.targetPos.copy(ent.position);
      ent.athlete.root.position.copy(ent.position);
    }

    // Put kicking side's striker right next to center spot
    const striker =
      this.entities.find((e) => e.teamSide === kickingOffSide && e.slot.group === 'FWD') ||
      this.entities.find((e) => e.teamSide === kickingOffSide && e.slot.role !== 'GK');
    if (striker) {
      striker.position.set(kickingOffSide === 'home' ? -0.6 : 0.6, 0, 0.3);
      striker.athlete.root.position.copy(striker.position);
      if (kickingOffSide === 'home' && this.settings.controlMode === 'hybrid') {
        this.controlledPlayerId = striker.profile.id;
      }
    }

    if (this.settings.controlMode === 'coach_only') {
      this.controlledPlayerId = null;
    } else if (!this.controlledPlayerId) {
      this.switchToNearestHomeOutfield();
    }

    if (startScene) {
      this.startKickoffScene(kickingOffSide);
    }
  }

  private startKickoffScene(kickingOffSide: 'home' | 'away'): void {
    this.pendingOffside = null;
    const attackDir: 1 | -1 = kickingOffSide === 'home' ? 1 : -1;
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';
    const spot = new THREE.Vector3(0, this.ball.radius, 0);
    this.ball.resetAt(0, 0);

    const takers = this.entities.filter((e) => e.teamSide === kickingOffSide && e.slot.role !== 'GK');
    const taker =
      takers.find((e) => e.slot.group === 'FWD') ||
      takers[0];
    if (!taker) return;

    const partner =
      takers
        .filter((e) => e.profile.id !== taker.profile.id)
        .sort((a, b) => a.position.length() - b.position.length())[0] || null;

    const playerTargets = new Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>();

    // Place kickoff taker 1.35m behind center spot so he steps smoothly into the ball on the whistle
    const takerStand = new THREE.Vector3(-attackDir * 1.35, 0, 0.28);
    taker.position.copy(takerStand);
    taker.athlete.root.position.copy(takerStand);
    taker.facingYaw = Math.atan2(spot.x - takerStand.x, spot.z - takerStand.z);
    taker.athlete.root.rotation.y = taker.facingYaw;
    playerTargets.set(taker.profile.id, {
      pos: takerStand,
      yaw: taker.facingYaw,
      clip: 'Idle',
    });

    if (partner) {
      const partnerPos = new THREE.Vector3(-attackDir * 2.4, 0, -3.2);
      partner.position.copy(partnerPos);
      partner.athlete.root.position.copy(partnerPos);
      const pYaw = Math.atan2(spot.x - partnerPos.x, spot.z - partnerPos.z);
      partner.facingYaw = pYaw;
      partner.athlete.root.rotation.y = pYaw;
      playerTargets.set(partner.profile.id, {
        pos: partnerPos,
        yaw: pYaw,
        clip: 'Idle',
      });
    }

    for (const e of this.entities) {
      if (playerTargets.has(e.profile.id) || e.slot.role === 'GK') continue;
      const pPos = e.position.clone().setY(0);
      // Keep non-kicking opponents outside the 9.15m center circle on their own half
      if (e.teamSide !== kickingOffSide && pPos.length() < 9.4) {
        if (pPos.lengthSq() < 0.01) pPos.set(attackDir * 9.6, 0, 1.0);
        else pPos.normalize().multiplyScalar(9.6);
        pPos.x = attackDir > 0 ? Math.max(1.2, pPos.x) : Math.min(-1.2, pPos.x);
        e.position.copy(pPos);
        e.athlete.root.position.copy(pPos);
      }
      const yaw = Math.atan2(spot.x - pPos.x, spot.z - pPos.z);
      e.facingYaw = yaw;
      e.athlete.root.rotation.y = yaw;
      playerTargets.set(e.profile.id, { pos: pPos, yaw, clip: 'Idle' });
    }

    const refPos = new THREE.Vector3(-attackDir * 4.2, 0, -6.2);
    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.position.copy(refPos);
      ref.athlete.root.position.copy(refPos);
      ref.athlete.showSpeechBubble(isTr ? '📢 SANTRA! BAŞLA!' : '📢 CENTER KICKOFF!', 2.0);
    }

    this.stadium.notifyCameraMoment('set_piece', spot);

    this.activeSetPiece = {
      kind: 'KICKOFF',
      awardedSide: kickingOffSide,
      spot,
      elapsed: 0,
      setupDuration: 0.95,
      totalDuration: 1.42,
      whistleBlownForRestart: false,
      strikeAnimStarted: false,
      kickoffPartnerId: partner?.profile.id,
      sprayApplied: false,
      cardShown: 'none',
      takerId: taker.profile.id,
      wallPlayerIds: [],
      playerTargets,
      refTarget: {
        pos: refPos,
        yaw: Math.atan2(-refPos.x, -refPos.z),
        clip: 'RefPointFoul',
      },
      arRole: 'AR1',
      arTarget: {
        pos: new THREE.Vector3(0, 0, -(PITCH_WIDTH / 2 + 0.85)),
        yaw: 0,
        clip: 'Idle',
      },
    };
  }

  public setControlMode(mode: ControlMode): void {
    this.settings.controlMode = mode;
    if (mode === 'coach_only') {
      this.controlledPlayerId = null;
      this.stadium.activeCursorRing.visible = false;
    } else {
      this.switchToNearestHomeOutfield();
    }
  }

  public switchToNearestHomeOutfield(excludeCurrent = false): void {
    let best: MatchPlayerEntity | null = null;
    let bestDist = Infinity;
    for (const ent of this.entities) {
      if (ent.teamSide !== 'home' || ent.slot.role === 'GK') continue;
      if (excludeCurrent && ent.profile.id === this.controlledPlayerId) continue;
      const d = ent.position.distanceTo(this.ball.position);
      if (d < bestDist) {
        bestDist = d;
        best = ent;
      }
    }
    if (best) {
      this.controlledPlayerId = best.profile.id;
    }
  }

  public applyVoiceCommand(cmd: TacticalCommand): MatchPlayerEntity | null {
    const now = this.matchSecondsElapsed;
    const homePlayers = this.entities.filter((e) => e.teamSide === 'home');
    let responder: MatchPlayerEntity | null = null;

    // Team-wide strategic commands
    if (cmd.intent === 'PRESS_HIGH') {
      this.coachedPressBonus = 0.28;
    } else if (cmd.intent === 'HOLD_SHAPE') {
      this.coachedPressBonus = -0.22;
      this.coachedLineBonus = -0.15;
    } else if (cmd.intent === 'PUSH_UP') {
      this.coachedLineBonus = 0.20;
    } else if (cmd.intent === 'DROP_DEEP') {
      if (cmd.targetScope === 'team') this.coachedLineBonus = -0.22;
    } else if (cmd.intent === 'FAST_TEMPO') {
      this.coachedTempoBonus = 0.25;
    } else if (cmd.intent === 'CALM_POSSESSION') {
      this.coachedTempoBonus = -0.25;
    }

    let targets: MatchPlayerEntity[] = [];
    if (cmd.targetScope === 'player' && cmd.targetPlayerId) {
      const found = homePlayers.find((e) => e.profile.id === cmd.targetPlayerId);
      if (found) targets = [found];
    } else if (cmd.targetScope === 'line' && cmd.targetLine) {
      targets = homePlayers.filter((e) => e.slot.group === cmd.targetLine);
    } else if (cmd.targetScope === 'ballCarrier') {
      const carrier = this.findCurrentBallCarrier('home');
      if (carrier) targets = [carrier];
    } else if (cmd.targetScope === 'team') {
      targets = homePlayers.filter((e) => e.slot.role !== 'GK');
    }

    if (targets.length === 0) {
      // Pick most relevant nearby home player (excluding user-controlled player if asking for a run/pass)
      const candidates = homePlayers.filter(
        (e) => e.slot.role !== 'GK' && (cmd.intent !== 'MAKE_RUN_BEHIND' || e.profile.id !== this.controlledPlayerId)
      );
      candidates.sort(
        (a, b) => a.position.distanceTo(this.ball.position) - b.position.distanceTo(this.ball.position)
      );
      if (candidates[0]) targets = [candidates[0]];
    }

    for (const t of targets) {
      t.activeOverride = {
        intent: cmd.intent,
        expiresAt: now + cmd.durationSec,
        markOpponentNumber: cmd.markOpponentNumber,
      };
      if (cmd.intent === 'STAY_WIDE') {
        t.positionalOffset.dz = Math.sign(t.slot.normZ || 1) * 7.5;
      } else if (cmd.intent === 'CUT_INSIDE') {
        t.positionalOffset.dz = -Math.sign(t.slot.normZ || 1) * 7.0;
      } else if (cmd.intent === 'DROP_DEEP' && cmd.targetScope !== 'team') {
        t.positionalOffset.dx = -9.0;
      } else if (cmd.intent === 'PUSH_UP' && cmd.targetScope !== 'team') {
        t.positionalOffset.dx = 8.5;
      }
    }

    responder =
      targets.find((t) => t.profile.id !== this.controlledPlayerId) ||
      targets[0] ||
      homePlayers[1] ||
      null;

    if (responder) {
      this.voiceHighlightedPlayerId = responder.profile.id;
      this.voiceHighlightExpires = now + Math.min(6, cmd.durationSec);
      if (responder.position.distanceTo(this.ball.position) > 2.2) {
        responder.athlete.setClip('CallForBall', 1.25, true);
      }
      this.stadium.notifyCameraMoment('voice', responder.position);
      this.learning.recordCoachedInstruction(responder.profile, cmd.intent);
    }

    if (
      cmd.intent === 'PRESS_HIGH' ||
      cmd.intent === 'PUSH_UP' ||
      cmd.intent === 'FAST_TEMPO' ||
      cmd.intent === 'SHOOT_NOW' ||
      cmd.intent === 'ENCOURAGE' ||
      cmd.intent === 'MAKE_RUN_BEHIND'
    ) {
      this.stadium.triggerCrowdEvent('VOICE_RALLY', 'home');
    }

    return responder;
  }

  /**
   * Probability that the keeper keeps out a shot that reached him. Corners, pace, height and the
   * distance he must cover make it harder; his reflexes/diving/handling make it easier.
   */
  /** Save probability; `at` = where the shot will reach him (predicted), else the ball's position now. */
  private computeSaveChance(gk: MatchPlayerEntity, speed: number, at?: { y: number; z: number; t?: number }): number {
    const a = gk.profile.attributes;
    if (this.penaltyShot && this.matchSecondsElapsed < this.penaltyShot.until) {
      return this.penaltyShot.keeperReadIt ? 0.36 + (a.diving - 75) * 0.004 : 0.04;
    }
    const ball = this.ball;
    const bz = at ? at.z : ball.position.z;
    const by = at ? at.y : ball.position.y;
    const gkSkill = (a.reflexes + a.diving + a.handling) / 3;
    const cornerness = Math.min(1, Math.abs(bz) / (GOAL_WIDTH / 2));
    // how far to his side it passes, less the set step (2.6 m/s) he still has time for before he must go (~0.3 s)
    const lateral = Math.max(0, Math.abs(bz - gk.position.z) - (at?.t ? Math.min(0.6, Math.max(0, at.t - 0.3) * 2.6 * 0.8) : 0));
    let p = 0.8 + (gkSkill - 75) * 0.006;
    p -= cornerness * cornerness * 0.32;
    p -= Math.max(0, speed - 17) * 0.018;
    if (by > 1.75) p -= 0.08;
    p -= Math.max(0, lateral - 0.6) * 0.06;
    // Straight at him (within ~0.45 m of his body line, fading out by 0.9 m): only real pace can still beat his hands, and then it comes
    // off him (blockOffKeeper) or loops in off his gloves; it never slips through his legs.
    const bodyShot = Math.max(0, Math.min(1, (0.9 - lateral) / 0.45));
    const bodyP = 0.97 - Math.max(0, speed - 24) * 0.012;
    p += (Math.max(p, bodyP) - p) * bodyShot;
    return Math.max(0.1, Math.min(bodyShot > 0.5 ? 0.97 : 0.93, p));
  }

  private isBallLockedByKeeper(): boolean {
    return this.entities.some((e) => e.slot.role === 'GK' && e.gkPhase !== 'READY');
  }

  private predictAerialHeadIntercept(): { x: number; z: number; tLeft: number } | null {
    if (this.isBallLockedByKeeper()) return null;
    if (this.ball.position.y < 1.32 && this.ball.velocity.y < 2.6) return null;

    let px = this.ball.position.x;
    let py = this.ball.position.y;
    let pz = this.ball.position.z;
    let vx = this.ball.velocity.x;
    let vy = this.ball.velocity.y;
    let vz = this.ball.velocity.z;
    const h = 0.06;

    for (let step = 1; step <= 32; step++) {
      const spd = Math.hypot(vx, vy, vz);
      vy -= 9.81 * h;
      if (spd > 0.01) {
        const drag = 0.018 * spd * h;
        vx -= vx * drag;
        vy -= vy * drag;
        vz -= vz * drag;
      }
      px += vx * h;
      py += vy * h;
      pz += vz * h;
      if (vy < 0 && py <= 1.92) {
        return {
          x: Math.max(-PITCH_LENGTH / 2 + 1.5, Math.min(PITCH_LENGTH / 2 - 1.5, px)),
          z: Math.max(-PITCH_WIDTH / 2 + 1.5, Math.min(PITCH_WIDTH / 2 - 1.5, pz)),
          tLeft: step * h,
        };
      }
    }
    return null;
  }

  private maybeStartHeaderPreJump(ent: MatchPlayerEntity): void {
    if (
      this.isBallLockedByKeeper() ||
      ent.actionCooldown > 0 ||
      ent.airborneY > 0.02 ||
      ent.headerPreJumpTimer > 0
    ) {
      return;
    }
    // Only pre-jump when a flighted ball is descending into head height right onto this player within ~0.18s!
    if (this.ball.position.y < 1.65 || this.ball.velocity.y > 1.6) return;

    const tLook = 0.18;
    const predBx = this.ball.position.x + this.ball.velocity.x * tLook;
    const predBz = this.ball.position.z + this.ball.velocity.z * tLook;
    const predBy = this.ball.position.y + this.ball.velocity.y * tLook - 0.5 * 9.81 * tLook * tLook;
    const predEx = ent.position.x + ent.velocity.x * tLook;
    const predEz = ent.position.z + ent.velocity.z * tLook;

    if (predBy >= 1.48 && predBy <= 2.45 && Math.hypot(predBx - predEx, predBz - predEz) <= 0.52) {
      ent.airborneVelY = 3.25 + (ent.profile.attributes.jumping / 100) * 1.30;
      ent.facingYaw = Math.atan2(this.ball.position.x - ent.position.x, this.ball.position.z - ent.position.z);
      ent.athlete.root.rotation.y = ent.facingYaw;
      ent.athlete.setClip('Header', 1.15, true);
      ent.headerPreJumpTimer = 0.52;
    }
  }

  private canStrikeHeader3D(ent: MatchPlayerEntity): boolean {
    if (this.isBallLockedByKeeper() || ent.actionCooldown > 0 || this.ball.position.y < 1.20) return false;
    // Exact 3D forehead position in world space — NEVER strike the ball from 1 meter away!
    const hScale = ent.profile.appearance.heightCm / 180;
    const headX = ent.position.x + Math.sin(ent.facingYaw) * 0.13;
    const headY = 1.63 * hScale + ent.airborneY;
    const headZ = ent.position.z + Math.cos(ent.facingYaw) * 0.13;

    const dist3DToHead = Math.hypot(
      this.ball.position.x - headX,
      this.ball.position.y - headY,
      this.ball.position.z - headZ
    );
    const horizToHead = Math.hypot(this.ball.position.x - headX, this.ball.position.z - headZ);

    return dist3DToHead <= 0.46 || (horizToHead <= 0.42 && Math.abs(this.ball.position.y - headY) <= 0.34);
  }

  private cushionMidAirTrapToFeet(ent: MatchPlayerEntity): void {
    const fwdX = Math.sin(ent.facingYaw);
    const fwdZ = Math.cos(ent.facingYaw);
    this.consecutiveHeaders = 0;
    this.ball.recordTouch(ent.profile.id, ent.teamSide);
    this.ball.position.x = ent.position.x + fwdX * 0.28;
    this.ball.position.z = ent.position.z + fwdZ * 0.28;
    this.ball.velocity.set(
      ent.velocity.x * 0.35 + fwdX * 0.75,
      -2.2,
      ent.velocity.z * 0.35 + fwdZ * 0.75
    );
    this.ball.spin.set(0, 0, 0);
    ent.actionCooldown = 0.14;
    this.sound.playKick(0.24);
  }

  private findCurrentBallCarrier(side?: 'home' | 'away'): MatchPlayerEntity | null {
    let best: MatchPlayerEntity | null = null;
    let bestD = 0.95;
    for (const e of this.entities) {
      if (side && e.teamSide !== side) continue;
      const d = e.position.distanceTo(this.ball.position);
      if (d < bestD && this.ball.position.y < 1.35) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private resolveDisplayBallCarrier(): MatchPlayerEntity | null {
    // 1. Set-piece taker standing over or holding the ball
    if (this.activeSetPiece) {
      const taker = this.entities.find((e) => e.profile.id === this.activeSetPiece!.takerId) || null;
      if (taker && taker.position.distanceTo(this.ball.position) < 2.8) {
        return taker;
      }
    }

    // 2. Goalkeeper holding or punting the ball
    for (const e of this.entities) {
      if (
        e.gkPhase === 'HOLDING_SAVE' ||
        e.gkPhase === 'PUNTING' ||
        e.gkPhase === 'THROWING' ||
        ((e.gkPhase === 'GOALKICK_SETUP' || e.gkPhase === 'GOALKICK_BACKSTEP') &&
          e.position.distanceTo(this.ball.position) < 3.4)
      ) {
        return e;
      }
    }

    // 3. Closest player in immediate ball control on the pitch
    let closest: MatchPlayerEntity | null = null;
    let closestDist = 1.65;
    for (const e of this.entities) {
      const dx = e.position.x - this.ball.position.x;
      const dz = e.position.z - this.ball.position.z;
      const hd = Math.hypot(dx, dz);
      if (hd < closestDist && this.ball.position.y < 1.85) {
        closestDist = hd;
        closest = e;
      }
    }
    if (closest) return closest;

    // 4. Dribbler who just pushed the ball ahead of his stride (prevents flicker between touches)
    if (
      this.ball.lastTouchPlayerId &&
      this.ball.position.y < 1.25 &&
      this.ball.velocity.length() < 11.2
    ) {
      const dribbler =
        this.entities.find((e) => e.profile.id === this.ball.lastTouchPlayerId) || null;
      if (dribbler) {
        const hd = Math.hypot(
          dribbler.position.x - this.ball.position.x,
          dribbler.position.z - this.ball.position.z
        );
        if (hd < 2.65) {
          return dribbler;
        }
      }
    }

    return null;
  }

  private syncBallCarrierNameLabels(carrier: MatchPlayerEntity | null): void {
    const cam = this.stadium.camera;
    for (const e of this.entities) {
      e.athlete.setBallCarrierNameVisible(e === carrier, cam);
    }
  }

  public step(dt: number, input: FrameInputActions): void {
    if (this.isPaused || this.isFinished) {
      this.stadium.updateAndRender(dt, this.ball.position);
      return;
    }

    // Instant replay owns the frame: the simulation is frozen, recorded frames are drawn instead.
    if (this.replay.step(dt)) {
      this.stadium.updateAndRender(dt, this.ball.position);
      return;
    }

    if (this.celebrationTimer > 0) {
      this.syncBallCarrierNameLabels(null);
      this.celebrationTimer -= dt;
      // the ball keeps moving inside the goal (BallPhysics net mode) instead of freezing on the line
      this.ball.step(dt, true);
      for (const e of this.entities) {
        e.athlete.update(dt, this.ball.position);
      }
      if (this.celebrationTimer <= 0) {
        const kickoffSide = this.kickoffAfterGoalSide;
        const goalAt = this.goalReplayAt;
        this.goalReplayAt = null;
        // slow-motion replay of the build-up and the goal, then the kickoff
        const replaying =
          goalAt !== null && this.replay.start(goalAt - 6, goalAt + 1.3, 0.65, () => this.resetForKickoff(kickoffSide, true));
        if (!replaying) this.resetForKickoff(kickoffSide, true);
      }
      for (const off of this.officials) {
        off.athlete.update(dt, this.ball.position);
      }
      this.stadium.updateCamera(dt, this.settings.cameraMode, this.ball.position, null);
      if (!this.replay.isActive) this.replay.record(dt);
      this.stadium.updateAndRender(dt, this.ball.position);
      return;
    }

    this.matchSecondsElapsed += dt;
    this.foulCooldown = Math.max(0, this.foulCooldown - dt);
    this.offsideCooldown = Math.max(0, this.offsideCooldown - dt);
    if (this.vanishingSprayTimer > 0) {
      this.vanishingSprayTimer -= dt;
      if (this.vanishingSprayTimer <= 0) {
        this.stadium.hideVanishingSpray();
      }
    }

    if (this.matchSecondsElapsed >= this.totalRealMatchSeconds) {
      this.isFinished = true;
      this.sound.playWhistle('fulltime');
      this.learning.finalizeMatchSession(this.entities.map((e) => e.profile));
      this.callbacks.onMatchEnded();
      return;
    }

    // Step active choreographed Set-Piece / Foul / Penalty / Offside / Corner / Throw-In ritual scene!
    if (this.activeSetPiece) {
      const spSnapshot = this.activeSetPiece;
      this.stepSetPieceScene(dt);
      this.syncBallCarrierNameLabels(this.resolveDisplayBallCarrier());
      const spRef = this.activeSetPiece ?? spSnapshot;
      const matchMin = Math.min(90, Math.floor((this.matchSecondsElapsed / this.totalRealMatchSeconds) * 90));
      const pPct = Math.round(
        (this.homePossessionTime / (this.homePossessionTime + this.awayPossessionTime)) * 100
      );
      this.callbacks.onScoreOrClockUpdate(this.homeScore, this.awayScore, matchMin, pPct);
      // Focus broadcast camera on the fallen struggling foul victim for the first 2.75s, then pan smoothly to the set-piece taker!
      const victimFocus =
        spRef.victimId && spRef.elapsed < 2.75
          ? this.entities.find((e) => e.profile.id === spRef.victimId) || null
          : null;
      const takerFocus =
        this.entities.find((e) => e.profile.id === spRef.takerId) || null;
      const heroEnt = victimFocus || takerFocus;
      this.stadium.updateCamera(
        dt,
        this.settings.cameraMode,
        heroEnt ? heroEnt.position : this.ball.position,
        heroEnt ? heroEnt.position : spRef.spot,
        heroEnt ? heroEnt.facingYaw : 0
      );
      this.replay.record(dt);
      this.stadium.updateAndRender(dt, this.ball.position);
      return;
    }

    // Check FIFA Law 11 Offside infringement when an offside attacker approaches/interferes with a forward pass!
    if (this.checkPendingOffsideInfringement()) {
      this.stadium.updateAndRender(dt, this.ball.position);
      return;
    }

    // Track possession & smooth formation shift blend (prevents entire teams sprinting back and forth on every deflection!)
    if (this.ball.lastTouchTeam === 'home') this.homePossessionTime += dt;
    else if (this.ball.lastTouchTeam === 'away') this.awayPossessionTime += dt;
    const targetHomePoss =
      this.ball.lastTouchTeam === 'home' ? 1.0 : this.ball.lastTouchTeam === 'away' ? 0.0 : 0.5;
    this.smoothedHomePossession += (targetHomePoss - this.smoothedHomePossession) * Math.min(1, dt * 0.45);

    // Crowd excitement & animations react continuously to live match progress, scoreline & attacking danger
    const danger = Math.max(0, (Math.abs(this.ball.position.x) - 20) / 32);
    this.sound.updateCrowdExcitement(Math.min(1, danger));
    this.stadium.updateCrowdMatchProgress(
      dt,
      this.ball.position,
      this.matchSecondsElapsed / Math.max(1, this.totalRealMatchSeconds),
      this.homeScore,
      this.awayScore,
      () => this.sound.triggerCrowdReaction('wave')
    );

    // Handle player switch request in Hybrid mode
    if (this.settings.controlMode === 'hybrid' && input.switchOrTackleTriggered) {
      const controlled = this.entities.find((e) => e.profile.id === this.controlledPlayerId);
      const hasBall = controlled && controlled.position.distanceTo(this.ball.position) < 1.5;
      if (!hasBall) {
        // Also attempt standing tackle if right next to ball carrier!
        if (controlled && controlled.position.distanceTo(this.ball.position) < 2.15) {
          this.attemptStandingTackle(controlled);
        } else {
          this.switchToNearestHomeOutfield(true);
        }
      }
    }

    // Auto-switch to whichever home outfield player currently has the ball in Hybrid mode so shortcuts (CTRL Shoot, Space Pass) always control the ball carrier!
    if (this.settings.controlMode === 'hybrid') {
      const currentCarrier = this.resolveDisplayBallCarrier();
      if (currentCarrier && currentCarrier.teamSide === 'home' && currentCarrier.slot.role !== 'GK') {
        this.controlledPlayerId = currentCarrier.profile.id;
      } else if (this.ball.lastTouchTeam === 'away') {
        const controlled = this.entities.find((e) => e.profile.id === this.controlledPlayerId);
        if (!controlled || controlled.position.distanceTo(this.ball.position) > 22) {
          this.switchToNearestHomeOutfield(false);
        }
      }
    }

    // Buffer human CTRL-Shoot & Pass inputs across frames so mid-dribble touches/cooldowns NEVER swallow a shortcut press!
    const anyHumanInput =
      Math.hypot(input.moveX, input.moveZ) > 0.06 ||
      input.sprint ||
      input.passTriggered ||
      input.throughTriggered ||
      input.crossTriggered ||
      input.shootTriggered ||
      input.shootChargingPower > 0 ||
      input.switchOrTackleTriggered;
    this.humanIdleSeconds = anyHumanInput ? 0 : this.humanIdleSeconds + dt;
    this.bufferedShootTimer = Math.max(0, this.bufferedShootTimer - dt);
    this.bufferedPassTimer = Math.max(0, this.bufferedPassTimer - dt);
    if (this.bufferedPassTimer <= 0) {
      this.bufferedPassKind = null;
    }

    if (input.shootTriggered) {
      this.bufferedShootTimer = 0.75;
      this.humanShotHeight = input.shootHigh ? 'high' : 'low';
      this.humanShotHeightUntil = this.matchSecondsElapsed + 2.6;
      this.bufferedPassTimer = 0;
      this.bufferedPassKind = null;

      // Also support CTRL Shoot even when in Sideline Coach mode if a home player currently has the ball!
      if (this.settings.controlMode === 'coach_only') {
        const homeCarrier = this.resolveDisplayBallCarrier();
        if (homeCarrier && homeCarrier.teamSide === 'home' && homeCarrier.slot.role !== 'GK') {
          const hd = Math.hypot(
            homeCarrier.position.x - this.ball.position.x,
            homeCarrier.position.z - this.ball.position.z
          );
          if (hd <= 1.4 && this.ball.position.y <= 0.95) {
            this.executeShot(homeCarrier, 0.80);
            this.bufferedShootTimer = 0;
          } else {
            homeCarrier.activeOverride = {
              intent: 'SHOOT_NOW',
              expiresAt: this.matchSecondsElapsed + 2.5,
            };
          }
        }
      }
    } else if (input.passTriggered) {
      this.bufferedPassKind = 'ground';
      this.bufferedPassTimer = 0.55;
    } else if (input.throughTriggered) {
      this.bufferedPassKind = 'through';
      this.bufferedPassTimer = 0.55;
    } else if (input.crossTriggered) {
      this.bufferedPassKind = 'lofted';
      this.bufferedPassTimer = 0.55;
    }

    // Step all 22 players
    for (const ent of this.entities) {
      ent.actionCooldown = Math.max(0, ent.actionCooldown - dt);
      ent.gkKickImmunity = Math.max(0, ent.gkKickImmunity - dt);
      ent.headerPreJumpTimer = Math.max(0, ent.headerPreJumpTimer - dt);
      if (ent.activeOverride && this.matchSecondsElapsed > ent.activeOverride.expiresAt) {
        ent.activeOverride = null;
      }

      // Autopilot: with no input for a moment the controlled player is played by the AI (pass, take on, shoot),
      // instead of standing on the ball while a defender closes in. Any input hands control straight back.
      if (
        this.settings.controlMode === 'hybrid' &&
        ent.profile.id === this.controlledPlayerId &&
        (this.humanIdleSeconds < HUMAN_AUTOPILOT_S || this.bufferedShootTimer > 0 || this.bufferedPassKind)
      ) {
        this.stepHumanControlledPlayer(ent, dt, input);
      } else {
        this.stepAiPlayer(ent, dt);
      }
    }

    // Soft player-to-player capsule separation so players don't stack inside each other
    this.resolvePlayerCollisions();

    // Close ball control: ball follows the dribbling player smoothly
    this.applyCloseBallControl(dt);

    // Step Center Referee & 2 Touchline Assistant Referees
    this.stepMatchOfficials(dt);

    // Step 120Hz Magnus ball physics (unless locked in Goalkeeper's gloves or placed for Goal Kick run-up!)
    let boundary: ReturnType<BallPhysics['step']> = null;
    if (this.isBallLockedByKeeper()) {
      this.ball.syncVisuals(dt);
    } else {
      boundary = this.ball.step(dt, true);
      if (this.ball.position.y <= this.ball.radius + 0.05) {
        this.consecutiveHeaders = 0;
      }
    }
    if (boundary) {
      this.handleBoundaryEvent(boundary);
    }

    // Show overhead nameplate on a semi-transparent white surface above whoever currently has the ball!
    this.syncBallCarrierNameLabels(this.resolveDisplayBallCarrier());

    // Update tactical turf rings & camera
    const controlledEnt = this.entities.find((e) => e.profile.id === this.controlledPlayerId) || null;
    if (controlledEnt && this.settings.controlMode === 'hybrid') {
      this.stadium.activeCursorRing.visible = true;
      this.stadium.activeCursorRing.position.set(controlledEnt.position.x, 0.03, controlledEnt.position.z);
    } else {
      this.stadium.activeCursorRing.visible = false;
    }

    const voiceEnt =
      this.voiceHighlightedPlayerId && this.matchSecondsElapsed < this.voiceHighlightExpires
        ? this.entities.find((e) => e.profile.id === this.voiceHighlightedPlayerId) || null
        : null;
    if (voiceEnt) {
      this.stadium.voiceTargetRing.visible = true;
      this.stadium.voiceTargetRing.position.set(voiceEnt.position.x, 0.035, voiceEnt.position.z);
      this.stadium.updateTacticalLine(voiceEnt.position, voiceEnt.targetPos, true);
    } else {
      this.stadium.voiceTargetRing.visible = false;
      this.stadium.updateTacticalLine(this.ball.position, this.ball.position, false);
    }

    const matchMinute = Math.min(90, Math.floor((this.matchSecondsElapsed / this.totalRealMatchSeconds) * 90));
    const possPct = Math.round(
      (this.homePossessionTime / (this.homePossessionTime + this.awayPossessionTime)) * 100
    );
    this.callbacks.onScoreOrClockUpdate(this.homeScore, this.awayScore, matchMinute, possPct);

    const focusEnt =
      controlledEnt ||
      voiceEnt ||
      this.entities.find((e) => e.profile.id === this.ball.lastTouchPlayerId) ||
      this.entities[1] ||
      null;

    this.stadium.updateCamera(
      dt,
      this.settings.cameraMode,
      this.ball.position,
      focusEnt ? focusEnt.position : null,
      focusEnt ? focusEnt.facingYaw : 0
    );
    this.replay.record(dt);
    this.stadium.updateAndRender(dt, this.ball.position);
  }

  private stepHumanControlledPlayer(ent: MatchPlayerEntity, dt: number, input: FrameInputActions): void {
    const attrs = ent.profile.attributes;
    const staminaFactor = 0.72 + 0.28 * (ent.stamina / 100);
    const maxJogSpeed = (4.8 + (attrs.sprintSpeed / 100) * 1.6) * staminaFactor;
    const maxSprintSpeed = (6.3 + (attrs.sprintSpeed / 100) * 2.9) * staminaFactor;
    const targetSpeed = input.sprint && ent.stamina > 8 ? maxSprintSpeed : maxJogSpeed;

    const hasInput = Math.hypot(input.moveX, input.moveZ) > 0.06;
    if (hasInput) {
      const desiredVx = input.moveX * targetSpeed;
      const desiredVz = input.moveZ * targetSpeed;
      const accelRate = 7.5 + (attrs.acceleration / 100) * 7.5;
      ent.velocity.x += (desiredVx - ent.velocity.x) * Math.min(1, accelRate * dt);
      ent.velocity.z += (desiredVz - ent.velocity.z) * Math.min(1, accelRate * dt);
      if (input.sprint) {
        ent.stamina = Math.max(5, ent.stamina - dt * (2.2 - (attrs.stamina / 100) * 1.1));
      }
    } else {
      // Gentle assist magnet toward loose ball right down to boot contact (0.32m), else decelerate cleanly
      const distBall = Math.hypot(ent.position.x - this.ball.position.x, ent.position.z - this.ball.position.z);
      if (distBall < 2.2 && distBall > 0.30 && this.ball.position.y < 0.85 && this.ball.lastTouchTeam !== 'home') {
        const dir = new THREE.Vector3().subVectors(this.ball.position, ent.position).setY(0).normalize();
        ent.velocity.x = dir.x * maxJogSpeed * 0.78;
        ent.velocity.z = dir.z * maxJogSpeed * 0.78;
      } else {
        ent.velocity.multiplyScalar(Math.max(0, 1 - 10 * dt));
      }
      ent.stamina = Math.min(100, ent.stamina + dt * 0.65);
    }

    this.integrateEntityMotion(ent, dt);

    if (this.isBallLockedByKeeper()) return;

    const horizDistToBall = Math.hypot(ent.position.x - this.ball.position.x, ent.position.z - this.ball.position.z);
    const aimDir = hasInput
      ? new THREE.Vector3(input.moveX, 0, input.moveZ).normalize()
      : new THREE.Vector3(1, 0, 0);

    // If CTRL Shoot is buffered and the ball is within dribble stride (0.55m..2.8m), close onto the ball to strike!
    if (this.bufferedShootTimer > 0 && horizDistToBall > 0.52 && horizDistToBall < 2.8 && this.ball.position.y < 1.1) {
      const chaseDir = new THREE.Vector3().subVectors(this.ball.position, ent.position).setY(0).normalize();
      ent.velocity.x = chaseDir.x * maxSprintSpeed;
      ent.velocity.z = chaseDir.z * maxSprintSpeed;
    }

    this.maybeStartHeaderPreJump(ent);
    // True 3D forehead contact header when ball actually reaches the player's head!
    if (this.canStrikeHeader3D(ent)) {
      const wantsGoalHeader = this.bufferedShootTimer > 0 || Math.abs(ent.position.x) > 28;
      this.bufferedShootTimer = 0;
      this.executeAerialHeader(ent, wantsGoalHeader);
      return;
    }

    // Instant CTRL Shoot execution — overrides dribble touch cooldown whenever ball is within boot-strike reach (<= 1.18m)!
    if (
      this.bufferedShootTimer > 0 &&
      horizDistToBall <= 1.18 &&
      this.ball.position.y <= 0.92 &&
      (this.ball.lastTouchTeam === 'home' || horizDistToBall <= 0.72)
    ) {
      this.bufferedShootTimer = 0;
      this.executeShot(ent, 0.80, aimDir);
      return;
    }

    // Buffered Pass / Through / Cross execution — overrides minor dribble touch cooldown within <= 0.92m!
    if (
      this.bufferedPassKind &&
      this.bufferedPassTimer > 0 &&
      horizDistToBall <= 0.92 &&
      this.ball.position.y <= 0.72 &&
      (this.ball.lastTouchTeam === 'home' || horizDistToBall <= 0.62)
    ) {
      const kind = this.bufferedPassKind;
      this.bufferedPassKind = null;
      this.bufferedPassTimer = 0;
      const receiver = this.pickBestTeammateForPass(ent, aimDir, kind !== 'ground');
      this.executePass(ent, receiver, kind, aimDir);
      return;
    }

    // Mid-height chest/thigh trap down onto the boots (0.58m..1.18m) when ball touches the torso!
    if (
      horizDistToBall <= 0.45 &&
      this.ball.position.y > 0.58 &&
      this.ball.position.y < 1.20 &&
      ent.actionCooldown <= 0
    ) {
      this.cushionMidAirTrapToFeet(ent);
      return;
    }
    // Physical boot-to-ball contact for close-control dribble touch (<= 0.56m horizontally & <= 0.58m height)
    const canTouch = horizDistToBall <= 0.56 && this.ball.position.y <= 0.58 && ent.actionCooldown <= 0;

    if (canTouch) {
      this.executeDribbleTouch(ent);
    } else if (
      horizDistToBall <= 0.85 &&
      this.ball.position.y <= 0.62 &&
      input.passTriggered &&
      ent.actionCooldown <= 0 &&
      this.ball.lastTouchTeam === 'away'
    ) {
      // Pressing Space/Pass while lunging right onto the opponent's ball triggers a standing tackle!
      this.attemptStandingTackle(ent);
    }
  }

  private stepAiPlayer(ent: MatchPlayerEntity, dt: number): void {
    if (ent.slot.role === 'GK') {
      this.stepGoalkeeperAi(ent, dt);
      return;
    }

    const isHome = ent.teamSide === 'home';
    const attackDir: 1 | -1 = isHome ? 1 : -1;
    const team = isHome ? this.homeTeam : this.awayTeam;
    const hasTeamPossession = this.ball.lastTouchTeam === ent.teamSide;
    const teamPossRatio = isHome ? this.smoothedHomePossession : 1.0 - this.smoothedHomePossession;

    const distToBall = Math.hypot(ent.position.x - this.ball.position.x, ent.position.z - this.ball.position.z);
    const keeperLocked = this.isBallLockedByKeeper();
    const aerialIntercept = keeperLocked ? null : this.predictAerialHeadIntercept();

    // Determine whether the ball is actively heading toward this player OR open space gives them a real chance to win it!
    const ballHorizSpd = Math.hypot(this.ball.velocity.x, this.ball.velocity.z);
    const futureLookT = ballHorizSpd > 2.4 ? 0.68 : 0.22;
    const futureSpotX = aerialIntercept ? aerialIntercept.x : this.ball.position.x + this.ball.velocity.x * futureLookT;
    const futureSpotZ = aerialIntercept ? aerialIntercept.z : this.ball.position.z + this.ball.velocity.z * futureLookT;
    const distToFutureSpot = Math.hypot(ent.position.x - futureSpotX, ent.position.z - futureSpotZ);

    // A teammate has the ball at his feet: nobody else chases it. (A dribbled ball moves with its carrier, so
    // to everyone ahead of him it used to look like "the ball is coming at me" and the whole team ran at him.)
    const mateCarrier = keeperLocked ? null : this.findTeammateCarrier(ent);
    const supportingCarrier = !!mateCarrier && !ent.activeOverride;

    // The ball is coming my way: only the first teammate in its path goes to meet it (several used to run at
    // the same spot, and half the team ended up around the ball)
    const ballHeadingTowardMe =
      !mateCarrier &&
      !keeperLocked &&
      this.isBallHeadingToward(ent, futureSpotX, futureSpotZ) &&
      !this.entities.some(
        (m) =>
          m !== ent &&
          m.teamSide === ent.teamSide &&
          m.slot.role !== 'GK' &&
          Math.hypot(m.position.x - this.ball.position.x, m.position.z - this.ball.position.z) < distToBall &&
          this.isBallHeadingToward(m, futureSpotX, futureSpotZ)
      );

    const isClosestOnTeam =
      !keeperLocked && !mateCarrier && this.isClosestOutfieldToBall(ent, { x: futureSpotX, z: futureSpotZ });

    let nearestOppToSpot = 99;
    for (const other of this.entities) {
      if (other.teamSide === ent.teamSide) continue;
      const od = Math.hypot(other.position.x - futureSpotX, other.position.z - futureSpotZ);
      if (od < nearestOppToSpot) nearestOppToSpot = od;
    }
    // Open-space ball opportunity: open lane between player & ball and real chance to grab it faster than opponents!
    const hasOpenSpaceChance =
      !keeperLocked &&
      isClosestOnTeam &&
      (distToFutureSpot < 15.5 || distToFutureSpot <= nearestOppToSpot + 2.8);

    // Pre-jump only when descending ball is 0.18s away, and strike header ONLY on true 3D forehead contact!
    if (!keeperLocked) {
      this.maybeStartHeaderPreJump(ent);
    }
    if (!keeperLocked && this.canStrikeHeader3D(ent)) {
      this.executeAerialHeader(ent, attackDir * ent.position.x > 22);
    } else if (
      !keeperLocked &&
      distToBall <= 0.44 &&
      this.ball.position.y > 0.58 &&
      this.ball.position.y < 1.20 &&
      ent.actionCooldown <= 0
    ) {
      // Chest / thigh trap down onto the boots before kicking!
      this.cushionMidAirTrapToFeet(ent);
    } else if (!keeperLocked && ent.actionCooldown <= 0 && this.ball.position.y <= 0.58) {
      const opponentHasBall = this.ball.lastTouchTeam !== null && this.ball.lastTouchTeam !== ent.teamSide;
      // The dribble carrier keeps the ball ~0.5-0.9 m ahead (close control), so he must be able to decide
      // (pass / take on) at that range too; with the old 0.50 m gate he rarely could and just circled.
      const isMyDribble = this.dribbleCarrierId === ent.profile.id && distToBall <= 1.0;
      const opponentCarrier = opponentHasBall ? this.findCurrentBallCarrier(ent.teamSide === 'home' ? 'away' : 'home') : null;
      if (opponentHasBall && distToBall <= 0.74 && opponentCarrier) {
        // Lunging boot reach during standing tackle (only when an opponent really has the ball)
        this.attemptStandingTackle(ent);
      } else if (opponentHasBall && !opponentCarrier && distToBall <= 0.5) {
        // Loose ball last touched by the opponent: just collect it, no tackle
        this.evaluateAiOnBallAction(ent, attackDir);
      } else if (!opponentHasBall && (distToBall <= 0.50 || isMyDribble)) {
        // True physical boot-on-ball contact (0.34m foot reach + 0.14m ball radius = ~0.48..0.50m — NEVER half a meter away!)
        this.evaluateAiOnBallAction(ent, attackDir);
      }
    }

    // Calm off-ball micro-stroll / ball-watching timer (decremented by real dt, every 5..9 seconds — NO frantic pacing!)
    ent.wanderTimer -= dt;
    if (ent.wanderTimer <= 0) {
      ent.wanderTimer = 4.8 + Math.random() * 4.2;
      // 60% of the time stand still & watch the ball; 40% take a slow 1.0..1.8m walking adjustment
      if (Math.random() < 0.40) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 1.0 + Math.random() * 0.85;
        ent.wanderOffset.x = Math.cos(ang) * rad;
        ent.wanderOffset.z = Math.sin(ang) * rad;
      } else {
        ent.wanderOffset.x = 0;
        ent.wanderOffset.z = 0;
      }
    }

    // Periodic Utility AI target update (reaction frequency scaled by Reactions stat)
    ent.aiThinkTimer -= dt;
    if (ent.aiThinkTimer <= 0) {
      const reactionDelay = 0.28 - (ent.profile.attributes.reactions / 100) * 0.20;
      ent.aiThinkTimer = Math.max(0.08, reactionDelay);

      const effLine = Math.max(
        0.15,
        Math.min(0.9, team.tactics.defensiveLine + (isHome ? this.coachedLineBonus : 0))
      );
      const effPress = Math.max(
        0.1,
        Math.min(1.0, team.tactics.pressIntensity + (isHome ? this.coachedPressBonus : 0))
      );

      const anchor = computeDynamicWorldAnchor(
        ent.slot,
        attackDir,
        this.ball.position.x,
        this.ball.position.z,
        teamPossRatio,
        effLine,
        team.tactics.width
      );

      let tx = anchor.x + ent.positionalOffset.dx * attackDir;
      let tz = anchor.z + ent.positionalOffset.dz;

      const ov = ent.activeOverride;
      const habits = ent.profile.habits;
      let supportRun = false;

      if (ov?.intent === 'MAKE_RUN_BEHIND') {
        tx = Math.min(PITCH_LENGTH / 2 - 4, Math.max(this.ball.position.x * attackDir + 15, 18)) * attackDir;
        tz = anchor.z * 0.72;
      } else if (ov?.intent === 'OVERLAP_WING') {
        tx = Math.min(PITCH_LENGTH / 2 - 5, this.ball.position.x * attackDir + 14) * attackDir;
        tz = Math.sign(ent.position.z || 1) * (PITCH_WIDTH / 2 - 3.5);
      } else if (ov?.intent === 'MAN_MARK') {
        const opp = this.pickOpponentToMark(ent, ov.markOpponentNumber);
        if (opp) {
          tx = opp.position.x - attackDir * 1.2;
          tz = opp.position.z;
        }
      } else if (mateCarrier) {
        // Get open for a pass: forwards attack the space toward goal (onside), midfielders offer an angle,
        // defenders hold the shape behind the ball.
        const spot = this.computeSupportSpot(ent, mateCarrier, attackDir, tx, tz);
        tx = spot.x;
        tz = spot.z;
      } else if (isClosestOnTeam || ballHeadingTowardMe) {
        // Primary ball winner or target receiver runs directly to meet/win the ball!
        tx = futureSpotX;
        tz = futureSpotZ;
      } else if (!keeperLocked && distToBall < 14.0 && this.isSecondClosestOutfieldToBall(ent)) {
        // Nearby 2nd teammate offers a calm 6m passing/cover angle without crowding
        const sideSign = ent.slot.normZ >= 0 ? 1 : -1;
        tx = this.ball.position.x - attackDir * (hasTeamPossession ? 4.2 : 5.6);
        tz = Math.max(-PITCH_WIDTH / 2 + 3, Math.min(PITCH_WIDTH / 2 - 3, this.ball.position.z + sideSign * 6.0));
      } else if (hasTeamPossession && !keeperLocked) {
        // Our ball (a pass on its way, a loose ball we touched last): spread out for the next pass like when a
        // teammate carries it, measured from where the ball is going. Forwards run toward the opponents' goal.
        const spot = this.computeSupportSpot(ent, { position: { x: futureSpotX, z: futureSpotZ } }, attackDir, tx, tz);
        tx = spot.x;
        tz = spot.z;
        supportRun = true;
        // eager strikers sometimes push half a step past the offside line (one second in five, a steady target)
        const flirtPhase = (this.matchSecondsElapsed + ent.profile.id.charCodeAt(ent.profile.id.length - 1)) % 5;
        if (ent.slot.role === 'ST' && this.offsideCooldown <= 0 && flirtPhase < 1) {
          const defLineX = this.computeSecondLastDefenderX(isHome ? 'away' : 'home');
          tx = defLineX + attackDir * 1.0;
        }
      } else if (
        !hasTeamPossession &&
        distToBall < 11 * effPress + Math.max(0, habits.pressIntensity * 3.5) &&
        this.countTeammatesCloserToBall(ent) < 3
      ) {
        // Close lane cover when the ball enters his zone: only the three nearest press, the rest keep the shape
        tx = tx * 0.65 + this.ball.position.x * 0.35;
        tz = tz * 0.65 + this.ball.position.z * 0.35;
      }

      if (!isClosestOnTeam && !ballHeadingTowardMe && !ov && !mateCarrier && !supportRun) {
        tx += ent.wanderOffset.x;
        tz += ent.wanderOffset.z;
      }

      ent.targetPos.set(
        Math.max(-PITCH_LENGTH / 2 + 1.5, Math.min(PITCH_LENGTH / 2 - 1.5, tx)),
        0,
        Math.max(-PITCH_WIDTH / 2 + 1.5, Math.min(PITCH_WIDTH / 2 - 1.5, tz))
      );
    }

    // The dribble carrier runs where he is going (the ball is kept in front of him by close control).
    // Chasing the ball here closed a loop (facing -> ball spot -> target -> facing) that made him spin.
    if (!keeperLocked && this.dribbleCarrierId === ent.profile.id && distToBall < 1.9) {
      const sp = Math.hypot(ent.velocity.x, ent.velocity.z);
      const dirX = sp > 1.0 ? ent.velocity.x / sp : attackDir;
      const dirZ = sp > 1.0 ? ent.velocity.z / sp : 0;
      ent.targetPos.set(
        Math.max(-PITCH_LENGTH / 2 + 0.8, Math.min(PITCH_LENGTH / 2 - 0.8, ent.position.x + dirX * 2.2)),
        0,
        Math.max(-PITCH_WIDTH / 2 + 0.8, Math.min(PITCH_WIDTH / 2 - 0.8, ent.position.z + dirZ * 2.2))
      );
    } else if (!keeperLocked && (isClosestOnTeam || ballHeadingTowardMe) && !aerialIntercept && distToBall < 3.8) {
      // Within 3.8m of a low ball, primary ball winner tracks exact live ball position every frame right onto his boots!
      const microLead = Math.min(0.10, distToBall * 0.035);
      ent.targetPos.set(
        Math.max(-PITCH_LENGTH / 2 + 0.8, Math.min(PITCH_LENGTH / 2 - 0.8, this.ball.position.x + this.ball.velocity.x * microLead)),
        0,
        Math.max(-PITCH_WIDTH / 2 + 0.8, Math.min(PITCH_WIDTH / 2 - 0.8, this.ball.position.z + this.ball.velocity.z * microLead))
      );
    }

    // Realistic Football Pacing:
    // Off-ball players far from the action mostly stand watching where the ball is heading or walk calmly!
    // Players ONLY run/sprint when the ball comes toward them, when they have an open-space chance to win the ball, or on an explicit tactical run!
    const toTarget = new THREE.Vector3().subVectors(ent.targetPos, ent.position).setY(0);
    const dist = toTarget.length();
    const attrs = ent.profile.attributes;
    const staminaFactor = 0.72 + 0.28 * (ent.stamina / 100);
    const conserve = ent.activeOverride?.intent === 'CONSERVE_STAMINA';

    const walkCap = 1.38 * staminaFactor;
    const maxJog = (4.3 + (attrs.sprintSpeed / 100) * 1.5) * staminaFactor;
    const maxSp = (6.1 + (attrs.sprintSpeed / 100) * 2.8) * staminaFactor;

    const explicitVoiceRun =
      ent.activeOverride?.intent === 'MAKE_RUN_BEHIND' ||
      ent.activeOverride?.intent === 'OVERLAP_WING' ||
      ent.activeOverride?.intent === 'SHOOT_NOW';
    const emergencyGoalCover =
      !hasTeamPossession &&
      !keeperLocked &&
      ent.slot.group === 'DEF' &&
      (this.ball.position.x * attackDir < -PITCH_LENGTH * 0.24) &&
      distToBall < 14.0;

    const shouldRunForBall =
      !keeperLocked && (isClosestOnTeam || ballHeadingTowardMe || hasOpenSpaceChance || explicitVoiceRun || emergencyGoalCover);

    let speedLimit: number;
    let stopRadius: number;
    const runAheadM = (ent.targetPos.x - ent.position.x) * attackDir;
    // our ball without a carrier (a pass on its way, a loose ball): the same runs into space as for a carrier
    const possessionSupport =
      !mateCarrier && hasTeamPossession && !keeperLocked && !isClosestOnTeam && !ballHeadingTowardMe && !ent.activeOverride;
    const supportingPlay = supportingCarrier || possessionSupport;
    const supportSprint =
      supportingPlay && ent.slot.group !== 'DEF' && runAheadM > 6 && dist > 8 && !conserve && ent.stamina > 25;
    if (shouldRunForBall) {
      const sprintTrigger =
        hasOpenSpaceChance ||
        ballHeadingTowardMe ||
        explicitVoiceRun ||
        (isClosestOnTeam && distToFutureSpot > 2.2) ||
        emergencyGoalCover;
      speedLimit = sprintTrigger && !conserve && ent.stamina > 10 ? maxSp : maxJog;
      stopRadius = 0.05;
    } else if (supportingPlay) {
      // Moving into space for a pass: forward runs are real runs, small adjustments are a jog or walk
      speedLimit = supportSprint ? maxSp * 0.92 : dist > 2.5 ? maxJog : walkCap * 1.3;
      stopRadius = 0.7;
    } else if (distToBall > 22.0) {
      // Far from ball: mostly stand & watch where the ball is heading, or walk calmly into shape!
      speedLimit = dist > 10.5 ? 2.15 : walkCap;
      stopRadius = 1.55;
    } else if (distToBall > 13.0) {
      // Mid-distance: calm walking or gentle positional trot if out of shape
      speedLimit = dist > 6.5 ? Math.min(3.1, maxJog * 0.65) : walkCap * 1.12;
      stopRadius = 1.05;
    } else {
      // Active nearby support zone: walk for small shifts, support jog when opening a passing lane
      speedLimit = dist > 3.6 ? Math.min(4.2, maxJog * 0.85) : walkCap * 1.20;
      stopRadius = 0.65;
    }

    const urgentSprint = shouldRunForBall && speedLimit > maxJog + 0.1;

    if (dist > stopRadius) {
      toTarget.normalize();

      // Local personal-space avoidance steering so players naturally sidestep around bodies instead of clinching!
      // (Disabled against opponents when closing in < 2.5m on the ball so the chaser runs all the way to boot contact!)
      let avoidX = 0;
      let avoidZ = 0;
      const closingOnBall = (isClosestOnTeam || ballHeadingTowardMe) && distToBall < 2.5;
      const avoidRadius = isClosestOnTeam ? 1.05 : 1.65;
      for (const other of this.entities) {
        if (other === ent) continue;
        if (closingOnBall && other.teamSide !== ent.teamSide) continue;
        const dx = ent.position.x - other.position.x;
        const dz = ent.position.z - other.position.z;
        const d = Math.hypot(dx, dz);
        if (d < avoidRadius && d > 0.0001) {
          const weight = ((avoidRadius - d) / avoidRadius) * (other.teamSide === ent.teamSide ? 1.35 : 0.85);
          // Add radial repulsion + slight tangential sidestep so head-on paths curve cleanly past shoulders!
          const invD = 1 / d;
          const rx = dx * invD;
          const rz = dz * invD;
          const sideSign = ent.profile.id > other.profile.id ? 1 : -1;
          avoidX += (rx * 0.8 + -rz * 0.45 * sideSign) * weight;
          avoidZ += (rz * 0.8 + rx * 0.45 * sideSign) * weight;
        }
      }
      toTarget.x += avoidX;
      toTarget.z += avoidZ;
      if (toTarget.lengthSq() > 0.0001) {
        toTarget.normalize();
      }

      const desiredSpeed = shouldRunForBall
        ? Math.min(speedLimit, Math.max(2.0, dist * 2.6))
        : Math.min(speedLimit, Math.max(0.95, dist * 0.85));
      const accel = shouldRunForBall
        ? 7.5 + (attrs.acceleration / 100) * 6.5
        : supportingCarrier
        ? 5.0 + (attrs.acceleration / 100) * 3.0
        : 4.2;
      ent.velocity.x += (toTarget.x * desiredSpeed - ent.velocity.x) * Math.min(1, accel * dt);
      ent.velocity.z += (toTarget.z * desiredSpeed - ent.velocity.z) * Math.min(1, accel * dt);
      if ((urgentSprint || supportSprint) && !conserve) {
        ent.stamina = Math.max(5, ent.stamina - dt * (1.7 - (attrs.stamina / 100) * 0.85));
      }
    } else {
      // Smoothly settle to stand & watch where the ball is heading inside arrival zone!
      ent.velocity.multiplyScalar(Math.max(0, 1 - 9 * dt));
      if (ent.velocity.lengthSq() < 0.02) ent.velocity.set(0, 0, 0);
      ent.stamina = Math.min(100, ent.stamina + dt * 0.75);
    }

    this.integrateEntityMotion(ent, dt);
  }

  private executeAerialHeader(ent: MatchPlayerEntity, goForGoal: boolean): void {
    const attackDir: 1 | -1 = ent.teamSide === 'home' ? 1 : -1;
    this.consecutiveHeaders++;

    // If player didn't pre-jump (e.g. fast face/chest-level cross), trigger crisp Header action right at forehead impact!
    if (ent.athlete.currentClip !== 'Header') {
      ent.airborneVelY = Math.max(ent.airborneVelY, 1.55 + (ent.profile.attributes.jumping / 100) * 0.75);
      ent.athlete.setClip('Header', 1.30, true);
    }
    ent.actionCooldown = 0.72;

    let target: THREE.Vector3;
    let power: number;
    let outVy: number;

    if (goForGoal) {
      target = new THREE.Vector3(
        attackDir * (PITCH_LENGTH / 2),
        0.35,
        (Math.random() - 0.5) * (GOAL_WIDTH * 0.76)
      );
      power = 15.5 + ((ent.profile.attributes.jumping + ent.profile.attributes.strength) / 200) * 6.5;
      const roll = Math.random();
      if (roll < 0.68) {
        // Classic downward power header bounced into the turf / bottom corner!
        outVy = -2.4 - Math.random() * 2.5;
      } else if (roll < 0.90) {
        // Direct downward-angled header into mid-goal
        outVy = -0.7 - Math.random() * 1.0;
      } else {
        // Gentle looping top-corner header
        outVy = 0.4 + Math.random() * 0.7;
      }
    } else {
      const mate = this.pickBestTeammateForPass(ent, new THREE.Vector3(attackDir, 0, 0), true);
      target = mate ? mate.position.clone() : new THREE.Vector3(ent.position.x + attackDir * 12, 0.2, ent.position.z);
      // Break endless aerial header chains: cushion/nod the ball DOWNWARDS to a teammate's feet on the grass!
      const cushionDownToFeet = this.consecutiveHeaders >= 2 || Math.random() < 0.78;
      if (cushionDownToFeet) {
        power = 9.2 + Math.random() * 3.4;
        outVy = -2.1 - Math.random() * 1.8;
      } else {
        // First-touch defensive clearing header forward (never popping high vertically)
        power = 13.5 + Math.random() * 2.5;
        outVy = 1.0 + Math.random() * 1.2;
      }
    }

    const dir = new THREE.Vector3().subVectors(target, this.ball.position).setY(0).normalize();
    // Place ball right on the outside of the forehead sphere so rebound is 100% flush with the head!
    const hScale = ent.profile.appearance.heightCm / 180;
    const headY = 1.63 * hScale + ent.airborneY;
    this.ball.position.set(
      ent.position.x + dir.x * 0.28,
      Math.max(1.22, Math.min(2.45, headY)),
      ent.position.z + dir.z * 0.28
    );

    this.ball.recordTouch(ent.profile.id, ent.teamSide);
    this.recordOffsideSnapshot(ent);
    this.ball.velocity.set(dir.x * power, outVy, dir.z * power);
    this.ball.spin.set(0, 0, 0);
    ent.facingYaw = Math.atan2(dir.x, dir.z);
    ent.athlete.root.rotation.y = ent.facingYaw;
    this.sound.playKick(0.72);
    if (goForGoal) {
      this.sound.triggerCrowdReaction('shot');
      this.stadium.triggerCrowdEvent('SHOT', ent.teamSide);
    }
  }

  /** `lat` = where the ball will be, sideways from the keeper in his own frame (m, + = his right). */
  private pickGoalkeeperSaveClip(ballY: number, lat: number): { clip: AnimClipName; jumpVelY: number; diveBurst: number } {
    const absDz = Math.abs(lat);
    const isKeeperLeft = lat < 0;

    // 1. Wide lateral shots (> 0.75 m to the side): match LOW grass-skimming dive vs HIGH soaring top-corner flying dive!
    if (absDz > 0.75) {
      if (ballY < 0.96) {
        return {
          clip: isKeeperLeft ? 'KeeperDiveLowLeft' : 'KeeperDiveLowRight',
          jumpVelY: 0.0,
          diveBurst: 4.8,
        };
      }
      return {
        clip: isKeeperLeft ? 'DiveLeft' : 'DiveRight',
        jumpVelY: 1.35 + Math.min(1.45, Math.max(0, ballY - 0.96) * 0.95),
        diveBurst: 5.2,
      };
    }

    // 2. Central / near-central high balls (> 1.62m): vertical two-handed crossbar leap!
    if (ballY > 1.62) {
      return {
        clip: 'KeeperJumpHigh',
        jumpVelY: 2.15 + Math.min(1.15, (ballY - 1.62) * 0.85),
        diveBurst: 2.2,
      };
    }

    // 3. Central waist/chest/face shots (0.72m .. 1.62m): W-glove chest basket catch!
    if (ballY >= 0.72) {
      return {
        clip: 'KeeperCatchChest',
        jumpVelY: 0.45,
        diveBurst: 1.2,
      };
    }

    // 4. Central low grounders (< 0.72m): fast K-block knee drop & low two-hand ground scoop!
    return {
      clip: 'KeeperSaveLowCenter',
      jumpVelY: 0.0,
      diveBurst: 1.0,
    };
  }

  private launchKeeperAerialKick(gk: MatchPlayerEntity, isGoalKick: boolean): void {
    const attackDir: 1 | -1 = gk.teamSide === 'home' ? 1 : -1;
    // Target a forward/midfielder upfield so the booming aerial ball sets up an authentic midfield header contest!
    const candidates = this.entities.filter(
      (e) => e.teamSide === gk.teamSide && e.slot.role !== 'GK' && (e.position.x - gk.position.x) * attackDir > 18
    );
    const receiver =
      candidates.length > 0
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : this.pickBestTeammateForPass(gk, new THREE.Vector3(attackDir, 0, 0), true);

    const targetPos = receiver
      ? receiver.position.clone().add(new THREE.Vector3(attackDir * 3.5, 0, (Math.random() - 0.5) * 4.0))
      : new THREE.Vector3(gk.position.x + attackDir * 38, 0, (Math.random() - 0.5) * 18);

    const delta = new THREE.Vector3().subVectors(targetPos, gk.position).setY(0);
    const dist = Math.max(24, Math.min(54, delta.length()));
    const dir = delta.normalize();

    // Place ball 0.88m clearly in front of the goalkeeper's kicking leg so it NEVER clips or sticks to his shins!
    const releaseY = isGoalKick ? 0.24 : 0.64;
    this.ball.position.set(gk.position.x + dir.x * 0.88, releaseY, gk.position.z + dir.z * 0.88);

    const horizSpeed = Math.min(23.5, 14.0 + dist * 0.21);
    const flightT = (dist / horizSpeed) * 1.08;
    const vy = Math.min(11.8, Math.max(7.4, (1.85 - releaseY + 0.5 * 9.81 * flightT * flightT) / flightT));

    this.consecutiveHeaders = 0;
    this.ball.recordTouch(gk.profile.id, gk.teamSide);
    this.ball.velocity.set(dir.x * horizSpeed, vy, dir.z * horizSpeed);
    this.ball.spin.set(0, (Math.random() - 0.5) * 4.5, 0);

    gk.facingYaw = Math.atan2(dir.x, dir.z);
    gk.athlete.root.rotation.y = gk.facingYaw;
    gk.gkKickImmunity = 1.35;
    gk.actionCooldown = 0.90;
    this.sound.playKick(isGoalKick ? 0.98 : 0.92);
    this.learning.recordPassAttempt(gk.profile, true, false);
  }

  /** A team-mate in front of the keeper, minDist..maxDist away, with no opponent within 6 m of him. */
  private pickKeeperShortOption(gk: MatchPlayerEntity, minDist: number, maxDist: number): MatchPlayerEntity | null {
    const attackDir: 1 | -1 = gk.teamSide === 'home' ? 1 : -1;
    let best: MatchPlayerEntity | null = null;
    let bestScore = -Infinity;
    for (const m of this.entities) {
      if (m.teamSide !== gk.teamSide || m.slot.role === 'GK') continue;
      const d = m.position.distanceTo(gk.position);
      if (d < minDist || d > maxDist || (m.position.x - gk.position.x) * attackDir < 3) continue;
      const free = this.distanceToNearestOpponent(m);
      if (free < 6) continue;
      const score = free - d * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  /**
   * Is the ball at the keeper's gloves (within gloveR), or against his arms/body (the hips-to-gloves line, bodyR
   * thick), or his legs and trunk when standing? Shots are only saved on contact, so the ball never jumps to him.
   */
  private ballMeetsKeeperBody(gk: MatchPlayerEntity, gloveR = 0.5, bodyR = 0.42): boolean {
    const b = this.ball.position;
    const gloves = new THREE.Vector3();
    if (!gk.athlete.getHeldBallPoint?.(gloves)) {
      return Math.hypot(b.x - gk.position.x, b.z - gk.position.z) < 0.6 + gloveR && b.y < 1.9 + gk.airborneY;
    }
    if (gloves.distanceTo(b) < gloveR) return true;
    const a = new THREE.Vector3(gk.position.x, 0.35 + gk.airborneY, gk.position.z);
    const ab = gloves.clone().sub(a);
    const t = Math.max(0, Math.min(1, b.clone().sub(a).dot(ab) / Math.max(1e-4, ab.lengthSq())));
    if (a.addScaledVector(ab, t).distanceTo(b) < bodyR) return true;
    return Math.hypot(b.x - gk.position.x, b.z - gk.position.z) < bodyR + 0.05 && b.y < 1.7 + gk.airborneY;
  }

  /**
   * A beaten keeper who still gets something on it: the ball loses pace and changes line a little off his gloves
   * or body, and goes in all the same (only if the new line really ends in the goal; otherwise it is left alone).
   * The goal stays the shooter's: the touch is not recorded.
   */
  private squirmPastKeeper(gk: MatchPlayerEntity, ownGoalX: number): boolean {
    const ball = this.ball;
    const v0 = ball.velocity.clone();
    const s0 = ball.spin.clone();
    // at his body (not out at full stretch): it pops up off his gloves and loops over his shoulder in behind him
    const lat = Math.abs(
      (ball.position.x - gk.position.x) * -Math.cos(gk.facingYaw) +
        (ball.position.z - gk.position.z) * Math.sin(gk.facingYaw)
    );
    const atBody = lat < 0.65;
    for (let attempt = 0; attempt < 3; attempt++) {
      const keep = atBody ? 0.18 + Math.random() * 0.1 : 0.55 + Math.random() * 0.25;
      ball.velocity.set(
        v0.x * keep,
        atBody
          ? Math.max(0, v0.y * keep) + 3.6 + Math.random() * 1.4
          : v0.y * keep + (ball.position.y > 1.2 ? 0.6 : 0.2) * Math.random(),
        v0.z * keep + (Math.random() - 0.5) * 2.4
      );
      ball.spin.copy(s0).multiplyScalar(0.25);
      const end = ball.predictPlaneCrossing(ownGoalX, 2.5);
      if (end && Math.abs(end.z) < GOAL_WIDTH / 2 - 0.15 && end.y < GOAL_HEIGHT - 0.12) {
        this.sound.playKick(0.32);
        this.sound.triggerCrowdReaction('gasp');
        return true;
      }
    }
    ball.velocity.copy(v0);
    ball.spin.copy(s0);
    return false;
  }

  /** A shot that hits the keeper's body: it rebounds into play in front of him (a block, not a catch or a corner). */
  private blockOffKeeper(gk: MatchPlayerEntity, attackDir: 1 | -1): void {
    const ball = this.ball;
    const pace = ball.velocity.length();
    ball.velocity.set(
      attackDir * (2.5 + Math.min(6, pace * 0.18) + Math.random() * 2.5),
      0.6 + Math.random() * 2.4,
      (Math.random() - 0.5) * 7
    );
    ball.spin.set(0, 0, 0);
    this.sound.playKick(0.55);
    gk.gkKickImmunity = Math.max(gk.gkKickImmunity, 0.5);
    gk.actionCooldown = Math.max(gk.actionCooldown, 0.6);
  }

  private stepGoalkeeperAi(gk: MatchPlayerEntity, dt: number): void {
    const attackDir: 1 | -1 = gk.teamSide === 'home' ? 1 : -1;
    const ownGoalX = -attackDir * (PITCH_LENGTH / 2);
    const ball = this.ball;

    // --- SPECIALIZED GK DISTRIBUTION & PLACED START-KICK (GOAL KICK) PHASES ---
    if (gk.gkPhase === 'HOLDING_SAVE') {
      gk.gkPhaseTimer -= dt;
      gk.velocity.multiplyScalar(Math.max(0, 1 - 4.2 * dt));
      this.integrateEntityMotion(gk, dt, true);
      if (gk.athlete.isOneShotActive) {
        // still diving, lying or getting up: the distribution waits until he is on his feet
        gk.gkPhaseTimer = Math.max(gk.gkPhaseTimer, 0.5);
      } else {
        // up with the ball held at his chest, turning upfield
        gk.athlete.setCarryPose?.(true);
        let d = Math.atan2(attackDir, 0) - gk.facingYaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        gk.facingYaw += d * Math.min(1, dt * 5);
        gk.athlete.root.rotation.y = gk.facingYaw;
      }
      if (gk.gkPhaseTimer <= 0) gk.athlete.setCarryPose?.(false);

      // The caught ball stays in his gloves through the dive, on the grass and while he gets up
      const held = new THREE.Vector3();
      if (gk.athlete.getHeldBallPoint?.(held)) {
        ball.position.set(held.x, Math.max(ball.radius, held.y), held.z);
        ball.velocity.set(0, 0, 0);
        ball.spin.set(0, 0, 0);
      }
      const riseProgress = Math.max(0, Math.min(1, 1 - gk.gkPhaseTimer / 0.78));
      const startH =
        gk.gkSavedClip === 'KeeperSaveLowCenter' ||
        gk.gkSavedClip === 'KeeperDiveLowLeft' ||
        gk.gkSavedClip === 'KeeperDiveLowRight'
          ? 0.24
          : gk.gkSavedClip === 'KeeperJumpHigh'
          ? 1.55
          : 1.08;
      const holdY = startH + (1.12 - startH) * riseProgress + gk.airborneY * 0.75;
      if (!gk.athlete.getHeldBallPoint) {
        ball.position.set(
          gk.position.x + Math.sin(gk.facingYaw) * 0.42,
          Math.max(ball.radius, holdY),
          gk.position.z + Math.cos(gk.facingYaw) * 0.42
        );
        ball.velocity.set(0, 0, 0);
        ball.spin.set(0, 0, 0);
      }

      if (gk.gkPhaseTimer <= 0) {
        // A free team-mate close by gets the ball thrown to him; otherwise the keeper punts it upfield.
        const throwTo = Math.random() < 0.65 ? this.pickKeeperShortOption(gk, 9, 30) : null;
        if (throwTo) {
          gk.gkShortTargetId = throwTo.profile.id;
          gk.facingYaw = Math.atan2(throwTo.position.x - gk.position.x, throwTo.position.z - gk.position.z);
          gk.athlete.root.rotation.y = gk.facingYaw;
          gk.velocity.set(0, 0, 0);
          gk.athlete.setClip('ThrowIn', 1.15, true);
          gk.gkPhase = 'THROWING';
          gk.gkPhaseTimer = 0.62;
          return;
        }
        // Stand up facing downfield and punt / shoot the ball high away upfield!
        gk.facingYaw = Math.atan2(attackDir, 0);
        gk.athlete.root.rotation.y = gk.facingYaw;
        gk.velocity.set(attackDir * 1.65, 0, 0);
        gk.athlete.setClip('KeeperPunt', 1.06, true);
        gk.gkPhase = 'PUNTING';
        gk.gkPhaseTimer = 0.44;
      }
      return;
    }

    if (gk.gkPhase === 'PUNTING') {
      gk.gkPhaseTimer -= dt;
      this.integrateEntityMotion(gk, dt, true);

      // Ball drops smoothly from keeper's guide hand right onto his swinging volley boot!
      const drop01 = Math.max(0, Math.min(1, 1 - gk.gkPhaseTimer / 0.44));
      ball.position.set(
        gk.position.x + attackDir * (0.44 + drop01 * 0.22),
        Math.max(0.38, 1.10 - drop01 * 0.64),
        gk.position.z - attackDir * 0.10
      );
      ball.velocity.set(0, 0, 0);

      if (gk.gkPhaseTimer <= 0) {
        gk.gkPhase = 'READY';
        this.launchKeeperAerialKick(gk, false);
      }
      return;
    }

    if (gk.gkPhase === 'THROWING') {
      // overarm throw: the ball goes back over the head, then is released toward the team-mate
      gk.gkPhaseTimer -= dt;
      gk.athlete.update(dt, ball.position);
      const target = this.entities.find((e) => e.profile.id === gk.gkShortTargetId);
      const prog = Math.max(0, Math.min(1, 1 - gk.gkPhaseTimer / 0.62));
      const fx = Math.sin(gk.facingYaw);
      const fz = Math.cos(gk.facingYaw);
      const reach = -0.25 + 0.75 * prog;
      ball.position.set(gk.position.x + fx * reach, 1.75 + 0.35 * Math.sin(prog * Math.PI), gk.position.z + fz * reach);
      ball.velocity.set(0, 0, 0);
      ball.spin.set(0, 0, 0);
      if (gk.gkPhaseTimer <= 0) {
        gk.gkPhase = 'READY';
        const aim = target
          ? target.position.clone().addScaledVector(target.velocity, 0.35)
          : new THREE.Vector3(gk.position.x + attackDir * 20, 0, gk.position.z);
        const d = new THREE.Vector3().subVectors(aim, ball.position).setY(0);
        const dist = Math.max(4, d.length());
        d.normalize();
        // a low, quick throw that bounces once and rolls to his feet
        const hs = Math.min(19, 8.5 + dist * 0.38);
        ball.velocity.set(d.x * hs, 2.2, d.z * hs);
        ball.recordTouch(gk.profile.id, gk.teamSide);
        this.consecutiveHeaders = 0;
        gk.gkKickImmunity = 1.0;
        gk.actionCooldown = 0.8;
        this.sound.playKick(0.3);
        this.learning.recordPassAttempt(gk.profile, true, false);
      }
      return;
    }

    if (gk.gkPhase === 'GOALKICK_SETUP') {
      // 1) Walk up to the ball and set it down (stand right behind it for a moment) ...
      const placeX = ball.position.x - attackDir * 0.55;
      const placeZ = ball.position.z;
      const toX = placeX - gk.position.x;
      const toZ = placeZ - gk.position.z;
      const to = Math.hypot(toX, toZ);
      if (to > 0.3) {
        const walkSpd = Math.min(5.5, Math.max(1.6, to * 2.0));
        gk.velocity.set((toX / to) * walkSpd, 0, (toZ / to) * walkSpd);
        gk.gkPhaseTimer = Math.max(gk.gkPhaseTimer, 0.55);
        this.integrateEntityMotion(gk, dt, true);
        return;
      }
      gk.velocity.set(0, 0, 0);
      gk.facingYaw = Math.atan2(ball.position.x - gk.position.x, ball.position.z - gk.position.z);
      gk.athlete.root.rotation.y = gk.facingYaw;
      gk.gkPhaseTimer -= dt;
      this.integrateEntityMotion(gk, dt, true);
      if (gk.gkPhaseTimer <= 0) {
        // short goal kick to a free centre-back now and then, otherwise long
        gk.gkShortTargetId = Math.random() < 0.4 ? this.pickKeeperShortOption(gk, 10, 26)?.profile.id ?? null : null;
        gk.gkPhase = 'GOALKICK_BACKSTEP';
        gk.gkPhaseTimer = 0.4; // pause once he has stepped back
      }
      return;
    }

    if (gk.gkPhase === 'GOALKICK_BACKSTEP') {
      // 2) ... then a few steps backwards, still facing the ball, to the start of his run-up.
      const target = this.entities.find((e) => e.profile.id === gk.gkShortTargetId);
      const aimX = target ? target.position.x - ball.position.x : attackDir;
      const aimZ = target ? target.position.z - ball.position.z : 0;
      const aimLen = Math.hypot(aimX, aimZ) || 1;
      const runUp = target ? 1.6 : 2.7;
      const setupX = ball.position.x - (aimX / aimLen) * runUp - (aimZ / aimLen) * 0.35;
      const setupZ = ball.position.z - (aimZ / aimLen) * runUp + (aimX / aimLen) * 0.35;
      const bx = setupX - gk.position.x;
      const bz = setupZ - gk.position.z;
      const bd = Math.hypot(bx, bz);
      gk.facingYaw = Math.atan2(ball.position.x - gk.position.x, ball.position.z - gk.position.z);
      gk.athlete.root.rotation.y = gk.facingYaw;
      if (bd > 0.12) {
        const step = Math.min(bd, 1.25 * dt);
        gk.position.x += (bx / bd) * step;
        gk.position.z += (bz / bd) * step;
        gk.athlete.root.position.copy(gk.position);
        gk.velocity.set(0, 0, 0);
        gk.athlete.setClip('Walk', -0.95, false); // the walk cycle played backwards = stepping back
        gk.athlete.update(dt, ball.position);
        return;
      }
      gk.athlete.setClip('KeeperReady', 1.0, false);
      gk.athlete.update(dt, ball.position);
      gk.gkPhaseTimer -= dt;
      if (gk.gkPhaseTimer <= 0) {
        // 3) run-up and strike
        gk.gkPhase = 'GOALKICK_STRIKE';
        gk.gkPhaseTimer = target ? 0.4 : 0.48;
        gk.athlete.setClip(target ? 'Pass' : 'KeeperGoalKick', 1.05, true);
        const runVec = new THREE.Vector3(
          ball.position.x - (aimX / aimLen) * 0.35 - gk.position.x,
          0,
          ball.position.z - (aimZ / aimLen) * 0.35 - gk.position.z
        );
        gk.velocity.set(runVec.x / gk.gkPhaseTimer, 0, runVec.z / gk.gkPhaseTimer);
      }
      return;
    }

    if (gk.gkPhase === 'GOALKICK_STRIKE') {
      gk.gkPhaseTimer -= dt;
      this.integrateEntityMotion(gk, dt, true);
      if (gk.gkPhaseTimer <= 0) {
        gk.gkPhase = 'READY';
        gk.velocity.multiplyScalar(0.25);
        const shortTo = this.entities.find((e) => e.profile.id === gk.gkShortTargetId);
        gk.gkShortTargetId = null;
        if (shortTo) {
          this.executePass(gk, shortTo, 'ground', new THREE.Vector3(attackDir, 0, 0), true, true);
          gk.gkKickImmunity = 1.0;
        } else {
          this.launchKeeperAerialKick(gk, true);
        }
      }
      return;
    }

    if (this.isBallLockedByKeeper()) {
      // Opposite GK calmly holds goal-line ready position while counterpart kicks
      gk.velocity.multiplyScalar(Math.max(0, 1 - 6 * dt));
      this.integrateEntityMotion(gk, dt, true);
      return;
    }

    const distBallFromGoalX = Math.abs(ball.position.x - ownGoalX);
    const curClip = gk.athlete.currentClip;
    // getting up off the grass: no saves, no running, until he is on his feet
    const gettingUp = GK_GETUP_CLIPS.has(curClip);
    const isPerformingSaveClip = GK_SAVE_CLIPS.has(curClip) || gettingUp;

    // 1. Dynamic Goal-Mouth Arc + Smooth Grounded Lateral Footwork
    const arcAdvance = Math.min(4.2, 1.35 + distBallFromGoalX * 0.052);
    const patrolSway =
      distBallFromGoalX < 40
        ? Math.sin(this.matchSecondsElapsed * 2.2 + (attackDir > 0 ? 0 : 1.9)) * 0.26
        : 0.0;
    const targetX = ownGoalX + attackDir * arcAdvance;
    const angleTrackZ = ball.position.z * (distBallFromGoalX < 24 ? 0.56 : 0.44) + patrolSway;
    const targetZ = Math.max(-GOAL_WIDTH * 0.46, Math.min(GOAL_WIDTH * 0.46, angleTrackZ));

    // 2. Proactive 3D Shot / Header / Cross Trajectory Prediction -> Height- & Direction-Matched GK Save Clip!
    const speedTowardGoal = attackDir === 1 ? -ball.velocity.x : ball.velocity.x;
    const is1v1Breakaway =
      distBallFromGoalX < 10.5 &&
      Math.abs(ball.position.z) < GOAL_WIDTH * 0.95 &&
      ball.lastTouchTeam !== null &&
      ball.lastTouchTeam !== gk.teamSide;

    let interceptingShot = false;
    // Loose-ball claim: GK rushes out to collect slow/loose balls inside his own penalty area when he's the best-placed player!
    const inOwnBox = distBallFromGoalX < 16.5 && Math.abs(ball.position.z) < 20.16;
    const ballHorizSpeed = Math.hypot(ball.velocity.x, ball.velocity.z);
    let nearestOppToBall = Infinity;
    let nearestMateToBall = Infinity;
    for (const e of this.entities) {
      if (e === gk) continue;
      const d = Math.hypot(e.position.x - ball.position.x, e.position.z - ball.position.z);
      if (e.teamSide === gk.teamSide) nearestMateToBall = Math.min(nearestMateToBall, d);
      else nearestOppToBall = Math.min(nearestOppToBall, d);
    }
    const gkDistToBall = Math.hypot(gk.position.x - ball.position.x, gk.position.z - ball.position.z);
    const looseRush =
      inOwnBox &&
      ball.position.y < 2.3 &&
      ballHorizSpeed < 11 &&
      gk.gkKickImmunity <= 0 &&
      ball.lastTouchPlayerId !== gk.profile.id &&
      nearestOppToBall > 0.75 &&
      gkDistToBall < nearestOppToBall + 2.5 &&
      gkDistToBall <= nearestMateToBall + 1.0;
    // A shot (or loose ball) coming at goal: where will it cross the line the keeper stands on? Simulated with the
    // ball's real drag and curl, at his own depth (he may be off his line).
    const ballFree = ballHorizSpeed > 9 || nearestOppToBall > 1.2;
    // (also while he is getting up from the last save: a rebound shot at him is met, not watched)
    if (speedTowardGoal > 4.0 && distBallFromGoalX < 32 && ballFree) {
      const goalPlaneX = ownGoalX + attackDir * 0.95;
      const gkDepth = (gk.position.x - ownGoalX) * attackDir;
      const savePlaneX =
        gkDepth > 0.95 && (ball.position.x - gk.position.x) * attackDir > 0.5 ? gk.position.x : goalPlaneX;
      const cross = this.ball.predictPlaneCrossing(savePlaneX, 1.4);
      if (cross && cross.t > 0.02 && Math.abs(cross.z) < GOAL_WIDTH / 2 + 1.5 && cross.y < GOAL_HEIGHT + 1.15) {
        const tHit = cross.t;
        const predY = Math.max(0.14, cross.y);
        const predZ = cross.z;
        interceptingShot = true;
        const clampedZ = Math.max(-GOAL_WIDTH / 2 - 0.25, Math.min(GOAL_WIDTH / 2 + 0.25, predZ));
        gk.targetPos.set(savePlaneX, 0, clampedZ);
        // sideways offset in his own frame (+ = his right)
        const fx = Math.sin(gk.facingYaw);
        const fz = Math.cos(gk.facingYaw);
        const rx = -fz;
        const rz = fx;
        const lat = (savePlaneX - gk.position.x) * rx + (predZ - gk.position.z) * rz;

        if (gk.actionCooldown <= 0 && (!isPerformingSaveClip || gettingUp)) {
          const choice = this.pickGoalkeeperSaveClip(predY, lat);
          const timing = GK_SAVE_REACH[choice.clip] ?? { peak: 0.4, reach: 0 };
          const peakS = timing.peak / GK_SAVE_CLIP_SPEED;
          // decide now whether this one is saved, so a beaten keeper still makes the dive and just misses
          let roll = this.gkShotRolls.get(gk.profile.id);
          if (!roll || this.matchSecondsElapsed > roll.until) {
            const chance = this.computeSaveChance(gk, ball.velocity.length(), { y: predY, z: predZ, t: tHit });
            roll = { until: this.matchSecondsElapsed + tHit + 0.6, saved: Math.random() < chance, chance };
            this.gkShotRolls.set(gk.profile.id, roll);
          }
          // beaten by a shot within his reach: he goes late, timed so his gloves are still ~0.65 m short when it
          // passes (a clean miss, now and then a touch); otherwise he goes so his gloves meet the ball
          const lateReaction = !roll.saved && Math.abs(lat) < timing.reach + 0.3;
          // (never later than 0.12 s before it arrives, or the moment falls between two frames and he just stands)
          const goAt = lateReaction
            ? Math.max(0.12, peakS * Math.max(0.15, Math.min(0.8, (Math.abs(lat) - 0.65) / Math.max(0.5, timing.reach))))
            : peakS;
          if (tHit <= goAt) {
            const startAt = Math.max(0, Math.min(timing.peak * 0.7, (peakS - tHit) * GK_SAVE_CLIP_SPEED));
            if (gk.athlete.setClipAt) gk.athlete.setClipAt(choice.clip, startAt, GK_SAVE_CLIP_SPEED, true);
            else gk.athlete.setClip(choice.clip, GK_SAVE_CLIP_SPEED, true);
            gk.gkSavedClip = choice.clip;
            if (choice.jumpVelY > 0) gk.airborneVelY = choice.jumpVelY;
            // push off sideways so the gloves (timing.reach out at the peak) arrive where the ball crosses
            const tArrive = Math.max(0.08, tHit);
            const glide = (1 - Math.exp(-GK_DIVE_DAMPING * tArrive)) / GK_DIVE_DAMPING;
            const maxPush = choice.diveBurst + (gk.profile.attributes.diving / 100) * 2.4;
            let need = Math.abs(lat) - (timing.reach > 0 ? timing.reach - 0.25 : 0);
            if (!roll.saved && timing.reach > 0) need -= 0.6 + Math.random() * 0.5; // falls just short
            need = Math.max(timing.reach > 0 ? -0.35 : -0.2, need);
            const push = lateReaction ? 0 : Math.min(maxPush, need / glide);
            // out of reach even at full stretch: it goes in whatever the roll said
            if (need > maxPush * glide + 0.15) roll.saved = false;
            const side = Math.sign(lat) || 1;
            gk.velocity.x = rx * side * push + fx * 0.55;
            gk.velocity.z = rz * side * push + fz * 0.55;
            gk.actionCooldown = 0.98;
            this.stadium.notifyCameraMoment('gk_action', gk.position);
          }
        }
      }
    }

    if (!interceptingShot) {
      if (looseRush) {
        gk.targetPos.set(
          ball.position.x + ball.velocity.x * 0.22,
          0,
          ball.position.z + ball.velocity.z * 0.22
        );
      } else if (is1v1Breakaway) {
        gk.targetPos.set(
          ownGoalX + attackDir * Math.min(7.5, Math.max(1.5, distBallFromGoalX - 0.8)),
          0,
          Math.max(-GOAL_WIDTH * 0.8, Math.min(GOAL_WIDTH * 0.8, ball.position.z * 0.82))
        );
      } else {
        gk.targetPos.set(targetX, 0, targetZ);
      }
    }

    if (isPerformingSaveClip) {
      gk.velocity.multiplyScalar(Math.max(0, 1 - (gettingUp ? 9 : GK_DIVE_DAMPING) * dt));
    } else {
      const diff = new THREE.Vector3().subVectors(gk.targetPos, gk.position).setY(0);
      // with a shot on its way he only has time for a quick set step before the dive
      const gkSpeed = interceptingShot
        ? 2.6
        : (5.6 + (gk.profile.attributes.reflexes / 100) * 3.0) * (looseRush ? 1.18 : 1.0);
      if (diff.length() > 0.14) {
        const stepV = diff.normalize().multiplyScalar(Math.min(gkSpeed, diff.length() * 6.4));
        gk.velocity.x += (stepV.x - gk.velocity.x) * Math.min(1, 13 * dt);
        gk.velocity.z += (stepV.z - gk.velocity.z) * Math.min(1, 13 * dt);
      } else {
        gk.velocity.set(0, 0, 0);
      }
    }

    this.integrateEntityMotion(gk, dt, true);

    // 3. Physical Save / Parry / Catch Envelope Matched 100% to Ball Height & GK Animation!
    const isLateralDive =
      curClip === 'DiveLeft' ||
      curClip === 'DiveRight' ||
      curClip === 'KeeperDiveLowLeft' ||
      curClip === 'KeeperDiveLowRight';
    // Physical reach: ~1.35 m standing, ~2.3 m at full lateral stretch (was ~1.7 / ~2.6 m, which covered
    // the whole 7.32 m goal mouth together with the instant positioning).
    const divingBonus = isLateralDive ? 0.95 : 0;
    const highReach =
      curClip === 'KeeperJumpHigh' || curClip === 'DiveLeft' || curClip === 'DiveRight'
        ? GOAL_HEIGHT + 0.68
        : GOAL_HEIGHT + 0.32;
    const saveReach = 1.0 + (gk.profile.attributes.diving / 100) * 0.5 + divingBonus;
    const horizDist = Math.hypot(gk.position.x - ball.position.x, gk.position.z - ball.position.z);
    const incomingNow = ball.velocity.length();
    // A real shot from the opponents (not a loose ball, back-pass or the keeper's own kick).
    const isRealShot =
      !looseRush && ball.lastTouchTeam !== null && ball.lastTouchTeam !== gk.teamSide && incomingNow >= 9;

    // Triple-guarded Save / Catch check: GK NEVER re-catches his own kick or a ball travelling upfield away from goal!
    let canInterceptIncoming =
      gk.gkKickImmunity <= 0 &&
      ball.lastTouchPlayerId !== gk.profile.id &&
      (speedTowardGoal > -0.65 || looseRush) &&
      horizDist < (looseRush && !isPerformingSaveClip ? Math.max(1.05, saveReach * 0.8) : saveReach) &&
      // a shot is only met when it actually arrives at the keeper (no catching it from 2 m in front)
      (!isRealShot || (Math.abs(ball.position.x - gk.position.x) < 1.1 && this.ballMeetsKeeperBody(gk, 0.75, 0.5))) &&
      ball.position.y < highReach &&
      (gk.actionCooldown <= 0 || isPerformingSaveClip || looseRush) &&
      // a loose ball is not gathered from the grass while he is still getting up; a shot at him is still stopped
      (!gettingUp || isRealShot);

    if (canInterceptIncoming && isRealShot) {
      let roll = this.gkShotRolls.get(gk.profile.id);
      if (!roll || this.matchSecondsElapsed > roll.until) {
        roll = { until: this.matchSecondsElapsed + 1.1, saved: Math.random() < this.computeSaveChance(gk, incomingNow) };
        this.gkShotRolls.set(gk.profile.id, roll);
      }
      if (!roll.saved) {
        // beaten: the dive is there, the ball goes past him
        canInterceptIncoming = false;
        if (!roll.touched && this.ballMeetsKeeperBody(gk)) {
          roll.touched = true;
          if (this.squirmPastKeeper(gk, ownGoalX)) {
            gk.gkKickImmunity = Math.max(gk.gkKickImmunity, 0.7); // no gathering it on the line: it is in
          } else {
            // no line from his hands into the goal: it is blocked after all
            ball.recordTouch(gk.profile.id, gk.teamSide);
            this.blockOffKeeper(gk, attackDir);
          }
        }
      }
    }

    if (canInterceptIncoming) {
      const incomingSpeed = ball.velocity.length();

      // Friendly ground back-pass from a teammate: FIFA back-pass rule — kick/distribute cleanly upfield with feet instead of diving!
      if (ball.lastTouchTeam === gk.teamSide && incomingSpeed < 10.5 && ball.position.y < 0.70) {
        const receiver = this.pickBestTeammateForPass(gk, new THREE.Vector3(attackDir, 0, 0), true);
        gk.gkKickImmunity = 1.20;
        this.executePass(gk, receiver, Math.random() < 0.55 ? 'lofted' : 'ground', new THREE.Vector3(attackDir, 0, 0));
        return;
      }

      // Guarantee GK ALWAYS triggers the exact height- & side-matched save animation even on point-blank balls!
      if (!isPerformingSaveClip) {
        if (looseRush && incomingSpeed < 11) {
          // Clean pick-up of a loose/slow ball: scoop low grounders, gather bouncing balls into the chest
          const pickClip: AnimClipName = ball.position.y > 0.72 ? 'KeeperCatchChest' : 'KeeperSaveLowCenter';
          gk.athlete.setClip(pickClip, 1.15, true);
          gk.gkSavedClip = pickClip;
        } else {
          const latSave =
            (ball.position.x - gk.position.x) * -Math.cos(gk.facingYaw) +
            (ball.position.z - gk.position.z) * Math.sin(gk.facingYaw);
          const choice = this.pickGoalkeeperSaveClip(ball.position.y, latSave);
          gk.athlete.setClip(choice.clip, 1.08, true);
          gk.gkSavedClip = choice.clip;
          if (choice.jumpVelY > 0) {
            gk.airborneVelY = Math.max(gk.airborneVelY, choice.jumpVelY * 0.85);
          }
        }
        this.stadium.notifyCameraMoment('gk_action', gk.position);
      } else {
        gk.gkSavedClip = curClip;
      }

      const dzAbs = Math.abs(ball.position.z - gk.position.z);
      const isStretchSave = !looseRush && (dzAbs > 1.25 || ball.position.y > 1.75);
      const catchChance =
        (gk.profile.attributes.handling / 100) * (isStretchSave ? 0.66 : 1.0) -
        Math.max(0, incomingSpeed - 12) * 0.022;
      this.consecutiveHeaders = 0;
      this.pendingOffside = null;
      ball.recordTouch(gk.profile.id, gk.teamSide);
      this.learning.recordGoalkeeperSave(gk.profile, incomingSpeed > 10);
      this.sound.triggerCrowdReaction('gasp');
      this.stadium.triggerCrowdEvent('NEAR_MISS', gk.teamSide);

      if (!isStretchSave && !looseRush && dzAbs < 0.7 && incomingSpeed > 14.0 && Math.random() > catchChance + 0.15) {
        // straight at him and too hot to hold: it comes off his chest or gloves back into play
        this.blockOffKeeper(gk, attackDir);
      } else if ((incomingSpeed > 14.0 || isStretchSave) && Math.random() > catchChance) {
        // Acrobatic fingertip parry: tip diving/high shots around the post or over the crossbar for a Corner Kick!
        const parrySign = Math.sign(ball.position.z - gk.position.z || ball.position.z || (Math.random() < 0.5 ? -1 : 1));
        const tipBehindEndline = isStretchSave || Math.random() < 0.68;
        if (tipBehindEndline) {
          const tipOverBar = ball.position.y > 1.65;
          ball.velocity.set(
            -attackDir * (7.2 + Math.random() * 4.5),
            tipOverBar ? 4.8 + Math.random() * 2.0 : 1.4 + Math.random() * 1.6,
            parrySign * (tipOverBar ? 3.5 + Math.random() * 3.0 : 7.8 + Math.random() * 4.5)
          );
        } else {
          // Punch/parry wide toward the touchline!
          ball.velocity.set(
            attackDir * (5.5 + Math.random() * 3.5),
            1.8 + Math.random() * 1.6,
            parrySign * (11.5 + Math.random() * 4.5)
          );
        }
        this.sound.playKick(0.74);
        gk.gkKickImmunity = 0.75;
        gk.actionCooldown = 0.75;
      } else {
        // Secure two-handed catch! Hold the ball through the save recovery, then rise and punt it downfield!
        this.sound.playKick(0.45);
        gk.gkPhase = 'HOLDING_SAVE';
        gk.gkPhaseTimer = 0.78;
        gk.gkKickImmunity = 1.35;
        gk.actionCooldown = 1.35;
        ball.velocity.set(0, 0, 0);
        ball.spin.set(0, 0, 0);
      }
    }
  }

  private evaluateAiOnBallAction(ent: MatchPlayerEntity, attackDir: 1 | -1): void {
    const oppGoalX = attackDir * (PITCH_LENGTH / 2);
    const distToOppGoal = Math.hypot(oppGoalX - ent.position.x, ent.position.z);
    const habits = ent.profile.habits;
    const ov = ent.activeOverride;
    const nearestDefDist = this.distanceToNearestOpponent(ent);

    // 1. Honor immediate voice coaching ball commands first!
    if (ov?.intent === 'SHOOT_NOW' && distToOppGoal < 36) {
      this.executeShot(ent, 0.78);
      return;
    }
    if (ov?.intent === 'PASS_TO_ME' && this.controlledPlayerId) {
      const me = this.entities.find((e) => e.profile.id === this.controlledPlayerId);
      if (me && me.profile.id !== ent.profile.id) {
        this.executePass(ent, me, 'ground', new THREE.Vector3(attackDir, 0, 0));
        return;
      }
    }
    if (ov?.intent === 'THROUGH_BALL') {
      const runner = this.pickBestTeammateForPass(ent, new THREE.Vector3(attackDir, 0, 0), true);
      this.executePass(ent, runner, 'through', new THREE.Vector3(attackDir, 0, 0));
      return;
    }
    if (ov?.intent === 'CROSS_NOW' || ov?.intent === 'SWITCH_PLAY') {
      const target = this.pickBestTeammateForPass(
        ent,
        new THREE.Vector3(attackDir * 0.5, 0, -Math.sign(ent.position.z || 1)),
        true
      );
      this.executePass(ent, target, 'lofted', new THREE.Vector3(attackDir, 0, 0));
      return;
    }

    // Check if controlled player or another teammate is calling/running via voice override!
    if (ent.teamSide === 'home') {
      const coachedRunner = this.entities.find(
        (e) =>
          e.teamSide === 'home' &&
          e.profile.id !== ent.profile.id &&
          (e.activeOverride?.intent === 'MAKE_RUN_BEHIND' || e.activeOverride?.intent === 'OVERLAP_WING')
      );
      if (coachedRunner && coachedRunner.position.x * attackDir > ent.position.x * attackDir - 2) {
        this.executePass(ent, coachedRunner, 'through', new THREE.Vector3(attackDir, 0, 0));
        return;
      }
    }

    // 2. Utility AI Scoring (Shot vs Cross vs Pass vs Dribble) parameterized by attributes & learned habits!
    const shootRange = 21 + habits.shootTendency * 6 + (ent.profile.attributes.shotPower / 100) * 5;
    if (distToOppGoal < shootRange && Math.abs(ent.position.z) < 17) {
      const shootProb = 0.42 + habits.shootTendency * 0.25 + (22 - distToOppGoal) * 0.03;
      if (Math.random() < shootProb || distToOppGoal < 12.5) {
        this.executeShot(ent, Math.min(0.95, 0.52 + distToOppGoal * 0.016));
        return;
      }
    }

    // Wide & early crossing zone check — whip high aerial crosses into the penalty box for jumping headers!
    const inWingZone = Math.abs(ent.position.z) > 13.5 && oppGoalX * attackDir - ent.position.x * attackDir < 30;
    if (inWingZone && Math.random() < 0.62 + habits.earlyCrossBias * 0.28) {
      const boxTarget = this.pickBoxTarget(ent, attackDir);
      if (boxTarget) {
        this.executePass(ent, boxTarget, 'lofted', new THREE.Vector3(attackDir, 0, -Math.sign(ent.position.z)));
        return;
      }
    }

    // Defensive aerial clearance when pressed deep in own third!
    const inOwnThird = ent.position.x * attackDir < -PITCH_LENGTH * 0.20;
    if (inOwnThird && nearestDefDist < 3.6 && Math.random() < 0.58) {
      const targetFwd = this.pickBestTeammateForPass(ent, new THREE.Vector3(attackDir, 0, 0), true);
      this.executePass(ent, targetFwd, 'lofted', new THREE.Vector3(attackDir, 0, 0));
      return;
    }

    // Under close pressure: release the ball to a free teammate, or take the defender on. Never hold and turn.
    if (nearestDefDist < 2.2) {
      const receiver = this.pickBestTeammateForPass(ent, new THREE.Vector3(attackDir, 0, 0), false);
      const passFirst = Math.random() < 0.62 + habits.passVsDribble * 0.25 - (ent.profile.attributes.dribbling - 70) * 0.006;
      if (receiver && passFirst) {
        // a defender standing in the passing lane -> chip it over him instead of passing into his feet
        const laneOpen = this.isPassLaneOpen(ent, receiver);
        this.executePass(ent, receiver, laneOpen ? 'ground' : 'lofted', new THREE.Vector3(attackDir, 0, 0));
        return;
      }
      this.executeTakeOn(ent, attackDir);
      return;
    }

    // Pass vs Dribble advance check (includes long flighted switches & chipped aerial balls for header duels!)
    const tempoBias = ent.teamSide === 'home' ? this.coachedTempoBonus : 0;
    const passDesire =
      0.48 +
      habits.passVsDribble * 0.28 +
      tempoBias * 0.2 +
      (nearestDefDist < 3.4 ? 0.36 : -0.15);

    if (Math.random() < passDesire) {
      const wantThrough = Math.random() < 0.28 + habits.riskTolerance * 0.25;
      const receiver = this.pickBestTeammateForPass(ent, new THREE.Vector3(attackDir, 0, 0), wantThrough);
      if (receiver) {
        const passDist = ent.position.distanceTo(receiver.position);
        const playAerialLofted =
          (passDist > 21.0 && Math.random() < 0.28) ||
          (wantThrough && passDist > 16.5 && Math.random() < 0.22);
        this.executePass(
          ent,
          receiver,
          playAerialLofted ? 'lofted' : wantThrough ? 'through' : 'ground',
          new THREE.Vector3(attackDir, 0, 0)
        );
        return;
      }
    }

    // Otherwise advance ball with controlled dribble toward open space / goal!
    const dribbleAim = new THREE.Vector3(oppGoalX - ent.position.x, 0, -ent.position.z * 0.35).normalize();
    ent.velocity.x = dribbleAim.x * (5.2 + (ent.profile.attributes.dribbling / 100) * 2.4);
    ent.velocity.z = dribbleAim.z * (5.2 + (ent.profile.attributes.dribbling / 100) * 2.4);
    this.executeDribbleTouch(ent);
  }

  /** True when no opponent stands within ~1.4 m of the straight passing line. */
  private isPassLaneOpen(from: MatchPlayerEntity, to: MatchPlayerEntity): boolean {
    const ax = from.position.x, az = from.position.z;
    const bx = to.position.x - ax, bz = to.position.z - az;
    const len2 = bx * bx + bz * bz || 1;
    for (const o of this.entities) {
      if (o.teamSide === from.teamSide) continue;
      const t = ((o.position.x - ax) * bx + (o.position.z - az) * bz) / len2;
      if (t < 0.08 || t > 0.95) continue;
      if (Math.hypot(ax + bx * t - o.position.x, az + bz * t - o.position.z) < 1.4) return false;
    }
    return true;
  }

  /**
   * Take-on: knock the ball diagonally past the nearest defender (away from his side, still toward goal)
   * and accelerate after it. The defender then has to turn, or the duel resolver settles it.
   */
  private executeTakeOn(ent: MatchPlayerEntity, attackDir: 1 | -1): void {
    let def: MatchPlayerEntity | null = null;
    let best = Infinity;
    for (const o of this.entities) {
      if (o.teamSide === ent.teamSide) continue;
      const d = Math.hypot(o.position.x - ent.position.x, o.position.z - ent.position.z);
      if (d < best) { best = d; def = o; }
    }
    const oppGoalX = attackDir * (PITCH_LENGTH / 2);
    let gx = oppGoalX - ent.position.x, gz = -ent.position.z * 0.35;
    const gl = Math.hypot(gx, gz) || 1;
    gx /= gl; gz /= gl;
    let dirX = gx, dirZ = gz;
    if (def) {
      // side of the goal line the defender is on -> go the other way, 45° off the goal direction
      const side = (def.position.x - ent.position.x) * -gz + (def.position.z - ent.position.z) * gx;
      const s = side > 0 ? -1 : 1;
      dirX = gx * 0.7 + -gz * s * 0.7;
      dirZ = gz * 0.7 + gx * s * 0.7;
      // keep it on the pitch
      if (Math.abs(ent.position.z + dirZ * 6) > PITCH_WIDTH / 2 - 1.5) { dirX = gx; dirZ = gz; }
      const dl = Math.hypot(dirX, dirZ) || 1;
      dirX /= dl; dirZ /= dl;
    }
    const burst = 5.6 + (ent.profile.attributes.dribbling / 100) * 2.0 + (ent.profile.attributes.acceleration / 100) * 0.8;
    ent.velocity.x = dirX * burst;
    ent.velocity.z = dirZ * burst;
    ent.facingYaw = Math.atan2(dirX, dirZ);
    this.executeDribbleTouch(ent);
    ent.actionCooldown = 0.45; // commit to the move for a moment instead of re-deciding every touch
  }

  private executeDribbleTouch(ent: MatchPlayerEntity): void {
    const forward = new THREE.Vector3(Math.sin(ent.facingYaw), 0, Math.cos(ent.facingYaw));

    // Soft close-control touch: ball stays glued just ahead of the boots (magnet carry keeps it following the player)
    this.ball.recordTouch(ent.profile.id, ent.teamSide);
    this.ball.velocity.x = ent.velocity.x + forward.x * 0.9;
    this.ball.velocity.z = ent.velocity.z + forward.z * 0.9;
    this.ball.velocity.y = Math.min(this.ball.velocity.y, 0.2);
    if (this.dribbleCarrierId !== ent.profile.id) this.dribbleContestTimer = 0; // new carrier, fresh duel clock
    this.dribbleCarrierId = ent.profile.id;
    this.dribbleCarrierExpires = this.matchSecondsElapsed + 0.6;
    ent.actionCooldown = 0.20;
    this.learning.recordDribbleTouch(ent.profile);
  }

  /**
   * Close ball control: while a player is dribbling, the ball follows him smoothly just in front of his feet
   * (turning with him), instead of rolling away. Released automatically on passes/shots/tackles/opponent contests.
   */
  private applyCloseBallControl(dt: number): void {
    if (!this.dribbleCarrierId) return;
    const carrier = this.entities.find((e) => e.profile.id === this.dribbleCarrierId) || null;
    const ball = this.ball;
    const release = () => {
      this.dribbleCarrierId = null;
      this.dribbleContestTimer = 0;
    };
    if (
      !carrier ||
      this.matchSecondsElapsed > this.dribbleCarrierExpires ||
      ball.lastTouchPlayerId !== carrier.profile.id ||
      ball.position.y > 0.75 ||
      carrier.slot.role === 'GK'
    ) {
      release();
      return;
    }

    const dx = ball.position.x - carrier.position.x;
    const dz = ball.position.z - carrier.position.z;
    const horiz = Math.hypot(dx, dz);
    const relVx = ball.velocity.x - carrier.velocity.x;
    const relVz = ball.velocity.z - carrier.velocity.z;
    // Ball was kicked (pass / shot / clearance) or got knocked away -> release control
    if (horiz > 1.9 || Math.hypot(relVx, relVz) > 6.5) {
      release();
      return;
    }

    // Opponent contesting within tackling range -> loosen control (ball can be won)
    let contested = false;
    let contester: MatchPlayerEntity | null = null;
    for (const o of this.entities) {
      if (o.teamSide === carrier.teamSide) continue;
      if (Math.hypot(o.position.x - ball.position.x, o.position.z - ball.position.z) < 0.7) {
        contested = true;
        contester = o;
        break;
      }
    }

    // Anti-deadlock: a ball duel can never last long. After ~0.75s of contact, resolve it decisively so the
    // carrier and the defender never keep circling around each other with the ball stuck between them.
    if (contested && contester) {
      this.dribbleContestTimer += dt;
      if (this.dribbleContestTimer > 0.55) {
        this.dribbleContestTimer = 0;
        this.resolveDribbleDuel(carrier, contester);
        return;
      }
    } else {
      this.dribbleContestTimer = Math.max(0, this.dribbleContestTimer - dt * 2);
    }

    const speed = Math.hypot(carrier.velocity.x, carrier.velocity.z);
    const control = carrier.profile.attributes.ballControl / 100;
    const forward = new THREE.Vector3(Math.sin(carrier.facingYaw), 0, Math.cos(carrier.facingYaw));
    const lead = 0.42 + speed * (0.05 + (1 - control) * 0.03);
    const tx = carrier.position.x + forward.x * lead;
    const tz = carrier.position.z + forward.z * lead;

    const stiffness = (contested ? 4.0 : 11.0) * (0.75 + control * 0.45);
    const k = Math.min(1, stiffness * dt);
    ball.position.x += (tx - ball.position.x) * k;
    ball.position.z += (tz - ball.position.z) * k;
    ball.velocity.x = carrier.velocity.x + (tx - ball.position.x) * stiffness * 0.6;
    ball.velocity.z = carrier.velocity.z + (tz - ball.position.z) * stiffness * 0.6;
    if (ball.position.y < ball.radius + 0.06) {
      ball.velocity.y = Math.min(ball.velocity.y, 0);
    }
    // Rolling spin so the ball visibly rotates as it is carried
    ball.spin.set(carrier.velocity.z * 3.2, 0, -carrier.velocity.x * 3.2);

    // Keep control alive while contested too: otherwise it lapsed (0.45 s) before the duel clock (0.55 s)
    // could settle the contest, the ball went loose and carrier + defender circled it.
    this.dribbleCarrierExpires = this.matchSecondsElapsed + 0.45;
  }

  /** Decides a prolonged 1v1 ball duel: either the dribbler breaks clear or the defender steals the ball. */
  private resolveDribbleDuel(carrier: MatchPlayerEntity, defender: MatchPlayerEntity): void {
    const ball = this.ball;
    this.dribbleCarrierId = null;
    const ca = carrier.profile.attributes;
    const da = defender.profile.attributes;
    const carrierScore = ca.dribbling * 0.45 + ca.ballControl * 0.3 + ca.strength * 0.25 + Math.random() * 30;
    const defenderScore = da.tackling * 0.55 + da.strength * 0.3 + da.agility * 0.15 + Math.random() * 30;

    // Unit vector pointing from defender to carrier (separation axis)
    let sx = carrier.position.x - defender.position.x;
    let sz = carrier.position.z - defender.position.z;
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl;
    sz /= sl;

    if (carrierScore >= defenderScore) {
      // Dribbler breaks free: knock the ball past the defender into space & accelerate after it
      const attackDir = carrier.teamSide === 'home' ? 1 : -1;
      const mv = Math.hypot(carrier.velocity.x, carrier.velocity.z);
      let dx = mv > 0.8 ? carrier.velocity.x / mv : attackDir;
      let dz = mv > 0.8 ? carrier.velocity.z / mv : 0;
      dx = dx * 0.6 + sx * 0.4;
      dz = dz * 0.6 + sz * 0.4;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      ball.recordTouch(carrier.profile.id, carrier.teamSide);
      ball.position.x = carrier.position.x + dx * 0.55;
      ball.position.z = carrier.position.z + dz * 0.55;
      ball.velocity.set(dx * 6.2, 0.15, dz * 6.2);
      carrier.facingYaw = Math.atan2(dx, dz);
      carrier.velocity.x = dx * 6.0;
      carrier.velocity.z = dz * 6.0;
      carrier.actionCooldown = 0.25;
      defender.velocity.x = -sx * 3.2;
      defender.velocity.z = -sz * 3.2;
      defender.actionCooldown = 1.3;
      this.dribbleCarrierId = carrier.profile.id;
      this.dribbleCarrierExpires = this.matchSecondsElapsed + 0.6;
    } else {
      // Defender wins it cleanly and moves away with the ball toward his own attacking direction
      const attackDir = defender.teamSide === 'home' ? 1 : -1;
      let dx = attackDir * 0.7 - sx * 0.3;
      let dz = -sz * 0.3 + (Math.random() - 0.5) * 0.4;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      this.pendingOffside = null;
      ball.recordTouch(defender.profile.id, defender.teamSide);
      ball.position.x = defender.position.x + dx * 0.5;
      ball.position.z = defender.position.z + dz * 0.5;
      ball.velocity.set(dx * 4.2, 0.1, dz * 4.2);
      defender.facingYaw = Math.atan2(dx, dz);
      defender.velocity.x = dx * 4.5;
      defender.velocity.z = dz * 4.5;
      defender.actionCooldown = 0.2;
      carrier.velocity.x = sx * 2.8;
      carrier.velocity.z = sz * 2.8;
      carrier.actionCooldown = 1.1;
      this.dribbleCarrierId = defender.profile.id;
      this.dribbleCarrierExpires = this.matchSecondsElapsed + 0.6;
      this.learning.recordTackleWon(defender.profile);
      if (defender.teamSide === 'home' && this.settings.controlMode === 'hybrid') {
        this.controlledPlayerId = defender.profile.id;
      }
    }
    this.sound.playKick(0.4);
  }

  private executePass(
    passer: MatchPlayerEntity,
    receiver: MatchPlayerEntity | null,
    style: 'ground' | 'through' | 'lofted',
    fallbackDir: THREE.Vector3,
    skipOffsideCheck = false,
    preserveCurrentClip = false
  ): void {
    const attrs = passer.profile.attributes;
    const attackDir: 1 | -1 = passer.teamSide === 'home' ? 1 : -1;
    let targetPt = new THREE.Vector3();

    if (receiver) {
      targetPt.copy(receiver.position);
      if (style === 'through') {
        targetPt.x += attackDir * 6.8;
        targetPt.addScaledVector(receiver.velocity, 0.45);
      } else {
        targetPt.addScaledVector(receiver.velocity, 0.25);
      }
    } else {
      targetPt.copy(passer.position).addScaledVector(fallbackDir, 14);
    }

    const delta = new THREE.Vector3().subVectors(targetPt, this.ball.position).setY(0);
    const dist = Math.max(2, delta.length());
    const dir = delta.normalize();

    // Attribute + Composure under pressure determines angular accuracy error cone!
    const pressure = this.distanceToNearestOpponent(passer) < 2.6 ? 1.0 : 0.25;
    const stat = style === 'lofted' ? (attrs.longPassing + attrs.crossing) * 0.5 : attrs.shortPassing;
    const composureMitigation = attrs.composure / 100;
    const maxErrRad = ((100 - stat) / 100) * 0.19 * (1 + pressure * (1 - composureMitigation));
    const errAngle = (Math.random() - 0.5) * 2 * maxErrRad;
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), errAngle);

    let horizSpeed: number;
    let vy: number;
    if (style === 'lofted') {
      // Ballistic aerial trajectory arriving right at ~1.82m head height at receiver for jumping/standing headers!
      horizSpeed = Math.min(20.5, 10.2 + dist * 0.27);
      const flightT = (dist / horizSpeed) * 1.07;
      vy = Math.min(11.4, Math.max(4.8, (1.82 - this.ball.position.y + 0.5 * 9.81 * flightT * flightT) / flightT));
    } else {
      horizSpeed = Math.min(23, 10.5 + dist * 0.52);
      // Natural ground pass verticality: if striking a bouncing ball, drive it downward onto the turf; otherwise crisp turf roll or low skid
      if (this.ball.position.y > 0.38) {
        vy = -1.2 - Math.random() * 1.2;
      } else {
        vy = Math.random() < 0.75 ? 0.12 + Math.random() * 0.28 : 0.75 + Math.random() * 0.85;
      }
    }

    this.consecutiveHeaders = 0;

    if (!skipOffsideCheck) {
      this.recordOffsideSnapshot(passer);
    } else {
      this.pendingOffside = null;
    }

    this.ball.recordTouch(passer.profile.id, passer.teamSide);
    this.ball.velocity.set(dir.x * horizSpeed, vy, dir.z * horizSpeed);
    // Subtle curve spin on lofted/through balls
    this.ball.spin.set(0, style === 'lofted' ? (Math.random() - 0.5) * 8 : 0, 0);

    passer.facingYaw = Math.atan2(dir.x, dir.z);
    passer.athlete.root.rotation.y = passer.facingYaw;
    if (!preserveCurrentClip) {
      passer.athlete.setClip(style === 'lofted' ? 'CrossLofted' : 'Pass', 1.18, true);
    }
    passer.actionCooldown = 0.44;

    this.sound.playKick(style === 'lofted' ? 0.65 : 0.42);
    this.learning.recordPassAttempt(passer.profile, dist > 20, Boolean(passer.activeOverride));

    // If human passed to a teammate in Hybrid mode, smoothly switch control to the receiver!
    if (
      receiver &&
      passer.teamSide === 'home' &&
      this.settings.controlMode === 'hybrid' &&
      passer.profile.id === this.controlledPlayerId &&
      receiver.slot.role !== 'GK'
    ) {
      this.controlledPlayerId = receiver.profile.id;
    }
  }

  /** Vertical launch speed so a shot at horizontal speed v crosses the goal line at height h (quadratic air drag 0.018, as in BallPhysics). */
  private loftForHeightAtGoal(target: THREE.Vector3, v: number, h: number): number {
    const k = 0.018;
    const D = Math.hypot(target.x - this.ball.position.x, target.z - this.ball.position.z);
    const t = (Math.exp(k * D) - 1) / (k * v);
    const decay = Math.log(1 + k * v * t) / (k * v); // integral of the drag-slowed vertical speed
    const vy = (h - this.ball.position.y + 0.5 * 9.81 * t * t) / decay;
    return THREE.MathUtils.clamp(vy, 1.2, 11);
  }

  private executeShot(shooter: MatchPlayerEntity, power01: number, aimHint?: THREE.Vector3): void {
    const attrs = shooter.profile.attributes;
    const attackDir: 1 | -1 = shooter.teamSide === 'home' ? 1 : -1;
    const goalX = attackDir * (PITCH_LENGTH / 2);

    // Pick corner of goal biased by player aimHint
    let aimZ = (Math.random() > 0.5 ? 1 : -1) * (GOAL_WIDTH * 0.36);
    if (aimHint && Math.abs(aimHint.z) > 0.2) {
      aimZ = Math.sign(aimHint.z) * (GOAL_WIDTH * 0.38);
    }

    const pressure = this.distanceToNearestOpponent(shooter) < 2.5 ? 1.0 : 0.2;
    const errScale = ((100 - attrs.finishing) / 100) * (1 + pressure * (1 - attrs.composure / 100));
    aimZ += (Math.random() - 0.5) * 4.8 * errScale;

    const target = new THREE.Vector3(goalX, 0, aimZ);
    const dir = new THREE.Vector3().subVectors(target, this.ball.position).setY(0).normalize();

    const maxShotSpeed = 21 + (attrs.shotPower / 100) * 13.5;
    const speed = maxShotSpeed * (0.58 + power01 * 0.42);
    // Human shots: the player chose the height (single press = low, double press = high)
    let chosenHeight: 'low' | 'high' | null = null;
    if (shooter.teamSide === 'home' && this.humanShotHeight && this.matchSecondsElapsed <= this.humanShotHeightUntil) {
      chosenHeight = this.humanShotHeight;
    }
    this.humanShotHeight = null;

    // Rich vertical shot variety: downward half-volleys, low grass-skimming daisy-cutters, driven mid-height shots, and rising top-corner blasts!
    let loftY: number;
    const shotProfileRoll = Math.random();
    if (chosenHeight === 'low') {
      // Low driven shot along the grass
      loftY = this.ball.position.y > 0.42 ? -1.2 + Math.random() * 0.8 : 0.12 + Math.random() * 0.42;
    } else if (chosenHeight === 'high') {
      // Rising shot aimed under the crossbar (2.44 m); poor finishers under pressure can sky it
      const targetH = 1.75 + Math.random() * 0.45 + (Math.random() - 0.3) * 1.6 * errScale;
      loftY = this.loftForHeightAtGoal(target, speed, targetH);
    } else if (this.ball.position.y > 0.42 && shotProfileRoll < 0.65) {
      // Smash airborne/bouncing volley downwards toward the turf/bottom corner!
      loftY = -1.8 + Math.random() * 1.6;
    } else if (shotProfileRoll < 0.38 || power01 < 0.36) {
      // Low skimming bottom-corner ground shot (triggers GK low grass-skimming dive / low scoop!)
      loftY = 0.12 + Math.random() * 0.48;
    } else if (shotProfileRoll < 0.72) {
      // Driven waist/chest-height strike
      loftY = 1.25 + power01 * 1.65;
    } else {
      // Rising top-corner blast (triggers GK flying top-corner dive / high crossbar leap!)
      loftY = 2.75 + power01 * 2.45 + Math.max(0, errScale - 0.35) * 1.8;
    }

    // Finesse Magnus side-spin curling back toward goal center!
    const curlSpinY = -Math.sign(aimZ) * (4.5 + (attrs.finishing / 100) * 7.5);

    this.consecutiveHeaders = 0;
    this.recordOffsideSnapshot(shooter);

    // Check if an opposing defender is lunging directly in the immediate shot lane (defensive block -> Corner / Throw-In!)
    const blocker = this.entities.find((o) => {
      if (o.teamSide === shooter.teamSide || o.slot.role === 'GK') return false;
      const dx = o.position.x - this.ball.position.x;
      const dz = o.position.z - this.ball.position.z;
      const d = Math.hypot(dx, dz);
      return d > 0.35 && d < 2.15 && (dx * dir.x + dz * dir.z) / d > 0.80;
    });

    if (blocker && Math.random() < 0.38) {
      blocker.athlete.setClip('Tackle', 1.25, true);
      this.pendingOffside = null;
      this.ball.recordTouch(blocker.profile.id, blocker.teamSide);
      const deflectSide = Math.sign(this.ball.position.z - blocker.position.z || this.ball.position.z || 1);
      this.ball.velocity.set(
        attackDir * (7.5 + Math.random() * 5.5),
        2.2 + Math.random() * 2.6,
        deflectSide * (9.5 + Math.random() * 5.5)
      );
      this.ball.spin.set(0, deflectSide * 7.0, 0);
    } else {
      this.ball.recordTouch(shooter.profile.id, shooter.teamSide);
      this.ball.velocity.set(dir.x * speed, loftY, dir.z * speed);
      this.ball.spin.set(0, curlSpinY, 0);
    }

    shooter.facingYaw = Math.atan2(dir.x, dir.z);
    shooter.athlete.root.rotation.y = shooter.facingYaw;
    shooter.athlete.setClip('Shoot', 1.2, true);
    shooter.actionCooldown = 0.58;

    if (shooter.teamSide === 'home') this.homeShots++;
    else this.awayShots++;

    this.sound.playKick(0.95);
    this.sound.triggerCrowdReaction('shot');
    this.stadium.triggerCrowdEvent('SHOT', shooter.teamSide);
    this.learning.recordShotAttempt(shooter.profile, Boolean(shooter.activeOverride));
  }

  private attemptStandingTackle(defender: MatchPlayerEntity): void {
    defender.athlete.setClip('Tackle', 1.25, true);
    // a real tackle takes time to recover from; 0.55 s let each defender lunge ~2x per second (foul spam)
    defender.actionCooldown = 1.1 + Math.random() * 0.5;

    const carrier = this.findCurrentBallCarrier(defender.teamSide === 'home' ? 'away' : 'home');
    const tackleScore =
      defender.profile.attributes.tackling * 0.65 +
      defender.profile.attributes.strength * 0.35 +
      Math.random() * 24;
    const evadeScore = carrier
      ? carrier.profile.attributes.dribbling * 0.6 + carrier.profile.attributes.agility * 0.4 + Math.random() * 20
      : 40;

    if (tackleScore >= evadeScore) {
      const attackDir: 1 | -1 = defender.teamSide === 'home' ? 1 : -1;
      const ownGoalX = -attackDir * (PITCH_LENGTH / 2);
      this.pendingOffside = null;
      this.ball.recordTouch(defender.profile.id, defender.teamSide);

      const nearSideline = Math.abs(this.ball.position.z) > 16.5;
      const deepInOwnEnd = Math.abs(this.ball.position.x - ownGoalX) < 19.5;
      if (nearSideline && Math.random() < 0.58) {
        // Poke ball out across the touchline to break up the wing attack -> Touch / Throw-In!
        const outZ = Math.sign(this.ball.position.z || 1);
        this.ball.velocity.set(attackDir * 2.6, 0.85, outZ * (11.5 + Math.random() * 5.0));
      } else if (deepInOwnEnd && Math.random() < 0.46) {
        // Desperate last-ditch defensive poke behind own goal line -> Corner Kick!
        const wideSign = Math.sign(this.ball.position.z || (Math.random() < 0.5 ? -1 : 1));
        this.ball.velocity.set(
          Math.sign(ownGoalX) * (10.8 + Math.random() * 4.8),
          1.1,
          wideSign * (6.8 + Math.random() * 4.2)
        );
      } else {
        this.ball.velocity.set(attackDir * 5.2, 0.4, (Math.random() - 0.5) * 4.2);
      }
      if (carrier) {
        carrier.actionCooldown = 0.65;
        // Separate carrier & defender cleanly after tackle so they never stay tangled!
        const sepX = carrier.position.x - defender.position.x;
        const sepZ = carrier.position.z - defender.position.z;
        const sepLen = Math.hypot(sepX, sepZ) || 1;
        carrier.velocity.x = (sepX / sepLen) * 2.4;
        carrier.velocity.z = (sepZ / sepLen) * 2.4;
      }
      this.sound.playKick(0.5);
      this.sound.triggerCrowdReaction('applause');
      this.stadium.triggerCrowdEvent('TACKLE_WON', defender.teamSide);
      this.learning.recordTackleWon(defender.profile);
      if (defender.teamSide === 'home' && this.settings.controlMode === 'hybrid') {
        this.controlledPlayerId = defender.profile.id;
      }
    } else if (carrier) {
      // Check if mistimed/late lunge commits a Foul (or Penalty inside the 16.5m box!)
      const angleDefToCarrier = Math.atan2(
        carrier.position.x - defender.position.x,
        carrier.position.z - defender.position.z
      );
      const fromBehind = Math.cos(carrier.facingYaw - angleDefToCarrier) > 0.28;
      const ownGoalX = (defender.teamSide === 'home' ? -1 : 1) * (PITCH_LENGTH / 2);
      const inOwnPenaltyBox =
        Math.abs(carrier.position.x - ownGoalX) <= 16.45 && Math.abs(carrier.position.z) <= 20.1;
      // Good tacklers rarely foul; a missed tackle from behind is the risky one.
      const tacklingSkill = defender.profile.attributes.tackling / 100;
      let foulChance = (fromBehind ? 0.3 : 0.11) * (1.3 - tacklingSkill * 0.7);
      if (inOwnPenaltyBox) foulChance *= 0.6;

      if (this.foulCooldown <= 0 && Math.random() < foulChance) {
        this.startFoulOrPenaltyScene(defender, carrier, inOwnPenaltyBox, fromBehind);
        return;
      }

      // Otherwise dribbler evades tackle cleanly: push tackler off balance laterally!
      const sideX = -(carrier.position.z - defender.position.z);
      const sideZ = carrier.position.x - defender.position.x;
      const sLen = Math.hypot(sideX, sideZ) || 1;
      defender.velocity.x = (sideX / sLen) * 2.5 - Math.sin(defender.facingYaw) * 1.1;
      defender.velocity.z = (sideZ / sLen) * 2.5 - Math.cos(defender.facingYaw) * 1.1;
      carrier.velocity.x *= 1.12;
      carrier.velocity.z *= 1.12;
    }
  }

  private pickBestTeammateForPass(
    passer: MatchPlayerEntity,
    aimDir: THREE.Vector3,
    preferForwardRunner: boolean
  ): MatchPlayerEntity | null {
    const attackDir: 1 | -1 = passer.teamSide === 'home' ? 1 : -1;
    let best: MatchPlayerEntity | null = null;
    let bestScore = -Infinity;

    for (const mate of this.entities) {
      if (mate.teamSide !== passer.teamSide || mate.profile.id === passer.profile.id) continue;
      if (mate.slot.role === 'GK' && preferForwardRunner) continue;

      const vec = new THREE.Vector3().subVectors(mate.position, passer.position).setY(0);
      const dist = vec.length();
      if (dist < 3.0 || dist > 44) continue;
      const dir = vec.clone().normalize();

      const align = dir.dot(aimDir);
      const forwardGain = (mate.position.x - passer.position.x) * attackDir;
      const oppSpace = Math.min(10, this.distanceToNearestOpponent(mate));
      const voiceBonus =
        mate.activeOverride?.intent === 'MAKE_RUN_BEHIND' || mate.activeOverride?.intent === 'OVERLAP_WING'
          ? 14
          : 0;

      // a teammate who got open (clear lane, see computeSupportSpot) is the one to find
      const laneBonus = this.isPassLaneOpen(passer, mate) ? 3.5 : -5;
      const score =
        align * 12 +
        (preferForwardRunner ? forwardGain * 0.85 : forwardGain * 0.35) +
        oppSpace * 1.1 -
        dist * 0.22 +
        laneBonus +
        voiceBonus;

      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  private pickBoxTarget(crosser: MatchPlayerEntity, attackDir: 1 | -1): MatchPlayerEntity | null {
    const boxX = attackDir * (PITCH_LENGTH / 2 - 11);
    let best: MatchPlayerEntity | null = null;
    let bestD = Infinity;
    for (const mate of this.entities) {
      if (mate.teamSide !== crosser.teamSide || mate.profile.id === crosser.profile.id || mate.slot.role === 'GK')
        continue;
      const d = Math.hypot(mate.position.x - boxX, mate.position.z);
      if (d < bestD) {
        bestD = d;
        best = mate;
      }
    }
    return best;
  }

  private pickOpponentToMark(defender: MatchPlayerEntity, shirtNum?: number): MatchPlayerEntity | null {
    const opps = this.entities.filter((e) => e.teamSide !== defender.teamSide && e.slot.role !== 'GK');
    if (shirtNum !== undefined) {
      const exact = opps.find((o) => o.profile.appearance.shirtNumber === shirtNum);
      if (exact) return exact;
    }
    opps.sort((a, b) => a.position.distanceTo(defender.position) - b.position.distanceTo(defender.position));
    return opps[0] || null;
  }

  private distanceToNearestOpponent(ent: MatchPlayerEntity): number {
    let minD = 99;
    for (const other of this.entities) {
      if (other.teamSide === ent.teamSide) continue;
      const d = ent.position.distanceTo(other.position);
      if (d < minD) minD = d;
    }
    return minD;
  }

  private isClosestOutfieldToBall(
    ent: MatchPlayerEntity,
    aerialSpot?: { x: number; z: number } | null
  ): boolean {
    const refX = aerialSpot ? aerialSpot.x : this.ball.position.x;
    const refZ = aerialSpot ? aerialSpot.z : this.ball.position.z;
    const myDist = Math.hypot(ent.position.x - refX, ent.position.z - refZ);
    for (const mate of this.entities) {
      if (mate.teamSide !== ent.teamSide || mate.slot.role === 'GK' || mate.profile.id === ent.profile.id) continue;
      const d = Math.hypot(mate.position.x - refX, mate.position.z - refZ);
      // Strict deterministic tie-breaker so NEVER more than 1 player per team chases the exact same ball spot!
      if (d < myDist - 0.02 || (Math.abs(d - myDist) <= 0.02 && mate.profile.id < ent.profile.id)) {
        return false;
      }
    }
    return true;
  }

  /** The teammate (not `ent`) who has the ball at his feet right now, or null (loose ball, pass in flight, opponent). */
  private findTeammateCarrier(ent: MatchPlayerEntity): MatchPlayerEntity | null {
    const ball = this.ball;
    if (ball.lastTouchTeam !== ent.teamSide || ball.position.y > 1.0) return null;
    let carrier: MatchPlayerEntity | null = null;
    if (this.dribbleCarrierId) {
      carrier = this.entities.find((e) => e.profile.id === this.dribbleCarrierId) ?? null;
    }
    if (!carrier) {
      const near = this.findCurrentBallCarrier(ent.teamSide);
      if (near && ball.lastTouchPlayerId === near.profile.id) carrier = near;
    }
    if (!carrier || carrier.teamSide !== ent.teamSide || carrier.profile.id === ent.profile.id) return null;
    // The ball must still be on his feet: a pass or shot that just left them is not "carried"
    const d = Math.hypot(ball.position.x - carrier.position.x, ball.position.z - carrier.position.z);
    const relV = Math.hypot(ball.velocity.x - carrier.velocity.x, ball.velocity.z - carrier.velocity.z);
    return d <= 1.6 && relV <= 5.0 ? carrier : null;
  }

  /**
   * Where an off-ball player goes while a teammate carries the ball: a spot where he can receive a pass.
   * Forwards (and wingers / the No. 10) run into the space toward the opponents' goal, staying onside;
   * midfielders offer an angle 8-20 m from the carrier; defenders stay behind the ball as cover (adventurous
   * full-backs overlap on their own wing). The spot is then nudged to the nearby position with the most room
   * and a passing lane free of opponents, away from other teammates. Returns world coordinates.
   */
  private computeSupportSpot(
    ent: MatchPlayerEntity,
    carrier: { position: { x: number; z: number } },
    attackDir: 1 | -1,
    anchorX: number,
    anchorZ: number
  ): { x: number; z: number } {
    const halfL = PITCH_LENGTH / 2;
    const halfW = PITCH_WIDTH / 2;
    // Work in the attacking frame: +x always toward the opponents' goal
    const cx = carrier.position.x * attackDir;
    const cz = carrier.position.z;
    const ax = anchorX * attackDir;
    const az = anchorZ;
    const role = ent.slot.role;
    const habits = ent.profile.habits;
    const offBall = ent.profile.attributes.offTheBall / 100;
    const runDesire = offBall * 0.6 + habits.attackingRuns * 0.4;

    // Offside line: the second-last defender, but never behind the ball or inside our own half
    const defSide: 'home' | 'away' = ent.teamSide === 'home' ? 'away' : 'home';
    const offsideLine =
      this.settings?.offsideEnabled === false
        ? halfL
        : Math.max(this.computeSecondLastDefenderX(defSide) * attackDir, cx, 0);
    const onsideMaxX = Math.min(offsideLine - 0.8, halfL - 6);

    const isRunner = ent.slot.group === 'FWD' || role === 'LW' || role === 'RW' || role === 'CAM';
    let lx: number;
    let lz = az;
    let minGap = 8; // keep this far from the carrier so the two don't crowd one defender
    if (isRunner) {
      const depth = 9 + offBall * 7 + habits.attackingRuns * 4;
      lx = Math.min(Math.max(ax, cx + depth), onsideMaxX);
    } else if (ent.slot.group === 'MID' && runDesire > 0.55) {
      lx = Math.min(Math.max(ax, cx + 4 + runDesire * 6), onsideMaxX);
    } else if (ent.slot.group === 'MID') {
      // Holding midfielder: a safe angled option level with or just behind the ball
      lx = Math.min(ax, cx - 2) * 0.5 + (cx - 3) * 0.5;
    } else {
      // Defenders: hold the line behind the ball; a full-back with the attacking habit overlaps on his wing
      const fullBack = role === 'LB' || role === 'RB';
      const sameWing = Math.sign(cz || 1) === Math.sign(az || 1) && Math.abs(cz) > halfW * 0.3;
      if (fullBack && sameWing && habits.attackingRuns > 0.6 && cx > -halfL * 0.2) {
        lx = Math.min(cx + 6, onsideMaxX);
        lz = Math.sign(az || 1) * (halfW - 3.5);
      } else {
        lx = Math.min(ax, cx - 7);
      }
      minGap = 10;
    }
    // Wingers who like to come inside cut in a little
    if ((role === 'LW' || role === 'RW') && Math.abs(habits.insideVsWide) > 0.15) {
      lz -= Math.sign(lz || 1) * habits.insideVsWide * 4.0;
    }

    // Spread out from the carrier
    let gx = lx - cx;
    let gz = lz - cz;
    let gap = Math.hypot(gx, gz);
    if (gap < minGap) {
      if (gap < 0.5) {
        gx = 0;
        gz = az >= cz ? 1 : -1;
        gap = 1;
      }
      // push sideways rather than backwards so a runner keeps his depth
      const need = minGap / gap;
      lz = cz + gz * need;
      if (Math.abs(lz - cz) < minGap * 0.7) lz = cz + Math.sign(gz || 1) * minGap * 0.7;
      if (!isRunner) lx = cx + gx * need;
    }

    // Pick the nearby spot with the most room and a clear passing lane
    const opps = this.entities.filter((e) => e.teamSide !== ent.teamSide);
    const mates = this.entities.filter(
      (e) => e.teamSide === ent.teamSide && e !== ent && e !== (carrier as unknown) && e.slot.role !== 'GK'
    );
    const offsets: Array<[number, number]> = [
      [0, 0], [0, 4], [0, -4], [3, 0], [-3, 0], [3, 3.5], [3, -3.5], [-2.5, 3.5], [-2.5, -3.5],
    ];
    let bestX = lx;
    let bestZ = lz;
    let bestScore = -Infinity;
    for (const [ox, oz] of offsets) {
      const px = Math.min(lx + ox, onsideMaxX);
      const pz = Math.max(-halfW + 2, Math.min(halfW - 2, lz + oz));
      let room = 9;
      let lane = 6;
      const sx = px - cx;
      const sz = pz - cz;
      const segL2 = sx * sx + sz * sz || 1;
      for (const o of opps) {
        const qx = o.position.x * attackDir;
        const qz = o.position.z;
        room = Math.min(room, Math.hypot(qx - px, qz - pz));
        // distance from this opponent to the passing line carrier -> spot
        const t = Math.max(0, Math.min(1, ((qx - cx) * sx + (qz - cz) * sz) / segL2));
        lane = Math.min(lane, Math.hypot(cx + sx * t - qx, cz + sz * t - qz));
      }
      let crowd = 0;
      for (const m of mates) {
        const mx = m.targetPos.x * attackDir;
        const mz = m.targetPos.z;
        const md = Math.hypot(mx - px, mz - pz);
        if (md < 6) crowd += 6 - md;
      }
      const score = room * 1.0 + lane * 1.3 - crowd * 1.2 - Math.hypot(ox, oz) * 0.35 + (ox > 0 && isRunner ? 0.6 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestX = px;
        bestZ = pz;
      }
    }

    bestX = Math.max(-halfL + 3, Math.min(halfL - 3, bestX));
    return { x: bestX * attackDir, z: bestZ };
  }

  /** The moving ball is coming toward this player and will pass close to him. */
  private isBallHeadingToward(e: MatchPlayerEntity, futureX: number, futureZ: number): boolean {
    const ball = this.ball;
    const spd = Math.hypot(ball.velocity.x, ball.velocity.z);
    const d = Math.hypot(e.position.x - ball.position.x, e.position.z - ball.position.z);
    if (spd <= 2.5 || d <= 0.6 || d >= 28) return false;
    const dot = ((e.position.x - ball.position.x) * ball.velocity.x + (e.position.z - ball.position.z) * ball.velocity.z) / (d * spd);
    return dot > 0.7 && Math.hypot(e.position.x - futureX, e.position.z - futureZ) < 14.5;
  }

  /** How many outfield teammates are nearer the ball than this player. */
  private countTeammatesCloserToBall(ent: MatchPlayerEntity): number {
    const bx = this.ball.position.x;
    const bz = this.ball.position.z;
    const mine = Math.hypot(ent.position.x - bx, ent.position.z - bz);
    let n = 0;
    for (const m of this.entities) {
      if (m === ent || m.teamSide !== ent.teamSide || m.slot.role === 'GK') continue;
      if (Math.hypot(m.position.x - bx, m.position.z - bz) < mine) n++;
    }
    return n;
  }

  private isSecondClosestOutfieldToBall(ent: MatchPlayerEntity): boolean {
    const myDist = ent.position.distanceTo(this.ball.position);
    let closerCount = 0;
    for (const mate of this.entities) {
      if (mate.teamSide !== ent.teamSide || mate.slot.role === 'GK' || mate.profile.id === ent.profile.id) continue;
      const d = mate.position.distanceTo(this.ball.position);
      if (d < myDist - 0.02 || (Math.abs(d - myDist) <= 0.02 && mate.profile.id < ent.profile.id)) {
        closerCount++;
        if (closerCount > 1) return false;
      }
    }
    return closerCount === 1;
  }

  /** Standing still: a keeper takes his set stance only when the ball is in play near him, otherwise he stands relaxed. */
  private restingStance(ent: MatchPlayerEntity, focus: THREE.Vector3): AnimClipName {
    if (ent.slot.role !== 'GK') return 'Idle';
    return Math.hypot(focus.x - ent.position.x, focus.z - ent.position.z) > 34 ? 'Idle' : 'KeeperReady';
  }

  private integrateEntityMotion(ent: MatchPlayerEntity, dt: number, isGK = false): void {
    // open play: nobody carries the ball in his arms (a throw-in cut short must not leave them up; a keeper whose
    // hold ended any other way than his own distribution, e.g. a whistle, must not keep them out in front)
    if (!isGK || ent.gkPhase !== 'HOLDING_SAVE') ent.athlete.setCarryPose?.(false);
    const cur = ent.athlete.currentClip;
    const inGroundPlantAction =
      cur === 'Pass' || cur === 'CrossLofted' || cur === 'Shoot' || cur === 'Tackle';
    if (inGroundPlantAction) {
      ent.velocity.multiplyScalar(Math.max(0, 1 - 7.5 * dt));
    }

    ent.position.x += ent.velocity.x * dt;
    ent.position.z += ent.velocity.z * dt;

    if (ent.airborneY > 0 || ent.airborneVelY !== 0) {
      ent.airborneY += ent.airborneVelY * dt;
      ent.airborneVelY -= 11.8 * dt;
      if (ent.airborneY <= 0) {
        ent.airborneY = 0;
        ent.airborneVelY = 0;
      }
      ent.athlete.setAirborneOffset(ent.airborneY);
    }

    const halfL = PITCH_LENGTH / 2 + 1.2;
    const halfW = PITCH_WIDTH / 2 + 1.2;
    ent.position.x = Math.max(-halfL, Math.min(halfL, ent.position.x));
    ent.position.z = Math.max(-halfW, Math.min(halfW, ent.position.z));

    ent.athlete.root.position.copy(ent.position);

    let speed = Math.hypot(ent.velocity.x, ent.velocity.z);
    if (speed < 0.20) {
      ent.velocity.set(0, 0, 0);
      speed = 0;
    }

    const distToBall = Math.hypot(ent.position.x - this.ball.position.x, ent.position.z - this.ball.position.z);
    const defendingClose =
      this.ball.lastTouchTeam !== null &&
      this.ball.lastTouchTeam !== ent.teamSide &&
      distToBall < 5.4;
    const isBallCarrier =
      !isGK && this.ball.lastTouchPlayerId === ent.profile.id && distToBall < 1.05;
    const activeCloseJockey = !isGK && defendingClose && speed >= 0.28 && speed < 2.65;
    // Sticky carrier flag + smoothed speed for clip choice: every touch swung the speed ~7 -> ~2 m/s and the
    // ball's lead crossed the 1.05 m test, so the clip and its tempo flickered (Dribble/Jog/Sprint) each touch.
    const carrying = !isGK && (isBallCarrier || this.dribbleCarrierId === ent.profile.id);
    const prevAnimSpeed = this.animSpeedSmooth.get(ent) ?? speed;
    const animSpeed = prevAnimSpeed + (speed - prevAnimSpeed) * Math.min(1, dt * (carrying ? 4 : 8));
    this.animSpeedSmooth.set(ent, animSpeed);

    // Stand facing the ball when stationary or moving very slowly (<= 0.85 m/s), when GK, or when 1v1 jockeying the ball carrier;
    // when walking/jogging > 0.85 m/s, align body upright with travel direction while head-tracking IK watches the ball!
    const toBallYaw = Math.atan2(
      this.ball.position.x - ent.position.x,
      this.ball.position.z - ent.position.z
    );
    const mustFaceBall = isGK || speed <= 0.85 || activeCloseJockey;

    let sharpTurnDelta = 0;
    // a keeper diving, lying, getting up or holding a caught ball keeps the direction he dived in (turning to
    // the ball spun him round in mid-air once it was past him); HOLDING_SAVE turns him itself
    const gkBodyLocked =
      isGK && (GK_SAVE_CLIPS.has(cur) || GK_GETUP_CLIPS.has(cur) || ent.gkPhase === 'HOLDING_SAVE');
    if (gkBodyLocked) {
      // keep facingYaw
    } else if (!mustFaceBall && speed > 0.85) {
      const targetYaw = Math.atan2(ent.velocity.x, ent.velocity.z);
      let diff = targetYaw - ent.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      sharpTurnDelta = Math.abs(diff);
      ent.facingYaw += diff * Math.min(1, dt * 13);
    } else {
      let diff = toBallYaw - ent.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      ent.facingYaw += diff * Math.min(1, dt * 11);
    }
    ent.athlete.root.rotation.y = ent.facingYaw;

    // Use true timed one-shot flag from AthleteModelManager so set-piece or gesture clips NEVER stay stuck repeating in open play!
    const inOneShot = ent.athlete.isOneShotActive;

    if (!inOneShot) {
      if (!isGK && sharpTurnDelta > 1.45 && speed > 3.8 && distToBall < 13.0) {
        ent.athlete.setClip('TurnPivot', 1.35, true);
      } else if (isGK) {
        if (distToBall > 34 || this.celebrationTimer > 0) {
          // play far away (or a goal being celebrated): he stands relaxed, the set stance is for when it matters
          // (walking when he drifts across; faster moves are run by AthleteModelManager's locomotion)
          if (speed > 2.0) ent.athlete.setClip('Jog', Math.max(0.84, speed / 3.3), false);
          else if (speed > 0.4) ent.athlete.setClip('Walk', Math.max(0.82, speed / 1.32), false);
          else ent.athlete.setClip('Idle', 1.0, false);
        } else if (speed > 0.22) {
          ent.athlete.setClip('KeeperShuffle', Math.max(0.88, Math.min(1.6, speed / 2.2)), false);
        } else {
          ent.athlete.setClip('KeeperReady', distToBall < 26 ? 1.18 : 0.96, false);
        }
      } else if (carrying && animSpeed > 6.3) {
        // running with the ball at pace: a sprint stride looks right; a close-control clip at 2x speed did not
        ent.athlete.setClip('Sprint', Math.max(0.96, Math.min(1.5, animSpeed / 4.85)), false);
      } else if (carrying && animSpeed > 1.0) {
        ent.athlete.setClip('Dribble', Math.max(0.9, Math.min(1.35, animSpeed / 3.85)), false);
      } else if (speed >= 5.0) {
        ent.athlete.setClip('Sprint', Math.max(0.96, speed / 4.85), false);
      } else if (activeCloseJockey) {
        ent.athlete.setClip('Jockey', Math.max(0.85, Math.min(1.38, speed / 1.80)), false);
      } else if (speed >= 1.80) {
        ent.athlete.setClip('Jog', Math.max(0.84, speed / 3.30), false);
      } else if (speed >= 0.20) {
        ent.athlete.setClip('Walk', Math.max(0.82, speed / 1.32), false);
      } else {
        ent.athlete.setClip('Idle', 1.0, false);
      }
    }

    ent.athlete.update(dt, this.ball.position);
  }

  private resolvePlayerCollisions(): void {
    const minSep = 0.88;
    const halfL = PITCH_LENGTH / 2 + 1.2;
    const halfW = PITCH_WIDTH / 2 + 1.2;

    // 2-pass Gauss-Seidel capsule separation + inward velocity cancellation + tangential shoulder-slide unstick!
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.entities.length; i++) {
        const a = this.entities[i];
        for (let j = i + 1; j < this.entities.length; j++) {
          const b = this.entities[j];
          let dx = b.position.x - a.position.x;
          let dz = b.position.z - a.position.z;
          let d = Math.hypot(dx, dz);

          if (d < minSep) {
            let nx: number;
            let nz: number;
            if (d < 0.0001) {
              // Deterministic fallback normal if two entities ever land on the exact same coordinate!
              const ang = ((i * 7 + j * 13) % 12) * ((Math.PI * 2) / 12);
              nx = Math.cos(ang);
              nz = Math.sin(ang);
              d = 0;
            } else {
              nx = dx / d;
              nz = dz / d;
            }

            // 1. Positional separation with slight extra clearance so they exit contact cleanly
            const push = (minSep - d) * 0.54;
            a.position.x = Math.max(-halfL, Math.min(halfL, a.position.x - nx * push));
            a.position.z = Math.max(-halfW, Math.min(halfW, a.position.z - nz * push));
            b.position.x = Math.max(-halfL, Math.min(halfL, b.position.x + nx * push));
            b.position.z = Math.max(-halfW, Math.min(halfW, b.position.z + nz * push));

            if (pass === 0) {
              // 2. Cancel inward closing velocity & inject tangential shoulder-slide impulse so players roll past each other!
              const rvx = b.velocity.x - a.velocity.x;
              const rvz = b.velocity.z - a.velocity.z;
              const vn = rvx * nx + rvz * nz;
              if (vn < 0.35) {
                const imp = (0.35 - vn) * 0.58;
                a.velocity.x -= nx * imp;
                a.velocity.z -= nz * imp;
                b.velocity.x += nx * imp;
                b.velocity.z += nz * imp;

                // Perpendicular tangential slide direction (-nz, nx) chosen along existing tangential drift or deterministic ID
                const tx = -nz;
                const tz = nx;
                const vt = rvx * tx + rvz * tz;
                const slideSign = Math.abs(vt) > 0.15 ? Math.sign(vt) : i % 2 === 0 ? 1 : -1;
                const slideImpulse = 1.15 * slideSign;
                // The dribble carrier is not slid sideways: that rotated his heading every contact and,
                // with the ball following his heading, made him spin on the spot.
                const aFree = a.profile.id !== this.dribbleCarrierId;
                const bFree = b.profile.id !== this.dribbleCarrierId;
                if (aFree) {
                  a.velocity.x -= tx * slideImpulse * (bFree ? 1 : 2);
                  a.velocity.z -= tz * slideImpulse * (bFree ? 1 : 2);
                }
                if (bFree) {
                  b.velocity.x += tx * slideImpulse * (aFree ? 1 : 2);
                  b.velocity.z += tz * slideImpulse * (aFree ? 1 : 2);
                }
              }
            }
          }
        }
      }
    }

    // Sync Three.js root transforms immediately after collision resolution!
    for (const ent of this.entities) {
      ent.athlete.root.position.copy(ent.position);
    }
  }

  private stepMatchOfficials(dt: number): void {
    const ball = this.ball.position;

    // Compute real offside lines (second-last defender X for Away +X half and Home -X half)
    const awayXs = this.entities
      .filter((e) => e.teamSide === 'away')
      .map((e) => e.position.x)
      .sort((a, b) => b - a);
    const homeXs = this.entities
      .filter((e) => e.teamSide === 'home')
      .map((e) => e.position.x)
      .sort((a, b) => a - b);
    const awayOffsideX = Math.max(0, Math.min(PITCH_LENGTH / 2 - 1, awayXs[1] ?? 18));
    const homeOffsideX = Math.min(0, Math.max(-PITCH_LENGTH / 2 + 1, homeXs[1] ?? -18));

    for (const off of this.officials) {
      off.signalTimer = Math.max(0, off.signalTimer - dt);
      let tx = off.position.x;
      let tz = off.position.z;

      if (off.role === 'REF') {
        // FIFA standard diagonal referee corridor: 8.5m diagonally offset from ball, staying clear of passing lanes!
        const diagZ = -ball.x * 0.24 + (ball.z > 4 ? -7.5 : 7.5);
        tx = Math.max(-PITCH_LENGTH / 2 + 5, Math.min(PITCH_LENGTH / 2 - 5, ball.x - Math.sign(ball.x || 1) * 5.6));
        tz = Math.max(-PITCH_WIDTH / 2 + 4, Math.min(PITCH_WIDTH / 2 - 4, ball.z * 0.55 + diagZ * 0.45));

        // Gentle pacing walk even when ball is temporarily stationary
        tx += Math.sin(this.matchSecondsElapsed * 0.9) * 1.1;

        // Avoid stepping into any player
        for (const p of this.entities) {
          const dx = tx - p.position.x;
          const dz = tz - p.position.z;
          const d = Math.hypot(dx, dz);
          if (d < 2.2 && d > 0.01) {
            tx += (dx / d) * (2.2 - d);
            tz += (dz / d) * (2.2 - d);
          }
        }
      } else if (off.role === 'AR1') {
        // North touchline assistant referee tracking offside line in +X half
        tx = Math.max(1.5, Math.max(awayOffsideX, ball.x > 0 ? ball.x : awayOffsideX));
        tz = -(PITCH_WIDTH / 2 + 0.85);
      } else {
        // South touchline assistant referee tracking offside line in -X half
        tx = Math.min(-1.5, Math.min(homeOffsideX, ball.x < 0 ? ball.x : homeOffsideX));
        tz = PITCH_WIDTH / 2 + 0.85;
      }

      const dx = tx - off.position.x;
      const dz = tz - off.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.18) {
        const maxSpd = off.role === 'REF' ? 6.6 : 6.4;
        const spd = Math.min(maxSpd, dist * 2.4);
        off.velocity.x += ((dx / dist) * spd - off.velocity.x) * Math.min(1, 9 * dt);
        off.velocity.z += ((dz / dist) * spd - off.velocity.z) * Math.min(1, 9 * dt);
      } else {
        off.velocity.multiplyScalar(Math.max(0, 1 - 10 * dt));
      }

      off.position.x += off.velocity.x * dt;
      off.position.z += off.velocity.z * dt;
      off.athlete.root.position.copy(off.position);

      const speed = Math.hypot(off.velocity.x, off.velocity.z);
      const toBallYaw = Math.atan2(ball.x - off.position.x, ball.z - off.position.z);
      const desiredYaw = speed > 2.6 ? Math.atan2(off.velocity.x, off.velocity.z) : toBallYaw;
      let yDiff = desiredYaw - off.facingYaw;
      while (yDiff > Math.PI) yDiff -= Math.PI * 2;
      while (yDiff < -Math.PI) yDiff += Math.PI * 2;
      off.facingYaw += yDiff * Math.min(1, dt * 10);
      off.athlete.root.rotation.y = off.facingYaw;

      if (off.signalTimer > 0) {
        off.athlete.setClip(off.signalClip || 'RefPointFoul', 1.0, false);
      } else if (speed >= 4.8) {
        off.athlete.setClip('Sprint', speed / 4.85, false);
      } else if (speed >= 1.7) {
        off.athlete.setClip('Jog', speed / 3.2, false);
      } else if (speed > 0.18) {
        off.athlete.setClip('Walk', Math.max(0.85, speed / 1.35), false);
      } else {
        off.athlete.setClip('Idle', 1.0, false);
      }

      off.athlete.update(dt, ball);
    }
  }

  private triggerOfficialsSignal(
    label: string,
    xPos: number,
    refClip: AnimClipName = 'RefPointFoul',
    arClip: AnimClipName = 'LinesmanFlagAcross'
  ): void {
    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.signalTimer = 1.8;
      ref.signalClip = refClip;
      ref.athlete.showSpeechBubble(label, 2.2);
    }
    const ar = this.officials.find((o) => (xPos >= 0 ? o.role === 'AR1' : o.role === 'AR2'));
    if (ar) {
      ar.signalTimer = 2.0;
      ar.signalClip = arClip;
    }
  }

  private computeSecondLastDefenderX(defendingSide: 'home' | 'away'): number {
    const xs = this.entities
      .filter((e) => e.teamSide === defendingSide)
      .map((e) => e.position.x)
      .sort((a, b) => (defendingSide === 'away' ? b - a : a - b));
    return xs[1] ?? (defendingSide === 'away' ? 18 : -18);
  }

  private recordOffsideSnapshot(passer: MatchPlayerEntity): void {
    if (this.offsideCooldown > 0 || this.settings?.offsideEnabled === false) {
      this.pendingOffside = null;
      return;
    }
    const attackDir: 1 | -1 = passer.teamSide === 'home' ? 1 : -1;
    const defendingSide: 'home' | 'away' = passer.teamSide === 'home' ? 'away' : 'home';
    const secondLastDefX = this.computeSecondLastDefenderX(defendingSide);
    const ballX = this.ball.position.x;

    const offsideIds = new Set<string>();
    for (const mate of this.entities) {
      if (mate.teamSide !== passer.teamSide || mate.profile.id === passer.profile.id || mate.slot.role === 'GK') {
        continue;
      }
      const inOppHalf = mate.position.x * attackDir > 0.4;
      const aheadOfBall = mate.position.x * attackDir > ballX * attackDir + 0.35;
      const pastSecondLastDef = mate.position.x * attackDir > secondLastDefX * attackDir + 0.34;
      if (inOppHalf && aheadOfBall && pastSecondLastDef) {
        offsideIds.add(mate.profile.id);
      }
    }

    if (offsideIds.size > 0) {
      this.pendingOffside = {
        attackingSide: passer.teamSide,
        offsidePlayerIds: offsideIds,
        offsideLineX: secondLastDefX,
        expiresAt: this.matchSecondsElapsed + 3.2,
      };
    } else {
      this.pendingOffside = null;
    }
  }

  private checkPendingOffsideInfringement(): boolean {
    if (this.settings?.offsideEnabled === false) {
      this.pendingOffside = null;
      return false;
    }
    if (!this.pendingOffside) return false;
    if (
      this.matchSecondsElapsed > this.pendingOffside.expiresAt ||
      this.ball.lastTouchTeam !== this.pendingOffside.attackingSide
    ) {
      this.pendingOffside = null;
      return false;
    }

    for (const pid of this.pendingOffside.offsidePlayerIds) {
      const ent = this.entities.find((e) => e.profile.id === pid);
      if (!ent) continue;
      const horizD = Math.hypot(ent.position.x - this.ball.position.x, ent.position.z - this.ball.position.z);
      if (horizD <= 1.38 && this.ball.position.y < 2.5) {
        this.startOffsideScene(ent);
        return true;
      }
    }
    return false;
  }

  private pickBestSetPieceTaker(
    side: 'home' | 'away',
    mode: 'freekick' | 'penalty' | 'corner' | 'throwin',
    spot: THREE.Vector3
  ): MatchPlayerEntity {
    const candidates = this.entities.filter((e) => e.teamSide === side && e.slot.role !== 'GK');
    if (mode === 'throwin') {
      candidates.sort((a, b) => a.position.distanceTo(spot) - b.position.distanceTo(spot));
      return candidates[0];
    }
    if (mode === 'penalty') {
      candidates.sort(
        (a, b) =>
          b.profile.attributes.finishing +
          b.profile.attributes.composure -
          (a.profile.attributes.finishing + a.profile.attributes.composure)
      );
      return candidates[0];
    }
    if (mode === 'corner') {
      candidates.sort(
        (a, b) =>
          b.profile.attributes.crossing +
          b.profile.attributes.longPassing -
          (a.profile.attributes.crossing + a.profile.attributes.longPassing)
      );
      return candidates[0];
    }
    candidates.sort(
      (a, b) =>
        b.profile.attributes.shotPower +
        b.profile.attributes.finishing +
        b.profile.attributes.longPassing -
        (a.profile.attributes.shotPower + a.profile.attributes.finishing + a.profile.attributes.longPassing)
    );
    return candidates[0];
  }

  private startFoulOrPenaltyScene(
    culprit: MatchPlayerEntity,
    victim: MatchPlayerEntity,
    isPenalty: boolean,
    fromBehind: boolean
  ): void {
    this.pendingOffside = null;
    this.foulCooldown = 22.0; // at most one foul per ~22 s of play (was 14 s)
    const awardedSide = victim.teamSide;
    const defendingSide = culprit.teamSide;
    const attackDir: 1 | -1 = awardedSide === 'home' ? 1 : -1;
    const oppGoalX = attackDir * (PITCH_LENGTH / 2);
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';

    const cardRoll = Math.random();
    const cardShown: 'none' | 'yellow' | 'red' =
      fromBehind && cardRoll < 0.12
        ? 'red'
        : (fromBehind && cardRoll < 0.72) || cardRoll < 0.38
        ? 'yellow'
        : 'none';

    const spot = isPenalty
      ? new THREE.Vector3(oppGoalX - attackDir * 11.0, this.ball.radius, 0)
      : new THREE.Vector3(
          Math.max(-PITCH_LENGTH / 2 + 2.5, Math.min(PITCH_LENGTH / 2 - 2.5, victim.position.x)),
          this.ball.radius,
          Math.max(-PITCH_WIDTH / 2 + 2.5, Math.min(PITCH_WIDTH / 2 - 2.5, victim.position.z))
        );

    this.sound.playWhistle(isPenalty ? 'penalty' : 'foul');
    this.sound.triggerCrowdReaction('gasp');
    this.stadium.triggerCrowdEvent('NEAR_MISS', awardedSide);

    // Tumble fouled victim 0.85m forward along momentum onto the grass & writhe/struggle on the turf for ~3.5 seconds!
    const tumbleX = Math.sin(victim.facingYaw) * 0.85;
    const tumbleZ = Math.cos(victim.facingYaw) * 0.85;
    victim.position.x = Math.max(-PITCH_LENGTH / 2 + 1.5, Math.min(PITCH_LENGTH / 2 - 1.5, victim.position.x + tumbleX));
    victim.position.z = Math.max(-PITCH_WIDTH / 2 + 1.5, Math.min(PITCH_WIDTH / 2 - 1.5, victim.position.z + tumbleZ));
    victim.athlete.root.position.copy(victim.position);
    victim.velocity.set(0, 0, 0);
    // 108 frames @ 30fps / 0.92x speed = 3.91s total fall + multi-second ground writhing struggle + slow push-up!
    victim.athlete.setClip('PlayerFallFoul', 0.92, true);
    victim.athlete.showSpeechBubble(isTr ? 'Ahh! Bileğim!!' : 'Aaagh! My ankle!!', 2.9);

    // Frame camera directly on the fallen struggling player first!
    this.stadium.notifyCameraMoment(isPenalty ? 'penalty' : 'set_piece', victim.position);

    culprit.velocity.set(0, 0, 0);
    culprit.athlete.setClip('PlayerProtest', 1.05, false);
    culprit.athlete.showSpeechBubble(
      isPenalty
        ? isTr
          ? 'Penaltı değil hocam!'
          : 'No penalty ref!!'
        : isTr
        ? 'Topa dokundum!'
        : 'All ball, ref!',
      2.5
    );

    // Pick taker (never the fallen victim if another teammate is available)
    let taker = this.pickBestSetPieceTaker(awardedSide, isPenalty ? 'penalty' : 'freekick', spot);
    if (taker.profile.id === victim.profile.id) {
      const alt = this.entities.find(
        (e) => e.teamSide === awardedSide && e.slot.role !== 'GK' && e.profile.id !== victim.profile.id
      );
      if (alt) taker = alt;
    }

    const playerTargets = new Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>();
    const wallPlayerIds: string[] = [];
    let wallCenterPos: THREE.Vector3 | undefined;
    let wallNormalYaw: number | undefined;

    if (isPenalty) {
      // --- PENALTY KICK SCENE: Keeper on goal line, Taker 3.5m behind 11m spot, all 18 other outfielders outside 16.5m box! ---
      const defGk = this.entities.find((e) => e.teamSide === defendingSide && e.slot.role === 'GK');
      if (defGk) {
        playerTargets.set(defGk.profile.id, {
          pos: new THREE.Vector3(oppGoalX - attackDir * 0.22, 0, 0),
          yaw: Math.atan2(-attackDir, 0),
          clip: 'KeeperReady',
        });
      }

      const takerStandPos = new THREE.Vector3(spot.x - attackDir * 3.4, 0, -0.35);
      playerTargets.set(taker.profile.id, {
        pos: takerStandPos,
        yaw: Math.atan2(oppGoalX - takerStandPos.x, 0 - takerStandPos.z),
        clip: 'Idle',
      });

      const boxEdgeX = oppGoalX - attackDir * 17.6;
      let arcIdx = 0;
      for (const e of this.entities) {
        if (e.profile.id === taker.profile.id || e.slot.role === 'GK') continue;
        const zSlot = ((arcIdx % 9) - 4) * 3.2 + (e.teamSide === awardedSide ? 0.5 : -0.5);
        const extraBack = Math.abs(zSlot) < 7.5 ? 3.2 : 0.4; // Stay outside penalty D-arc too!
        const px =
          e.slot.group === 'DEF' && e.teamSide === awardedSide
            ? attackDir * 6.0
            : boxEdgeX - attackDir * (extraBack + (arcIdx % 2) * 1.4);
        const pVec = new THREE.Vector3(px, 0, Math.max(-22, Math.min(22, zSlot)));
        playerTargets.set(e.profile.id, {
          pos: pVec,
          yaw: Math.atan2(spot.x - pVec.x, spot.z - pVec.z),
        });
        arcIdx++;
      }
    } else {
      // --- DIRECT FREE KICK SCENE: 3–4 Man Defensive Wall at 9.15m + Vanishing Spray + Taker Run-Up! ---
      const toGoal = new THREE.Vector3(oppGoalX - spot.x, 0, 0 - spot.z);
      if (toGoal.lengthSq() < 1e-4) toGoal.set(attackDir, 0, 0);
      const distToGoal = Math.max(0.5, toGoal.length());
      const goalDir = toGoal.clone().normalize();
      const perp = new THREE.Vector3(-goalDir.z, 0, goalDir.x);

      const takerStand = spot.clone().setY(0).addScaledVector(goalDir, -2.85).addScaledVector(perp, -0.45);
      playerTargets.set(taker.profile.id, {
        pos: takerStand,
        yaw: Math.atan2(goalDir.x, goalDir.z),
        clip: 'Idle',
      });

      if (distToGoal < 34.5) {
        const wallDist = Math.min(9.15, Math.max(4.5, distToGoal - 2.6));
        const wallCount = distToGoal < 24.5 ? 4 : 3;
        wallCenterPos = spot.clone().setY(0).addScaledVector(goalDir, wallDist);
        wallNormalYaw = Math.atan2(perp.x, perp.z);

        const wallCands = this.entities
          .filter(
            (e) =>
              e.teamSide === defendingSide &&
              e.slot.role !== 'GK' &&
              e.profile.id !== culprit.profile.id
          )
          .sort((a, b) => a.position.distanceTo(wallCenterPos!) - b.position.distanceTo(wallCenterPos!))
          .slice(0, wallCount);

        wallCands.forEach((wEnt, idx) => {
          wallPlayerIds.push(wEnt.profile.id);
          const lat = (idx - (wallCount - 1) * 0.5) * 0.62;
          const wPos = wallCenterPos!.clone().addScaledVector(perp, lat);
          playerTargets.set(wEnt.profile.id, {
            pos: wPos,
            yaw: Math.atan2(-goalDir.x, -goalDir.z),
            clip: 'WallGuard',
          });
        });
      }

      // Clear remaining players outside 9.5m circle / arrange attackers on edge of box!
      let boxSlot = 0;
      for (const e of this.entities) {
        if (playerTargets.has(e.profile.id) || e.slot.role === 'GK') continue;
        let pPos = e.position.clone().setY(0);
        if (e.teamSide === awardedSide && distToGoal < 38 && (e.slot.group === 'FWD' || e.slot.group === 'MID')) {
          pPos.set(
            oppGoalX - attackDir * (11.5 + (boxSlot % 3) * 2.4),
            0,
            ((boxSlot % 5) - 2) * 4.5
          );
          boxSlot++;
        }
        const fromSpot = new THREE.Vector3().subVectors(pPos, spot).setY(0);
        if (fromSpot.length() < 9.4) {
          if (fromSpot.lengthSq() < 0.01) fromSpot.set(attackDir, 0, 1);
          pPos.copy(spot).setY(0).addScaledVector(fromSpot.normalize(), 9.6);
        }
        pPos.x = Math.max(-PITCH_LENGTH / 2 + 2, Math.min(PITCH_LENGTH / 2 - 2, pPos.x));
        pPos.z = Math.max(-PITCH_WIDTH / 2 + 2, Math.min(PITCH_WIDTH / 2 - 2, pPos.z));
        playerTargets.set(e.profile.id, {
          pos: pPos,
          yaw: Math.atan2(spot.x - pPos.x, spot.z - pPos.z),
        });
      }
    }

    // A card brings one or two of the booked player's teammates to the referee to protest (not wall players).
    const protesterIds: string[] = [];
    if (cardShown !== 'none') {
      const mates = this.entities
        .filter(
          (e) =>
            e.teamSide === defendingSide &&
            e.slot.role !== 'GK' &&
            e.profile.id !== culprit.profile.id &&
            !wallPlayerIds.includes(e.profile.id) &&
            e.position.distanceTo(culprit.position) < 26
        )
        .sort((a, b) => a.position.distanceTo(culprit.position) - b.position.distanceTo(culprit.position))
        .slice(0, cardShown === 'red' ? 2 : 1 + (Math.random() < 0.5 ? 1 : 0));
      const lines = isTr
        ? ['Hakem, ne kartı?!', 'Olur mu öyle hocam!', 'Topa girdi!', 'Hiç temas yok!']
        : ['Come on ref, a card?!', 'He got the ball!', 'No way ref!', 'That was nothing!'];
      mates.forEach((m, i) => {
        protesterIds.push(m.profile.id);
        m.velocity.set(0, 0, 0);
        m.athlete.showSpeechBubble(lines[(i + Math.floor(Math.random() * lines.length)) % lines.length], 2.4);
      });
    }

    const refStand = isPenalty
      ? new THREE.Vector3(spot.x - attackDir * 2.2, 0, 5.8)
      : new THREE.Vector3(
          Math.max(-PITCH_LENGTH / 2 + 3, Math.min(PITCH_LENGTH / 2 - 3, spot.x - attackDir * 2.4)),
          0,
          Math.max(-PITCH_WIDTH / 2 + 3, Math.min(PITCH_WIDTH / 2 - 3, spot.z + (spot.z > 0 ? -3.4 : 3.4)))
        );

    const refBanner = isPenalty
      ? cardShown === 'red'
        ? isTr
          ? '🟥 KIRMIZI KART & PENALTI!!'
          : '🟥 RED CARD & PENALTY!!'
        : cardShown === 'yellow'
        ? isTr
          ? '🟨 SARI KART & PENALTI!!'
          : '🟨 YELLOW CARD & PENALTY!!'
        : isTr
        ? '⚠️ PENALTI!!'
        : '⚠️ PENALTY!!'
      : cardShown === 'red'
      ? isTr
        ? '🟥 KIRMIZI KART! SERBEST VURUŞ!'
        : '🟥 RED CARD! FREE KICK!'
      : cardShown === 'yellow'
      ? isTr
        ? '🟨 SARI KART! SERBEST VURUŞ!'
        : '🟨 YELLOW CARD! FREE KICK!'
      : isTr
      ? '📢 FAUL! SERBEST VURUŞ!'
      : '📢 FOUL! FREE KICK!';

    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.athlete.showSpeechBubble(refBanner, 3.4);
      if (cardShown !== 'none') {
        ref.athlete.setRefereeCard?.(cardShown);
      }
    }

    // Keep gingerly-recovering foul victim standing just off to the side after struggling on the ground (never sprinting away mid-pain!)
    if (!isPenalty) {
      const asidePos = new THREE.Vector3(
        Math.max(-PITCH_LENGTH / 2 + 2, Math.min(PITCH_LENGTH / 2 - 2, victim.position.x - attackDir * 1.4)),
        0,
        Math.max(-PITCH_WIDTH / 2 + 2, Math.min(PITCH_WIDTH / 2 - 2, victim.position.z + (victim.position.z >= 0 ? 1.8 : -1.8)))
      );
      playerTargets.set(victim.profile.id, {
        pos: asidePos,
        yaw: Math.atan2(spot.x - asidePos.x, spot.z - asidePos.z),
        clip: 'Idle',
      });
    }

    const arRole: 'AR1' | 'AR2' = oppGoalX >= 0 ? 'AR1' : 'AR2';
    const arZ = arRole === 'AR1' ? -(PITCH_WIDTH / 2 + 0.85) : PITCH_WIDTH / 2 + 0.85;
    const arX = isPenalty ? oppGoalX - attackDir * 0.5 : spot.x;

    this.activeSetPiece = {
      kind: isPenalty ? 'PENALTY' : 'FREE_KICK',
      awardedSide,
      spot,
      elapsed: 0,
      setupDuration: isPenalty ? 3.85 : 3.65,
      totalDuration: isPenalty ? 4.45 : 4.25,
      whistleBlownForRestart: false,
      sprayApplied: false,
      cardShown,
      takerId: taker.profile.id,
      victimId: victim.profile.id,
      culpritId: culprit.profile.id,
      protesterIds,
      wallPlayerIds,
      wallCenterPos,
      wallNormalYaw,
      playerTargets,
      refTarget: {
        pos: refStand,
        yaw: Math.atan2(oppGoalX - refStand.x, spot.z - refStand.z),
        clip: cardShown !== 'none' ? 'RefShowCard' : 'RefPointFoul',
      },
      arRole,
      arTarget: {
        pos: new THREE.Vector3(arX, 0, arZ),
        yaw: Math.atan2(spot.x - arX, spot.z - arZ),
        clip: 'LinesmanFlagAcross',
      },
    };
  }

  private startOffsideScene(offsidePlayer: MatchPlayerEntity): void {
    this.pendingOffside = null;
    this.offsideCooldown = 18.0;
    const awardedSide: 'home' | 'away' = offsidePlayer.teamSide === 'home' ? 'away' : 'home';
    const attackDir: 1 | -1 = awardedSide === 'home' ? 1 : -1;
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';

    const spot = new THREE.Vector3(
      Math.max(-PITCH_LENGTH / 2 + 3, Math.min(PITCH_LENGTH / 2 - 3, offsidePlayer.position.x)),
      this.ball.radius,
      Math.max(-PITCH_WIDTH / 2 + 3, Math.min(PITCH_WIDTH / 2 - 3, offsidePlayer.position.z))
    );

    this.sound.playWhistle('foul');
    this.stadium.notifyCameraMoment('set_piece', spot);

    offsidePlayer.velocity.set(0, 0, 0);
    offsidePlayer.athlete.setClip('PlayerProtest', 1.05, false);
    offsidePlayer.athlete.showSpeechBubble(isTr ? 'Ofsayt yok hocam!' : 'I was onside!!', 1.9);

    const arRole: 'AR1' | 'AR2' = offsidePlayer.teamSide === 'home' ? 'AR1' : 'AR2';
    const arZ = arRole === 'AR1' ? -(PITCH_WIDTH / 2 + 0.85) : PITCH_WIDTH / 2 + 0.85;
    const ar = this.officials.find((o) => o.role === arRole);
    if (ar) {
      // Snap linesman inline with the offside infringement raising his checkered flag straight up!
      ar.position.x = spot.x;
      ar.athlete.root.position.copy(ar.position);
      ar.athlete.showSpeechBubble(isTr ? '🚩 OFSAYT!' : '🚩 OFFSIDE!', 2.2);
    }
    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.athlete.showSpeechBubble(
        isTr ? '🚩 OFSAYT! ENDİREKT SERBEST VURUŞ!' : '🚩 OFFSIDE! INDIRECT FREE KICK!',
        2.3
      );
    }

    // Nearest defending outfield player (or GK if deep in box) takes the Indirect Free Kick
    const cands = this.entities
      .filter((e) => e.teamSide === awardedSide && e.slot.role !== 'GK')
      .sort((a, b) => a.position.distanceTo(spot) - b.position.distanceTo(spot));
    const taker = cands[0] || this.entities.find((e) => e.teamSide === awardedSide)!;

    const playerTargets = new Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>();
    const takerStand = new THREE.Vector3(spot.x - attackDir * 2.3, 0, spot.z);
    playerTargets.set(taker.profile.id, {
      pos: takerStand,
      yaw: Math.atan2(attackDir, 0),
      clip: 'Idle',
    });

    for (const e of this.entities) {
      if (e.profile.id === taker.profile.id || e.slot.role === 'GK') continue;
      const pPos = e.position.clone().setY(0);
      if (e.teamSide !== awardedSide && pPos.distanceTo(spot) < 9.2) {
        pPos.x += -attackDir * 7.5;
      }
      pPos.x = Math.max(-PITCH_LENGTH / 2 + 2, Math.min(PITCH_LENGTH / 2 - 2, pPos.x));
      playerTargets.set(e.profile.id, {
        pos: pPos,
        yaw: Math.atan2(spot.x - pPos.x, spot.z - pPos.z),
      });
    }

    const refPos = new THREE.Vector3(
      Math.max(-PITCH_LENGTH / 2 + 4, Math.min(PITCH_LENGTH / 2 - 4, spot.x + attackDir * 3.5)),
      0,
      Math.max(-PITCH_WIDTH / 2 + 4, Math.min(PITCH_WIDTH / 2 - 4, spot.z + (spot.z > 0 ? -4.5 : 4.5)))
    );

    this.activeSetPiece = {
      kind: 'OFFSIDE',
      awardedSide,
      spot,
      elapsed: 0,
      setupDuration: 1.55,
      totalDuration: 2.05,
      whistleBlownForRestart: false,
      sprayApplied: false,
      cardShown: 'none',
      takerId: taker.profile.id,
      culpritId: offsidePlayer.profile.id,
      wallPlayerIds: [],
      playerTargets,
      refTarget: {
        pos: refPos,
        yaw: Math.atan2(spot.x - refPos.x, spot.z - refPos.z),
        clip: 'RefSignalIndirect', // Official FIFA vertical raised arm for Indirect Free Kick!
      },
      arRole,
      arTarget: {
        pos: new THREE.Vector3(spot.x, 0, arZ),
        yaw: Math.atan2(0, -arZ),
        clip: 'RefSignalIndirect', // Official FIFA vertical raised checkered flag for Offside!
      },
    };
  }

  private startThrowInScene(awardedSide: 'home' | 'away', xPos: number, zSide: number): void {
    this.pendingOffside = null;
    const attackDir: 1 | -1 = awardedSide === 'home' ? 1 : -1;
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';
    const touchSign = Math.sign(zSide || 1);
    const clampedX = Math.max(-PITCH_LENGTH / 2 + 2.5, Math.min(PITCH_LENGTH / 2 - 2.5, xPos));
    const spot = new THREE.Vector3(clampedX, 1.88, touchSign * (PITCH_WIDTH / 2 + 0.38));

    this.sound.playWhistle('short');
    this.stadium.notifyCameraMoment('set_piece', spot);

    const taker = this.pickBestSetPieceTaker(awardedSide, 'throwin', spot);
    const playerTargets = new Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>();
    const throwYaw = Math.atan2(attackDir * 0.42, -touchSign * 0.91);
    playerTargets.set(taker.profile.id, {
      pos: new THREE.Vector3(clampedX, 0, touchSign * (PITCH_WIDTH / 2 + 0.45)),
      yaw: throwYaw,
      clip: 'Idle',
    });

    // 2 nearby teammates check toward the touchline calling for the ball ("CallForBall") while 2 defenders mark them!
    const mates = this.entities
      .filter((e) => e.teamSide === awardedSide && e.slot.role !== 'GK' && e.profile.id !== taker.profile.id)
      .sort((a, b) => a.position.distanceTo(spot) - b.position.distanceTo(spot));
    const defs = this.entities
      .filter((e) => e.teamSide !== awardedSide && e.slot.role !== 'GK')
      .sort((a, b) => a.position.distanceTo(spot) - b.position.distanceTo(spot));

    const checkSpots = [
      new THREE.Vector3(
        Math.max(-PITCH_LENGTH / 2 + 3, Math.min(PITCH_LENGTH / 2 - 3, clampedX + attackDir * 6.5)),
        0,
        touchSign * (PITCH_WIDTH / 2 - 5.2)
      ),
      new THREE.Vector3(
        Math.max(-PITCH_LENGTH / 2 + 3, Math.min(PITCH_LENGTH / 2 - 3, clampedX - attackDir * 3.5)),
        0,
        touchSign * (PITCH_WIDTH / 2 - 7.5)
      ),
    ];

    checkSpots.forEach((cp, idx) => {
      if (mates[idx]) {
        playerTargets.set(mates[idx].profile.id, {
          pos: cp,
          yaw: Math.atan2(spot.x - cp.x, spot.z - cp.z),
          clip: 'CallForBall',
        });
      }
      if (defs[idx]) {
        const dp = cp.clone().add(new THREE.Vector3(-attackDir * 1.35, 0, -touchSign * 1.1));
        playerTargets.set(defs[idx].profile.id, {
          pos: dp,
          yaw: Math.atan2(spot.x - dp.x, spot.z - dp.z),
        });
      }
    });

    const arRole: 'AR1' | 'AR2' = touchSign < 0 ? 'AR1' : 'AR2';
    const arZ = arRole === 'AR1' ? -(PITCH_WIDTH / 2 + 0.95) : PITCH_WIDTH / 2 + 0.95;
    const arPos = new THREE.Vector3(
      Math.max(-PITCH_LENGTH / 2 + 2, Math.min(PITCH_LENGTH / 2 - 2, clampedX - attackDir * 2.2)),
      0,
      arZ
    );
    const ar = this.officials.find((o) => o.role === arRole);
    if (ar) {
      ar.athlete.showSpeechBubble(isTr ? '🚩 TAÇ!' : '🚩 THROW-IN!', 1.8);
    }
    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.athlete.showSpeechBubble(isTr ? '🚩 TAÇ ATIŞI!' : '🚩 THROW-IN!', 1.8);
    }

    const refPos = new THREE.Vector3(
      Math.max(-PITCH_LENGTH / 2 + 4, Math.min(PITCH_LENGTH / 2 - 4, clampedX - attackDir * 4.5)),
      0,
      touchSign * (PITCH_WIDTH / 2 - 11.5)
    );

    this.activeSetPiece = {
      kind: 'THROW_IN',
      awardedSide,
      spot,
      elapsed: 0,
      setupDuration: 1.6,
      totalDuration: 2.4,
      whistleBlownForRestart: false,
      sprayApplied: false,
      cardShown: 'none',
      takerId: taker.profile.id,
      wallPlayerIds: [],
      playerTargets,
      refTarget: {
        pos: refPos,
        yaw: Math.atan2(attackDir, 0),
        clip: 'RefPointFoul',
      },
      arRole,
      arTarget: {
        pos: arPos,
        yaw: Math.atan2(attackDir, -touchSign * 0.25),
        clip: 'LinesmanFlagAcross',
      },
    };
  }

  private startCornerScene(awardedSide: 'home' | 'away', endSign: -1 | 1, zSide: number): void {
    this.pendingOffside = null;
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';
    const cornerZSign = Math.sign(zSide || 1);
    const spot = new THREE.Vector3(
      endSign * (PITCH_LENGTH / 2 - 0.55),
      this.ball.radius,
      cornerZSign * (PITCH_WIDTH / 2 - 0.55)
    );

    this.sound.playWhistle('short');
    this.stadium.triggerCrowdEvent('CORNER', awardedSide);
    this.sound.triggerCrowdReaction('applause');
    this.stadium.notifyCameraMoment('set_piece', new THREE.Vector3(endSign * (PITCH_LENGTH / 2 - 8), 0, cornerZSign * 10));

    const taker = this.pickBestSetPieceTaker(awardedSide, 'corner', spot);
    const playerTargets = new Map<string, { pos: THREE.Vector3; yaw: number; clip?: AnimClipName }>();

    // Corner taker places the ball, steps back ~3 m behind it (a little to the side, for a curling approach)
    // and raises an arm to signal the routine before a short run-up.
    const aimIntoBoxYaw = Math.atan2(-endSign * 9.5, -cornerZSign * (PITCH_WIDTH / 2));
    const aimX = Math.sin(aimIntoBoxYaw), aimZ = Math.cos(aimIntoBoxYaw);
    const takerStand = new THREE.Vector3(spot.x - aimX * 3.0 - aimZ * 0.7, 0, spot.z - aimZ * 3.0 + aimX * 0.7);
    playerTargets.set(taker.profile.id, {
      pos: takerStand,
      yaw: aimIntoBoxYaw,
      clip: 'CallForBall',
    });

    // Pack 5 attackers (including tall CBs coming up for the corner!) & 5 man-marking defenders into the 6-yard / penalty box!
    const attackers = this.entities
      .filter((e) => e.teamSide === awardedSide && e.slot.role !== 'GK' && e.profile.id !== taker.profile.id)
      .sort(
        (a, b) =>
          b.profile.attributes.jumping +
          b.profile.attributes.strength -
          (a.profile.attributes.jumping + a.profile.attributes.strength)
      );
    const defenders = this.entities
      .filter((e) => e.teamSide !== awardedSide && e.slot.role !== 'GK')
      .sort(
        (a, b) =>
          b.profile.attributes.jumping +
          b.profile.attributes.tackling -
          (a.profile.attributes.jumping + a.profile.attributes.tackling)
      );

    const boxTargets: Array<[number, number]> = [
      [6.4, -3.2 * cornerZSign],
      [8.2, 0.4],
      [9.8, 3.6 * cornerZSign],
      [11.4, -1.6 * cornerZSign],
      [14.2, 2.2 * cornerZSign],
    ];

    boxTargets.forEach(([distFromLine, zOff], idx) => {
      const bx = endSign * (PITCH_LENGTH / 2 - distFromLine);
      if (attackers[idx]) {
        const ap = new THREE.Vector3(bx, 0, zOff);
        playerTargets.set(attackers[idx].profile.id, {
          pos: ap,
          yaw: Math.atan2(spot.x - ap.x, spot.z - ap.z),
        });
      }
      if (defenders[idx]) {
        // Tight goal-side man-marking right next to each attacker!
        const dp = new THREE.Vector3(bx + endSign * 0.95, 0, zOff + cornerZSign * 0.45);
        playerTargets.set(defenders[idx].profile.id, {
          pos: dp,
          yaw: Math.atan2(spot.x - dp.x, spot.z - dp.z),
          clip: 'Jockey',
        });
      }
    });

    // Remaining attackers stay back on halfway/edge of D to guard against counter-attacks
    for (let i = 5; i < attackers.length; i++) {
      const sp = new THREE.Vector3(endSign * (12 + (i - 5) * 10), 0, (i % 2 === 0 ? -1 : 1) * 7.5);
      playerTargets.set(attackers[i].profile.id, {
        pos: sp,
        yaw: Math.atan2(spot.x - sp.x, spot.z - sp.z),
      });
    }

    const arRole: 'AR1' | 'AR2' = cornerZSign < 0 ? 'AR1' : 'AR2';
    const arPos = new THREE.Vector3(
      endSign * (PITCH_LENGTH / 2 - 1.8),
      0,
      cornerZSign * (PITCH_WIDTH / 2 + 1.35)
    );
    const ar = this.officials.find((o) => o.role === arRole);
    if (ar) {
      ar.athlete.showSpeechBubble(isTr ? '🚩 KORNER!' : '🚩 CORNER KICK!', 2.0);
    }
    const ref = this.officials.find((o) => o.role === 'REF');
    if (ref) {
      ref.athlete.showSpeechBubble(isTr ? '🚩 KÖŞE VURUŞU!' : '🚩 CORNER KICK!', 2.0);
    }

    const refPos = new THREE.Vector3(endSign * (PITCH_LENGTH / 2 - 17.5), 0, -cornerZSign * 8.5);

    this.activeSetPiece = {
      kind: 'CORNER',
      awardedSide,
      spot,
      elapsed: 0,
      setupDuration: 2.6,
      totalDuration: 3.4,
      whistleBlownForRestart: false,
      sprayApplied: false,
      cardShown: 'none',
      takerId: taker.profile.id,
      wallPlayerIds: [],
      playerTargets,
      refTarget: {
        pos: refPos,
        yaw: Math.atan2(spot.x - refPos.x, spot.z - refPos.z),
        clip: 'RefPointFoul',
      },
      arRole,
      arTarget: {
        pos: arPos,
        yaw: Math.atan2(spot.x - arPos.x, spot.z - arPos.z),
        clip: 'LinesmanFlagAcross',
      },
    };
  }

  private stepSetPieceScene(dt: number): void {
    const sp = this.activeSetPiece;
    if (!sp) return;
    sp.elapsed += dt;

    const taker = this.entities.find((e) => e.profile.id === sp.takerId);
    const ref = this.officials.find((o) => o.role === 'REF');
    const ar = this.officials.find((o) => o.role === sp.arRole);

    // 1. Referee Vanishing-Foam Spray ritual at 1.95s on direct Free Kicks with a defensive wall (after checking on fallen player & booking!)
    if (sp.kind === 'FREE_KICK' && !sp.sprayApplied && sp.elapsed >= 1.95) {
      sp.sprayApplied = true;
      this.stadium.showVanishingSpray(sp.spot, sp.wallCenterPos, sp.wallNormalYaw);
    }

    // 1b. No restart before the taker is in place: hold the whistle (and shift the strike) while he is still
    // walking up, so nobody throws or kicks from metres away. Capped at +8 s (a taker can be ~60 m away).
    const takerTarget = taker ? sp.playerTargets.get(taker.profile.id) : undefined;
    const takerSettled =
      !taker || !takerTarget || Math.hypot(taker.position.x - takerTarget.pos.x, taker.position.z - takerTarget.pos.z) < 0.3;
    if (!sp.whistleBlownForRestart && !takerSettled && sp.elapsed >= sp.setupDuration - 0.7 && (sp.waitExtension ?? 0) < 8) {
      sp.setupDuration += dt;
      sp.totalDuration += dt;
      sp.waitExtension = (sp.waitExtension ?? 0) + dt;
    }

    // 2. Referee Restart Whistle & Taker Run-Up Start (ball stays stationary until exact boot impact!)
    if (!sp.whistleBlownForRestart && sp.elapsed >= sp.setupDuration) {
      sp.whistleBlownForRestart = true;
      ref?.athlete.setRefereeCard?.('none');

      if (sp.kind === 'THROW_IN') {
        sp.strikeAnimStarted = true;
        if (taker) {
          taker.athlete.setCarryPose?.(false);
          if (taker.athlete.setClipAt && taker.athlete.getHeldBallPoint) {
            // the throw goes on from the held pose; the ball leaves his hands when they swing forward
            taker.athlete.setClipAt('ThrowIn', THROW_HOLD_T, THROW_CLIP_SPEED, true);
            sp.totalDuration = sp.elapsed + (THROW_RELEASE_T - THROW_HOLD_T) / THROW_CLIP_SPEED;
          } else {
            taker.athlete.setClip('ThrowIn', THROW_CLIP_SPEED, true);
          }
        }
      } else {
        this.sound.playWhistle(sp.kind === 'KICKOFF' ? 'long' : 'short');
        if (ref) {
          ref.athlete.setClip('RefPointFoul', 1.08, true);
        }
        // Taker begins athletic run-up first (Jog); kick swing starts 0.21s before ball release so boot strikes ball on contact!
        if (taker) {
          taker.athlete.setClip('Jog', 1.18, false);
        }
      }
    }

    // 2b. Trigger Kick Leg-Swing & Defensive Wall Leap 0.21s Before Ball Release (t ≈ 0.38 exact boot-to-ball impact frame!)
    if (
      sp.whistleBlownForRestart &&
      !sp.strikeAnimStarted &&
      sp.kind !== 'THROW_IN' &&
      sp.elapsed >= sp.totalDuration - 0.21
    ) {
      sp.strikeAnimStarted = true;
      if (taker) {
        const isDirectShot =
          sp.kind === 'PENALTY' ||
          (sp.kind === 'FREE_KICK' &&
            Math.hypot(
              (sp.awardedSide === 'home' ? 1 : -1) * (PITCH_LENGTH / 2) - sp.spot.x,
              sp.spot.z
            ) < 29.5);
        const strikeClip: AnimClipName =
          sp.kind === 'KICKOFF'
            ? 'Pass'
            : isDirectShot
            ? 'Shoot'
            : 'CrossLofted';
        taker.athlete.setClip(strikeClip, 1.08, true);
      }
      // Defensive Free-Kick Wall leaps upward right as the free-kick taker plants his foot to strike!
      if (sp.kind === 'FREE_KICK') {
        for (const wid of sp.wallPlayerIds) {
          const wEnt = this.entities.find((e) => e.profile.id === wid);
          if (wEnt && wEnt.airborneY === 0) {
            wEnt.airborneVelY = 2.45;
          }
        }
      }
    }

    // 3. Ball Positioning During Set-Piece Ritual (a throw-in ball is in the taker's hands: placed after his pose, below)
    const placeThrowInBall = () => {
      if (!taker) return;
      if (taker.athlete.getHeldBallPoint?.(this.ball.position)) {
        this.ball.velocity.set(0, 0, 0);
        this.ball.spin.set(0, 0, 0);
        this.ball.syncVisuals(dt);
        return;
      }
      const fwdX = Math.sin(taker.facingYaw);
      const fwdZ = Math.cos(taker.facingYaw);
      if (!sp.whistleBlownForRestart) {
        // carried at chest height while walking to the line, raised over the head once he is set
        const lift = takerSettled ? Math.min(1, (sp.liftT = (sp.liftT ?? 0) + dt * 2.5)) : 0;
        this.ball.position.set(
          taker.position.x + fwdX * (0.3 - 0.36 * lift),
          1.18 + 0.78 * lift,
          taker.position.z + fwdZ * (0.3 - 0.36 * lift)
        );
      } else {
        const throwProg = Math.min(1, (sp.elapsed - sp.setupDuration) / Math.max(0.1, sp.totalDuration - sp.setupDuration));
        const archBack = Math.sin(throwProg * Math.PI);
        this.ball.position.set(
          taker.position.x + fwdX * (-0.16 * archBack + 0.35 * throwProg),
          1.84 + 0.16 * archBack,
          taker.position.z + fwdZ * (-0.16 * archBack + 0.35 * throwProg)
        );
      }
      this.ball.velocity.set(0, 0, 0);
      this.ball.syncVisuals(dt);
    };
    if (sp.kind !== 'THROW_IN') {
      this.ball.position.set(sp.spot.x, this.ball.radius, sp.spot.z);
      this.ball.velocity.set(0, 0, 0);
      this.ball.spin.set(0, 0, 0);
      this.ball.syncVisuals(dt);
    }

    // 4. Move & Animate All 22 Players Through Their Proper Set-Piece Rituals
    for (const ent of this.entities) {
      // Update airborne jump physics (e.g. jumping defensive wall!)
      if (ent.airborneY > 0 || ent.airborneVelY !== 0) {
        ent.airborneY += ent.airborneVelY * dt;
        ent.airborneVelY -= 11.8 * dt;
        if (ent.airborneY <= 0) {
          ent.airborneY = 0;
          ent.airborneVelY = 0;
        }
        ent.athlete.setAirborneOffset(ent.airborneY);
      }

      // A keeper still diving, lying on the grass or getting up finishes that first; the restart used to stand
      // him up in a single frame (a parry out for a corner, a shot wide for a goal kick). Then he walks to his spot.
      const gkClip = ent.athlete.currentClip;
      if (
        ent.slot.role === 'GK' &&
        ent.athlete.isOneShotActive &&
        (GK_SAVE_CLIPS.has(gkClip) || GK_GETUP_CLIPS.has(gkClip))
      ) {
        ent.velocity.multiplyScalar(Math.max(0, 1 - 6 * dt));
        ent.position.x += ent.velocity.x * dt;
        ent.position.z += ent.velocity.z * dt;
        ent.athlete.root.position.copy(ent.position);
        ent.athlete.update(dt, sp.spot);
        continue;
      }
      // Fouled victim stays flat on the grass struggling/writhing in pain for ~3.45 full seconds, then gingerly rises!
      if (ent.profile.id === sp.victimId && sp.elapsed < 3.55) {
        ent.velocity.set(0, 0, 0);
        ent.athlete.update(dt, sp.spot);
        continue;
      }
      // Teammates protesting a card: walk up to the referee, arms out, then go back to their places.
      if (sp.protesterIds?.includes(ent.profile.id) && sp.elapsed < PROTEST_SECONDS && ref) {
        const fx = ent.position.x - ref.position.x;
        const fz = ent.position.z - ref.position.z;
        const fd = Math.hypot(fx, fz) || 1;
        const tx = ref.position.x + (fx / fd) * 1.25;
        const tz = ref.position.z + (fz / fd) * 1.25;
        const dx = tx - ent.position.x;
        const dz = tz - ent.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.25) {
          const spd = Math.min(6.5, Math.max(2.2, dist * 2.5));
          ent.position.x += (dx / dist) * Math.min(dist, spd * dt);
          ent.position.z += (dz / dist) * Math.min(dist, spd * dt);
          ent.athlete.root.position.copy(ent.position);
          ent.athlete.setClip(spd > 5 ? 'Sprint' : 'Jog', 1.1, false);
        } else {
          ent.athlete.setClip('PlayerProtest', 1.0 + (ent.profile.id.length % 3) * 0.06, false);
        }
        ent.facingYaw = Math.atan2(ref.position.x - ent.position.x, ref.position.z - ent.position.z);
        ent.athlete.root.rotation.y = ent.facingYaw;
        ent.athlete.update(dt, ref.position);
        continue;
      }
      // Offending player / offside striker pleads toward the referee (longer when he is shown a card)
      const culpritProtest = sp.kind === 'OFFSIDE' ? 1.3 : sp.cardShown !== 'none' ? PROTEST_SECONDS : 2.15;
      if (ent.profile.id === sp.culpritId && sp.elapsed < culpritProtest) {
        if (ref) {
          ent.facingYaw = Math.atan2(ref.position.x - ent.position.x, ref.position.z - ent.position.z);
          ent.athlete.root.rotation.y = ent.facingYaw;
        }
        ent.athlete.setClip('PlayerProtest', 1.05, false);
        ent.athlete.update(dt, ref ? ref.position : sp.spot);
        continue;
      }

      // Taker run-up after restart whistle — reaches plant-foot spot right beside ball as leg swings through contact!
      if (ent.profile.id === sp.takerId && sp.whistleBlownForRestart && sp.kind !== 'THROW_IN') {
        const plantTargetX = sp.spot.x - Math.sin(ent.facingYaw) * 0.42;
        const plantTargetZ = sp.spot.z - Math.cos(ent.facingYaw) * 0.42;
        const toBallX = plantTargetX - ent.position.x;
        const toBallZ = plantTargetZ - ent.position.z;
        const remDist = Math.hypot(toBallX, toBallZ);
        if (remDist > 0.04) {
          const runLeft = Math.max(0.05, sp.totalDuration - 0.06 - sp.elapsed);
          const stepFrac = Math.min(1, dt / runLeft);
          ent.position.x += toBallX * stepFrac;
          ent.position.z += toBallZ * stepFrac;
          ent.athlete.root.position.copy(ent.position);
        }
        if (!sp.strikeAnimStarted) {
          ent.athlete.setClip(remDist > 1.4 ? 'Sprint' : 'Jog', 1.18, false);
        }
        ent.athlete.update(dt, sp.spot);
        continue;
      }

      const tgt = sp.playerTargets.get(ent.profile.id);
      if (tgt) {
        // Penalty Goalkeeper goal-line lateral bounce psych-out!
        const goalLineBounce =
          sp.kind === 'PENALTY' && ent.slot.role === 'GK' && ent.teamSide !== sp.awardedSide
            ? Math.sin(sp.elapsed * 6.2) * 0.42
            : 0;
        const destX = tgt.pos.x;
        const destZ = tgt.pos.z + goalLineBounce;
        const dx = destX - ent.position.x;
        const dz = destZ - ent.position.z;
        const dist = Math.hypot(dx, dz);

        // Walk to the spot first. The penalty keeper's bounce keeps dist > 0 forever, so it must not
        // disable walking (it used to, which snapped the keeper onto the line every frame).
        if (dist > (goalLineBounce !== 0 ? 0.6 : 0.16)) {
          const moveSpd = Math.min(8.2, Math.max(2.6, dist * 3.8));
          ent.position.x += (dx / dist) * Math.min(dist, moveSpd * dt);
          ent.position.z += (dz / dist) * Math.min(dist, moveSpd * dt);
          ent.athlete.root.position.copy(ent.position);
          ent.facingYaw = Math.atan2(dx, dz);
          ent.athlete.root.rotation.y = ent.facingYaw;
          ent.athlete.setClip(moveSpd > 5.0 ? 'Sprint' : 'Jog', 1.1, false);
          // the throw-in taker carries the ball in both hands to the line
          if (sp.kind === 'THROW_IN' && ent.profile.id === sp.takerId) ent.athlete.setCarryPose?.(true);
        } else {
          if (goalLineBounce !== 0) {
            // follow the side-to-side bounce smoothly instead of jumping onto it
            const k = Math.min(1, dt * 9);
            ent.position.set(ent.position.x + dx * k, 0, ent.position.z + dz * k);
          } else {
            ent.position.set(destX, 0, destZ);
          }
          ent.velocity.set(0, 0, 0);
          ent.athlete.root.position.copy(ent.position);
          ent.facingYaw = tgt.yaw;
          ent.athlete.root.rotation.y = ent.facingYaw;
          const settledClip: AnimClipName = tgt.clip || this.restingStance(ent, sp.spot);
          const throwTaker = sp.kind === 'THROW_IN' && ent.profile.id === sp.takerId;
          if (throwTaker && !sp.throwTargetId) {
            // at the line: pick the teammate to throw to and turn to him
            const touchSign = Math.sign(sp.spot.z || 1);
            const inDir = new THREE.Vector3((sp.awardedSide === 'home' ? 1 : -1) * 0.45, 0, -touchSign * 0.9).normalize();
            const mate = this.pickBestTeammateForPass(ent, inDir, false);
            sp.throwTargetId = mate?.profile.id ?? '-';
            if (mate) tgt.yaw = Math.atan2(mate.position.x - ent.position.x, mate.position.z - ent.position.z);
            ent.facingYaw = tgt.yaw;
            ent.athlete.root.rotation.y = ent.facingYaw;
          }
          if (throwTaker && !sp.strikeAnimStarted && ent.athlete.setClipAt && ent.athlete.getHeldBallPoint) {
            // ball up over the head, waiting for the whistle
            ent.athlete.setCarryPose?.(false);
            ent.athlete.setClipAt('ThrowIn', THROW_HOLD_T, 0);
          } else if (!(ent.profile.id === sp.takerId && sp.strikeAnimStarted)) {
            // (the throw-in taker is already playing ThrowIn: don't reset him to Idle every frame)
            ent.athlete.setClip(
              settledClip,
              sp.kind === 'PENALTY' && ent.slot.role === 'GK' ? 1.45 : 1.0,
              false
            );
          }
        }
      } else {
        ent.velocity.set(0, 0, 0);
        ent.facingYaw = Math.atan2(sp.spot.x - ent.position.x, sp.spot.z - ent.position.z);
        ent.athlete.root.rotation.y = ent.facingYaw;
        ent.athlete.setClip(this.restingStance(ent, sp.spot), 1.0, false);
      }
      ent.athlete.update(dt, sp.spot);
    }

    // 5. Move & Animate Center Referee & Touchline Assistant Referees
    for (const off of this.officials) {
      const oTgt =
        off.role === 'REF' ? sp.refTarget : off.role === sp.arRole ? sp.arTarget : null;
      if (oTgt) {
        const dx = oTgt.pos.x - off.position.x;
        const dz = oTgt.pos.z - off.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.20) {
          const spd = Math.min(7.5, Math.max(3.0, dist * 4.0));
          off.position.x += (dx / dist) * Math.min(dist, spd * dt);
          off.position.z += (dz / dist) * Math.min(dist, spd * dt);
          off.athlete.root.position.copy(off.position);
          off.facingYaw = Math.atan2(dx, dz);
          off.athlete.root.rotation.y = off.facingYaw;
          off.athlete.setClip('Jog', 1.15, false);
        } else {
          off.position.copy(oTgt.pos);
          off.athlete.root.position.copy(off.position);
          // During card booking (first 1.35s), face culprit; then face play direction & point!
          if (
            off.role === 'REF' &&
            sp.cardShown !== 'none' &&
            sp.elapsed < 1.35 &&
            sp.culpritId
          ) {
            const culp = this.entities.find((e) => e.profile.id === sp.culpritId);
            if (culp) {
              off.facingYaw = Math.atan2(
                culp.position.x - off.position.x,
                culp.position.z - off.position.z
              );
            }
            off.athlete.setClip('RefShowCard', 1.0, false);
          } else {
            if (off.role === 'REF' && sp.elapsed >= 1.35) {
              off.athlete.setRefereeCard?.('none');
            }
            off.facingYaw = oTgt.yaw;
            const activeRefClip =
              off.role === 'REF' && oTgt.clip === 'RefShowCard' ? 'RefPointFoul' : oTgt.clip;
            off.athlete.setClip(activeRefClip, 1.0, false);
          }
          off.athlete.root.rotation.y = off.facingYaw;
        }
      }
      off.athlete.update(dt, sp.spot);
    }

    if (sp.kind === 'THROW_IN') placeThrowInBall();

    // 6. Execute Final Kick / Throw Release & Resume Live Play!
    if (sp.elapsed >= sp.totalDuration) {
      ref?.athlete.setRefereeCard?.('none');
      this.activeSetPiece = null;
      this.consecutiveHeaders = 0;

      // Immediately release any looping set-piece stances (WallGuard, CallForBall, PlayerProtest, RefPointFoul) back to neutral ready!
      for (const e of this.entities) {
        if (e.profile.id !== sp.takerId && !e.athlete.isOneShotActive) {
          e.athlete.setClip(e.slot.role === 'GK' ? 'KeeperReady' : 'Idle', 1.0, false);
        }
      }
      for (const off of this.officials) {
        if (!off.athlete.isOneShotActive) {
          off.athlete.setClip('Idle', 1.0, false);
        }
      }

      if (!taker) return;
      const attackDir: 1 | -1 = sp.awardedSide === 'home' ? 1 : -1;
      const oppGoalX = attackDir * (PITCH_LENGTH / 2);

      if (sp.kind === 'KICKOFF') {
        const partner =
          (sp.kickoffPartnerId
            ? this.entities.find((e) => e.profile.id === sp.kickoffPartnerId)
            : null) ||
          this.pickBestTeammateForPass(taker, new THREE.Vector3(-attackDir, 0, -1).normalize(), false);
        const targetPos = partner
          ? partner.position
          : new THREE.Vector3(-attackDir * 6.0, 0, -3.0);
        const kDir = new THREE.Vector3().subVectors(targetPos, sp.spot).setY(0);
        if (kDir.lengthSq() < 1e-4) kDir.set(-attackDir, 0, -1);
        const kDist = Math.max(2.5, kDir.length());
        kDir.normalize();
        const kSpd = Math.min(13.5, 6.5 + kDist * 0.75);
        this.ball.position.set(0, this.ball.radius, 0);
        this.ball.recordTouch(taker.profile.id, sp.awardedSide);
        this.ball.velocity.set(kDir.x * kSpd, 0.12, kDir.z * kSpd);
        taker.actionCooldown = 0.45;
        this.sound.playKick(0.48);
        if (
          sp.awardedSide === 'home' &&
          this.settings.controlMode === 'hybrid' &&
          partner &&
          partner.slot.role !== 'GK'
        ) {
          this.controlledPlayerId = partner.profile.id;
        }
      } else if (sp.kind === 'PENALTY') {
        // High-drama 1v1 Penalty Strike & Goalkeeper Commit Dive!
        const cornerSign = Math.random() < 0.12 ? 0 : Math.random() < 0.5 ? -1 : 1;
        const aimZ = cornerSign * (1.8 + Math.random() * 1.45);
        const goHigh = Math.random() < 0.42;
        const pDir = new THREE.Vector3(oppGoalX - sp.spot.x, 0, aimZ - sp.spot.z);
        if (pDir.lengthSq() < 1e-4) pDir.set(attackDir, 0, 0);
        pDir.normalize();
        const pSpeed = 25.5 + (taker.profile.attributes.shotPower / 100) * 5.5;
        const pVy = cornerSign === 0 ? 3.8 : goHigh ? 3.5 + Math.random() * 1.3 : 0.35 + Math.random() * 0.55;

        this.ball.position.set(sp.spot.x, this.ball.radius, sp.spot.z);
        this.ball.recordTouch(taker.profile.id, sp.awardedSide);
        this.ball.velocity.set(pDir.x * pSpeed, pVy, pDir.z * pSpeed);
        this.ball.spin.set(0, -cornerSign * 5.0, 0);
        taker.actionCooldown = 0.75;
        if (sp.awardedSide === 'home') this.homeShots++;
        else this.awayShots++;
        this.sound.playKick(1.0);
        this.sound.triggerCrowdReaction('shot');
        this.stadium.triggerCrowdEvent('SHOT', sp.awardedSide);

        // Defending Goalkeeper dives dynamically (guesses/reads corner!)
        const defGk = this.entities.find(
          (e) => e.teamSide !== sp.awardedSide && e.slot.role === 'GK'
        );
        if (defGk) {
          const readRight = Math.random() < 0.65;
          // a centre penalty beats a diving keeper; otherwise he has a chance only if he went the right way
          this.penaltyShot = { until: this.matchSecondsElapsed + 1.6, keeperReadIt: cornerSign !== 0 && readRight };
          const gkDiveZSign =
            cornerSign !== 0
              ? readRight
                ? cornerSign
                : -cornerSign
              : Math.random() < 0.5
              ? -1
              : 1;
          const gkAttackDir: 1 | -1 = defGk.teamSide === 'home' ? 1 : -1;
          const isKeeperLeft = gkDiveZSign * gkAttackDir < 0;
          const diveClip: AnimClipName = goHigh
            ? isKeeperLeft
              ? 'DiveLeft'
              : 'DiveRight'
            : isKeeperLeft
            ? 'KeeperDiveLowLeft'
            : 'KeeperDiveLowRight';
          defGk.athlete.setClip(diveClip, 1.08, true);
          defGk.gkSavedClip = diveClip;
          defGk.velocity.z = gkDiveZSign * (5.2 + (defGk.profile.attributes.diving / 100) * 2.4);
          if (goHigh) defGk.airborneVelY = 1.65;
        }
      } else if (sp.kind === 'FREE_KICK') {
        this.vanishingSprayTimer = 2.2;
        const distToGoal = Math.max(1.0, Math.hypot(oppGoalX - sp.spot.x, sp.spot.z));
        if (distToGoal < 29.5) {
          // Direct curling free-kick bender up-and-over the jumping defensive wall!
          const aimCornerZ = (sp.spot.z >= 0 ? -1 : 1) * (GOAL_WIDTH * 0.36);
          const fkDir = new THREE.Vector3(oppGoalX - sp.spot.x, 0, aimCornerZ - sp.spot.z);
          if (fkDir.lengthSq() < 1e-4) fkDir.set(attackDir, 0, 0);
          fkDir.normalize();
          const fkSpd = 21.5 + (taker.profile.attributes.shotPower / 100) * 6.0;
          const flightT = Math.max(0.15, distToGoal / fkSpd);
          const fkVy = Math.min(7.2, Math.max(3.9, (1.85 - this.ball.radius + 0.5 * 9.81 * flightT * flightT) / flightT));
          this.ball.recordTouch(taker.profile.id, sp.awardedSide);
          this.ball.velocity.set(fkDir.x * fkSpd, fkVy, fkDir.z * fkSpd);
          this.ball.spin.set(2.5, -Math.sign(aimCornerZ || 1) * 10.5, 0);
          taker.actionCooldown = 0.72;
          if (sp.awardedSide === 'home') this.homeShots++;
          else this.awayShots++;
          this.sound.playKick(0.95);
          this.sound.triggerCrowdReaction('shot');
          this.stadium.triggerCrowdEvent('SHOT', sp.awardedSide);
        } else {
          const boxTarget = this.pickBoxTarget(taker, attackDir);
          this.executePass(taker, boxTarget, 'lofted', new THREE.Vector3(attackDir, 0, 0), true, true);
        }
      } else if (sp.kind === 'OFFSIDE') {
        const target = this.pickBestTeammateForPass(taker, new THREE.Vector3(attackDir, 0, 0), true);
        this.executePass(taker, target, 'lofted', new THREE.Vector3(attackDir, 0, 0), true, true);
      } else if (sp.kind === 'CORNER') {
        const endSign: -1 | 1 = sp.spot.x >= 0 ? 1 : -1;
        const boxTarget = this.pickBoxTarget(taker, attackDir);
        this.executePass(
          taker,
          boxTarget,
          'lofted',
          new THREE.Vector3(-endSign * 0.28, 0, -Math.sign(sp.spot.z || 1)).normalize(),
          true,
          true
        );
        // Strong curling inswing/outswing corner spin!
        this.ball.spin.set(0, Math.sign(sp.spot.z || 1) * endSign * 9.2, 0);
        if (sp.awardedSide === 'home' && this.settings.controlMode === 'hybrid' && boxTarget) {
          this.controlledPlayerId = boxTarget.profile.id;
        }
      } else if (sp.kind === 'THROW_IN') {
        const touchSign = Math.sign(sp.spot.z || 1);
        const inDir = new THREE.Vector3(attackDir * 0.45, 0, -touchSign * 0.90).normalize();
        taker.athlete.setCarryPose?.(false);
        const mate =
          (sp.throwTargetId && this.entities.find((e) => e.profile.id === sp.throwTargetId)) ||
          this.pickBestTeammateForPass(taker, inDir, false);
        const targetPt = mate ? mate.position : taker.position.clone().addScaledVector(inDir, 10);
        const delta = new THREE.Vector3().subVectors(targetPt, taker.position).setY(0);
        if (delta.lengthSq() < 1e-4) delta.copy(inDir);
        const dist = Math.max(5, Math.min(17, delta.length()));
        const dir = delta.normalize();
        // the ball leaves from his hands (over the head, behind the line): the touchline is ignored for a moment
        const handsOk = taker.athlete.getHeldBallPoint?.(this.ball.position) ?? false;
        if (!handsOk) {
          this.ball.position.set(taker.position.x + dir.x * 0.38, 1.88, touchSign * (PITCH_WIDTH / 2 - 0.15));
        }
        this.ball.touchlineGrace = 0.4;
        const fromY = this.ball.position.y;
        const hSpd = 8.5 + dist * 0.25;
        const tF = dist / hSpd;
        const vyThrow = Math.max(1.8, (1.15 - fromY + 0.5 * 9.81 * tF * tF) / tF);
        this.pendingOffside = null; // FIFA Law 11: No offside directly from a Throw-In!
        this.ball.recordTouch(taker.profile.id, sp.awardedSide);
        this.ball.velocity.set(dir.x * hSpd, vyThrow, dir.z * hSpd);
        taker.actionCooldown = 0.55;
        this.sound.playKick(0.28);
        if (
          sp.awardedSide === 'home' &&
          this.settings.controlMode === 'hybrid' &&
          mate &&
          mate.slot.role !== 'GK'
        ) {
          this.controlledPlayerId = mate.profile.id;
        }
      }
    }
  }

  private handleBoundaryEvent(ev: ReturnType<BallPhysics['step']>): void {
    if (!ev) return;

    if (ev.type === 'GOAL') {
      if (ev.scoringSide === 'home') this.homeScore++;
      else this.awayScore++;

      const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';
      this.triggerOfficialsSignal(isTr ? '📢 GOL! SANTRA!' : '📢 GOAL!', ev.impactPos.x);

      this.kickoffAfterGoalSide = ev.scoringSide === 'home' ? 'away' : 'home';
      // the ball carries on into the net (it bulges where the ball hits it: ball.onNetHit)
      this.ball.netGoalSign = ev.impactPos.x < 0 ? -1 : 1;
      this.stadium.triggerCrowdEvent('GOAL', ev.scoringSide);
      this.sound.playWhistle('long');
      this.sound.triggerGoalRoar();

      const scorerEnt =
        this.entities.find((e) => e.profile.id === this.ball.lastTouchPlayerId && e.teamSide === ev.scoringSide) ||
        this.entities.find((e) => e.teamSide === ev.scoringSide && e.slot.group === 'FWD')!;

      const assisterEnt = this.entities.find(
        (e) =>
          e.profile.id === this.ball.previousTouchPlayerId &&
          e.teamSide === ev.scoringSide &&
          e.profile.id !== scorerEnt?.profile.id
      );

      if (scorerEnt) {
        this.learning.recordGoalScored(scorerEnt.profile, assisterEnt?.profile || null);
        scorerEnt.athlete.setClip('Celebrate', 1.15, true);
        if (assisterEnt) {
          assisterEnt.athlete.setClip('Celebrate', 1.1, true);
        }
        const goalCry =
          this.settings && (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr'
            ? 'GOOOL!! HARİKA GOL!!'
            : 'GOAAAL!! VAMOS!!';
        scorerEnt.athlete.showSpeechBubble(goalCry, 2.8);
        this.stadium.notifyCameraMoment('goal', scorerEnt.position);
        this.callbacks.onGoalBanner(
          scorerEnt.profile,
          ev.scoringSide === 'home' ? this.homeTeam : this.awayTeam
        );
      }

      this.celebrationTimer = 3.0;
      this.goalReplayAt = this.replay.now;
      return;
    }

    // Choreographed Set-Piece Scenes for Touch (Throw-In), Corner Kick, and Goal Kick!
    const restartSide: 'home' | 'away' = this.ball.lastTouchTeam === 'home' ? 'away' : 'home';
    const isTr = (window as unknown as { __fpoLang?: string }).__fpoLang === 'tr';

    if (ev.type === 'THROW_IN') {
      this.startThrowInScene(restartSide, ev.x, ev.z);
      return;
    }

    if (ev.type === 'CORNER_Or_GOALKICK') {
      const defendedByHome = ev.endSign === -1;
      const isCorner =
        (defendedByHome && this.ball.lastTouchTeam === 'home') ||
        (!defendedByHome && this.ball.lastTouchTeam === 'away');
      if (isCorner) {
        this.startCornerScene(restartSide, ev.endSign, ev.z);
        return;
      } else {
        this.sound.playWhistle('short');
        this.triggerOfficialsSignal(
          isTr ? '🚩 AUT! KALE VURUŞU!' : '🚩 GOAL KICK!',
          ev.endSign * 40,
          'RefPointFoul',
          'LinesmanFlagAcross'
        );
        if (Math.abs(ev.z) < 8.0) {
          this.stadium.triggerCrowdEvent('NEAR_MISS', this.ball.lastTouchTeam || 'home');
          this.sound.triggerCrowdReaction('gasp');
        }
        // Authentic Goalkeeper Start Kick (Goal Kick): place ball on 6-yard line, move players out toward midfield, GK steps back & runs up!
        const spotX = ev.endSign * (PITCH_LENGTH / 2 - 5.5);
        const spotZ = Math.sign(ev.z || 1) * 3.4;
        this.pendingOffside = null;
        this.ball.resetAt(spotX, spotZ);
        const gk = this.entities.find((e) => e.teamSide === restartSide && e.slot.role === 'GK');
        if (gk) {
          for (const ent of this.entities) {
            if (ent.slot.role === 'GK') continue;
            if (Math.abs(ent.position.x - ev.endSign * (PITCH_LENGTH / 2)) < 20) {
              ent.position.x = ev.endSign * (PITCH_LENGTH / 2 - 22 - Math.random() * 10);
              ent.athlete.root.position.copy(ent.position);
            }
          }
          // GK walks to the run-up spot in GOALKICK_SETUP (stepGoalkeeperAi) instead of being placed there.
          gk.velocity.set(0, 0, 0);
          gk.gkPhase = 'GOALKICK_SETUP';
          gk.gkPhaseTimer = 0.42;
          this.ball.recordTouch(gk.profile.id, restartSide);
          this.stadium.notifyCameraMoment('gk_action', this.ball.position);
          return;
        }
      }
    }
  }
}
