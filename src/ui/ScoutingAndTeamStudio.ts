import * as THREE from 'three';
import {
  AttributeKey,
  FormationId,
  PersonalityType,
  PlayerProfile,
  PositionCode,
  TeamConfig,
} from '../types/game';
import { AthleteModelManager, AnimClipName, SpawnedAthlete } from '../rendering/AthleteModelManager';
import { getFormationSlots } from '../engine/Formations';

export interface StudioCallbacks {
  onTeamsOrPlayersUpdated: () => void;
  onPreviewVoice: (player: PlayerProfile) => void;
  onExportCareer: () => void;
  onResetCareer: () => void;
}

export class ScoutingAndTeamStudio {
  private players: PlayerProfile[];
  private teams: TeamConfig[];
  private modelManager: AthleteModelManager;
  private callbacks: StudioCallbacks;

  private selectedPlayerId: string;
  private comparePlayerId: string | null = null;
  private selectedTeamId: string;
  private replacingSlotIndex: number | null = null;

  // Filter state
  private searchQuery = '';
  private posFilter: PositionCode | 'ALL' = 'ALL';
  private maxAge = 36;
  private minOvr = 50;
  private minPot = 50;
  private statFilterKey: AttributeKey = 'dribbling';
  private statFilterMin = 50;
  private personalityFilter: PersonalityType | 'ALL' = 'ALL';

  // 3D Live Player Preview Renderer
  private previewScene: THREE.Scene | null = null;
  private previewCamera: THREE.PerspectiveCamera | null = null;
  private previewRenderer: THREE.WebGLRenderer | null = null;
  private previewAthlete: SpawnedAthlete | null = null;
  private previewAnimId = 0;
  private lastPreviewTime = 0;
  private previewFaceCloseup = true;
  private readonly previewFaceTarget = new THREE.Vector3();

  constructor(
    players: PlayerProfile[],
    teams: TeamConfig[],
    modelManager: AthleteModelManager,
    callbacks: StudioCallbacks
  ) {
    this.players = players;
    this.teams = teams;
    this.modelManager = modelManager;
    this.callbacks = callbacks;
    this.selectedPlayerId = players[0]?.id ?? '';
    this.selectedTeamId = teams[0]?.id ?? '';
  }

  public updateData(players: PlayerProfile[], teams: TeamConfig[]): void {
    this.players = players;
    this.teams = teams;
    if (!this.players.some((p) => p.id === this.selectedPlayerId)) {
      this.selectedPlayerId = this.players[0]?.id ?? '';
    }
    if (!this.teams.some((t) => t.id === this.selectedTeamId)) {
      this.selectedTeamId = this.teams[0]?.id ?? '';
    }
  }

  public disposePreview(): void {
    if (this.previewAnimId) {
      cancelAnimationFrame(this.previewAnimId);
      this.previewAnimId = 0;
    }
    if (this.previewRenderer) {
      this.previewRenderer.dispose();
      this.previewRenderer = null;
    }
    this.previewAthlete = null;
  }

  private findPlayerClub(playerId: string): TeamConfig | undefined {
    return this.teams.find(
      (t) => t.starterIds.includes(playerId) || t.subIds.includes(playerId)
    );
  }

  public renderScoutingTab(container: HTMLElement): void {
    this.disposePreview();
    container.innerHTML = `
      <div class="studio-grid">
        <div class="studio-left card-glass">
          <div class="filter-bar">
            <input id="sc-search" type="text" placeholder="Search 540+ players by name or nation..." value="${this.searchQuery}" />
            <select id="sc-pos">
              <option value="ALL">All Positions</option>
              ${(['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST'] as PositionCode[])
                .map((p) => `<option value="${p}" ${this.posFilter === p ? 'selected' : ''}>${p}</option>`)
                .join('')}
            </select>
            <select id="sc-pers">
              <option value="ALL">All Personalities</option>
              ${(['Leader', 'Playmaker', 'Workhorse', 'Speedster', 'Maverick', 'Anchor'] as PersonalityType[])
                .map((p) => `<option value="${p}" ${this.personalityFilter === p ? 'selected' : ''}>${p}</option>`)
                .join('')}
            </select>
          </div>
          <div class="filter-sliders">
            <label>Max Age: <strong id="lbl-age">${this.maxAge}</strong>
              <input id="sc-age" type="range" min="17" max="36" value="${this.maxAge}" />
            </label>
            <label>Min OVR: <strong id="lbl-ovr">${this.minOvr}</strong>
              <input id="sc-ovr" type="range" min="50" max="90" value="${this.minOvr}" />
            </label>
            <label>Min POT: <strong id="lbl-pot">${this.minPot}</strong>
              <input id="sc-pot" type="range" min="50" max="96" value="${this.minPot}" />
            </label>
            <label>
              <select id="sc-stat-key" class="inline-select">
                <option value="dribbling" ${this.statFilterKey === 'dribbling' ? 'selected' : ''}>Dribbling</option>
                <option value="sprintSpeed" ${this.statFilterKey === 'sprintSpeed' ? 'selected' : ''}>Sprint Speed</option>
                <option value="finishing" ${this.statFilterKey === 'finishing' ? 'selected' : ''}>Finishing</option>
                <option value="shortPassing" ${this.statFilterKey === 'shortPassing' ? 'selected' : ''}>Passing</option>
                <option value="vision" ${this.statFilterKey === 'vision' ? 'selected' : ''}>Vision</option>
                <option value="tackling" ${this.statFilterKey === 'tackling' ? 'selected' : ''}>Tackling</option>
                <option value="coachability" ${this.statFilterKey === 'coachability' ? 'selected' : ''}>Coachability</option>
              </select>
              &ge; <strong id="lbl-stat">${this.statFilterMin}</strong>
              <input id="sc-stat-min" type="range" min="40" max="92" value="${this.statFilterMin}" />
            </label>
          </div>
          <div id="sc-count" class="result-count"></div>
          <div class="player-table-wrap">
            <table class="player-table">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Pos</th>
                  <th>Age</th>
                  <th>OVR</th>
                  <th>POT</th>
                  <th>Spd</th>
                  <th>Dri</th>
                  <th>Sho</th>
                  <th>Pas</th>
                  <th>Club</th>
                </tr>
              </thead>
              <tbody id="sc-tbody"></tbody>
            </table>
          </div>
        </div>
        <div id="sc-inspector" class="studio-right card-glass"></div>
      </div>
    `;

    const refreshList = () => {
      const q = this.searchQuery.trim().toLowerCase();
      const filtered = this.players.filter((p) => {
        if (this.posFilter !== 'ALL' && p.primaryPosition !== this.posFilter && !p.secondaryPositions.includes(this.posFilter)) return false;
        if (this.personalityFilter !== 'ALL' && p.personality !== this.personalityFilter) return false;
        if (p.age > this.maxAge) return false;
        if (p.overall < this.minOvr) return false;
        if (p.potential < this.minPot) return false;
        if (p.attributes[this.statFilterKey] < this.statFilterMin) return false;
        if (q && !p.fullName.toLowerCase().includes(q) && !p.nationality.toLowerCase().includes(q)) return false;
        return true;
      });

      const countEl = container.querySelector('#sc-count')!;
      countEl.textContent = `Showing ${Math.min(100, filtered.length)} of ${filtered.length} matching players (Total Pool: ${this.players.length})`;

      const tbody = container.querySelector('#sc-tbody')!;
      tbody.innerHTML = filtered
        .slice(0, 100)
        .map((p) => {
          const club = this.findPlayerClub(p.id);
          const sel = p.id === this.selectedPlayerId ? 'row-selected' : '';
          return `
            <tr class="${sel}" data-pid="${p.id}">
              <td><span class="flag">${p.flag}</span> <strong>${p.fullName}</strong></td>
              <td><span class="pos-pill pos-${p.primaryPosition}">${p.primaryPosition}</span></td>
              <td>${p.age}</td>
              <td><span class="ovr-badge ${this.ovrClass(p.overall)}">${p.overall}</span></td>
              <td><span class="ovr-badge ${this.ovrClass(p.potential)}">${p.potential}</span></td>
              <td>${p.attributes.sprintSpeed}</td>
              <td>${p.attributes.dribbling}</td>
              <td>${p.attributes.finishing}</td>
              <td>${p.attributes.shortPassing}</td>
              <td class="club-cell">${club ? club.shortName : 'Free'}</td>
            </tr>
          `;
        })
        .join('');

      tbody.querySelectorAll('tr').forEach((row) => {
        row.addEventListener('click', () => {
          this.selectedPlayerId = row.getAttribute('data-pid')!;
          refreshList();
          this.renderInspector(container.querySelector('#sc-inspector')!);
        });
      });
    };

    const bindInput = (sel: string, fn: (val: string) => void) => {
      const el = container.querySelector(sel) as HTMLInputElement | HTMLSelectElement;
      el?.addEventListener('input', () => {
        fn(el.value);
        refreshList();
      });
    };

    bindInput('#sc-search', (v) => (this.searchQuery = v));
    bindInput('#sc-pos', (v) => (this.posFilter = v as PositionCode | 'ALL'));
    bindInput('#sc-pers', (v) => (this.personalityFilter = v as PersonalityType | 'ALL'));
    bindInput('#sc-age', (v) => {
      this.maxAge = Number(v);
      container.querySelector('#lbl-age')!.textContent = v;
    });
    bindInput('#sc-ovr', (v) => {
      this.minOvr = Number(v);
      container.querySelector('#lbl-ovr')!.textContent = v;
    });
    bindInput('#sc-pot', (v) => {
      this.minPot = Number(v);
      container.querySelector('#lbl-pot')!.textContent = v;
    });
    bindInput('#sc-stat-key', (v) => (this.statFilterKey = v as AttributeKey));
    bindInput('#sc-stat-min', (v) => {
      this.statFilterMin = Number(v);
      container.querySelector('#lbl-stat')!.textContent = v;
    });

    refreshList();
    this.renderInspector(container.querySelector('#sc-inspector')!);
  }

  private ovrClass(v: number): string {
    if (v >= 84) return 'ovr-elite';
    if (v >= 76) return 'ovr-gold';
    if (v >= 68) return 'ovr-silver';
    return 'ovr-bronze';
  }

  private computeSixPillars(p: PlayerProfile): [number, number, number, number, number, number] {
    const a = p.attributes;
    if (p.primaryPosition === 'GK') {
      return [a.diving, a.handling, a.longPassing, a.reflexes, a.reactions, a.positioning];
    }
    const pac = Math.round(a.sprintSpeed * 0.55 + a.acceleration * 0.45);
    const sho = Math.round(a.finishing * 0.6 + a.shotPower * 0.4);
    const pas = Math.round(a.shortPassing * 0.45 + a.vision * 0.25 + a.longPassing * 0.15 + a.crossing * 0.15);
    const dri = Math.round(a.dribbling * 0.5 + a.ballControl * 0.35 + a.agility * 0.15);
    const def = Math.round(a.tackling * 0.5 + a.interceptions * 0.3 + a.positioning * 0.2);
    const phy = Math.round(a.strength * 0.45 + a.stamina * 0.35 + a.jumping * 0.2);
    return [pac, sho, pas, dri, def, phy];
  }

  private buildRadarSvg(p: PlayerProfile, compare: PlayerProfile | null): string {
    const labels = p.primaryPosition === 'GK' ? ['DIV', 'HAN', 'KIC', 'REF', 'REA', 'POS'] : ['PAC', 'SHO', 'PAS', 'DRI', 'DEF', 'PHY'];
    const vals = this.computeSixPillars(p);
    const compVals = compare ? this.computeSixPillars(compare) : null;
    const cx = 105;
    const cy = 105;
    const R = 74;

    const polyPoints = (arr: number[]) =>
      arr
        .map((v, i) => {
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / 6;
          const r = (Math.max(20, v) / 100) * R;
          return `${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`;
        })
        .join(' ');

    const gridRings = [0.33, 0.66, 1.0]
      .map((f) => {
        const pts = [0, 1, 2, 3, 4, 5]
          .map((i) => {
            const ang = -Math.PI / 2 + (i * Math.PI * 2) / 6;
            return `${(cx + Math.cos(ang) * R * f).toFixed(1)},${(cy + Math.sin(ang) * R * f).toFixed(1)}`;
          })
          .join(' ');
        return `<polygon points="${pts}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>`;
      })
      .join('');

    const labelNodes = labels
      .map((lbl, i) => {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / 6;
        const lx = cx + Math.cos(ang) * (R + 20);
        const ly = cy + Math.sin(ang) * (R + 20);
        return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#cbd5e1" font-size="11" font-weight="700">${lbl} ${vals[i]}</text>`;
      })
      .join('');

    return `
      <svg viewBox="0 0 210 210" class="radar-svg">
        ${gridRings}
        ${compVals ? `<polygon points="${polyPoints(compVals)}" fill="rgba(244,63,94,0.24)" stroke="#f43f5e" stroke-width="2"/>` : ''}
        <polygon points="${polyPoints(vals)}" fill="rgba(56,189,248,0.32)" stroke="#38bdf8" stroke-width="2.2"/>
        ${labelNodes}
      </svg>
    `;
  }

  private renderInspector(el: HTMLElement): void {
    const p = this.players.find((x) => x.id === this.selectedPlayerId) || this.players[0];
    if (!p) return;
    const compare = this.comparePlayerId ? this.players.find((x) => x.id === this.comparePlayerId) || null : null;
    const club = this.findPlayerClub(p.id) || this.teams[0];

    const keyStats: [string, AttributeKey][] = [
      ['Sprint Speed', 'sprintSpeed'],
      ['Acceleration', 'acceleration'],
      ['Stamina', 'stamina'],
      ['Strength', 'strength'],
      ['Dribbling', 'dribbling'],
      ['Ball Control', 'ballControl'],
      ['Short Passing', 'shortPassing'],
      ['Long Passing', 'longPassing'],
      ['Crossing', 'crossing'],
      ['Finishing', 'finishing'],
      ['Shot Power', 'shotPower'],
      ['Vision', 'vision'],
      ['Off-the-Ball', 'offTheBall'],
      ['Composure', 'composure'],
      ['Tackling', 'tackling'],
      ['Interceptions', 'interceptions'],
      ['Positioning', 'positioning'],
      ['Coachability', 'coachability'],
    ];

    el.innerHTML = `
      <div class="inspector-header">
        <div>
          <div class="insp-title">${p.flag} ${p.fullName} <span class="pos-pill pos-${p.primaryPosition}">${p.primaryPosition}</span></div>
          <div class="insp-sub">
            Age ${p.age} • ${p.appearance.heightCm}cm / ${p.appearance.weightKg}kg • ${p.preferredFoot} Foot •
            <strong>${p.personality}</strong> • Voice: ${p.voice.accentLabel}
          </div>
          <div class="insp-sub">
            Learning Rate: <strong>${p.learningRate}x</strong> • Career: ${p.stats.matches} GP, ${p.stats.goals} G, ${p.stats.assists} A, ${p.stats.coachedActionsExecuted} Coached Plays
          </div>
        </div>
        <div class="insp-ratings">
          <div class="rating-box"><span>OVR</span><strong class="${this.ovrClass(p.overall)}">${p.overall}</strong></div>
          <div class="rating-box"><span>POT</span><strong class="${this.ovrClass(p.potential)}">${p.potential}</strong></div>
        </div>
      </div>

      <div class="inspector-visual-row">
        <div class="preview-3d-box">
          <div id="athlete-3d-mount" class="athlete-3d-mount"></div>
          <div class="anim-chip-row">
            <button id="btn-toggle-face-zoom" class="chip-btn" style="border-color:#38bdf8;color:#38bdf8">
              ${this.previewFaceCloseup ? '🔍 Full Body' : '👤 Face Close-Up'}
            </button>
            ${(['Idle', 'Jog', 'Sprint', 'Pass', 'Shoot', 'CallForBall'] as AnimClipName[])
              .map((c) => `<button class="chip-btn" data-clip="${c}">${c}</button>`)
              .join('')}
          </div>
        </div>
        <div class="radar-box">
          ${this.buildRadarSvg(p, compare)}
          <div class="insp-actions">
            <button id="btn-hear-voice" class="btn-secondary">🔊 Hear Voice</button>
            <button id="btn-set-compare" class="btn-secondary">${
              this.comparePlayerId === p.id ? 'Clear Compare' : compare ? `Comparing vs ${compare.lastName}` : '⚖️ Set Compare'
            }</button>
          </div>
          <div class="recruit-row">
            <select id="sel-recruit-team">
              ${this.teams
                .map((t) => `<option value="${t.id}" ${t.id === this.selectedTeamId ? 'selected' : ''}>${t.name}</option>`)
                .join('')}
            </select>
            <button id="btn-recruit-player" class="btn-primary">+ Sign to Squad</button>
          </div>
        </div>
      </div>

      ${
        p.learnedTraits.length > 0
          ? `<div class="traits-banner">🧠 Learned Tactical Traits: ${p.learnedTraits
              .map((tr) => `<span class="trait-tag">${tr}</span>`)
              .join('')}</div>`
          : ''
      }

      <div class="stats-columns">
        ${keyStats
          .map(([label, key]) => {
            const val = p.attributes[key];
            const xp = Math.round(p.attributeXp[key] || 0);
            const barColor = val >= 82 ? '#22c55e' : val >= 72 ? '#38bdf8' : val >= 62 ? '#facc15' : '#94a3b8';
            return `
              <div class="stat-item" title="${xp}% XP toward +1 ${label}">
                <div class="stat-label-row"><span>${label}</span><strong>${val} <small class="xp-pct">+${xp}%</small></strong></div>
                <div class="stat-bar-bg"><div class="stat-bar-fill" style="width:${val}%;background:${barColor}"></div></div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    el.querySelector('#btn-hear-voice')?.addEventListener('click', () => {
      this.callbacks.onPreviewVoice(p);
      this.previewAthlete?.setClip('CallForBall', 1.0, true);
    });

    el.querySelector('#btn-set-compare')?.addEventListener('click', () => {
      this.comparePlayerId = this.comparePlayerId === p.id ? null : p.id;
      this.renderInspector(el);
    });

    el.querySelector('#btn-recruit-player')?.addEventListener('click', () => {
      const targetTeamId = (el.querySelector('#sel-recruit-team') as HTMLSelectElement).value;
      const targetTeam = this.teams.find((t) => t.id === targetTeamId);
      if (!targetTeam) return;

      // Remove from previous club if any
      for (const t of this.teams) {
        const sIdx = t.starterIds.indexOf(p.id);
        if (sIdx !== -1 && t.id !== targetTeam.id && t.subIds.length > 0) {
          const promoted = t.subIds.shift()!;
          t.starterIds[sIdx] = promoted;
        }
        t.subIds = t.subIds.filter((id) => id !== p.id);
      }

      if (!targetTeam.starterIds.includes(p.id) && !targetTeam.subIds.includes(p.id)) {
        if (targetTeam.starterIds.length < 11) {
          targetTeam.starterIds.push(p.id);
        } else {
          targetTeam.subIds.unshift(p.id);
        }
      }
      this.selectedTeamId = targetTeam.id;
      this.callbacks.onTeamsOrPlayersUpdated();
      this.renderInspector(el);
    });

    el.querySelector('#btn-toggle-face-zoom')?.addEventListener('click', () => {
      this.previewFaceCloseup = !this.previewFaceCloseup;
      this.renderInspector(el);
    });

    el.querySelectorAll('.chip-btn[data-clip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clip = btn.getAttribute('data-clip') as AnimClipName;
        const once = clip === 'Pass' || clip === 'Shoot' || clip === 'CallForBall';
        this.previewAthlete?.setClip(clip, 1.0, once);
      });
    });

    const mount = el.querySelector('#athlete-3d-mount') as HTMLElement;
    if (mount) {
      this.mount3dPreview(mount, p, club);
    }
  }

  private mount3dPreview(mount: HTMLElement, player: PlayerProfile, team: TeamConfig): void {
    this.disposePreview();
    const w = Math.max(200, mount.clientWidth || 230);
    const h = Math.max(220, mount.clientHeight || 250);

    this.previewScene = new THREE.Scene();
    this.previewCamera = new THREE.PerspectiveCamera(this.previewFaceCloseup ? 28 : 36, w / h, 0.1, 20);
    if (this.previewFaceCloseup) {
      const hScale = player.appearance.heightCm / 180.0;
      this.previewCamera.position.set(0, 1.60 * hScale, 0.82);
      this.previewCamera.lookAt(0, 1.59 * hScale, 0);
    } else {
      this.previewCamera.position.set(0, 1.12, 3.25);
      this.previewCamera.lookAt(0, 0.96, 0);
    }

    this.previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.previewRenderer.setSize(w, h);
    this.previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    mount.appendChild(this.previewRenderer.domElement);

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x14532d, 1.1);
    const dir = new THREE.DirectionalLight(0xffffff, 2.2);
    dir.position.set(2.5, 4, 3);
    const backLight = new THREE.DirectionalLight(0x38bdf8, 1.1);
    backLight.position.set(-2.5, 3, -3);
    this.previewScene.add(hemi, dir, backLight);

    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.74, 0.06, 32),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5, roughness: 0.35 })
    );
    disc.position.y = -0.03;
    this.previewScene.add(disc);

    this.previewAthlete = this.modelManager.spawnAthlete(
      player,
      team,
      player.primaryPosition === 'GK'
    );
    this.previewScene.add(this.previewAthlete.root);

    this.lastPreviewTime = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastPreviewTime) / 1000);
      this.lastPreviewTime = now;
      if (this.previewAthlete && this.previewRenderer && this.previewScene && this.previewCamera) {
        if (this.previewFaceCloseup) {
          // Gentle portrait head turn (-28 deg to +28 deg) so you inspect face, eyes & hair up close!
          this.previewAthlete.root.rotation.y = Math.sin(now * 0.0009) * 0.48;
        } else {
          this.previewAthlete.root.rotation.y += dt * 0.75;
        }
        this.previewAthlete.update(dt, this.previewCamera.position);
        if (this.previewFaceCloseup && this.previewAthlete.headBone) {
          // Frame the head where the animation actually puts it (the ready stance crouches and leans forward):
          // the head bone sits at the base of the skull, the face centre is ~10 cm above it.
          this.previewAthlete.root.updateMatrixWorld(true);
          const face = this.previewAthlete.headBone.getWorldPosition(this.previewFaceTarget);
          face.y += 0.1 * (player.appearance.heightCm / 180.0);
          const cam = this.previewCamera;
          const k = Math.min(1, dt * 4);
          cam.position.x += (face.x - cam.position.x) * k;
          cam.position.y += (face.y + 0.02 - cam.position.y) * k;
          cam.position.z += (face.z + 0.78 - cam.position.z) * k;
          cam.lookAt(face);
        }
        this.previewRenderer.render(this.previewScene, this.previewCamera);
        this.previewAnimId = requestAnimationFrame(loop);
      }
    };
    this.previewAnimId = requestAnimationFrame(loop);
  }

  public renderTeamBuilderTab(container: HTMLElement): void {
    this.disposePreview();
    const team = this.teams.find((t) => t.id === this.selectedTeamId) || this.teams[0];
    if (!team) return;

    const slots = getFormationSlots(team.formation, '11v11');

    container.innerHTML = `
      <div class="studio-grid">
        <div class="studio-left card-glass">
          <div class="team-top-bar">
            <select id="tb-team-select" class="team-select-lg">
              ${this.teams
                .map((t) => `<option value="${t.id}" ${t.id === team.id ? 'selected' : ''}>${t.name} (${t.shortName})</option>`)
                .join('')}
            </select>
            <button id="tb-new-team" class="btn-primary">+ Create New Club</button>
            <button id="tb-export-json" class="btn-secondary">💾 Export Save</button>
            <button id="tb-reset-career" class="btn-secondary" title="Reset 540 players & clubs">↺ Reset</button>
          </div>

          <div class="team-identity-grid">
            <label>Club Name
              <input id="tb-name" type="text" value="${team.name}" />
            </label>
            <label>3-Letter Code
              <input id="tb-short" type="text" maxlength="3" value="${team.shortName}" />
            </label>
            <label>Formation
              <select id="tb-formation">
                ${(['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '5-3-2'] as FormationId[])
                  .map((f) => `<option value="${f}" ${team.formation === f ? 'selected' : ''}>${f}</option>`)
                  .join('')}
              </select>
            </label>
            <label>Jersey Color
              <input id="tb-col1" type="color" value="${team.primaryColor}" />
            </label>
            <label>Trim Color
              <input id="tb-col2" type="color" value="${team.secondaryColor}" />
            </label>
            <label>Shorts Color
              <input id="tb-col3" type="color" value="${team.shortsColor}" />
            </label>
            <label>GK Kit
              <input id="tb-col-gk" type="color" value="${team.gkColor}" />
            </label>
          </div>

          <div class="tactics-sliders">
            <label>Defensive Line: <strong>${Math.round(team.tactics.defensiveLine * 100)}%</strong>
              <input id="tb-line" type="range" min="20" max="85" value="${Math.round(team.tactics.defensiveLine * 100)}" />
            </label>
            <label>Pressing Intensity: <strong>${Math.round(team.tactics.pressIntensity * 100)}%</strong>
              <input id="tb-press" type="range" min="15" max="95" value="${Math.round(team.tactics.pressIntensity * 100)}" />
            </label>
            <label>Build-up Tempo: <strong>${Math.round(team.tactics.tempo * 100)}%</strong>
              <input id="tb-tempo" type="range" min="20" max="95" value="${Math.round(team.tactics.tempo * 100)}" />
            </label>
            <label>Attacking Width: <strong>${Math.round(team.tactics.width * 100)}%</strong>
              <input id="tb-width" type="range" min="35" max="95" value="${Math.round(team.tactics.width * 100)}" />
            </label>
          </div>

          <div class="pitch-board">
            ${slots
              .map((slot, idx) => {
                const pid = team.starterIds[idx];
                const pl = this.players.find((x) => x.id === pid);
                // Map normalized slot (-1..+1 x, -1..+1 z) onto visual tactical board
                const leftPct = 50 + slot.normZ * 38;
                const topPct = 88 - ((slot.normX + 1) / 2) * 76;
                const activeCls = this.replacingSlotIndex === idx ? 'pitch-node-active' : '';
                return `
                  <div class="pitch-node ${activeCls}" data-slot="${idx}" style="left:${leftPct}%;top:${topPct}%">
                    <div class="node-shirt" style="background:${idx === 0 ? team.gkColor : team.primaryColor};border-color:${team.secondaryColor}">
                      ${pl ? pl.appearance.shirtNumber : idx + 1}
                    </div>
                    <div class="node-name">${pl ? `${pl.flag} ${pl.lastName}` : slot.role}</div>
                    <div class="node-meta">${slot.role} • <strong>${pl ? pl.overall : '--'}</strong></div>
                  </div>
                `;
              })
              .join('')}
          </div>
          <div class="hint-caption">Click any position on the pitch above to swap or draft a replacement from the 540-player pool on the right.</div>
        </div>

        <div class="studio-right card-glass">
          <h3>${
            this.replacingSlotIndex !== null
              ? `Select Player for Slot #${this.replacingSlotIndex + 1} (${slots[this.replacingSlotIndex]?.role})`
              : `${team.name} — Bench & Available Pool`
          }</h3>
          <input id="tb-pool-search" type="text" placeholder="Filter replacement by name, position, or nationality..." />
          <div id="tb-sub-list" class="sub-list"></div>
        </div>
      </div>
    `;

    const refreshPoolPicker = (query = '') => {
      const q = query.trim().toLowerCase();
      const targetRole = this.replacingSlotIndex !== null ? slots[this.replacingSlotIndex]?.role : null;

      const sorted = [...this.players]
        .filter((p) => {
          if (q) {
            return (
              p.fullName.toLowerCase().includes(q) ||
              p.nationality.toLowerCase().includes(q) ||
              p.primaryPosition.toLowerCase().includes(q)
            );
          }
          return true;
        })
        .sort((a, b) => {
          const aBench = team.subIds.includes(a.id) ? 1 : 0;
          const bBench = team.subIds.includes(b.id) ? 1 : 0;
          if (aBench !== bBench) return bBench - aBench;
          if (targetRole) {
            const aMatch = a.primaryPosition === targetRole ? 1 : 0;
            const bMatch = b.primaryPosition === targetRole ? 1 : 0;
            if (aMatch !== bMatch) return bMatch - aMatch;
          }
          return b.overall - a.overall;
        })
        .slice(0, 90);

      const listEl = container.querySelector('#tb-sub-list')!;
      listEl.innerHTML = sorted
        .map((p) => {
          const inXI = team.starterIds.includes(p.id);
          const onBench = team.subIds.includes(p.id);
          return `
            <div class="picker-row ${inXI ? 'picker-xi' : onBench ? 'picker-bench' : ''}" data-pid="${p.id}">
              <div>
                <span class="pos-pill pos-${p.primaryPosition}">${p.primaryPosition}</span>
                <strong>${p.flag} ${p.fullName}</strong>
                <small>(Age ${p.age} • POT ${p.potential})</small>
              </div>
              <div class="picker-right">
                ${inXI ? '<span class="tag-xi">Starting XI</span>' : onBench ? '<span class="tag-bench">Bench</span>' : ''}
                <span class="ovr-badge ${this.ovrClass(p.overall)}">${p.overall}</span>
                <button class="btn-mini">${this.replacingSlotIndex !== null ? 'Assign' : onBench ? 'Remove' : '+ Bench'}</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('.picker-row').forEach((row) => {
        row.querySelector('.btn-mini')?.addEventListener('click', () => {
          const pid = row.getAttribute('data-pid')!;
          if (this.replacingSlotIndex !== null) {
            const existingStarterIdx = team.starterIds.indexOf(pid);
            const displacedId = team.starterIds[this.replacingSlotIndex];
            if (existingStarterIdx !== -1) {
              team.starterIds[existingStarterIdx] = displacedId;
            } else {
              team.subIds = team.subIds.filter((id) => id !== pid);
              if (displacedId && !team.subIds.includes(displacedId)) {
                team.subIds.unshift(displacedId);
              }
            }
            team.starterIds[this.replacingSlotIndex] = pid;
            this.replacingSlotIndex = null;
          } else {
            if (team.subIds.includes(pid)) {
              team.subIds = team.subIds.filter((id) => id !== pid);
            } else if (!team.starterIds.includes(pid)) {
              team.subIds.push(pid);
            }
          }
          this.callbacks.onTeamsOrPlayersUpdated();
          this.renderTeamBuilderTab(container);
        });
      });
    };

    container.querySelector('#tb-team-select')?.addEventListener('change', (e) => {
      this.selectedTeamId = (e.target as HTMLSelectElement).value;
      this.replacingSlotIndex = null;
      this.renderTeamBuilderTab(container);
    });

    container.querySelector('#tb-new-team')?.addEventListener('click', () => {
      const usedIds = new Set(this.teams.flatMap((t) => t.starterIds));
      const roleTemplate: PositionCode[] = ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST'];
      const starters: string[] = [];
      for (const r of roleTemplate) {
        const pick =
          this.players.find((p) => !usedIds.has(p.id) && !starters.includes(p.id) && p.primaryPosition === r) ||
          this.players.find((p) => !starters.includes(p.id) && p.primaryPosition === r)!;
        if (pick) starters.push(pick.id);
      }
      const newClub: TeamConfig = {
        id: `team_custom_${Date.now()}`,
        name: `Custom FC ${this.teams.length + 1}`,
        shortName: `C${this.teams.length + 1}`,
        primaryColor: '#0284c7',
        secondaryColor: '#facc15',
        shortsColor: '#0f172a',
        gkColor: '#22c55e',
        crestStyle: 'shield',
        formation: '4-3-3',
        starterIds: starters,
        subIds: [],
        captainId: starters[2] || starters[0],
        tactics: { defensiveLine: 0.6, pressIntensity: 0.65, tempo: 0.7, width: 0.75 },
        isCustom: true,
      };
      this.teams.push(newClub);
      this.selectedTeamId = newClub.id;
      this.callbacks.onTeamsOrPlayersUpdated();
      this.renderTeamBuilderTab(container);
    });

    container.querySelector('#tb-export-json')?.addEventListener('click', () => this.callbacks.onExportCareer());
    container.querySelector('#tb-reset-career')?.addEventListener('click', () => this.callbacks.onResetCareer());

    const bindTeamField = (sel: string, updater: (val: string) => void, rerender = false) => {
      const el = container.querySelector(sel) as HTMLInputElement | HTMLSelectElement;
      el?.addEventListener('change', () => {
        updater(el.value);
        this.callbacks.onTeamsOrPlayersUpdated();
        if (rerender) this.renderTeamBuilderTab(container);
      });
    };

    bindTeamField('#tb-name', (v) => (team.name = v.trim() || team.name), true);
    bindTeamField('#tb-short', (v) => (team.shortName = (v.trim() || 'FC').toUpperCase().slice(0, 3)), true);
    bindTeamField('#tb-formation', (v) => (team.formation = v as FormationId), true);
    bindTeamField('#tb-col1', (v) => (team.primaryColor = v), true);
    bindTeamField('#tb-col2', (v) => (team.secondaryColor = v), true);
    bindTeamField('#tb-col3', (v) => (team.shortsColor = v), true);
    bindTeamField('#tb-col-gk', (v) => (team.gkColor = v), true);
    bindTeamField('#tb-line', (v) => (team.tactics.defensiveLine = Number(v) / 100), true);
    bindTeamField('#tb-press', (v) => (team.tactics.pressIntensity = Number(v) / 100), true);
    bindTeamField('#tb-tempo', (v) => (team.tactics.tempo = Number(v) / 100), true);
    bindTeamField('#tb-width', (v) => (team.tactics.width = Number(v) / 100), true);

    container.querySelectorAll('.pitch-node').forEach((node) => {
      node.addEventListener('click', () => {
        const idx = Number(node.getAttribute('data-slot'));
        this.replacingSlotIndex = this.replacingSlotIndex === idx ? null : idx;
        this.renderTeamBuilderTab(container);
      });
    });

    const poolSearch = container.querySelector('#tb-pool-search') as HTMLInputElement;
    poolSearch?.addEventListener('input', () => refreshPoolPicker(poolSearch.value));

    refreshPoolPicker();
  }
}
