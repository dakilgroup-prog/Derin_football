import * as THREE from 'three';
import { PlayerProfile, PlayerRoleCategory, TeamConfig } from '../types/game';
import { SavedCareerState } from '../data/storage';
import {
  assignSquadToTeamFormation,
  autoDraftComputerOpponentTeam,
  buildBalanced20WithinBudget,
  deriveTeamShortCode,
  REQUIRED_SQUAD_SIZE,
  TRANSFER_BUDGET_MILLIONS,
} from '../data/worldPlayers200';
import {
  getUniformById,
  getUniformCardThumbnailUrl,
  UNIFORM_CATALOG,
} from '../data/uniformCatalog';
import {
  getCachedWikiHeadPhoto,
  getInstantPlayerPortraitUrl,
  loadHeadPhotoImage,
  prefetchWorldPlayerHeadPhotos,
} from '../data/headPhotoService';
import { AthleteModelManager, SpawnedAthlete } from '../rendering/AthleteModelManager';

export interface TransferStudioCallbacks {
  onStateChanged: () => void;
  onTeamNamesUpdated?: () => void;
  onStartMatchWithSquad: () => void;
  /** Training mode with the same squad (DERIN FIELD). */
  onStartTraining?: () => void;
}

type CategoryFilter = 'ALL' | PlayerRoleCategory;
type SortMode = 'ovr_desc' | 'price_desc' | 'price_asc' | 'pac_desc';
type PreviewCamView = 'front' | 'back' | 'head';

export function buildShieldSvgHtml(
  primaryColor: string,
  secondaryColor: string,
  shortCode: string,
  size = 34
): string {
  const safeCode = (shortCode || 'FC').slice(0, 3).toUpperCase();
  const gradId = `sh_${safeCode}_${primaryColor.replace('#', '')}_${secondaryColor.replace('#', '')}_${size}`;
  return `
    <svg class="club-crest-svg" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${primaryColor}" />
          <stop offset="100%" stop-color="${secondaryColor}" />
        </linearGradient>
      </defs>
      <polygon
        points="32,3 57,14 52,43 32,61 12,43 7,14"
        fill="url(#${gradId})"
        stroke="#f8fafc"
        stroke-width="3.2"
      />
      <rect x="11" y="22" width="42" height="18" rx="4" fill="rgba(2,6,23,0.62)" />
      <text
        x="32"
        y="35.5"
        text-anchor="middle"
        fill="#ffffff"
        font-family="Rajdhani, sans-serif"
        font-weight="800"
        font-size="15.5"
      >${safeCode}</text>
    </svg>
  `;
}

export class TransferAndUniformStudio {
  private state: SavedCareerState;
  private modelManager: AthleteModelManager;
  private callbacks: TransferStudioCallbacks;

  private categoryFilter: CategoryFilter = 'ALL';
  private searchQuery = '';
  private sortMode: SortMode = 'ovr_desc';
  private previewPlayerId = '';
  private previewView: PreviewCamView = 'front';
  private replacingPlayerId: string | null = null;
  private statusNotice = '';

  // Live 3D Mapped Athlete Preview (Real Fitted Head + Uniform + Back Number + Chest Team Name)
  private previewScene: THREE.Scene | null = null;
  private previewCamera: THREE.PerspectiveCamera | null = null;
  private previewRenderer: THREE.WebGLRenderer | null = null;
  private previewAthlete: SpawnedAthlete | null = null;
  private previewAnimId = 0;
  private lastPreviewTime = 0;

  constructor(
    state: SavedCareerState,
    modelManager: AthleteModelManager,
    callbacks: TransferStudioCallbacks
  ) {
    this.state = state;
    this.modelManager = modelManager;
    this.callbacks = callbacks;
    this.previewPlayerId = state.selectedSquadIds[0] || state.players[0]?.id || '';
  }

  public updateState(state: SavedCareerState): void {
    this.state = state;
    if (this.replacingPlayerId && !state.selectedSquadIds.includes(this.replacingPlayerId)) {
      this.replacingPlayerId = null;
    }
    if (!state.players.some((p) => p.id === this.previewPlayerId)) {
      this.previewPlayerId = state.selectedSquadIds[0] || state.players[0]?.id || '';
    }
  }

  public disposePreview(): void {
    if (this.previewAnimId) {
      cancelAnimationFrame(this.previewAnimId);
      this.previewAnimId = 0;
    }
    if (this.previewAthlete) {
      this.previewAthlete.dispose();
      this.previewAthlete = null;
    }
    if (this.previewRenderer) {
      this.previewRenderer.dispose();
      this.previewRenderer = null;
    }
    this.previewScene = null;
    this.previewCamera = null;
  }

  private getSpentMillions(): number {
    const selectedSet = new Set(this.state.selectedSquadIds);
    let sum = 0;
    for (const p of this.state.players) {
      if (selectedSet.has(p.id)) {
        sum += p.priceMillions || 0;
      }
    }
    return sum;
  }

  private ensureValidFirst11List(): string[] {
    const squadSet = new Set(this.state.selectedSquadIds);
    if (!Array.isArray(this.state.first11Ids)) {
      const fromTeam = (this.state.teams[0]?.starterIds || []).filter((id) => squadSet.has(id));
      this.state.first11Ids = fromTeam.slice(0, 11);
    } else {
      const seen = new Set<string>();
      this.state.first11Ids = this.state.first11Ids.filter((id) => {
        if (!squadSet.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).slice(0, 11);
    }
    return this.state.first11Ids;
  }

  private syncTeamsFromSelection(): void {
    const userTeam = this.state.teams[0];
    const compTeam = this.state.teams[1];
    if (!userTeam || !compTeam) return;

    const first11 = this.ensureValidFirst11List();

    assignSquadToTeamFormation(
      this.state.selectedSquadIds,
      this.state.players,
      userTeam,
      this.state.selectedUniformId,
      first11
    );
    autoDraftComputerOpponentTeam(
      this.state.players,
      this.state.selectedSquadIds,
      this.state.selectedUniformId,
      compTeam
    );
    this.state.matchSettings.homeTeamId = userTeam.id;
    this.state.matchSettings.awayTeamId = compTeam.id;
    this.callbacks.onStateChanged();
    this.callbacks.onTeamNamesUpdated?.();
  }

  public render(container: HTMLElement): void {
    // Preserve scrollbars across all 3 scrollable panels!
    const prevPoolScroll =
      (container.querySelector('#tf-players-scroll') as HTMLElement | null)?.scrollTop || 0;
    const prevSelectedScroll =
      (container.querySelector('#tf-selected-scroll') as HTMLElement | null)?.scrollTop || 0;
    const prevUniformScroll =
      (container.querySelector('#tf-uniforms-scroll') as HTMLElement | null)?.scrollTop || 0;

    this.disposePreview();

    if (
      this.replacingPlayerId &&
      !this.state.selectedSquadIds.includes(this.replacingPlayerId)
    ) {
      this.replacingPlayerId = null;
    }

    const budget = TRANSFER_BUDGET_MILLIONS;
    const spent = this.getSpentMillions();
    const remaining = Math.max(0, budget - spent);
    const spentPct = Math.min(100, (spent / budget) * 100);
    const selectedSet = new Set(this.state.selectedSquadIds);
    const first11List = this.ensureValidFirst11List();
    const first11Set = new Set(first11List);

    // Maintain exact user selection slot order in Panel 2!
    const playerById = new Map(this.state.players.map((p) => [p.id, p]));
    const selectedPlayersOrdered: PlayerProfile[] = this.state.selectedSquadIds
      .map((id) => playerById.get(id))
      .filter((p): p is PlayerProfile => Boolean(p));

    const replacingPlayer = this.replacingPlayerId
      ? playerById.get(this.replacingPlayerId) || null
      : null;
    const replaceRefund = replacingPlayer ? replacingPlayer.priceMillions || 0 : 0;
    const maxAffordableForAction = remaining + replaceRefund;

    const activeUniform = getUniformById(this.state.selectedUniformId);
    const userTeam = this.state.teams[0];
    const compTeam = this.state.teams[1];

    const countByCat = (cat: PlayerRoleCategory) =>
      selectedPlayersOrdered.filter((p) => p.roleCategory === cat).length;

    const gkCount = countByCat('GK');
    const defCount = countByCat('DEF');
    const midCount = countByCat('MID');
    const wingCount = countByCat('WING');
    const fwdCount = countByCat('FWD');

    const roleDisplayLabel: Record<PlayerRoleCategory, string> = {
      GK: 'Goalkeeper',
      DEF: 'Defender',
      MID: 'Midfielder',
      WING: 'Wing',
      FWD: 'Forvet',
    };

    const q = this.searchQuery.trim().toLowerCase();
    const filteredPlayers = this.state.players
      .filter((p) => {
        if (this.categoryFilter !== 'ALL' && p.roleCategory !== this.categoryFilter) {
          return false;
        }
        if (q) {
          return (
            p.fullName.toLowerCase().includes(q) ||
            p.nationality.toLowerCase().includes(q) ||
            p.primaryPosition.toLowerCase().includes(q) ||
            String(p.appearance.shirtNumber) === q
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (this.sortMode === 'price_desc') return (b.priceMillions || 0) - (a.priceMillions || 0);
        if (this.sortMode === 'price_asc') return (a.priceMillions || 0) - (b.priceMillions || 0);
        if (this.sortMode === 'pac_desc')
          return b.attributes.sprintSpeed - a.attributes.sprintSpeed;
        return b.overall - a.overall || (b.priceMillions || 0) - (a.priceMillions || 0);
      });

    const previewPlayer =
      playerById.get(this.previewPlayerId) ||
      replacingPlayer ||
      selectedPlayersOrdered[0] ||
      this.state.players[0];

    const userTeamName = userTeam?.name || 'My Dream FC';
    const userTeamCode = userTeam?.shortName || deriveTeamShortCode(userTeamName, 'MYT');
    const compTeamName = compTeam?.name || 'World XI';
    const compTeamCode = compTeam?.shortName || deriveTeamShortCode(compTeamName, 'WXI');
    const compPrimary = compTeam?.primaryColor || '#e11d48';
    const compSecondary = compTeam?.secondaryColor || '#ffffff';

    const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

    container.innerHTML = `
      <div class="transfer-studio-shell">
        <!-- TOP BAR: TEAM & OPPONENT NAME INPUTS + GRAPHICAL MATCHUP BANNER + $500M BUDGET -->
        <div class="tf-top-bar card-glass">
          <!-- TEAM & OPPONENT GRAPHICAL NAME INPUTS -->
          <div class="tf-teams-branding-box">
            <div class="tf-team-input-card home-brand" style="--club-col:${activeUniform.primaryColor};--club-sec:${activeUniform.secondaryColor}">
              <div id="tf-home-crest-slot" class="tf-crest-slot">
                ${buildShieldSvgHtml(activeUniform.primaryColor, activeUniform.secondaryColor, userTeamCode, 38)}
              </div>
              <div class="tf-team-field">
                <label for="tf-club-name">🛡️ Your Team Name</label>
                <input
                  id="tf-club-name"
                  class="tf-club-input"
                  type="text"
                  maxlength="22"
                  placeholder="Enter your team name..."
                  value="${escapeAttr(userTeamName)}"
                />
              </div>
            </div>

            <div class="tf-vs-emblem">VS</div>

            <div class="tf-team-input-card away-brand" style="--club-col:${compPrimary};--club-sec:${compSecondary}">
              <div id="tf-away-crest-slot" class="tf-crest-slot">
                ${buildShieldSvgHtml(compPrimary, compSecondary, compTeamCode, 38)}
              </div>
              <div class="tf-team-field">
                <label for="tf-opponent-name">⚔️ Opponent Team Name</label>
                <input
                  id="tf-opponent-name"
                  class="tf-club-input"
                  type="text"
                  maxlength="22"
                  placeholder="Enter opponent name..."
                  value="${escapeAttr(compTeamName)}"
                />
              </div>
            </div>
          </div>

          <!-- $1 BILLION BUDGET & POSITIONAL QUOTAS -->
          <div class="tf-budget-and-pos">
            <div class="tf-budget-nums">
              <span class="tf-b-title">💰 Budget: <strong>$1 Billion ($${budget}M)</strong></span>
              <span class="tf-b-spent">Spent: <b>$${spent}M</b></span>
              <span class="tf-b-rem ${remaining < 30 ? 'low-rem' : ''}">Available: <b>$${remaining}M</b></span>
            </div>
            <div class="tf-budget-track">
              <div class="tf-budget-fill" style="width:${spentPct}%"></div>
            </div>
            <div class="tf-pos-pills">
              <span class="tf-sq-badge ${selectedPlayersOrdered.length === REQUIRED_SQUAD_SIZE ? 'sq-complete' : ''}">
                Squad: <strong>${selectedPlayersOrdered.length}/${REQUIRED_SQUAD_SIZE}</strong>
              </span>
              <span class="tf-pos-pill ${gkCount >= 1 ? 'ok' : 'warn'}">🧤 GK ${gkCount}</span>
              <span class="tf-pos-pill">🛡️ DEF ${defCount}</span>
              <span class="tf-pos-pill">⚙️ MID ${midCount}</span>
              <span class="tf-pos-pill">⚡ WING ${wingCount}</span>
              <span class="tf-pos-pill">🎯 FORVET ${fwdCount}</span>
            </div>
          </div>

          <!-- QUICK ACTIONS & KICKOFF -->
          <div class="tf-actions-block">
            <button id="tf-auto-fill" class="btn-secondary" title="Auto-fill remaining spots up to 20 players within $1 Billion">✨ Auto-Fill 20</button>
            <button id="tf-clear-all" class="btn-secondary" title="Release all players and restore full $1 Billion">🗑️ Clear</button>
            <button id="tf-start-training" class="btn-secondary btn-training" title="Antrenman: oyuncuları sesle çağırıp konuş / Training: call players by voice and talk to them">🏃 ANTRENMAN / TRAINING</button>
            <button id="tf-start-match" class="btn-play-now">⚽ PLAY MATCH (${selectedPlayersOrdered.length}/${REQUIRED_SQUAD_SIZE})</button>
          </div>
        </div>

        ${
          replacingPlayer
            ? `<div class="tf-replace-banner">
                <span>🔄 <strong>REPLACE MODE ACTIVE:</strong> Replacing <b>#${replacingPlayer.appearance.shirtNumber} ${replacingPlayer.fullName}</b> ($${replaceRefund}M) — Click any available player in Panel 1 up to <strong>$${maxAffordableForAction}M</strong>!</span>
                <button type="button" id="tf-cancel-replace" class="btn-mini">✕ Cancel Replace</button>
              </div>`
            : this.statusNotice
            ? `<div class="tf-notice-banner">${this.statusNotice}</div>`
            : ''
        }

        <!-- THREE SIDE-BY-SIDE SCROLLABLE SELECTION PANELS -->
        <div class="tf-triple-panels">
          <!-- PANEL 1: 200 WORLD-FAMOUS SOCCER PLAYERS POOL -->
          <section class="tf-panel card-glass">
            <div class="tf-panel-header">
              <div>
                <h3>🌍 Panel 1: World Stars</h3>
                <div class="tf-panel-sub">
                  ${
                    replacingPlayer
                      ? `Click a player (≤ $${maxAffordableForAction}M) to replace ${replacingPlayer.lastName}`
                      : 'Real head photos, specs & transfer fees ($1 Billion budget)'
                  }
                </div>
              </div>
              <div class="tf-search-sort">
                <input id="tf-search" type="text" placeholder="Search name, nation, #..." value="${escapeAttr(this.searchQuery)}" />
                <select id="tf-sort">
                  <option value="ovr_desc" ${this.sortMode === 'ovr_desc' ? 'selected' : ''}>OVR ↓</option>
                  <option value="price_desc" ${this.sortMode === 'price_desc' ? 'selected' : ''}>Price ↓</option>
                  <option value="price_asc" ${this.sortMode === 'price_asc' ? 'selected' : ''}>Price ↑</option>
                  <option value="pac_desc" ${this.sortMode === 'pac_desc' ? 'selected' : ''}>Speed ↓</option>
                </select>
              </div>
            </div>

            <div class="tf-cat-tabs">
              ${(
                [
                  ['ALL', `All (${this.state.players.length})`],
                  ['GK', `🧤 GK (${this.state.players.filter((p) => p.roleCategory === 'GK').length})`],
                  ['DEF', `🛡️ DEF (${this.state.players.filter((p) => p.roleCategory === 'DEF').length})`],
                  ['MID', `⚙️ MID (${this.state.players.filter((p) => p.roleCategory === 'MID').length})`],
                  ['WING', `⚡ WING (${this.state.players.filter((p) => p.roleCategory === 'WING').length})`],
                  ['FWD', `🎯 FORVET (${this.state.players.filter((p) => p.roleCategory === 'FWD').length})`],
                ] as Array<[CategoryFilter, string]>
              )
                .map(
                  ([code, label]) =>
                    `<button type="button" class="tf-cat-btn ${this.categoryFilter === code ? 'active' : ''}" data-cat="${code}">${label}</button>`
                )
                .join('')}
            </div>

            <div id="tf-players-scroll" class="tf-scroll-area tf-players-grid">
              ${filteredPlayers
                .map((p) => {
                  const isSelected = selectedSet.has(p.id);
                  const isBeingReplaced = replacingPlayer?.id === p.id;
                  const price = p.priceMillions || 15;
                  const canAffordInCurrentMode = price <= maxAffordableForAction;
                  const squadFullNoReplace =
                    !isSelected && !replacingPlayer && selectedPlayersOrdered.length >= REQUIRED_SQUAD_SIZE;
                  const wikiUrl = getCachedWikiHeadPhoto(p.id);
                  const fallbackUrl = getInstantPlayerPortraitUrl(
                    p,
                    activeUniform.primaryColor,
                    activeUniform.secondaryColor
                  );
                  const imgSrc = wikiUrl || fallbackUrl;
                  const cat = p.roleCategory || 'MID';
                  const isGK = p.primaryPosition === 'GK';

                  const specs = isGK
                    ? [
                        ['DIV', p.attributes.diving],
                        ['HAN', p.attributes.handling],
                        ['PAS', p.attributes.shortPassing],
                        ['REF', p.attributes.reflexes],
                        ['SPD', p.attributes.sprintSpeed],
                        ['POS', p.attributes.positioning],
                      ]
                    : [
                        ['PAC', p.attributes.sprintSpeed],
                        ['SHO', p.attributes.finishing],
                        ['PAS', p.attributes.shortPassing],
                        ['DRI', p.attributes.dribbling],
                        ['DEF', p.attributes.tackling],
                        ['PHY', p.attributes.strength],
                      ];

                  let actionBtnClass = 'tf-sign-btn';
                  let actionBtnLabel = `+ Sign ($${price}M)`;
                  if (isBeingReplaced) {
                    actionBtnClass += ' replacing-target';
                    actionBtnLabel = `🔄 Replacing ($${price}M)`;
                  } else if (isSelected) {
                    actionBtnClass += ' release';
                    actionBtnLabel = `✓ In Squad ($${price}M)`;
                  } else if (replacingPlayer) {
                    if (canAffordInCurrentMode) {
                      actionBtnClass += ' replace-ready';
                      actionBtnLabel = `⇄ Replace With ($${price}M)`;
                    } else {
                      actionBtnClass += ' disabled';
                      actionBtnLabel = `Need $${price}M (Max $${maxAffordableForAction}M)`;
                    }
                  } else if (squadFullNoReplace) {
                    actionBtnClass += ' disabled';
                    actionBtnLabel = 'Pick Slot in Panel 2';
                  } else if (!canAffordInCurrentMode) {
                    actionBtnClass += ' disabled';
                    actionBtnLabel = `Need $${price}M`;
                  }

                  return `
                    <div
                      class="tf-player-card ${isSelected ? 'selected' : ''} ${
                        replacingPlayer && !isSelected && canAffordInCurrentMode ? 'replaceable-candidate' : ''
                      } ${this.previewPlayerId === p.id ? 'previewing' : ''}"
                      data-pool-pid="${p.id}"
                    >
                      <div class="tf-p-top">
                        <div class="tf-head-frame">
                          <img
                            class="tf-head-img"
                            data-head-pid="${p.id}"
                            src="${imgSrc}"
                            data-fallback="${fallbackUrl}"
                            alt="${escapeAttr(p.fullName)}"
                            loading="lazy"
                          />
                          <span class="tf-num-chip">#${p.appearance.shirtNumber}</span>
                          <span class="tf-flag-chip">${p.flag}</span>
                        </div>
                        <div class="tf-p-badges">
                          <span class="tf-price-tag">$${price}M</span>
                          <span class="tf-ovr-tag">OVR ${p.overall}</span>
                          <span class="tf-role-tag role-${cat}">${roleDisplayLabel[cat]}</span>
                        </div>
                      </div>

                      <div class="tf-p-name">${p.fullName}</div>
                      <div class="tf-p-bio">${p.primaryPosition} • Age ${p.age} • ${p.appearance.heightCm}cm • ${p.preferredFoot}</div>

                      <div class="tf-specs-grid">
                        ${specs
                          .map(
                            ([lbl, val]) => `
                              <div class="tf-spec-item">
                                <span>${lbl}</span>
                                <strong class="${Number(val) >= 88 ? 'st-elite' : Number(val) >= 80 ? 'st-good' : ''}">${val}</strong>
                              </div>
                            `
                          )
                          .join('')}
                      </div>

                      <div class="tf-p-btns">
                        <button type="button" class="${actionBtnClass}" data-sign-pid="${p.id}">
                          ${actionBtnLabel}
                        </button>
                        <button type="button" class="tf-preview-btn" data-prev-pid="${p.id}" title="Inspect Fitted 3D Head & Uniform">3D</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>

          <!-- PANEL 2 (NEW 3RD PANEL): SELECTED PLAYERS SQUAD WITH FIRST-11 CHECKBOX & CLICK-TO-REPLACE -->
          <section class="tf-panel tf-selected-panel card-glass">
            <div class="tf-panel-header">
              <div>
                <h3>🛡️ Panel 2: Selected Players (${selectedPlayersOrdered.length}/${REQUIRED_SQUAD_SIZE})</h3>
                <div class="tf-panel-sub">Check <b>First 11</b> for starters • Click a player row to replace him</div>
              </div>
              <span class="tf-sq-badge ${first11Set.size === 11 ? 'sq-complete' : ''}">
                ⚽ First 11: <strong>${first11Set.size} / 11</strong>
              </span>
            </div>

            <div id="tf-selected-scroll" class="tf-scroll-area tf-selected-list">
              ${
                selectedPlayersOrdered.length === 0
                  ? `<div class="tf-empty-squad">No players selected yet.<br/>Click players in <b>Panel 1</b> or press <b>✨ Auto-Fill 20</b>!</div>`
                  : selectedPlayersOrdered
                      .map((p, slotIdx) => {
                        const isArmed = this.replacingPlayerId === p.id;
                        const isFirst11 = first11Set.has(p.id);
                        const price = p.priceMillions || 15;
                        const cat = p.roleCategory || 'MID';
                        const wikiUrl = getCachedWikiHeadPhoto(p.id);
                        const fallbackUrl = getInstantPlayerPortraitUrl(
                          p,
                          activeUniform.primaryColor,
                          activeUniform.secondaryColor
                        );
                        const imgSrc = wikiUrl || fallbackUrl;
                        return `
                          <div
                            class="tf-sel-row ${isArmed ? 'armed-replace' : ''} ${isFirst11 ? 'is-starter' : ''} ${this.previewPlayerId === p.id ? 'previewing' : ''}"
                            data-replace-slot-pid="${p.id}"
                            title="Click to replace ${escapeAttr(p.fullName)} with another player from Panel 1"
                          >
                            <div class="tf-sel-slot-num">${slotIdx + 1}</div>
                            <div class="tf-sel-head">
                              <img
                                class="tf-head-img"
                                data-head-pid="${p.id}"
                                src="${imgSrc}"
                                data-fallback="${fallbackUrl}"
                                alt="${escapeAttr(p.fullName)}"
                              />
                              <span class="tf-num-chip">#${p.appearance.shirtNumber}</span>
                            </div>
                            <div class="tf-sel-info">
                              <div class="tf-sel-name-line">
                                <span class="tf-sel-name">${p.flag} ${p.fullName}</span>
                              </div>
                              <div class="tf-sel-meta">
                                <span class="tf-role-tag role-${cat}">${p.primaryPosition}</span>
                                <span class="tf-sel-ovr">OVR ${p.overall}</span>
                                <span class="tf-sel-price">$${price}M</span>
                              </div>
                              <div class="tf-sel-hint">
                                ${
                                  isArmed
                                    ? `🔄 Click new player in Panel 1 (≤ $${remaining + price}M)`
                                    : isFirst11
                                    ? '⚽ Starting XI • Click row to replace'
                                    : '🪑 Substitute • Click row to replace'
                                }
                              </div>
                            </div>
                            <label
                              class="tf-first11-label ${isFirst11 ? 'checked' : ''}"
                              data-f11-label="${p.id}"
                              title="Toggle First 11 starting lineup status for ${escapeAttr(p.fullName)}"
                            >
                              <input
                                type="checkbox"
                                class="tf-first11-cb"
                                data-first11-pid="${p.id}"
                                ${isFirst11 ? 'checked' : ''}
                              />
                              <span>First 11</span>
                            </label>
                            <button
                              type="button"
                              class="tf-sel-remove-btn"
                              data-remove-pid="${p.id}"
                              title="Release ${escapeAttr(p.fullName)} (+$${price}M)"
                            >✕</button>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </section>

          <!-- PANEL 3: 50 UNIFORMS WITH SCROLLBAR + LIVE 3D MAPPED PLAYER PREVIEW -->
          <section class="tf-panel tf-right-panel card-glass">
            <div class="tf-3d-preview-bar">
              <div id="tf-3d-canvas-wrap" class="tf-3d-canvas-wrap"></div>
              <div class="tf-3d-meta">
                <div class="tf-3d-label">Live 3D Fitted Head + Kit + #Number</div>
                <div class="tf-3d-who">
                  <strong>#${previewPlayer.appearance.shirtNumber} ${previewPlayer.fullName}</strong>
                </div>
                <div class="tf-3d-kitname">
                  <span id="tf-3d-club-label">${escapeAttr(userTeamName)}</span> • Kit #${activeUniform.numberIndex}
                </div>
                <div class="tf-3d-cam-btns">
                  <button type="button" class="btn-mini ${this.previewView === 'front' ? 'active-cam' : ''}" data-pview="front">Front Kit</button>
                  <button type="button" class="btn-mini ${this.previewView === 'back' ? 'active-cam' : ''}" data-pview="back">Back #${previewPlayer.appearance.shirtNumber}</button>
                  <button type="button" class="btn-mini ${this.previewView === 'head' ? 'active-cam' : ''}" data-pview="head">3D Head Fit</button>
                </div>
                <div class="tf-cpu-note">🤖 Opponent (<strong id="tf-opp-note-name">${escapeAttr(compTeamName)}</strong>) squad & contrasting kit auto-drafted!</div>
              </div>
            </div>

            <div class="tf-panel-header" style="padding-top:4px">
              <div>
                <h3>👕 Panel 3: 50 Team Uniforms</h3>
                <div class="tf-panel-sub">Active: <strong>#${activeUniform.numberIndex} ${activeUniform.name}</strong> (${activeUniform.styleLabel})</div>
              </div>
            </div>

            <div id="tf-uniforms-scroll" class="tf-scroll-area tf-uniforms-grid">
              ${UNIFORM_CATALOG.map((u) => {
                const isChosen = u.id === activeUniform.id;
                const thumbUrl = getUniformCardThumbnailUrl(u);
                return `
                  <div class="tf-uniform-card ${isChosen ? 'selected' : ''}" data-uid="${u.id}">
                    <div class="tf-u-num">#${u.numberIndex}</div>
                    <img class="tf-u-thumb" src="${thumbUrl}" alt="${escapeAttr(u.name)}" />
                    <div class="tf-u-name">${u.name}</div>
                    <div class="tf-u-style">${u.styleLabel}</div>
                    <div class="tf-u-swatches">
                      <span style="background:${u.primaryColor}"></span>
                      <span style="background:${u.secondaryColor}"></span>
                      <span style="background:${u.shortsColor}"></span>
                      <span style="background:${u.gkColor}" title="GK Kit"></span>
                    </div>
                    <button type="button" class="tf-u-btn ${isChosen ? 'chosen' : ''}">
                      ${isChosen ? '✓ Selected' : 'Select'}
                    </button>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        </div>
      </div>
    `;

    // Restore scroll positions smoothly on all 3 panels!
    const poolScrollEl = container.querySelector('#tf-players-scroll') as HTMLElement | null;
    const selScrollEl = container.querySelector('#tf-selected-scroll') as HTMLElement | null;
    const uniScrollEl = container.querySelector('#tf-uniforms-scroll') as HTMLElement | null;
    if (poolScrollEl) poolScrollEl.scrollTop = prevPoolScroll;
    if (selScrollEl) selScrollEl.scrollTop = prevSelectedScroll;
    if (uniScrollEl) uniScrollEl.scrollTop = prevUniformScroll;

    // Fallback handler if any custom non-ws portrait image fails
    container.querySelectorAll<HTMLImageElement>('img.tf-head-img').forEach((img) => {
      img.addEventListener('error', () => {
        const fb = img.getAttribute('data-fallback');
        if (fb && img.src !== fb) img.src = fb;
      });
    });

    prefetchWorldPlayerHeadPhotos(this.state.players, (updatedIds) => {
      for (const pid of updatedIds) {
        const url = getCachedWikiHeadPhoto(pid);
        if (!url) continue;
        container
          .querySelectorAll<HTMLImageElement>(`img[data-head-pid="${pid}"]`)
          .forEach((el) => {
            el.src = url;
          });
      }
    });

    // Preload head image for the preview player so his 3D face texture bakes immediately
    if (previewPlayer) {
      void loadHeadPhotoImage(previewPlayer.id);
    }

    // 1. Live Your Team Name & Opponent Team Name Inputs (live graphical crest + HUD/stadium screen updates!)
    const clubInput = container.querySelector('#tf-club-name') as HTMLInputElement | null;
    clubInput?.addEventListener('input', () => {
      if (!this.state.teams[0]) return;
      const val = clubInput.value.trim() || 'My Dream FC';
      const code = deriveTeamShortCode(val, 'MYT');
      this.state.teams[0].name = val;
      this.state.teams[0].shortName = code;
      this.state.teams[0].customName = true;

      const crestSlot = container.querySelector('#tf-home-crest-slot');
      if (crestSlot) {
        crestSlot.innerHTML = buildShieldSvgHtml(
          activeUniform.primaryColor,
          activeUniform.secondaryColor,
          code,
          38
        );
      }
      const clubLbl = container.querySelector('#tf-3d-club-label');
      if (clubLbl) clubLbl.textContent = val;

      this.callbacks.onStateChanged();
      this.callbacks.onTeamNamesUpdated?.();
    });
    clubInput?.addEventListener('change', () => {
      this.syncTeamsFromSelection();
      this.render(container);
    });

    const oppInput = container.querySelector('#tf-opponent-name') as HTMLInputElement | null;
    oppInput?.addEventListener('input', () => {
      if (!this.state.teams[1]) return;
      const raw = oppInput.value.trim();
      const val = raw || 'World XI';
      const code = deriveTeamShortCode(val, 'OPP');
      this.state.teams[1].name = val;
      this.state.teams[1].shortName = code;
      this.state.teams[1].customName = raw.length > 0;

      const crestSlot = container.querySelector('#tf-away-crest-slot');
      if (crestSlot) {
        crestSlot.innerHTML = buildShieldSvgHtml(compPrimary, compSecondary, code, 38);
      }
      const oppNote = container.querySelector('#tf-opp-note-name');
      if (oppNote) oppNote.textContent = val;

      this.callbacks.onStateChanged();
      this.callbacks.onTeamNamesUpdated?.();
    });
    oppInput?.addEventListener('change', () => {
      this.syncTeamsFromSelection();
      this.render(container);
    });

    // Cancel Replace Mode button
    container.querySelector('#tf-cancel-replace')?.addEventListener('click', () => {
      this.replacingPlayerId = null;
      this.statusNotice = 'Exited Replace Mode.';
      this.render(container);
    });

    // Search & Sort
    const searchEl = container.querySelector('#tf-search') as HTMLInputElement | null;
    searchEl?.addEventListener('input', () => {
      this.searchQuery = searchEl.value;
      const pos = searchEl.selectionStart || this.searchQuery.length;
      this.render(container);
      const nextSearch = container.querySelector('#tf-search') as HTMLInputElement | null;
      if (nextSearch) {
        nextSearch.focus();
        nextSearch.setSelectionRange(pos, pos);
      }
    });

    const sortEl = container.querySelector('#tf-sort') as HTMLSelectElement | null;
    sortEl?.addEventListener('change', () => {
      this.sortMode = sortEl.value as SortMode;
      this.render(container);
    });

    // Category tabs
    container.querySelectorAll('.tf-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.categoryFilter = btn.getAttribute('data-cat') as CategoryFilter;
        const sc = container.querySelector('#tf-players-scroll') as HTMLElement | null;
        if (sc) sc.scrollTop = 0;
        this.render(container);
      });
    });

    // Panel 2: First 11 checkbox toggle (stops propagation so checking/unchecking doesn't trigger Replace Mode)
    container.querySelectorAll('[data-f11-label]').forEach((lbl) => {
      lbl.addEventListener('click', (ev) => {
        ev.stopPropagation();
      });
    });

    container.querySelectorAll<HTMLInputElement>('.tf-first11-cb').forEach((cb) => {
      cb.addEventListener('change', (ev) => {
        ev.stopPropagation();
        const pid = cb.getAttribute('data-first11-pid')!;
        const player = playerById.get(pid);
        const list = this.ensureValidFirst11List();
        const idx = list.indexOf(pid);

        if (cb.checked) {
          if (idx === -1) {
            if (list.length >= 11) {
              cb.checked = false;
              this.statusNotice = `⚠️ You already checked 11 First-11 starters! Uncheck one starter first before adding ${player?.fullName || 'this player'}.`;
              this.render(container);
              return;
            }
            list.push(pid);
            this.statusNotice = `⚽ Checked #${player?.appearance.shirtNumber || ''} ${player?.fullName || ''} for First 11 (${list.length}/11)!`;
          }
        } else if (idx !== -1) {
          list.splice(idx, 1);
          this.statusNotice = `🪑 Moved ${player?.fullName || ''} to bench (${list.length}/11 First-11 starters checked).`;
        }

        this.syncTeamsFromSelection();
        this.render(container);
      });
    });

    // Panel 2 (Selected Squad): Click character to arm/disarm Replace Mode, or click ✕ to release!
    container.querySelectorAll('[data-remove-pid]').forEach((rmBtn) => {
      rmBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const pid = rmBtn.getAttribute('data-remove-pid')!;
        const player = playerById.get(pid);
        const idx = this.state.selectedSquadIds.indexOf(pid);
        if (idx !== -1) {
          this.state.selectedSquadIds.splice(idx, 1);
          if (Array.isArray(this.state.first11Ids)) {
            this.state.first11Ids = this.state.first11Ids.filter((id) => id !== pid);
          }
          if (this.replacingPlayerId === pid) {
            this.replacingPlayerId = null;
          }
          this.statusNotice = `Released ${player?.fullName || pid} (+$${player?.priceMillions || 0}M refunded).`;
          this.syncTeamsFromSelection();
          this.render(container);
        }
      });
    });

    container.querySelectorAll('[data-replace-slot-pid]').forEach((row) => {
      row.addEventListener('click', () => {
        const pid = row.getAttribute('data-replace-slot-pid')!;
        const player = playerById.get(pid);
        if (!player) return;
        this.previewPlayerId = pid;
        if (this.replacingPlayerId === pid) {
          this.replacingPlayerId = null;
          this.statusNotice = `Cancelled replacement for ${player.fullName}.`;
        } else {
          this.replacingPlayerId = pid;
          const avail = TRANSFER_BUDGET_MILLIONS - this.getSpentMillions() + (player.priceMillions || 0);
          this.statusNotice = `🔄 Click any available player in Panel 1 (up to $${avail}M) to replace #${player.appearance.shirtNumber} ${player.fullName}!`;
        }
        this.render(container);
      });
    });

    // Helper executing Sign / Release / Click-to-Replace from Panel 1
    const handlePoolPlayerAction = (pid: string, fromCardClick: boolean) => {
      const player = playerById.get(pid);
      if (!player) return;

      // If Replace Mode is active and user clicked an unselected candidate in Panel 1 -> REPLACE!
      if (this.replacingPlayerId) {
        const oldPlayer = playerById.get(this.replacingPlayerId);
        const slotIndex = this.state.selectedSquadIds.indexOf(this.replacingPlayerId);
        if (oldPlayer && slotIndex !== -1) {
          if (pid === this.replacingPlayerId) {
            this.replacingPlayerId = null;
            this.statusNotice = `Cancelled replacement for ${oldPlayer.fullName}.`;
            this.render(container);
            return;
          }
          if (this.state.selectedSquadIds.includes(pid)) {
            // Clicked another already-selected player -> switch Replace Mode target to that player!
            this.replacingPlayerId = pid;
            this.previewPlayerId = pid;
            this.render(container);
            return;
          }

          const oldPrice = oldPlayer.priceMillions || 0;
          const newPrice = player.priceMillions || 15;
          const newTotalSpent = this.getSpentMillions() - oldPrice + newPrice;

          if (newTotalSpent > TRANSFER_BUDGET_MILLIONS) {
            const maxAllowed = TRANSFER_BUDGET_MILLIONS - (this.getSpentMillions() - oldPrice);
            this.replacingPlayerId = oldPlayer.id; // Keep armed so user can pick an affordable player!
            this.previewPlayerId = pid;
            this.statusNotice = `⚠️ Insufficient funding to replace ${oldPlayer.fullName} ($${oldPrice}M) with ${player.fullName} ($${newPrice}M) — max affordable for this slot is $${maxAllowed}M!`;
            alert(this.statusNotice);
            this.render(container);
            return;
          }

          // Exact in-place slot replacement (and inherit First 11 starter checkmark if the replaced player was in First 11!)
          this.state.selectedSquadIds[slotIndex] = pid;
          const f11 = this.ensureValidFirst11List();
          const f11Idx = f11.indexOf(oldPlayer.id);
          if (f11Idx !== -1) {
            f11[f11Idx] = pid;
          }
          this.replacingPlayerId = null;
          this.previewPlayerId = pid;
          this.statusNotice = `✓ Replaced #${oldPlayer.appearance.shirtNumber} ${oldPlayer.fullName} ($${oldPrice}M) with #${player.appearance.shirtNumber} ${player.fullName} ($${newPrice}M)! Remaining: $${TRANSFER_BUDGET_MILLIONS - this.getSpentMillions()}M.`;
          this.syncTeamsFromSelection();
          this.render(container);
          return;
        }
        this.replacingPlayerId = null;
      }

      // Standard mode (when Replace Mode is NOT active)
      if (fromCardClick) {
        // Card click previews the player in 3D (or if selected, arms him for replacement!)
        if (this.state.selectedSquadIds.includes(pid)) {
          this.replacingPlayerId = pid;
          this.previewPlayerId = pid;
          this.render(container);
          return;
        }
        if (pid !== this.previewPlayerId) {
          this.previewPlayerId = pid;
          this.render(container);
        }
        return;
      }

      this.previewPlayerId = pid;
      const existingIdx = this.state.selectedSquadIds.indexOf(pid);
      if (existingIdx !== -1) {
        // Clicking button on an already-selected player arms Replace Mode for him!
        this.replacingPlayerId = pid;
        this.statusNotice = `🔄 Selected ${player.fullName} to replace — click a new player in Panel 1 (or click ✕ in Panel 2 to release).`;
      } else {
        if (this.state.selectedSquadIds.length >= REQUIRED_SQUAD_SIZE) {
          this.statusNotice = `💡 Squad is full (${REQUIRED_SQUAD_SIZE}/${REQUIRED_SQUAD_SIZE})! Click any player in Panel 2 (Selected Players) first to replace him.`;
          this.render(container);
          return;
        }
        const price = player.priceMillions || 15;
        if (this.getSpentMillions() + price > TRANSFER_BUDGET_MILLIONS) {
          this.statusNotice = `⚠️ Insufficient budget for ${player.fullName} ($${price}M needed, $${TRANSFER_BUDGET_MILLIONS - this.getSpentMillions()}M available).`;
          this.render(container);
          return;
        }
        this.state.selectedSquadIds.push(pid);
        const f11 = this.ensureValidFirst11List();
        const hasFirst11Gk = f11.some((id) => playerById.get(id)?.primaryPosition === 'GK');
        if (f11.length < 11 && (player.primaryPosition !== 'GK' || !hasFirst11Gk)) {
          f11.push(pid);
        }
        this.statusNotice = `✓ Signed #${player.appearance.shirtNumber} ${player.fullName} for $${price}M! (${this.state.selectedSquadIds.length}/${REQUIRED_SQUAD_SIZE})`;
        this.syncTeamsFromSelection();
      }
      this.render(container);
    };

    // Panel 1 Sign/Replace button clicks
    container.querySelectorAll('[data-sign-pid]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const pid = btn.getAttribute('data-sign-pid')!;
        handlePoolPlayerAction(pid, false);
      });
    });

    // Panel 1 3D inspect button clicks
    container.querySelectorAll('[data-prev-pid]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const pid = btn.getAttribute('data-prev-pid')!;
        this.previewPlayerId = pid;
        this.render(container);
      });
    });

    // Panel 1 full card clicks (replaces directly when Replace Mode is armed!)
    container.querySelectorAll('[data-pool-pid]').forEach((card) => {
      card.addEventListener('click', () => {
        const pid = card.getAttribute('data-pool-pid')!;
        handlePoolPlayerAction(pid, true);
      });
    });

    // 3D Camera View toggle (Front Kit / Back #Number / 3D Head Fit)
    container.querySelectorAll('[data-pview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.previewView = btn.getAttribute('data-pview') as PreviewCamView;
        this.render(container);
      });
    });

    // Panel 3: Select one of the 50 Uniforms
    container.querySelectorAll('.tf-uniform-card').forEach((card) => {
      card.addEventListener('click', () => {
        const uid = card.getAttribute('data-uid')!;
        this.state.selectedUniformId = uid;
        const u = getUniformById(uid);
        this.statusNotice = `👕 Selected Uniform #${u.numberIndex}: ${u.name} (${u.styleLabel}).`;
        this.syncTeamsFromSelection();
        this.render(container);
      });
    });

    // Auto-Fill 20 within $1 Billion
    container.querySelector('#tf-auto-fill')?.addEventListener('click', () => {
      this.replacingPlayerId = null;
      this.state.selectedSquadIds = buildBalanced20WithinBudget(
        this.state.players,
        this.state.selectedSquadIds,
        new Set(),
        TRANSFER_BUDGET_MILLIONS
      );
      this.syncTeamsFromSelection();
      if (this.ensureValidFirst11List().length < 11 && this.state.teams[0]) {
        const sqSet = new Set(this.state.selectedSquadIds);
        this.state.first11Ids = this.state.teams[0].starterIds.filter((id) => sqSet.has(id)).slice(0, 11);
        this.callbacks.onStateChanged();
      }
      this.previewPlayerId = this.state.selectedSquadIds[0] || this.previewPlayerId;
      this.statusNotice = `✨ Squad completed to ${this.state.selectedSquadIds.length}/20 players ($${this.getSpentMillions()}M / $1 Billion)!`;
      this.render(container);
    });

    // Clear squad
    container.querySelector('#tf-clear-all')?.addEventListener('click', () => {
      this.replacingPlayerId = null;
      this.state.selectedSquadIds = [];
      this.state.first11Ids = [];
      this.statusNotice = `🗑️ Cleared squad. Full $1 Billion ($${TRANSFER_BUDGET_MILLIONS}M) budget available — pick your 20 stars!`;
      this.callbacks.onStateChanged();
      this.render(container);
    });

    // Play Match / Training: both need a complete squad with a keeper
    const prepareSquad = () => {
      this.replacingPlayerId = null;
      const hasGk = this.state.selectedSquadIds.some(
        (id) => playerById.get(id)?.primaryPosition === 'GK'
      );
      if (this.state.selectedSquadIds.length < REQUIRED_SQUAD_SIZE || !hasGk) {
        this.state.selectedSquadIds = buildBalanced20WithinBudget(
          this.state.players,
          this.state.selectedSquadIds,
          new Set(),
          TRANSFER_BUDGET_MILLIONS
        );
      }
      this.syncTeamsFromSelection();
      if (this.ensureValidFirst11List().length < 11 && this.state.teams[0]) {
        const sqSet = new Set(this.state.selectedSquadIds);
        this.state.first11Ids = this.state.teams[0].starterIds.filter((id) => sqSet.has(id)).slice(0, 11);
      }
    };
    container.querySelector('#tf-start-match')?.addEventListener('click', () => {
      prepareSquad();
      this.callbacks.onStartMatchWithSquad();
    });
    container.querySelector('#tf-start-training')?.addEventListener('click', () => {
      prepareSquad();
      this.callbacks.onStartTraining?.();
    });

    // Mount Live 3D Mapped Player Preview
    const mount = container.querySelector('#tf-3d-canvas-wrap') as HTMLElement | null;
    if (mount && previewPlayer && userTeam) {
      userTeam.uniformId = activeUniform.id;
      userTeam.primaryColor = activeUniform.primaryColor;
      userTeam.secondaryColor = activeUniform.secondaryColor;
      userTeam.shortsColor = activeUniform.shortsColor;
      userTeam.gkColor = activeUniform.gkColor;
      this.mount3dPreview(mount, previewPlayer, userTeam);
    }
  }

  private mount3dPreview(mount: HTMLElement, player: PlayerProfile, team: TeamConfig): void {
    const w = 132;
    const h = 152;
    this.previewScene = new THREE.Scene();
    const hScale = player.appearance.heightCm / 180.0;

    this.previewCamera = new THREE.PerspectiveCamera(
      this.previewView === 'head' ? 24 : 35,
      w / h,
      0.1,
      20
    );
    if (this.previewView === 'head') {
      this.previewCamera.position.set(0, 1.62 * hScale, 0.72);
      this.previewCamera.lookAt(0, 1.61 * hScale, 0);
    } else {
      this.previewCamera.position.set(0, 1.12 * hScale, 2.75);
      this.previewCamera.lookAt(0, 1.02 * hScale, 0);
    }

    this.previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.previewRenderer.setSize(w, h);
    this.previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    mount.appendChild(this.previewRenderer.domElement);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x14532d, 1.25);
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(2.2, 3.8, 3.2);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.0);
    rim.position.set(-2.2, 2.6, -2.8);
    this.previewScene.add(hemi, key, rim);

    this.previewAthlete = this.modelManager.spawnAthlete(
      player,
      team,
      player.primaryPosition === 'GK'
    );
    this.previewScene.add(this.previewAthlete.root);

    this.lastPreviewTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastPreviewTime) / 1000);
      this.lastPreviewTime = now;
      if (!this.previewAthlete || !this.previewRenderer || !this.previewScene || !this.previewCamera) {
        return;
      }

      if (this.previewView === 'back') {
        this.previewAthlete.root.rotation.y = Math.PI + Math.sin(now * 0.0012) * 0.28;
      } else if (this.previewView === 'head') {
        this.previewAthlete.root.rotation.y = Math.sin(now * 0.0011) * 0.36;
      } else {
        this.previewAthlete.root.rotation.y = Math.sin(now * 0.0012) * 0.45;
      }

      this.previewAthlete.update(dt, this.previewCamera.position);
      this.previewRenderer.render(this.previewScene, this.previewCamera);
      this.previewAnimId = requestAnimationFrame(tick);
    };
    this.previewAnimId = requestAnimationFrame(tick);
  }
}
