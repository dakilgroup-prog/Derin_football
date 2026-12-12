import {
  AttributeKey,
  PersonalityType,
  PlayerAppearance,
  PlayerAttributes,
  PlayerProfile,
  PositionCode,
  TacticalHabits,
  TeamConfig,
} from '../types/game';
import { NATIONS } from './nationalities';

export const ALL_ATTRIBUTE_KEYS: AttributeKey[] = [
  'acceleration',
  'sprintSpeed',
  'stamina',
  'strength',
  'agility',
  'jumping',
  'dribbling',
  'ballControl',
  'shortPassing',
  'longPassing',
  'crossing',
  'finishing',
  'shotPower',
  'tackling',
  'interceptions',
  'vision',
  'offTheBall',
  'positioning',
  'composure',
  'reactions',
  'coachability',
  'reflexes',
  'diving',
  'handling',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampStat(v: number): number {
  return Math.max(25, Math.min(98, Math.round(v)));
}

export function computeOverallForPosition(attrs: PlayerAttributes, pos: PositionCode): number {
  const weights: Partial<Record<AttributeKey, number>> =
    pos === 'GK'
      ? { reflexes: 0.34, diving: 0.30, handling: 0.22, positioning: 0.08, reactions: 0.06 }
      : pos === 'CB'
      ? { tackling: 0.24, interceptions: 0.20, strength: 0.16, positioning: 0.16, jumping: 0.10, shortPassing: 0.07, sprintSpeed: 0.07 }
      : pos === 'LB' || pos === 'RB'
      ? { sprintSpeed: 0.18, acceleration: 0.15, tackling: 0.18, crossing: 0.15, stamina: 0.14, interceptions: 0.10, dribbling: 0.10 }
      : pos === 'CDM'
      ? { interceptions: 0.22, tackling: 0.20, shortPassing: 0.16, positioning: 0.15, stamina: 0.12, strength: 0.08, vision: 0.07 }
      : pos === 'CM'
      ? { shortPassing: 0.22, vision: 0.18, ballControl: 0.15, stamina: 0.14, longPassing: 0.13, dribbling: 0.10, interceptions: 0.08 }
      : pos === 'CAM'
      ? { vision: 0.22, dribbling: 0.20, ballControl: 0.18, shortPassing: 0.18, finishing: 0.10, agility: 0.12 }
      : pos === 'LW' || pos === 'RW'
      ? { sprintSpeed: 0.18, acceleration: 0.18, dribbling: 0.22, crossing: 0.14, finishing: 0.14, agility: 0.14 }
      : { finishing: 0.28, shotPower: 0.16, offTheBall: 0.18, ballControl: 0.12, sprintSpeed: 0.12, composure: 0.14 };

  let sum = 0;
  let wTotal = 0;
  for (const [k, w] of Object.entries(weights) as [AttributeKey, number][]) {
    sum += attrs[k] * w;
    wTotal += w;
  }
  return Math.round(sum / (wTotal || 1));
}

const POSITION_DISTRIBUTION: { pos: PositionCode; secondaries: PositionCode[]; weight: number }[] = [
  { pos: 'GK', secondaries: [], weight: 52 },
  { pos: 'CB', secondaries: ['CDM', 'RB'], weight: 92 },
  { pos: 'LB', secondaries: ['LW', 'CB'], weight: 46 },
  { pos: 'RB', secondaries: ['RW', 'CB'], weight: 46 },
  { pos: 'CDM', secondaries: ['CM', 'CB'], weight: 54 },
  { pos: 'CM', secondaries: ['CDM', 'CAM'], weight: 74 },
  { pos: 'CAM', secondaries: ['CM', 'LW', 'RW'], weight: 44 },
  { pos: 'LW', secondaries: ['RW', 'CAM', 'ST'], weight: 38 },
  { pos: 'RW', secondaries: ['LW', 'CAM', 'ST'], weight: 38 },
  { pos: 'ST', secondaries: ['LW', 'RW', 'CAM'], weight: 56 },
];

const BOOT_COLORS = ['#f97316', '#38bdf8', '#facc15', '#ec4899', '#22c55e', '#f8fafc', '#ef4444'];
const HAIR_STYLES: PlayerAppearance['hairStyle'][] = ['short', 'fade', 'curly', 'afro', 'long', 'buzz', 'bald'];
const PERSONALITIES: PersonalityType[] = ['Leader', 'Playmaker', 'Workhorse', 'Speedster', 'Maverick', 'Anchor'];
const EYE_TEXTURES = ['eye_brown.png', 'eye_hazel.png', 'eye_green.png', 'eye_blue.png', 'eye_grey.png'];

function pickPhotorealFaceProfile(
  skinHex: string,
  nationCode: string,
  age: number,
  rand: () => number
): {
  skinTextureId: string;
  eyeTextureId: string;
  faceMorphs: { african: number; asian: number; mature: number };
} {
  const isAsian = nationCode === 'JPN' || nationCode === 'KOR';
  const isDeepSkin = skinHex === '#8d5534' || skinHex === '#6f3f23' || skinHex === '#522c18';
  const isMedSkin = skinHex === '#d9a17c' || skinHex === '#c68b63' || skinHex === '#b57850';

  let skinTextureId = 'skin_light_1.jpg';
  if (isDeepSkin) {
    skinTextureId = age >= 28 || rand() < 0.45 ? 'skin_dark_2.jpg' : 'skin_dark_1.jpg';
  } else if (isAsian) {
    skinTextureId = 'skin_asian_1.jpg';
  } else if (isMedSkin) {
    skinTextureId = rand() < 0.55 ? 'skin_light_2.jpg' : 'skin_olive_mature.jpg';
  } else {
    const r = rand();
    skinTextureId = age >= 29 || r < 0.25 ? 'skin_olive_mature.jpg' : r < 0.62 ? 'skin_light_1.jpg' : 'skin_light_2.jpg';
  }

  let eyeTextureId = 'eye_brown.png';
  if (isDeepSkin || isAsian) {
    eyeTextureId = rand() < 0.82 ? 'eye_brown.png' : 'eye_hazel.png';
  } else {
    eyeTextureId = EYE_TEXTURES[Math.floor(rand() * EYE_TEXTURES.length)];
  }

  const matureBase = Math.max(0, (age - 20) / 16) * 0.75 + rand() * 0.3;
  return {
    skinTextureId,
    eyeTextureId,
    faceMorphs: {
      african: isDeepSkin ? Number((0.65 + rand() * 0.35).toFixed(2)) : Number((rand() * 0.18).toFixed(2)),
      asian: isAsian ? Number((0.72 + rand() * 0.28).toFixed(2)) : Number((rand() * 0.14).toFixed(2)),
      mature: Number(Math.min(1, matureBase).toFixed(2)),
    },
  };
}

export function generatePlayerPool(totalCount = 540, seed = 20261211): PlayerProfile[] {
  const rand = mulberry32(seed);
  const players: PlayerProfile[] = [];
  const usedNames = new Set<string>();

  // Expand weighted position list so exact counts match totalCount cleanly
  const posBucket: { pos: PositionCode; secondaries: PositionCode[] }[] = [];
  for (const spec of POSITION_DISTRIBUTION) {
    for (let i = 0; i < spec.weight; i++) {
      posBucket.push({ pos: spec.pos, secondaries: spec.secondaries });
    }
  }

  for (let idx = 0; idx < totalCount; idx++) {
    const nation = NATIONS[Math.floor(rand() * NATIONS.length)];
    const posSpec = posBucket[idx % posBucket.length];
    const pos = posSpec.pos;

    let firstName = nation.firstNames[Math.floor(rand() * nation.firstNames.length)].trim();
    let lastName = nation.lastNames[Math.floor(rand() * nation.lastNames.length)].trim();
    let fullName = `${firstName} ${lastName}`;
    let retry = 0;
    while (usedNames.has(fullName) && retry < 12) {
      firstName = nation.firstNames[Math.floor(rand() * nation.firstNames.length)].trim();
      lastName = nation.lastNames[Math.floor(rand() * nation.lastNames.length)].trim();
      fullName = `${firstName} ${lastName}`;
      retry++;
    }
    if (usedNames.has(fullName)) {
      fullName = `${firstName} ${lastName} Jr.`;
    }
    usedNames.add(fullName);

    // Age distribution: 17 to 35 (plenty of high-growth youngsters + prime elites + wise veterans)
    const ageRoll = rand();
    const age =
      ageRoll < 0.30
        ? 17 + Math.floor(rand() * 5) // 17-21 wonderkids & prospects
        : ageRoll < 0.78
        ? 22 + Math.floor(rand() * 7) // 22-28 prime years
        : 29 + Math.floor(rand() * 7); // 29-35 veterans

    // Tier quality distribution (world-class stars, solid pros, raw developing talents)
    const tierRoll = rand();
    let baseSkill =
      tierRoll < 0.08
        ? 79 + rand() * 11 // Elite stars (79-90)
        : tierRoll < 0.36
        ? 70 + rand() * 10 // Strong starters (70-80)
        : tierRoll < 0.75
        ? 61 + rand() * 10 // Developing squad players (61-71)
        : 52 + rand() * 10; // Raw prospects (52-62)

    if (age <= 20) baseSkill -= 5;

    const flair = nation.flairBonus ?? 0;
    const phys = nation.physicalBonus ?? 0;
    const tact = nation.tacticalBonus ?? 0;

    const jitter = (spread = 12) => (rand() - 0.5) * spread;

    const isGK = pos === 'GK';
    const isDef = pos === 'CB' || pos === 'LB' || pos === 'RB';
    const isFullback = pos === 'LB' || pos === 'RB';
    const isWinger = pos === 'LW' || pos === 'RW';
    const isMid = pos === 'CDM' || pos === 'CM' || pos === 'CAM';
    const isSt = pos === 'ST';

    const attrs: PlayerAttributes = {
      acceleration: clampStat(baseSkill + phys + (isWinger || isFullback ? 9 : isGK ? -14 : 0) + jitter()),
      sprintSpeed: clampStat(baseSkill + phys + (isWinger || isFullback || isSt ? 8 : isGK ? -14 : 1) + jitter()),
      stamina: clampStat(baseSkill + phys + (isMid || isFullback ? 7 : isGK ? -12 : 2) + jitter()),
      strength: clampStat(baseSkill + phys + (pos === 'CB' || isSt ? 8 : isWinger ? -6 : 0) + jitter()),
      agility: clampStat(baseSkill + flair + (isWinger || pos === 'CAM' ? 8 : pos === 'CB' ? -6 : 1) + jitter()),
      jumping: clampStat(baseSkill + phys + (pos === 'CB' || isSt || isGK ? 7 : -2) + jitter()),

      dribbling: clampStat((isGK ? 34 : baseSkill) + flair + (isWinger || pos === 'CAM' ? 9 : pos === 'CB' ? -12 : 0) + jitter()),
      ballControl: clampStat((isGK ? 42 : baseSkill) + flair + (isMid || isWinger ? 7 : pos === 'CB' ? -6 : 2) + jitter()),
      shortPassing: clampStat((isGK ? 48 : baseSkill) + tact + (isMid ? 8 : 2) + jitter()),
      longPassing: clampStat((isGK ? 54 : baseSkill) + tact + (isMid ? 7 : isSt ? -8 : 0) + jitter()),
      crossing: clampStat((isGK ? 28 : baseSkill) + flair + (isWinger || isFullback ? 10 : pos === 'CB' ? -14 : -2) + jitter()),
      finishing: clampStat((isGK ? 25 : baseSkill) + (isSt ? 11 : isWinger || pos === 'CAM' ? 5 : isDef ? -18 : -4) + jitter()),
      shotPower: clampStat((isGK ? 45 : baseSkill) + phys + (isSt ? 8 : isMid ? 3 : -4) + jitter()),
      tackling: clampStat((isGK ? 28 : baseSkill) + (isDef || pos === 'CDM' ? 11 : isSt || isWinger ? -22 : -2) + jitter()),
      interceptions: clampStat((isGK ? 32 : baseSkill) + tact + (isDef || pos === 'CDM' ? 10 : isSt ? -20 : 0) + jitter()),

      vision: clampStat(baseSkill + tact + (pos === 'CAM' || pos === 'CM' ? 9 : pos === 'CB' ? -8 : 0) + jitter()),
      offTheBall: clampStat((isGK ? 30 : baseSkill) + (isSt || isWinger || pos === 'CAM' ? 9 : pos === 'CB' ? -10 : 2) + jitter()),
      positioning: clampStat(baseSkill + tact + (age > 28 ? 5 : 0) + jitter(10)),
      composure: clampStat(baseSkill + (age > 27 ? 6 : -2) + jitter(10)),
      reactions: clampStat(baseSkill + 2 + jitter(10)),
      coachability: clampStat(58 + rand() * 38),

      reflexes: clampStat(isGK ? baseSkill + 9 + jitter(8) : 25 + rand() * 14),
      diving: clampStat(isGK ? baseSkill + 8 + jitter(8) : 25 + rand() * 14),
      handling: clampStat(isGK ? baseSkill + 7 + jitter(8) : 25 + rand() * 14),
    };

    const overall = computeOverallForPosition(attrs, pos);
    const maxGrowthRoom = age <= 20 ? 14 + Math.floor(rand() * 13) : age <= 24 ? 6 + Math.floor(rand() * 9) : age <= 28 ? Math.floor(rand() * 4) : 0;
    const potential = Math.min(97, Math.max(overall, overall + maxGrowthRoom));
    const learningRate = Number(
      (0.65 + ((potential - overall) / 22) * 0.65 + (attrs.coachability / 100) * 0.45).toFixed(2)
    );

    const personality = PERSONALITIES[Math.floor(rand() * PERSONALITIES.length)];

    const habits: TacticalHabits = {
      passVsDribble: Number(((isMid ? 0.35 : isWinger ? -0.35 : 0.1) + (rand() - 0.5) * 0.5).toFixed(2)),
      shootTendency: Number(((isSt ? 0.45 : isDef ? -0.5 : 0.0) + (rand() - 0.5) * 0.5).toFixed(2)),
      attackingRuns: Number(((isSt || isWinger ? 0.45 : pos === 'CB' ? -0.6 : 0.1) + (rand() - 0.5) * 0.4).toFixed(2)),
      pressIntensity: Number(((personality === 'Workhorse' ? 0.45 : 0.05) + (rand() - 0.5) * 0.5).toFixed(2)),
      insideVsWide: Number(((isFullback ? -0.45 : pos === 'CAM' ? 0.45 : 0) + (rand() - 0.5) * 0.5).toFixed(2)),
      riskTolerance: Number(((personality === 'Maverick' || personality === 'Playmaker' ? 0.35 : -0.1) + (rand() - 0.5) * 0.5).toFixed(2)),
      earlyCrossBias: Number(((isFullback || isWinger ? 0.25 : -0.1) + (rand() - 0.5) * 0.5).toFixed(2)),
    };

    // Realistic stature by role
    const baseHeight =
      pos === 'GK' || pos === 'CB'
        ? 184 + Math.floor(rand() * 15)
        : isSt
        ? 177 + Math.floor(rand() * 17)
        : isWinger || pos === 'CAM'
        ? 168 + Math.floor(rand() * 15)
        : 173 + Math.floor(rand() * 15);

    const buildMorph = Number((0.90 + (attrs.strength / 100) * 0.22).toFixed(2));
    const weightKg = Math.round((baseHeight - 105) * buildMorph);

    const preferredNumber =
      pos === 'GK'
        ? rand() < 0.7 ? 1 : 13
        : pos === 'RB'
        ? 2
        : pos === 'LB'
        ? 3
        : pos === 'CB'
        ? rand() < 0.5 ? 4 : 5
        : pos === 'CDM'
        ? 6
        : pos === 'RW'
        ? 7
        : pos === 'CM'
        ? 8
        : pos === 'ST'
        ? 9
        : pos === 'CAM'
        ? 10
        : 11;
    const shirtNumber = rand() < 0.45 ? preferredNumber : 12 + Math.floor(rand() * 87);

    const xpMap = {} as Record<AttributeKey, number>;
    for (const k of ALL_ATTRIBUTE_KEYS) {
      xpMap[k] = Math.floor(rand() * 35);
    }

    const footRoll = rand();
    const preferredFoot =
      pos === 'LB' || pos === 'RW'
        ? footRoll < 0.62 ? 'Left' : footRoll < 0.92 ? 'Right' : 'Both'
        : footRoll < 0.74
        ? 'Right'
        : footRoll < 0.93
        ? 'Left'
        : 'Both';

    const secCount = posSpec.secondaries.length > 0 ? (rand() < 0.65 ? 1 : 2) : 0;

    const chosenSkinHex = nation.skinWeights[Math.floor(rand() * nation.skinWeights.length)];
    const faceProfile = pickPhotorealFaceProfile(chosenSkinHex, nation.code, age, rand);

    players.push({
      id: `p_${String(idx + 1).padStart(4, '0')}`,
      firstName,
      lastName,
      fullName,
      nationality: nation.name,
      nationalityCode: nation.code,
      flag: nation.flag,
      age,
      preferredFoot,
      primaryPosition: pos,
      secondaryPositions: posSpec.secondaries.slice(0, secCount),
      personality,
      attributes: attrs,
      attributeXp: xpMap,
      overall,
      potential,
      learningRate,
      habits,
      learnedTraits: [],
      appearance: {
        heightCm: baseHeight,
        weightKg,
        buildMorph,
        skinToneHex: chosenSkinHex,
        skinTextureId: faceProfile.skinTextureId,
        eyeTextureId: faceProfile.eyeTextureId,
        faceMorphs: faceProfile.faceMorphs,
        hairStyle: HAIR_STYLES[Math.floor(rand() * HAIR_STYLES.length)],
        hairColorHex: nation.hairColors[Math.floor(rand() * nation.hairColors.length)],
        shirtNumber,
        bootColorHex: BOOT_COLORS[Math.floor(rand() * BOOT_COLORS.length)],
      },
      voice: {
        lang: nation.lang,
        accentLabel: nation.accentLabel,
        neuralVoice: nation.neuralVoice,
        pitch: Number((0.86 + rand() * 0.28).toFixed(2)),
        rate: Number((0.96 + rand() * 0.14).toFixed(2)),
      },
      stats: {
        matches: 0,
        goals: 0,
        assists: 0,
        passesCompleted: 0,
        passesAttempted: 0,
        tacklesWon: 0,
        shotsOnTarget: 0,
        coachedActionsExecuted: 0,
      },
    });
  }

  return players.sort((a, b) => b.overall - a.overall);
}

const FORMATION_SLOTS_433: PositionCode[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST'];
const FORMATION_SLOTS_442: PositionCode[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'LW', 'CM', 'CM', 'RW', 'ST', 'ST'];
const FORMATION_SLOTS_4231: PositionCode[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'CDM', 'LW', 'CAM', 'RW', 'ST'];

export function createStarterTeams(pool: PlayerProfile[]): TeamConfig[] {
  const claimed = new Set<string>();

  const draftSquad = (slots: PositionCode[], minOvr: number, maxOvr: number): { starters: string[]; subs: string[] } => {
    const starters: string[] = [];
    for (const pos of slots) {
      let pick = pool.find(
        (p) => !claimed.has(p.id) && p.primaryPosition === pos && p.overall >= minOvr && p.overall <= maxOvr
      );
      if (!pick) {
        pick = pool.find((p) => !claimed.has(p.id) && p.primaryPosition === pos);
      }
      if (pick) {
        claimed.add(pick.id);
        starters.push(pick.id);
      }
    }
    const subRoles: PositionCode[] = ['GK', 'CB', 'RB', 'CM', 'CAM', 'LW', 'ST'];
    const subs: string[] = [];
    for (const r of subRoles) {
      const pick = pool.find((p) => !claimed.has(p.id) && p.primaryPosition === r && p.overall <= maxOvr);
      if (pick) {
        claimed.add(pick.id);
        subs.push(pick.id);
      }
    }
    // Ensure distinct 1..11 shirt numbers on starters for clean voice callouts!
    const classicNums = [1, 3, 4, 5, 2, 6, 8, 10, 11, 7, 9];
    starters.forEach((pid, i) => {
      const pl = pool.find((x) => x.id === pid);
      if (pl && classicNums[i]) {
        pl.appearance.shirtNumber = classicNums[i];
      }
    });
    return { starters, subs };
  };

  const presets: Omit<TeamConfig, 'starterIds' | 'subIds' | 'captainId'>[] = [
    {
      id: 'team_nova_academy',
      name: 'Nova Rising FC',
      shortName: 'NOV',
      primaryColor: '#1d4ed8',
      secondaryColor: '#38bdf8',
      shortsColor: '#f8fafc',
      gkColor: '#eab308',
      crestStyle: 'shield',
      formation: '4-3-3',
      tactics: { defensiveLine: 0.62, pressIntensity: 0.68, tempo: 0.70, width: 0.78 },
    },
    {
      id: 'team_atletico_sol',
      name: 'Atlético Sol',
      shortName: 'SOL',
      primaryColor: '#dc2626',
      secondaryColor: '#fef08a',
      shortsColor: '#111827',
      gkColor: '#10b981',
      crestStyle: 'crown',
      formation: '4-2-3-1',
      tactics: { defensiveLine: 0.58, pressIntensity: 0.75, tempo: 0.74, width: 0.72 },
    },
    {
      id: 'team_emerald_rovers',
      name: 'Emerald Rovers',
      shortName: 'EMR',
      primaryColor: '#15803d',
      secondaryColor: '#ffffff',
      shortsColor: '#ffffff',
      gkColor: '#f97316',
      crestStyle: 'circle',
      formation: '4-4-2',
      tactics: { defensiveLine: 0.48, pressIntensity: 0.55, tempo: 0.64, width: 0.80 },
    },
    {
      id: 'team_olympia_titans',
      name: 'Olympia Titans',
      shortName: 'OLY',
      primaryColor: '#7e22ce',
      secondaryColor: '#facc15',
      shortsColor: '#1e1b4b',
      gkColor: '#06b6d4',
      crestStyle: 'diamond',
      formation: '4-3-3',
      tactics: { defensiveLine: 0.72, pressIntensity: 0.82, tempo: 0.80, width: 0.82 },
    },
    {
      id: 'team_bosphorus_united',
      name: 'Bosphorus United',
      shortName: 'BOS',
      primaryColor: '#b91c1c',
      secondaryColor: '#f59e0b',
      shortsColor: '#991b1b',
      gkColor: '#22c55e',
      crestStyle: 'shield',
      formation: '4-2-3-1',
      tactics: { defensiveLine: 0.60, pressIntensity: 0.72, tempo: 0.76, width: 0.75 },
    },
    {
      id: 'team_nordic_wolves',
      name: 'Nordic Wolves',
      shortName: 'NRD',
      primaryColor: '#0f172a',
      secondaryColor: '#38bdf8',
      shortsColor: '#0f172a',
      gkColor: '#f43f5e',
      crestStyle: 'diamond',
      formation: '4-4-2',
      tactics: { defensiveLine: 0.52, pressIntensity: 0.66, tempo: 0.68, width: 0.68 },
    },
  ];

  return presets.map((p, idx) => {
    const slots =
      p.formation === '4-4-2'
        ? FORMATION_SLOTS_442
        : p.formation === '4-2-3-1'
        ? FORMATION_SLOTS_4231
        : FORMATION_SLOTS_433;
    // Team 0 ("Nova Rising FC") starts as an exciting young developing squad (66-78 OVR) with huge potential!
    const minOvr = idx === 0 ? 66 : idx === 3 ? 78 : 70;
    const maxOvr = idx === 0 ? 79 : idx === 3 ? 92 : 84;
    const { starters, subs } = draftSquad(slots, minOvr, maxOvr);
    return {
      ...p,
      starterIds: starters,
      subIds: subs,
      captainId: starters[2] || starters[0],
    };
  });
}
