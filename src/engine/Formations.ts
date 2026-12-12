import { FormationId, MatchFormat, PositionCode, PositionGroup } from '../types/game';
import { PITCH_LENGTH, PITCH_WIDTH } from '../rendering/StadiumRenderer';

export interface FormationSlot {
  role: PositionCode;
  group: PositionGroup;
  /** -1 (own goal line) to +1 (opponent goal line) */
  normX: number;
  /** -1 (left wing) to +1 (right wing) */
  normZ: number;
}

const FORMATIONS_11: Record<string, FormationSlot[]> = {
  '4-3-3': [
    { role: 'GK', group: 'GK', normX: -0.94, normZ: 0.0 },
    { role: 'LB', group: 'DEF', normX: -0.56, normZ: -0.74 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: -0.26 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: 0.26 },
    { role: 'RB', group: 'DEF', normX: -0.56, normZ: 0.74 },
    { role: 'CDM', group: 'MID', normX: -0.30, normZ: 0.0 },
    { role: 'CM', group: 'MID', normX: -0.10, normZ: -0.36 },
    { role: 'CAM', group: 'MID', normX: 0.06, normZ: 0.34 },
    { role: 'LW', group: 'FWD', normX: 0.38, normZ: -0.76 },
    { role: 'RW', group: 'FWD', normX: 0.38, normZ: 0.76 },
    { role: 'ST', group: 'FWD', normX: 0.52, normZ: 0.0 },
  ],
  '4-4-2': [
    { role: 'GK', group: 'GK', normX: -0.94, normZ: 0.0 },
    { role: 'LB', group: 'DEF', normX: -0.58, normZ: -0.74 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: -0.25 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: 0.25 },
    { role: 'RB', group: 'DEF', normX: -0.58, normZ: 0.74 },
    { role: 'LW', group: 'MID', normX: -0.05, normZ: -0.76 },
    { role: 'CM', group: 'MID', normX: -0.16, normZ: -0.24 },
    { role: 'CM', group: 'MID', normX: -0.16, normZ: 0.24 },
    { role: 'RW', group: 'MID', normX: -0.05, normZ: 0.76 },
    { role: 'ST', group: 'FWD', normX: 0.48, normZ: -0.24 },
    { role: 'ST', group: 'FWD', normX: 0.48, normZ: 0.24 },
  ],
  '4-2-3-1': [
    { role: 'GK', group: 'GK', normX: -0.94, normZ: 0.0 },
    { role: 'LB', group: 'DEF', normX: -0.58, normZ: -0.74 },
    { role: 'CB', group: 'DEF', normX: -0.63, normZ: -0.26 },
    { role: 'CB', group: 'DEF', normX: -0.63, normZ: 0.26 },
    { role: 'RB', group: 'DEF', normX: -0.58, normZ: 0.74 },
    { role: 'CDM', group: 'MID', normX: -0.32, normZ: -0.26 },
    { role: 'CDM', group: 'MID', normX: -0.32, normZ: 0.26 },
    { role: 'LW', group: 'FWD', normX: 0.22, normZ: -0.74 },
    { role: 'CAM', group: 'MID', normX: 0.16, normZ: 0.0 },
    { role: 'RW', group: 'FWD', normX: 0.22, normZ: 0.74 },
    { role: 'ST', group: 'FWD', normX: 0.54, normZ: 0.0 },
  ],
  '3-5-2': [
    { role: 'GK', group: 'GK', normX: -0.94, normZ: 0.0 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: -0.46 },
    { role: 'CB', group: 'DEF', normX: -0.65, normZ: 0.0 },
    { role: 'CB', group: 'DEF', normX: -0.62, normZ: 0.46 },
    { role: 'LB', group: 'MID', normX: -0.10, normZ: -0.80 },
    { role: 'CDM', group: 'MID', normX: -0.32, normZ: 0.0 },
    { role: 'CM', group: 'MID', normX: -0.12, normZ: -0.32 },
    { role: 'CAM', group: 'MID', normX: 0.08, normZ: 0.30 },
    { role: 'RB', group: 'MID', normX: -0.10, normZ: 0.80 },
    { role: 'ST', group: 'FWD', normX: 0.48, normZ: -0.25 },
    { role: 'ST', group: 'FWD', normX: 0.48, normZ: 0.25 },
  ],
  '5-3-2': [
    { role: 'GK', group: 'GK', normX: -0.94, normZ: 0.0 },
    { role: 'LB', group: 'DEF', normX: -0.48, normZ: -0.80 },
    { role: 'CB', group: 'DEF', normX: -0.64, normZ: -0.42 },
    { role: 'CB', group: 'DEF', normX: -0.66, normZ: 0.0 },
    { role: 'CB', group: 'DEF', normX: -0.64, normZ: 0.42 },
    { role: 'RB', group: 'DEF', normX: -0.48, normZ: 0.80 },
    { role: 'CM', group: 'MID', normX: -0.18, normZ: -0.38 },
    { role: 'CDM', group: 'MID', normX: -0.28, normZ: 0.0 },
    { role: 'CM', group: 'MID', normX: -0.18, normZ: 0.38 },
    { role: 'ST', group: 'FWD', normX: 0.44, normZ: -0.24 },
    { role: 'ST', group: 'FWD', normX: 0.44, normZ: 0.24 },
  ],
};

const FORMATION_7V7: FormationSlot[] = [
  { role: 'GK', group: 'GK', normX: -0.93, normZ: 0.0 },
  { role: 'CB', group: 'DEF', normX: -0.56, normZ: -0.38 },
  { role: 'CB', group: 'DEF', normX: -0.56, normZ: 0.38 },
  { role: 'CM', group: 'MID', normX: -0.18, normZ: 0.0 },
  { role: 'LW', group: 'FWD', normX: 0.24, normZ: -0.68 },
  { role: 'RW', group: 'FWD', normX: 0.24, normZ: 0.68 },
  { role: 'ST', group: 'FWD', normX: 0.48, normZ: 0.0 },
];

const FORMATION_5V5: FormationSlot[] = [
  { role: 'GK', group: 'GK', normX: -0.92, normZ: 0.0 },
  { role: 'CB', group: 'DEF', normX: -0.50, normZ: 0.0 },
  { role: 'LW', group: 'MID', normX: 0.02, normZ: -0.58 },
  { role: 'RW', group: 'MID', normX: 0.02, normZ: 0.58 },
  { role: 'ST', group: 'FWD', normX: 0.45, normZ: 0.0 },
];

export function getFormationSlots(formation: FormationId, format: MatchFormat): FormationSlot[] {
  if (format === '5v5') return FORMATION_5V5;
  if (format === '7v7') return FORMATION_7V7;
  return FORMATIONS_11[formation] || FORMATIONS_11['4-3-3'];
}

export function computeDynamicWorldAnchor(
  slot: FormationSlot,
  attackDir: 1 | -1,
  ballX: number,
  ballZ: number,
  hasTeamPossession: boolean | number,
  defensiveLine: number,
  widthFactor: number
): { x: number; z: number } {
  const halfL = PITCH_LENGTH / 2;
  const halfW = PITCH_WIDTH / 2;
  const poss01 =
    typeof hasTeamPossession === 'number'
      ? Math.max(0, Math.min(1, hasTeamPossession))
      : hasTeamPossession
      ? 1.0
      : 0.0;

  if (slot.role === 'GK') {
    const gkAdvance = 1.8 + poss01 * 2.7;
    return {
      x: -attackDir * (halfL - gkAdvance),
      z: Math.max(-3.0, Math.min(3.0, ballZ * 0.14)),
    };
  }

  // Smoothly shift formation block with ball & smoothed possession blend (prevents aimless back-and-forth sprints!)
  const ballProgress = (ballX * attackDir) / halfL; // -1 (own goal) to +1 (opp goal)
  const lineBias = (defensiveLine - 0.5) * 16;
  const possessionPush = -3.0 + poss01 * 6.5;

  let localX = slot.normX * (halfL * 0.72) + ballProgress * 13.0 + lineBias + possessionPush;
  // Keep outfield players inside realistic tactical bounds (respecting offside line roughly)
  localX = Math.max(-halfL + 7, Math.min(halfL - 5, localX));

  const effectiveWidth = widthFactor * (0.78 + poss01 * 0.22) * (halfW * 0.86);
  const ballShiftZ = ballZ * (0.26 - poss01 * 0.08);
  let localZ = slot.normZ * effectiveWidth * attackDir + ballShiftZ;
  localZ = Math.max(-halfW + 2.5, Math.min(halfW - 2.5, localZ));

  return {
    x: localX * attackDir,
    z: localZ,
  };
}
