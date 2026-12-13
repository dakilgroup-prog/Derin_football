export type PositionCode =
  | 'GK'
  | 'CB'
  | 'LB'
  | 'RB'
  | 'CDM'
  | 'CM'
  | 'CAM'
  | 'LW'
  | 'RW'
  | 'ST';

export type PositionGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

export type PlayerRoleCategory = 'GK' | 'DEF' | 'MID' | 'WING' | 'FWD';

export type FacialHairStyle = 'none' | 'stubble' | 'goatee' | 'full_beard' | 'chin_strap';

export type KitPatternType =
  | 'solid_pro'
  | 'vertical_stripes'
  | 'halves'
  | 'hoops'
  | 'sash'
  | 'center_band'
  | 'chevron'
  | 'checkered'
  | 'pinstripes'
  | 'gradient'
  | 'cross'
  | 'raglan_sleeves';

export interface UniformConfig {
  id: string;
  numberIndex: number;
  name: string;
  styleLabel: string;
  pattern: KitPatternType;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  shortsColor: string;
  socksColor: string;
  gkColor: string;
}

export type PersonalityType =
  | 'Leader'
  | 'Playmaker'
  | 'Workhorse'
  | 'Speedster'
  | 'Maverick'
  | 'Anchor';

export interface PlayerAttributes {
  // Physical (6)
  acceleration: number;
  sprintSpeed: number;
  stamina: number;
  strength: number;
  agility: number;
  jumping: number;
  // Technical (9)
  dribbling: number;
  ballControl: number;
  shortPassing: number;
  longPassing: number;
  crossing: number;
  finishing: number;
  shotPower: number;
  tackling: number;
  interceptions: number;
  // Mental & Tactical (6)
  vision: number;
  offTheBall: number;
  positioning: number;
  composure: number;
  reactions: number;
  coachability: number;
  // Goalkeeping (3)
  reflexes: number;
  diving: number;
  handling: number;
}

export type AttributeKey = keyof PlayerAttributes;

export interface TacticalHabits {
  /** -1 (dribble heavy) to +1 (quick pass) */
  passVsDribble: number;
  /** -1 (conservative shots) to +1 (shoots on sight) */
  shootTendency: number;
  /** -1 (stay back) to +1 (aggressive overlap / run in behind) */
  attackingRuns: number;
  /** -1 (hold shape / contain) to +1 (aggressive high press) */
  pressIntensity: number;
  /** -1 (hug touchline) to +1 (cut inside centrally) */
  insideVsWide: number;
  /** -1 (safe short balls) to +1 (risky through-balls & switches) */
  riskTolerance: number;
  /** -1 (patient build-up) to +1 (early crosses into box) */
  earlyCrossBias: number;
}

export interface PlayerAppearance {
  heightCm: number;
  weightKg: number;
  /** 0.85 (lean) to 1.18 (stocky/muscular) */
  buildMorph: number;
  skinToneHex: string;
  skinTextureId?: string;
  eyeTextureId?: string;
  faceMorphs?: {
    african: number;
    asian: number;
    mature: number;
  };
  hairStyle: 'short' | 'fade' | 'curly' | 'afro' | 'long' | 'buzz' | 'bald' | 'bun' | 'ponytail';
  hairColorHex: string;
  facialHair?: FacialHairStyle;
  faceAccessory?: 'none' | 'mask';
  shirtNumber: number;
  bootColorHex: string;
}

export interface VoiceProfile {
  lang: string;
  accentLabel: string;
  neuralVoice: string;
  pitch: number;
  rate: number;
}

export interface CareerStats {
  matches: number;
  goals: number;
  assists: number;
  passesCompleted: number;
  passesAttempted: number;
  tacklesWon: number;
  shotsOnTarget: number;
  coachedActionsExecuted: number;
}

export interface PlayerProfile {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  nationality: string;
   nationalityCode: string;
  flag: string;
  age: number;
  preferredFoot: 'Right' | 'Left' | 'Both';
  primaryPosition: PositionCode;
  secondaryPositions: PositionCode[];
  personality: PersonalityType;
  attributes: PlayerAttributes;
  /** Fractional 0..100 XP toward next +1 stat point per attribute */
  attributeXp: Record<AttributeKey, number>;
  overall: number;
  potential: number;
  /** Multiplier 0.6..1.8 based on age, coachability & potential gap */
  learningRate: number;
  habits: TacticalHabits;
  learnedTraits: string[];
  appearance: PlayerAppearance;
  voice: VoiceProfile;
  stats: CareerStats;
  priceMillions?: number;
  roleCategory?: PlayerRoleCategory;
  wikiSlug?: string;
  isWorldStar?: boolean;
}

export type FormationId =
  | '4-3-3'
  | '4-4-2'
  | '4-2-3-1'
  | '3-5-2'
  | '5-3-2'
  | '7v7-Balanced'
  | '5v5-Diamond';

export type MatchFormat = '11v11' | '7v7' | '5v5';

export interface TeamTactics {
  defensiveLine: number; // 0.2 (deep) to 0.85 (high line)
  pressIntensity: number; // 0.1 to 1.0
  tempo: number; // 0.2 (slow possession) to 1.0 (fast direct)
  width: number; // 0.4 (narrow) to 1.0 (wide)
}

export interface TeamConfig {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  shortsColor: string;
  gkColor: string;
  uniformId?: string;
  crestStyle: 'shield' | 'circle' | 'diamond' | 'crown';
  formation: FormationId;
  starterIds: string[];
  subIds: string[];
  captainId: string;
  tactics: TeamTactics;
  isCustom?: boolean;
  customName?: boolean;
}

export type TacticalIntentType =
  | 'MAKE_RUN_BEHIND'
  | 'OVERLAP_WING'
  | 'PASS_TO_ME'
  | 'THROUGH_BALL'
  | 'SHOOT_NOW'
  | 'CROSS_NOW'
  | 'SWITCH_PLAY'
  | 'STAY_WIDE'
  | 'CUT_INSIDE'
  | 'DROP_DEEP'
  | 'PUSH_UP'
  | 'PRESS_HIGH'
  | 'HOLD_SHAPE'
  | 'MAN_MARK'
  | 'CALM_POSSESSION'
  | 'FAST_TEMPO'
  | 'CONSERVE_STAMINA'
  | 'ENCOURAGE';

export interface TacticalCommand {
  id: string;
  timestamp: number;
  rawText: string;
  targetScope: 'player' | 'line' | 'nearest' | 'ballCarrier' | 'team';
  targetPlayerId?: string;
  targetLine?: PositionGroup;
  markOpponentNumber?: number;
  intent: TacticalIntentType;
  durationSec: number;
  urgency: number;
  customReply?: string;
}

export type ControlMode = 'hybrid' | 'coach_only';
export type CameraMode = 'broadcast' | 'follow' | 'closeup' | 'tactical' | 'sideline';
export type LightingPreset = 'floodlight_night' | 'golden_dusk' | 'sunny_day';

export interface MatchSettings {
  homeTeamId: string;
  awayTeamId: string;
  format: MatchFormat;
  halfDurationMinutes: number; // Real-time minutes per match (e.g., 3, 5, 8)
  controlMode: ControlMode;
  cameraMode: CameraMode;
  lighting: LightingPreset;
  difficulty: 'semi_pro' | 'professional' | 'world_class';
  offsideEnabled?: boolean;
}

export type VoiceLanguage = 'en' | 'tr';

export interface VoiceSettings {
  enabled: boolean;
  language: VoiceLanguage;
  continuousListening: boolean;
  /** neural accented player voices from /api/tts (server: Azure Speech), browser voices as fallback */
  useLocalNeuralTts: boolean;
  /** settings migrations applied to a saved game (1: neural voices switched on) */
  voiceSettingsRev?: number;
  useOllamaBrain: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  aiApiKey?: string;
  ttsVolume: number;
  stadiumAudioVolume: number;
}

export interface SkillGainRecord {
  playerId: string;
  playerName: string;
  attributeGains: Partial<Record<AttributeKey, number>>;
  levelUps: AttributeKey[];
  habitShifts: Partial<TacticalHabits>;
  newTraits: string[];
  matchRating: number;
  goals: number;
  assists: number;
  passesCompleted: number;
  coachedActions: number;
}

export interface PostMatchReport {
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number;
  awayScore: number;
  homePossessionPct: number;
  homeShots: number;
  awayShots: number;
  mvpName: string;
  playerGains: SkillGainRecord[];
}
