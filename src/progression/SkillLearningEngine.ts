import {
  AttributeKey,
  PlayerProfile,
  SkillGainRecord,
  TacticalHabits,
  TacticalIntentType,
} from '../types/game';
import { computeOverallForPosition } from '../data/playerGenerator';

export type XpToastCallback = (message: string, isLevelUp: boolean) => void;

export class SkillLearningEngine {
  private sessionRecords = new Map<string, SkillGainRecord>();
  private dribbleThrottle = new Map<string, number>();
  private onToast?: XpToastCallback;

  constructor(onToast?: XpToastCallback) {
    this.onToast = onToast;
  }

  public setToastCallback(cb: XpToastCallback): void {
    this.onToast = cb;
  }

  public beginMatchSession(activePlayers: PlayerProfile[]): void {
    this.sessionRecords.clear();
    this.dribbleThrottle.clear();
    for (const p of activePlayers) {
      this.sessionRecords.set(p.id, {
        playerId: p.id,
        playerName: `${p.flag} ${p.fullName}`,
        attributeGains: {},
        levelUps: [],
        habitShifts: {},
        newTraits: [],
        matchRating: 6.4,
        goals: 0,
        assists: 0,
        passesCompleted: 0,
        coachedActions: 0,
      });
    }
  }

  private awardXp(
    player: PlayerProfile,
    stat: AttributeKey,
    rawPoints: number,
    announceToastLabel?: string
  ): void {
    const rec = this.sessionRecords.get(player.id);
    if (!rec) return;

    // Growth scales with learningRate & remaining potential headroom (veterans still grow slowly up to 98)
    const headroomFactor = player.overall < player.potential ? 1.25 : 0.45;
    const coachFactor = 0.8 + (player.attributes.coachability / 100) * 0.5;
    const xpGain = rawPoints * player.learningRate * headroomFactor * coachFactor;

    player.attributeXp[stat] = (player.attributeXp[stat] || 0) + xpGain;
    rec.attributeGains[stat] = Number(((rec.attributeGains[stat] || 0) + xpGain).toFixed(1));

    if (player.attributeXp[stat] >= 100 && player.attributes[stat] < 98) {
      player.attributeXp[stat] -= 100;
      player.attributes[stat] += 1;
      player.overall = computeOverallForPosition(player.attributes, player.primaryPosition);
      if (!rec.levelUps.includes(stat)) {
        rec.levelUps.push(stat);
      }
      this.onToast?.(
        `⬆ LEVEL UP! ${player.lastName}: ${this.prettyStat(stat)} → ${player.attributes[stat]}`,
        true
      );
    } else if (announceToastLabel) {
      this.onToast?.(`+XP ${player.lastName}: ${announceToastLabel}`, false);
    }
  }

  private shiftHabit(
    player: PlayerProfile,
    key: keyof TacticalHabits,
    delta: number,
    traitIfPositive?: string,
    traitIfNegative?: string
  ): void {
    const rec = this.sessionRecords.get(player.id);
    const scaled = delta * (0.7 + (player.attributes.coachability / 100) * 0.6);
    const next = Math.max(-1, Math.min(1, Number((player.habits[key] + scaled).toFixed(3))));
    const actualDelta = Number((next - player.habits[key]).toFixed(3));
    player.habits[key] = next;

    if (rec && Math.abs(actualDelta) > 0.001) {
      rec.habitShifts[key] = Number(((rec.habitShifts[key] || 0) + actualDelta).toFixed(2));
    }

    if (traitIfPositive && next >= 0.62 && !player.learnedTraits.includes(traitIfPositive)) {
      player.learnedTraits.push(traitIfPositive);
      rec?.newTraits.push(traitIfPositive);
      this.onToast?.(`🧠 Trait Learned! ${player.lastName}: "${traitIfPositive}"`, true);
    }
    if (traitIfNegative && next <= -0.62 && !player.learnedTraits.includes(traitIfNegative)) {
      player.learnedTraits.push(traitIfNegative);
      rec?.newTraits.push(traitIfNegative);
      this.onToast?.(`🧠 Trait Learned! ${player.lastName}: "${traitIfNegative}"`, true);
    }
  }

  public recordDribbleTouch(player: PlayerProfile): void {
    const now = performance.now();
    const last = this.dribbleThrottle.get(player.id) || 0;
    if (now - last < 1800) return;
    this.dribbleThrottle.set(player.id, now);

    this.awardXp(player, 'dribbling', 4.5);
    this.awardXp(player, 'ballControl', 4.0);
    this.awardXp(player, 'agility', 2.5);
  }

  public recordPassAttempt(player: PlayerProfile, isLong: boolean, wasCoached: boolean): void {
    const rec = this.sessionRecords.get(player.id);
    player.stats.passesAttempted++;
    player.stats.passesCompleted++;
    if (rec) {
      rec.passesCompleted++;
      rec.matchRating = Math.min(10, rec.matchRating + 0.06);
    }
    const mult = wasCoached ? 1.75 : 1.0;
    this.awardXp(
      player,
      isLong ? 'longPassing' : 'shortPassing',
      6.5 * mult,
      wasCoached ? 'Coached Passing & Vision' : undefined
    );
    this.awardXp(player, 'vision', 4.5 * mult);
    this.awardXp(player, 'composure', 3.0 * mult);
  }

  public recordShotAttempt(player: PlayerProfile, wasCoached: boolean): void {
    const rec = this.sessionRecords.get(player.id);
    player.stats.shotsOnTarget++;
    if (rec) rec.matchRating = Math.min(10, rec.matchRating + 0.14);

    const mult = wasCoached ? 1.8 : 1.0;
    this.awardXp(
      player,
      'finishing',
      8.5 * mult,
      wasCoached ? 'Coached Finishing & Shot Power' : 'Finishing XP'
    );
    this.awardXp(player, 'shotPower', 6.0 * mult);
    if (wasCoached) {
      this.shiftHabit(player, 'shootTendency', 0.045, 'Coached: Shoot on Sight');
    }
  }

  public recordGoalScored(scorer: PlayerProfile, assister: PlayerProfile | null): void {
    const sRec = this.sessionRecords.get(scorer.id);
    scorer.stats.goals++;
    if (sRec) {
      sRec.goals++;
      sRec.matchRating = Math.min(10, sRec.matchRating + 1.15);
    }
    this.awardXp(scorer, 'finishing', 26, 'GOAL! Finishing & Composure Boost');
    this.awardXp(scorer, 'composure', 18);
    this.awardXp(scorer, 'offTheBall', 16);

    if (assister) {
      const aRec = this.sessionRecords.get(assister.id);
      assister.stats.assists++;
      if (aRec) {
        aRec.assists++;
        aRec.matchRating = Math.min(10, aRec.matchRating + 0.8);
      }
      this.awardXp(assister, 'vision', 22, 'ASSIST! Vision & Passing Boost');
      this.awardXp(assister, 'shortPassing', 18);
    }
  }

  public recordTackleWon(defender: PlayerProfile): void {
    const rec = this.sessionRecords.get(defender.id);
    defender.stats.tacklesWon++;
    if (rec) rec.matchRating = Math.min(10, rec.matchRating + 0.22);

    this.awardXp(defender, 'tackling', 10.5, 'Clean Tackle! Defending XP');
    this.awardXp(defender, 'interceptions', 6.5);
    this.awardXp(defender, 'strength', 5.0);
  }

  public recordGoalkeeperSave(gk: PlayerProfile, difficultSave: boolean): void {
    const rec = this.sessionRecords.get(gk.id);
    if (rec) rec.matchRating = Math.min(10, rec.matchRating + (difficultSave ? 0.45 : 0.2));

    this.awardXp(gk, 'reflexes', difficultSave ? 15 : 8, difficultSave ? 'Big Save! GK Reflexes' : undefined);
    this.awardXp(gk, 'diving', difficultSave ? 13 : 7);
    this.awardXp(gk, 'handling', 8);
  }

  public recordCoachedInstruction(player: PlayerProfile, intent: TacticalIntentType): void {
    const rec = this.sessionRecords.get(player.id);
    player.stats.coachedActionsExecuted++;
    if (rec) {
      rec.coachedActions++;
      rec.matchRating = Math.min(10, rec.matchRating + 0.10);
    }

    this.awardXp(player, 'coachability', 6.0);

    switch (intent) {
      case 'MAKE_RUN_BEHIND':
      case 'OVERLAP_WING':
        this.awardXp(player, 'offTheBall', 11, 'Coached Run! Off-the-Ball XP');
        this.awardXp(player, 'acceleration', 6);
        this.shiftHabit(player, 'attackingRuns', 0.06, 'Coached: Line-Breaker');
        break;
      case 'CUT_INSIDE':
        this.awardXp(player, 'dribbling', 9, 'Coached Invert! Dribbling XP');
        this.shiftHabit(player, 'insideVsWide', 0.065, 'Coached: Inverted Winger');
        break;
      case 'STAY_WIDE':
        this.awardXp(player, 'crossing', 9, 'Coached Width! Crossing XP');
        this.shiftHabit(player, 'insideVsWide', -0.065, undefined, 'Coached: Touchline Hugger');
        break;
      case 'PRESS_HIGH':
      case 'MAN_MARK':
        this.awardXp(player, 'interceptions', 10, 'Coached Press! Interceptions XP');
        this.awardXp(player, 'stamina', 6);
        this.shiftHabit(player, 'pressIntensity', 0.06, 'Coached: Gegenpresser');
        break;
      case 'CROSS_NOW':
        this.awardXp(player, 'crossing', 11, 'Coached Cross! Crossing XP');
        this.shiftHabit(player, 'earlyCrossBias', 0.065, 'Coached: Early Crosser');
        break;
      case 'THROUGH_BALL':
      case 'SWITCH_PLAY':
        this.awardXp(player, 'vision', 11, 'Coached Playmaking! Vision XP');
        this.shiftHabit(player, 'riskTolerance', 0.06, 'Coached: Deep Playmaker');
        break;
      case 'CALM_POSSESSION':
      case 'PASS_TO_ME':
        this.awardXp(player, 'shortPassing', 9, 'Coached Tempo! Short Passing XP');
        this.shiftHabit(player, 'passVsDribble', 0.055, 'Coached: Tiki-Taka Metronome');
        break;
      default:
        this.awardXp(player, 'positioning', 8);
        break;
    }
  }

  public finalizeMatchSession(activePlayers: PlayerProfile[]): SkillGainRecord[] {
    for (const p of activePlayers) {
      p.stats.matches++;
      p.overall = computeOverallForPosition(p.attributes, p.primaryPosition);
      const rec = this.sessionRecords.get(p.id);
      if (rec) {
        rec.matchRating = Number(rec.matchRating.toFixed(1));
      }
    }
    return Array.from(this.sessionRecords.values()).sort((a, b) => b.matchRating - a.matchRating);
  }

  private prettyStat(k: AttributeKey): string {
    return k.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
  }
}
