import './styles/main.css';
import {
  CameraMode,
  ControlMode,
  LightingPreset,
  MatchFormat,
  PostMatchReport,
  VoiceLanguage,
} from './types/game';
import {
  createFreshCareerState,
  loadOrCreateCareerState,
  saveCareerState,
  SavedCareerState,
} from './data/storage';
import { PITCH_LENGTH, PITCH_WIDTH, StadiumRenderer } from './rendering/StadiumRenderer';
import { AthleteModelManager } from './rendering/AthleteModelManager';
import { MatchSoundEngine } from './audio/MatchSoundEngine';
import { SkillLearningEngine } from './progression/SkillLearningEngine';
import { MatchEngine } from './engine/MatchEngine';
import { TrainingSession } from './engine/TrainingSession';
import { InputController } from './engine/InputController';
import { TouchControls, isTouchDevice } from './ui/TouchControls';
import { VoiceCoachSystem } from './voice/VoiceCoachSystem';
import { ScoutingAndTeamStudio } from './ui/ScoutingAndTeamStudio';
import { buildShieldSvgHtml, TransferAndUniformStudio } from './ui/TransferAndUniformStudio';
import { deriveTeamShortCode } from './data/worldPlayers200';
import { addAliases, aliasFromHeard, clearAliases, getAliases } from './voice/nameAliases';
import { matchName } from './voice/NameMatcher';

const CAMERA_MODES: CameraMode[] = ['broadcast', 'follow', 'closeup', 'tactical', 'sideline'];

class SoccerGameApp {
  private state!: SavedCareerState;
  private stadium!: StadiumRenderer;
  private modelManager = new AthleteModelManager();
  private sound = new MatchSoundEngine();
  private learning!: SkillLearningEngine;
  private match!: MatchEngine;
  private input!: InputController;
  private voice!: VoiceCoachSystem;
  private studio!: ScoutingAndTeamStudio;
  private transferStudio!: TransferAndUniformStudio;

  private inActiveMatch = false;
  private training!: TrainingSession;
  private inTraining = false;
  private trainingPanel: HTMLElement | null = null;
  /** "Teach a name": id null = waiting for the coach to pick the player; then his name is listened for 3 times */
  private teach: { id: string | null; attempts: string[]; aliases: string[]; timer: number } | null = null;
  /** voice settings before training forced speech on (restored when training ends) */
  private trainingVoiceRestore: { enabled: boolean; ttsVolume: number; language: VoiceLanguage; langChanged: boolean } | null = null;
  /** on-screen joystick + buttons, created only on touch devices */
  private touch: TouchControls | null = null;
  private touchHubEl: HTMLElement | null = null;
  private touchModalEl: HTMLElement | null = null;
  private currentHubTab = 'transfers';
  private lastFrameTime = performance.now();
  private lastScorebugKey = '';
  private minimapFrameSkip = 0;

  public async boot(): Promise<void> {
    const container = document.getElementById('canvas-container')!;
    this.stadium = new StadiumRenderer(container);

    const [loadedState] = await Promise.all([
      loadOrCreateCareerState(),
      this.modelManager.loadBaseAssets(),
      this.stadium.waitUntilReady(),
    ]);
    this.state = loadedState;
    this.sound.setVolume(this.state.voiceSettings.stadiumAudioVolume);

    this.learning = new SkillLearningEngine((msg, isLevelUp) => this.pushXpToast(msg, isLevelUp));

    this.match = new MatchEngine(
      this.stadium,
      this.modelManager,
      this.sound,
      this.learning,
      {
        onScoreOrClockUpdate: (hs, as, min, poss) => this.updateScorebug(hs, as, min, poss),
        onGoalBanner: (scorer, team) =>
          this.showGoalBanner(
            `${scorer.flag} #${scorer.appearance.shirtNumber} ${scorer.fullName}`,
            team.name,
            team.shortName,
            team.primaryColor,
            team.secondaryColor
          ),
        onMatchEnded: () => this.finishMatchAndShowReport(),
      }
    );

    this.voice = new VoiceCoachSystem(this.state.voiceSettings, this.sound, {
      onMicStateChange: (listening, interim) => this.updateVoiceMicUi(listening, interim),
      onSpeechRecognized: (recognizedText, isFinal) => {
        if (!this.state.voiceSettings.enabled) return;
        const recLabel = document.getElementById('hud-speech-rec-label');
        if (recLabel) {
          recLabel.textContent = isFinal ? recognizedText : `${recognizedText} …`;
        }
      },
      onTtsSpoken: (ttsText, speakerLabel) => {
        if (!this.state.voiceSettings.enabled) return;
        const ttsLabel = document.getElementById('hud-tts-reply-label');
        if (ttsLabel) {
          ttsLabel.classList.remove('hidden');
          ttsLabel.textContent = speakerLabel ? `${speakerLabel}: ${ttsText}` : ttsText;
        }
      },
      onCommandParsed: (cmd, responder, reply) => {
        const txEl = document.getElementById('vc-transcript');
        if (txEl && cmd) {
          txEl.textContent = `You: "${cmd.rawText}"  →  [${cmd.intent}]`;
        }
        const repEl = document.getElementById('vc-reply');
        if (repEl) {
          repEl.classList.remove('hidden');
          repEl.textContent = responder
            ? `📻 #${responder.profile.appearance.shirtNumber} ${responder.profile.lastName}: "${reply}"`
            : `🤖 AI: "${reply}"`;
        }
      },
    });

    this.voice.bindMatchCommandHandler((spoken, alternatives) => this.dispatchVoiceText(spoken, alternatives));

    this.training = new TrainingSession(
      this.stadium,
      this.modelManager,
      this.voice,
      () => this.state.voiceSettings,
      this.match.ball.mesh,
      {
        onStatus: (text) => {
          const el = document.getElementById('tp-status');
          if (el) el.textContent = text;
        },
        onRosterChanged: () => this.renderTrainingRoster(),
      }
    );

    this.input = new InputController({
      onToggleControlMode: () => {
        if (!this.inActiveMatch) return;
        const next: ControlMode =
          this.match.settings.controlMode === 'hybrid' ? 'coach_only' : 'hybrid';
        this.match.setControlMode(next);
        this.syncModeButtons();
      },
      onSelectCamera: (cam) => {
        if (!this.inActiveMatch) return;
        this.match.settings.cameraMode = cam;
        this.state.matchSettings.cameraMode = cam;
        this.syncModeButtons();
      },
    });

    if (isTouchDevice()) {
      this.touch = new TouchControls(this.input, () => (this.state.voiceSettings.language === 'tr' ? 'tr' : 'en'));
    }

    this.studio = new ScoutingAndTeamStudio(
      this.state.players,
      this.state.teams,
      this.modelManager,
      {
        onTeamsOrPlayersUpdated: () => {
          saveCareerState(this.state);
        },
        onPreviewVoice: (player) => {
          const line =
            this.state.voiceSettings.language === 'tr'
              ? `Sahaya çıkmaya hazırım hocam! Ben ${player.fullName}, ${player.primaryPosition} mevkisinde görev bekliyorum!`
              : `Ready for action Coach! ${player.fullName}, ${player.primaryPosition}, reporting in!`;
          this.voice.speakPlayerVoice(player, line);
        },
        onExportCareer: () => {
          const blob = new Blob([JSON.stringify(this.state, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `ai-voice-soccer-save-${Date.now()}.json`;
          a.click();
        },
        onResetCareer: async () => {
          this.state = await createFreshCareerState();
          this.studio.updateData(this.state.players, this.state.teams);
          this.transferStudio.updateState(this.state);
          this.renderHubTab(this.currentHubTab);
        },
      }
    );

    this.transferStudio = new TransferAndUniformStudio(
      this.state,
      this.modelManager,
      {
        onStateChanged: () => {
          this.studio.updateData(this.state.players, this.state.teams);
          saveCareerState(this.state);
        },
        onTeamNamesUpdated: () => {
          this.refreshTeamBrandingEverywhere();
        },
        onStartMatchWithSquad: () => {
          saveCareerState(this.state);
          this.launchMatch();
        },
        onStartTraining: () => {
          saveCareerState(this.state);
          this.launchTraining();
        },
      }
    );

    this.bindHubNavigation();
    this.bindHudButtons();
    this.syncLanguageUi();
    this.syncSpeechToggleUi();
    this.syncOffsideToggleUi();
    window.addEventListener('keydown', (ev) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.code === 'Escape' && !ev.repeat) {
        this.toggleHubDrawer();
        return;
      }
      if (!this.inActiveMatch) return;
      if (ev.code === 'KeyV' && !ev.repeat) {
        this.toggleInstantReplay();
        return;
      }
      if (ev.code === 'KeyM' && !ev.repeat) {
        this.stadium.triggerMexicanWave(1.75);
        this.sound.triggerCrowdReaction('wave');
        this.pushXpToast(
          this.state.voiceSettings.language === 'tr'
            ? '🌊 360° Stadyum Meksika Dalgası!'
            : '🌊 360° Stadium Mexican Wave!',
          false
        );
      }
    });

    // Start background match stadium & open the $500M Dual-Panel Transfer & 50-Uniform Selection Studio so user can pick their 20 stars & kit!
    this.launchMatch();
    this.currentHubTab = 'transfers';
    this.toggleHubDrawer(true);

    this.lastFrameTime = performance.now();
    requestAnimationFrame(this.animate);
  }

  private dispatchVoiceText(text: string, alternatives: string[] = []): void {
    if (this.inTraining && this.teach?.id) {
      this.captureTeachAttempt(text, alternatives);
      return;
    }
    if (this.inTraining) {
      const recLabel = document.getElementById('hud-speech-rec-label');
      if (recLabel) recLabel.textContent = text;
      this.training.handleSpeech(text, alternatives);
      return;
    }
    if (!this.inActiveMatch) return;
    const homeEntities = this.match.entities.filter((e) => e.teamSide === 'home');
    const matchMinute = Math.min(
      90,
      Math.floor((this.match.matchSecondsElapsed / Math.max(1, this.match.totalRealMatchSeconds)) * 90)
    );
    const homePossessionPct = Math.round(
      (this.match.homePossessionTime /
        Math.max(1, this.match.homePossessionTime + this.match.awayPossessionTime)) *
        100
    );
    const selectedPlayer =
      homeEntities.find((e) => e.profile.id === this.match.controlledPlayerId) || null;

    this.voice.processSpokenText(
      text,
      homeEntities,
      {
        homeTeamName: this.match.homeTeam?.name || 'Home Team',
        awayTeamName: this.match.awayTeam?.name || 'Opponent Team',
        homeScore: this.match.homeScore,
        awayScore: this.match.awayScore,
        matchMinute,
        homePossessionPct,
        homeShots: this.match.homeShots,
        awayShots: this.match.awayShots,
        formation: this.match.homeTeam?.formation || '4-3-3',
        selectedPlayer,
        allEntities: this.match.entities,
      },
      (cmd) => this.match.applyVoiceCommand(cmd)
    );
  }

  private bindHubNavigation(): void {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const tab = btn.getAttribute('data-tab')!;
        this.currentHubTab = tab;
        this.renderHubTab(tab);
      });
    });
  }

  private toggleOverlayWindow(winId: string, btnId: string): void {
    const win = document.getElementById(winId);
    const btn = document.getElementById(btnId);
    if (!win) return;
    const nowHidden = win.classList.toggle('hidden');
    btn?.classList.toggle('active-win', !nowHidden);
  }

  private toggleHubDrawer(forceOpen?: boolean): void {
    const hdr = document.getElementById('hub-header')!;
    const cnt = document.getElementById('hub-content')!;
    const btn = document.getElementById('btn-toggle-hub');
    const shouldOpen = forceOpen !== undefined ? forceOpen : hdr.classList.contains('hidden');

    if (shouldOpen) {
      hdr.classList.remove('hidden');
      cnt.classList.remove('hidden');
      btn?.classList.add('active-win');
      if (this.inActiveMatch) {
        this.match.isPaused = true;
      }
      this.renderHubTab(this.currentHubTab);
    } else {
      this.studio.disposePreview();
      this.transferStudio?.disposePreview();
      hdr.classList.add('hidden');
      cnt.classList.add('hidden');
      btn?.classList.remove('active-win');
      if (this.inActiveMatch) {
        this.match.isPaused = false;
      }
    }
  }

  private syncLanguageUi(): void {
    const isTr = this.state.voiceSettings.language === 'tr';
    const langBtn = document.getElementById('hud-lang-btn');
    if (langBtn) {
      langBtn.textContent = isTr ? '🇹🇷 TR' : '🇬🇧 EN';
    }
    const pttBtn = document.getElementById('btn-ptt');
    if (pttBtn) {
      pttBtn.textContent = isTr ? '🔴 Sürekli Dinleme Aktif' : '🔴 Continuous Mic Active';
    }
    const recLabel = document.getElementById('hud-speech-rec-label');
    if (recLabel && (recLabel.textContent?.startsWith('🎙️') || !recLabel.textContent)) {
      recLabel.textContent = isTr
        ? '🎙️ Sürekli Ses Tanıma (TR / EN): Dinliyor...'
        : '🎙️ Continuous Speech (TR / EN): Listening...';
    }
    const statusEl = document.getElementById('vc-status');
    if (statusEl) {
      statusEl.textContent = isTr
        ? 'Sürekli Dinleme • Türkçe veya İngilizce konuşun'
        : 'Continuous Mic • Speak Turkish or English anytime';
    }
    const txEl = document.getElementById('vc-transcript');
    if (txEl && !txEl.textContent?.startsWith('You:') && !txEl.textContent?.startsWith('Sen:')) {
      txEl.textContent = isTr
        ? 'Örnek: "Savunma arkasına koş!", "Bana pas ver!", "Şut çek!", "Önde pres yap!", "Orta aç!"'
        : 'Try: "Make a run in behind!", "Pass to me!", "Shoot now!", "Everyone press high!", "Cross it!"';
    }
    const inputEl = document.getElementById('vc-text-input') as HTMLInputElement | null;
    if (inputEl) {
      inputEl.placeholder = isTr
        ? 'Oyunculara Türkçe veya İngilizce taktik yazın...'
        : 'Type coaching instruction (English or Türkçe)...';
    }

    const chipsWrap = document.getElementById('quick-voice-chips');
    if (chipsWrap) {
      const chips = isTr
        ? [
            { cmd: 'Savunma arkasına koş!', label: '🏃 Arkaya Koş' },
            { cmd: 'Kanattan bindir!', label: '⚡ Bindirme' },
            { cmd: 'Bana pas ver!', label: '👟 Pas Ver' },
            { cmd: 'Kaleye şut çek!', label: '🎯 Şut Çek!' },
            { cmd: 'Ceza sahasına orta aç!', label: '📐 Orta Aç' },
            { cmd: 'Herkes önde pres yapsın!', label: '🔥 Şok Pres' },
            { cmd: 'Sakin top çevirin', label: '🧘 Top Çevir' },
          ]
        : [
            { cmd: 'Make a run in behind!', label: '🏃 Run Behind' },
            { cmd: 'Overlap on the wing!', label: '⚡ Overlap' },
            { cmd: 'Pass to me!', label: '👟 Pass Here' },
            { cmd: 'Take the shot!', label: '🎯 Shoot!' },
            { cmd: 'Whip a cross into the box!', label: '📐 Cross It' },
            { cmd: 'Everyone press high!', label: '🔥 High Press' },
            { cmd: 'Calm down keep possession', label: '🧘 Hold Ball' },
          ];

      chipsWrap.innerHTML = chips
        .map((c) => `<button type="button" class="q-chip" data-cmd="${c.cmd}">${c.label}</button>`)
        .join('');
      chipsWrap.querySelectorAll('.q-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const cmd = chip.getAttribute('data-cmd')!;
          this.dispatchVoiceText(cmd);
        });
      });
    }
  }

  private syncSpeechToggleUi(): void {
    const enabled = Boolean(this.state.voiceSettings.enabled);
    const isTr = this.state.voiceSettings.language === 'tr';
    const toggleBtn = document.getElementById('hud-speech-toggle-btn');
    if (toggleBtn) {
      toggleBtn.classList.toggle('speech-on', enabled);
      toggleBtn.classList.toggle('speech-off', !enabled);
      toggleBtn.textContent = enabled
        ? isTr
          ? '🔊 Konuşma: AÇIK'
          : '🔊 Speech: ON'
        : isTr
        ? '🔇 Konuşma: KAPALI'
        : '🔇 Speech: OFF';
    }

    const subtitlesWrap = document.getElementById('bottom-voice-subtitles');
    const ttsLabel = document.getElementById('hud-tts-reply-label');
    if (subtitlesWrap) {
      subtitlesWrap.classList.toggle('hidden', !enabled);
    }
    if (!enabled && ttsLabel) {
      ttsLabel.classList.add('hidden');
      ttsLabel.textContent = '';
    }

    if (!enabled) {
      this.updateVoiceMicUi(false, isTr ? 'Konuşma devre dışı' : 'Speech disabled');
    }
  }

  private refreshTeamBrandingEverywhere(): void {
    const ms = this.state.matchSettings;
    const home = this.state.teams.find((t) => t.id === ms.homeTeamId) || this.state.teams[0];
    const away = this.state.teams.find((t) => t.id === ms.awayTeamId) || this.state.teams[1];
    if (!home || !away) return;

    const homeColEl = document.getElementById('sb-home-col') as HTMLElement | null;
    const awayColEl = document.getElementById('sb-away-col') as HTMLElement | null;
    const homeCodeEl = document.getElementById('sb-home-code');
    const awayCodeEl = document.getElementById('sb-away-code');
    const homeCrestEl = document.getElementById('sb-home-crest');
    const awayCrestEl = document.getElementById('sb-away-crest');
    const homeWrap = document.getElementById('sb-home') as HTMLElement | null;
    const awayWrap = document.getElementById('sb-away') as HTMLElement | null;

    if (homeColEl) homeColEl.style.background = home.primaryColor;
    if (awayColEl) awayColEl.style.background = away.primaryColor;
    if (homeCodeEl) homeCodeEl.textContent = home.name.toUpperCase();
    if (awayCodeEl) awayCodeEl.textContent = away.name.toUpperCase();
    if (homeCrestEl) {
      homeCrestEl.innerHTML = buildShieldSvgHtml(home.primaryColor, home.secondaryColor, home.shortName, 26);
    }
    if (awayCrestEl) {
      awayCrestEl.innerHTML = buildShieldSvgHtml(away.primaryColor, away.secondaryColor, away.shortName, 26);
    }
    if (homeWrap) {
      homeWrap.style.background = `linear-gradient(90deg, ${home.primaryColor}44, rgba(15,23,42,0.75))`;
    }
    if (awayWrap) {
      awayWrap.style.background = `linear-gradient(270deg, ${away.primaryColor}44, rgba(15,23,42,0.75))`;
    }

    const poss =
      this.match && this.match.homePossessionTime + this.match.awayPossessionTime > 0
        ? Math.round(
            (this.match.homePossessionTime /
              (this.match.homePossessionTime + this.match.awayPossessionTime)) *
              100
          )
        : 50;
    const min =
      this.match && this.match.totalRealMatchSeconds > 0
        ? Math.min(
            90,
            Math.floor((this.match.matchSecondsElapsed / Math.max(1, this.match.totalRealMatchSeconds)) * 90)
          )
        : 0;

    this.stadium.updateStadiumScreens(
      home.shortName,
      home.primaryColor,
      away.shortName,
      away.primaryColor,
      this.match?.homeScore || 0,
      this.match?.awayScore || 0,
      min,
      poss,
      undefined,
      home.name,
      away.name,
      home.secondaryColor,
      away.secondaryColor
    );
  }

  private syncOffsideToggleUi(): void {
    const enabled = this.state.matchSettings.offsideEnabled !== false;
    const btn = document.getElementById('hud-offside-btn');
    if (btn) {
      btn.classList.toggle('speech-on', enabled);
      btn.classList.toggle('speech-off', !enabled);
      btn.textContent = enabled ? '🚩 Offside: ON' : '🚩 Offside: OFF';
    }
  }

  /** V key / REPLAY button: start an instant replay of the last 8 s, or skip the running one. */
  private toggleInstantReplay(): void {
    if (!this.inActiveMatch || !this.match) return;
    const tr = this.state.voiceSettings.language === 'tr';
    if (this.match.replay.isActive) {
      this.match.skipReplay();
    } else if (!this.match.requestReplay()) {
      this.pushXpToast(tr ? '⏪ Şu an replay gösterilemiyor' : '⏪ Replay not available right now', false);
    }
  }

  private bindHudButtons(): void {
    document.getElementById('hud-replay-btn')?.addEventListener('click', (ev) => {
      this.toggleInstantReplay();
      (ev.currentTarget as HTMLElement).blur();
    });
    document.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement | null)?.closest?.('#replay-banner')) this.match?.skipReplay();
    });
    document.getElementById('hud-offside-btn')?.addEventListener('click', (ev) => {
      const enabled = this.state.matchSettings.offsideEnabled !== false;
      this.state.matchSettings.offsideEnabled = !enabled;
      if (this.match?.settings) {
        this.match.settings.offsideEnabled = !enabled;
      }
      this.syncOffsideToggleUi();
      saveCareerState(this.state);
      (ev.currentTarget as HTMLElement).blur();
      this.pushXpToast(!enabled ? '🚩 Offside rule: ENABLED' : '🚩 Offside rule: DISABLED', false);
    });
    document.getElementById('hud-speech-toggle-btn')?.addEventListener('click', () => {
      const nextEnabled = !this.state.voiceSettings.enabled;
      this.state.voiceSettings.enabled = nextEnabled;
      this.voice.setSpeechEnabled(nextEnabled);
      this.syncSpeechToggleUi();
      saveCareerState(this.state);
      if (this.currentHubTab === 'voice-settings' && !document.getElementById('hub-content')?.classList.contains('hidden')) {
        this.renderHubTab('voice-settings');
      }
      const isTr = this.state.voiceSettings.language === 'tr';
      this.pushXpToast(
        nextEnabled
          ? isTr
            ? '🔊 Ses Tanıma ve Konuşma (TTS): Aktif'
            : '🔊 Speech Recognition & TTS: Enabled'
          : isTr
          ? '🔇 Ses Tanıma ve Konuşma (TTS): Kapatıldı'
          : '🔇 Speech Functionalities: Disabled',
        false
      );
    });

    document.getElementById('btn-toggle-voice')?.addEventListener('click', () => {
      this.toggleOverlayWindow('win-voice', 'btn-toggle-voice');
    });
    document.getElementById('btn-toggle-radar')?.addEventListener('click', () => {
      this.toggleOverlayWindow('win-radar', 'btn-toggle-radar');
    });
    document.getElementById('btn-toggle-player')?.addEventListener('click', () => {
      this.toggleOverlayWindow('win-player', 'btn-toggle-player');
    });
    document.getElementById('btn-open-transfers')?.addEventListener('click', () => {
      this.currentHubTab = 'transfers';
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-tab') === 'transfers');
      });
      this.toggleHubDrawer(true);
    });
    document.getElementById('btn-toggle-hub')?.addEventListener('click', () => {
      this.toggleHubDrawer();
    });
    document.getElementById('btn-close-hub')?.addEventListener('click', () => {
      this.toggleHubDrawer(false);
    });

    document.querySelectorAll('.win-close-x').forEach((xBtn) => {
      xBtn.addEventListener('click', () => {
        const targetId = xBtn.getAttribute('data-close');
        if (targetId === 'win-voice') this.toggleOverlayWindow('win-voice', 'btn-toggle-voice');
        else if (targetId === 'win-radar') this.toggleOverlayWindow('win-radar', 'btn-toggle-radar');
        else if (targetId === 'win-player') this.toggleOverlayWindow('win-player', 'btn-toggle-player');
      });
    });

    document.getElementById('hud-lang-btn')?.addEventListener('click', () => {
      const nextLang: VoiceLanguage = this.state.voiceSettings.language === 'tr' ? 'en' : 'tr';
      this.state.voiceSettings.language = nextLang;
      this.voice.setLanguage(nextLang);
      // training runs in English unless the coach picks a language here; that choice then stays after training
      if (this.trainingVoiceRestore) this.trainingVoiceRestore.langChanged = true;
      saveCareerState(this.state);
      this.syncLanguageUi();
      this.syncSpeechToggleUi();
      if (this.inTraining) this.showTrainingPanel();
      this.pushXpToast(
        nextLang === 'tr'
          ? '🇹🇷 Ses Tanıma ve Oyuncu Konuşması: Türkçe'
          : '🇬🇧 Speech Recognition & Player TTS: English',
        false
      );
    });

    document.getElementById('hud-mode-btn')?.addEventListener('click', () => {
      const next: ControlMode =
        this.match.settings.controlMode === 'hybrid' ? 'coach_only' : 'hybrid';
      this.match.setControlMode(next);
      this.syncModeButtons();
    });

    document.getElementById('hud-cam-btn')?.addEventListener('click', () => {
      const idx = CAMERA_MODES.indexOf(this.match.settings.cameraMode);
      const next = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
      this.match.settings.cameraMode = next;
      this.syncModeButtons();
    });

    document.getElementById('hud-end-btn')?.addEventListener('click', () => {
      this.finishMatchAndShowReport();
    });

    const form = document.getElementById('vc-text-form') as HTMLFormElement;
    const input = document.getElementById('vc-text-input') as HTMLInputElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value.trim()) {
        this.dispatchVoiceText(input.value.trim());
        input.value = '';
        input.blur();
      }
    });
  }

  private renderHubTab(tab: string): void {
    const content = document.getElementById('hub-content')!;
    this.studio.disposePreview();
    this.transferStudio?.disposePreview();

    if (tab === 'transfers') {
      this.transferStudio.render(content);
      return;
    }
    if (tab === 'scouting') {
      this.studio.renderScoutingTab(content);
      return;
    }
    if (tab === 'team-builder') {
      this.studio.renderTeamBuilderTab(content);
      return;
    }
    if (tab === 'voice-settings') {
      this.renderVoiceSettingsTab(content);
      return;
    }

    // Default: Match Kickoff Setup
    const ms = this.state.matchSettings;
    const home = this.state.teams.find((t) => t.id === ms.homeTeamId) || this.state.teams[0];
    const away = this.state.teams.find((t) => t.id === ms.awayTeamId) || this.state.teams[1];

    const calcTeamOvr = (starterIds: string[]) => {
      const list = starterIds
        .map((id) => this.state.players.find((p) => p.id === id)?.overall || 70);
      return Math.round(list.reduce((a, b) => a + b, 0) / Math.max(1, list.length));
    };

    content.innerHTML = `
      <div class="kickoff-layout card-glass">
        <div class="versus-row">
          <div class="team-card-pick">
            <label>Your Club (Coach & Direct Control)
              <select id="ko-home">
                ${this.state.teams
                  .map((t) => `<option value="${t.id}" ${t.id === home.id ? 'selected' : ''}>${t.name} (${t.formation} • OVR ${calcTeamOvr(t.starterIds)})</option>`)
                  .join('')}
              </select>
            </label>
          </div>
          <div class="vs-badge">VS</div>
          <div class="team-card-pick">
            <label>Opponent Club
              <select id="ko-away">
                ${this.state.teams
                  .map((t) => `<option value="${t.id}" ${t.id === away.id ? 'selected' : ''}>${t.name} (${t.formation} • OVR ${calcTeamOvr(t.starterIds)})</option>`)
                  .join('')}
              </select>
            </label>
          </div>
        </div>

        <div class="match-options-grid">
          <label>Match Format
            <select id="ko-format">
              <option value="11v11" ${ms.format === '11v11' ? 'selected' : ''}>11 vs 11 (Full Regulation)</option>
              <option value="7v7" ${ms.format === '7v7' ? 'selected' : ''}>7 vs 7 (Fast Tactical)</option>
              <option value="5v5" ${ms.format === '5v5' ? 'selected' : ''}>5 vs 5 (High-Touch Skill Drill)</option>
            </select>
          </label>
          <label>Gameplay Mode (Toggle Live with 'C')
            <select id="ko-mode">
              <option value="hybrid" ${ms.controlMode === 'hybrid' ? 'selected' : ''}>Simultaneous Player Control + Voice Coach</option>
              <option value="coach_only" ${ms.controlMode === 'coach_only' ? 'selected' : ''}>Sideline Manager / Voice Coach Only</option>
            </select>
          </label>
          <label>Camera Angle (Cycle Live with 1-5)
            <select id="ko-cam">
              <option value="broadcast" ${ms.cameraMode === 'broadcast' ? 'selected' : ''}>TV Broadcast Stadium (1)</option>
              <option value="follow" ${ms.cameraMode === 'follow' ? 'selected' : ''}>Third-Person Action Follow (2)</option>
              <option value="tactical" ${ms.cameraMode === 'tactical' ? 'selected' : ''}>Overhead Tactical Analyst (3)</option>
              <option value="sideline" ${ms.cameraMode === 'sideline' ? 'selected' : ''}>Touchline Manager Dugout (4)</option>
              <option value="closeup" ${ms.cameraMode === 'closeup' ? 'selected' : ''}>Player Close-Up, Mid Shot (5)</option>
            </select>
          </label>
          <label>Stadium Atmosphere & Lighting
            <select id="ko-light">
              <option value="floodlight_night" ${ms.lighting === 'floodlight_night' ? 'selected' : ''}>Champions Floodlight Night</option>
              <option value="golden_dusk" ${ms.lighting === 'golden_dusk' ? 'selected' : ''}>Golden Hour Sunset</option>
              <option value="sunny_day" ${ms.lighting === 'sunny_day' ? 'selected' : ''}>Clear Sunny Afternoon</option>
            </select>
          </label>
          <label>Match Duration
            <select id="ko-dur">
              <option value="3" ${ms.halfDurationMinutes === 3 ? 'selected' : ''}>3 Minutes (Quick Match)</option>
              <option value="5" ${ms.halfDurationMinutes === 5 ? 'selected' : ''}>5 Minutes (Standard)</option>
              <option value="8" ${ms.halfDurationMinutes === 8 ? 'selected' : ''}>8 Minutes (Extended)</option>
            </select>
          </label>
          <label>Voice Mic Status
            <input type="text" readonly value="${
              this.voice.isSpeechSupported
                ? '✅ Web Speech STT + Multi-Voice TTS Ready'
                : '⌨️ Quick-Chip & Text Coaching Ready'
            }" />
          </label>
        </div>

        <button id="btn-start-match" class="btn-kickoff">⚽ KICK OFF MATCH</button>
      </div>
    `;

    content.querySelector('#ko-light')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as LightingPreset;
      this.state.matchSettings.lighting = val;
      this.stadium.applyLightingPreset(val);
    });

    content.querySelector('#btn-start-match')?.addEventListener('click', () => {
      const homeId = (content.querySelector('#ko-home') as HTMLSelectElement).value;
      let awayId = (content.querySelector('#ko-away') as HTMLSelectElement).value;
      if (awayId === homeId) {
        awayId = this.state.teams.find((t) => t.id !== homeId)!.id;
      }
      ms.homeTeamId = homeId;
      ms.awayTeamId = awayId;
      ms.format = (content.querySelector('#ko-format') as HTMLSelectElement).value as MatchFormat;
      ms.controlMode = (content.querySelector('#ko-mode') as HTMLSelectElement).value as ControlMode;
      ms.cameraMode = (content.querySelector('#ko-cam') as HTMLSelectElement).value as CameraMode;
      ms.lighting = (content.querySelector('#ko-light') as HTMLSelectElement).value as LightingPreset;
      ms.halfDurationMinutes = Number((content.querySelector('#ko-dur') as HTMLSelectElement).value);

      saveCareerState(this.state);
      this.launchMatch();
    });
  }

  private renderVoiceSettingsTab(container: HTMLElement): void {
    const vs = this.state.voiceSettings;
    container.innerHTML = `
      <div class="kickoff-layout card-glass">
        <h2 style="margin-bottom:14px">🎙️ Free Voice Recognition, AI Tactical Brain & TTS Settings</h2>
        <div class="match-options-grid">
          <label>Voice Coaching & Spoken Replies
            <select id="vs-enabled">
              <option value="true" ${vs.enabled ? 'selected' : ''}>Enabled</option>
              <option value="false" ${!vs.enabled ? 'selected' : ''}>Muted</option>
            </select>
          </label>
          <label>Speech Recognition & Player TTS Language
            <select id="vs-lang">
              <option value="tr" ${vs.language === 'tr' ? 'selected' : ''}>🇹🇷 Türkçe (tr-TR Speech Rec + Türkçe TTS)</option>
              <option value="en" ${vs.language !== 'tr' ? 'selected' : ''}>🇬🇧 English (en-US Speech Rec + Multi-Accent TTS)</option>
            </select>
          </label>
          <label>Microphone Mode
            <select id="vs-cont" disabled>
              <option value="true" selected>Continuous Hands-Free Speech Recognition (Always On)</option>
            </select>
          </label>
          <label>${vs.language === 'tr' ? 'Oyuncu sesleri' : 'Player voices'}
            <select id="vs-neural">
              <option value="true" ${vs.useLocalNeuralTts ? 'selected' : ''}>${vs.language === 'tr' ? 'Aksanlı nöral sesler (sunucu) + tarayıcı yedeği' : 'Neural accented voices (server) + browser fallback'}</option>
              <option value="false" ${!vs.useLocalNeuralTts ? 'selected' : ''}>${vs.language === 'tr' ? 'Yalnızca tarayıcı sesleri' : 'Browser voices only'}</option>
            </select>
          </label>
          <label>General AI Brain (All Topics ≤20 Words)
            <select id="vs-ollama">
              <option value="false" ${!vs.useOllamaBrain ? 'selected' : ''}>Frontier Cloud AI (GPT-6 / Pollinations, Free)</option>
              <option value="true" ${vs.useOllamaBrain ? 'selected' : ''}>Local Ollama Server + Cloud AI Fallback</option>
            </select>
          </label>
          <label>Optional Cloud API Key (Gemini / Groq / OpenAI)
            <input id="vs-apikey" type="password" placeholder="Optional: AIza... / gsk_... / sk-..." value="${vs.aiApiKey || ''}" />
          </label>
          <label>Ollama Local URL
            <input id="vs-url" type="text" value="${vs.ollamaUrl}" />
          </label>
          <label>Ollama Model Name
            <input id="vs-model" type="text" value="${vs.ollamaModel}" />
          </label>
        </div>
        <div style="display:flex;gap:12px;margin-top:12px">
          <button id="vs-save" class="btn-primary">Save Voice Settings</button>
          <button id="vs-test" class="btn-secondary">🔊 Test Player Voice Callout</button>
        </div>
      </div>
    `;

    container.querySelector('#vs-save')?.addEventListener('click', () => {
      const prevLang = vs.language;
      vs.enabled = (container.querySelector('#vs-enabled') as HTMLSelectElement).value === 'true';
      vs.language = (container.querySelector('#vs-lang') as HTMLSelectElement).value as VoiceLanguage;
      vs.continuousListening = true;
      vs.useLocalNeuralTts = (container.querySelector('#vs-neural') as HTMLSelectElement).value === 'true';
      vs.useOllamaBrain = (container.querySelector('#vs-ollama') as HTMLSelectElement).value === 'true';
      vs.aiApiKey = (container.querySelector('#vs-apikey') as HTMLInputElement).value.trim();
      vs.ollamaUrl = (container.querySelector('#vs-url') as HTMLInputElement).value.trim();
      vs.ollamaModel = (container.querySelector('#vs-model') as HTMLInputElement).value.trim();
      this.voice.updateSettings(vs);
      if (vs.language !== prevLang) {
        this.voice.setLanguage(vs.language);
        // a language picked during training stays after it
        if (this.trainingVoiceRestore) this.trainingVoiceRestore.langChanged = true;
        if (this.inTraining) this.showTrainingPanel();
      }
      this.syncLanguageUi();
      this.syncSpeechToggleUi();
      saveCareerState(this.state);
    });

    container.querySelector('#vs-test')?.addEventListener('click', () => {
      const sample = this.state.players[Math.floor(Math.random() * 25)];
      const testLine =
        vs.language === 'tr'
          ? `Sesiniz net geliyor hocam! Ben ${sample.fullName}, savunma arkasına koşulara hazırım!`
          : `Loud and clear Boss! ${sample.fullName} ready to make runs behind the defense!`;
      this.voice.speakPlayerVoice(sample, testLine);
    });
  }

  private launchMatch(): void {
    if (this.inTraining) this.leaveTrainingScene();
    const ms = this.state.matchSettings;
    const home = this.state.teams.find((t) => t.id === ms.homeTeamId) || this.state.teams[0];
    const away = this.state.teams.find((t) => t.id === ms.awayTeamId) || this.state.teams[1];

    // the hub's 3D player previews keep a second WebGL view drawing every frame; stop them
    this.studio.disposePreview();
    this.transferStudio?.disposePreview();
    document.getElementById('hub-header')!.classList.add('hidden');
    document.getElementById('hub-content')!.classList.add('hidden');
    document.getElementById('btn-toggle-hub')?.classList.remove('active-win');
    document.getElementById('match-hud')!.classList.remove('hidden');

    this.inActiveMatch = true;
    this.lastScorebugKey = '';
    this.match.startMatch(home, away, this.state.players, { ...ms });
    this.refreshTeamBrandingEverywhere();
    this.updateScorebug(0, 0, 0, 50);
    this.syncModeButtons();
    this.syncSpeechToggleUi();

    this.state.voiceSettings.continuousListening = true;
    if (this.state.voiceSettings.enabled) {
      this.voice.startContinuousListening();
    } else {
      this.voice.stopContinuousListening();
    }
  }

  // ---- Training mode (TrainingSession) -------------------------------------------------------------------

  private launchTraining(): void {
    const ms = this.state.matchSettings;
    const home = this.state.teams.find((t) => t.id === ms.homeTeamId) || this.state.teams[0];
    this.studio.disposePreview();
    this.transferStudio?.disposePreview();
    document.getElementById('hub-header')!.classList.add('hidden');
    document.getElementById('hub-content')!.classList.add('hidden');
    document.getElementById('btn-toggle-hub')?.classList.remove('active-win');
    document.getElementById('match-hud')!.classList.remove('hidden');

    // the match is cleared while training: its players, officials and ball leave the pitch
    this.inActiveMatch = false;
    this.match.isPaused = true;
    this.match.clearEntities();
    this.match.ball.mesh.visible = false;
    this.match.ball.shadowBlob.visible = false;
    this.sound.updateCrowdExcitement(0);
    // no crowd at training; the coach and the players can talk (speech recognition + TTS on, restored on leaving)
    this.sound.setCrowdMuted(true);
    const vs = this.state.voiceSettings;
    this.trainingVoiceRestore = { enabled: vs.enabled, ttsVolume: vs.ttsVolume, language: vs.language, langChanged: false };
    vs.enabled = true;
    if (vs.ttsVolume <= 0.05) vs.ttsVolume = 0.9;
    // speech recognition and the players' voices are English at training (the language button switches both)
    vs.language = 'en';
    this.voice.updateSettings(vs);
    this.voice.setLanguage('en');
    this.syncLanguageUi();
    this.syncSpeechToggleUi();

    this.inTraining = true;
    document.body.classList.add('fpo-training');
    this.training.start(home, this.state.players);
    this.showTrainingPanel();

    this.state.voiceSettings.continuousListening = true;
    this.voice.setSpeechEnabled(true);
  }

  /** Removes the training players and panel (used when a match is started or training is left). */
  private leaveTrainingScene(): void {
    this.training.stop();
    this.inTraining = false;
    this.sound.setCrowdMuted(false);
    const restore = this.trainingVoiceRestore;
    if (restore) {
      this.trainingVoiceRestore = null;
      const vs = this.state.voiceSettings;
      vs.ttsVolume = restore.ttsVolume;
      vs.enabled = restore.enabled;
      if (!restore.langChanged) vs.language = restore.language;
      this.voice.updateSettings(vs);
      this.voice.setLanguage(vs.language);
      if (!restore.enabled) this.voice.setSpeechEnabled(false);
      this.syncLanguageUi();
      this.syncSpeechToggleUi();
    }
    document.body.classList.remove('fpo-training');
    this.trainingPanel?.classList.add('hidden');
    this.match.ball.mesh.visible = true;
    this.match.ball.shadowBlob.visible = true;
    this.stadium.camera.fov = 40;
    this.stadium.camera.updateProjectionMatrix();
  }

  private exitTraining(): void {
    this.endTeach();
    this.leaveTrainingScene();
    // back to the menus with the match running behind them, as after start-up
    this.launchMatch();
    this.currentHubTab = 'transfers';
    this.toggleHubDrawer(true);
  }

  private showTrainingPanel(): void {
    const tr = this.state.voiceSettings.language === 'tr';
    if (!this.trainingPanel) {
      const el = document.createElement('div');
      el.id = 'training-panel';
      el.className = 'training-panel card-glass';
      document.body.appendChild(el);
      this.trainingPanel = el;
    }
    const el = this.trainingPanel;
    el.innerHTML = `
      <div class="tp-head">
        <b>🏃 ${tr ? 'Antrenman' : 'Training'} · DERIN FIELD</b>
        <button type="button" id="tp-teach-btn" class="hud-pill-btn" title="${tr ? 'Ses tanıyıcı bir ismi anlamıyorsa: adı birkaç kez söyle, nasıl yazdığını öğrensin' : 'If the recogniser does not get a name: say it a few times so the game learns how it is written'}">🎓 ${tr ? 'İsim öğret' : 'Teach a name'}</button>
        <button type="button" id="tp-exit" class="hud-pill-btn danger">⏹ ${tr ? 'Çık' : 'Exit'}</button>
      </div>
      <div id="tp-status" class="tp-status"></div>
      <div id="tp-teach" class="tp-status hidden"></div>
      <div id="tp-roster" class="tp-roster"></div>
      <form id="tp-form" class="tp-form">
        <input id="tp-input" type="text" autocomplete="off" placeholder="${tr ? 'Oyuncuya yaz ya da konuş…' : 'Type or speak to the player…'}" />
        <button type="submit" class="hud-pill-btn">➤</button>
      </form>
      <button type="button" id="tp-dismiss" class="hud-pill-btn tp-dismiss hidden">↩ ${tr ? 'Antrenmana dön' : 'Back to training'}</button>`;
    el.classList.remove('hidden');
    el.querySelector('#tp-exit')?.addEventListener('click', () => this.exitTraining());
    el.querySelector('#tp-teach-btn')?.addEventListener('click', () => this.startTeach());
    el.querySelector('#tp-dismiss')?.addEventListener('click', () => this.training.dismiss(true));
    const form = el.querySelector('#tp-form') as HTMLFormElement;
    const input = el.querySelector('#tp-input') as HTMLInputElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      this.dispatchVoiceText(text);
    });
    this.renderTrainingRoster();
    const status = el.querySelector('#tp-status');
    if (status) {
      status.textContent = tr
        ? 'Bir oyuncuyu adıyla çağır (ör. “Haaland, gel”) ya da listeden seç. Ona soru sor, görev ver (ör. “kaleciyle çalış”) ya da bir arkadaşına gönder (ör. “git Saka ile konuş”); bitince “dön” de.'
        : 'Call a player by name (e.g. “Haaland, come here”) or pick one below. Ask him anything, give him a task (e.g. “work with the goalkeeper”) or send him to a teammate (e.g. “go and talk to Saka”); say “go back” when done.';
    }
  }

  private renderTrainingRoster(): void {
    const roster = document.getElementById('tp-roster');
    if (!roster || !this.training) return;
    const tr = this.state.voiceSettings.language === 'tr';
    const talking = this.training.talkingPlayer;
    roster.innerHTML = this.training.trainees
      .map((t) => {
        const badge =
          t.state === 'talking' ? '💬' : t.state === 'coming' ? '🚶' : t.state === 'leaving' ? '↩' : t.state === 'visiting' || t.state === 'meeting' ? '🗣️' : '';
        const taught = getAliases(t.profile.id).length ? ' 🎓' : '';
        return `<button type="button" class="tp-player ${t.state !== 'drill' ? 'busy' : ''}" data-id="${t.profile.id}">#${t.profile.appearance.shirtNumber} ${t.profile.lastName}${taught} ${badge}</button>`;
      })
      .join('');
    roster.querySelectorAll<HTMLButtonElement>('.tp-player').forEach((b) =>
      b.addEventListener('click', () => {
        if (this.teach && !this.teach.id) this.beginTeachFor(b.dataset.id!);
        else this.training.callPlayer(b.dataset.id!);
      })
    );
    document.getElementById('tp-dismiss')?.classList.toggle('hidden', !talking);
  }

  // ---------- Teach a name ----------
  // The browser's recogniser writes some names as other words ("camel" for Yamal). The coach says the name 3 times;
  // what the recogniser wrote is kept as that player's alias (voice/nameAliases.ts) and calls him from then on.

  private startTeach(): void {
    this.endTeach();
    this.teach = { id: null, attempts: [], aliases: [], timer: 0 };
    const tr = this.state.voiceSettings.language === 'tr';
    this.renderTeach(tr ? 'Hangi oyuncunun adını öğreteceksin? Aşağıdaki listeden seç.' : 'Which player\'s name? Pick him in the list below.');
  }

  private beginTeachFor(id: string): void {
    if (!this.teach) return;
    this.teach.id = id;
    this.teach.attempts = [];
    this.teach.aliases = [];
    this.renderTeachListening();
    this.armTeachTimeout();
  }

  private armTeachTimeout(): void {
    if (!this.teach) return;
    window.clearTimeout(this.teach.timer);
    this.teach.timer = window.setTimeout(() => {
      if (!this.teach?.id) return;
      const tr = this.state.voiceSettings.language === 'tr';
      if (this.teach.attempts.length) this.finishTeach();
      else this.renderTeach(tr ? 'Ses duyulmadı. Mikrofon açık mı (Speech: ON)? Tekrar denemek için 🎓 İsim öğret.' : 'No speech heard. Is the microphone on (Speech: ON)? Press 🎓 Teach a name to try again.', true);
    }, 20000);
  }

  private captureTeachAttempt(text: string, alternatives: string[]): void {
    const t = this.teach;
    if (!t?.id) return;
    t.attempts.push(text);
    // the recogniser's best guess and its runner-up: both are ways it writes this name
    for (const h of [text, ...alternatives.slice(0, 1)]) {
      const a = aliasFromHeard(h);
      if (a && !t.aliases.includes(a)) t.aliases.push(a);
    }
    if (t.attempts.length >= 3) this.finishTeach();
    else {
      this.renderTeachListening();
      this.armTeachTimeout();
    }
  }

  private finishTeach(): void {
    const t = this.teach;
    if (!t?.id) return;
    window.clearTimeout(t.timer);
    const tr = this.state.voiceSettings.language === 'tr';
    const lang = tr ? 'tr' : 'en';
    const player = this.training.trainees.find((x) => x.profile.id === t.id);
    const name = player?.profile.lastName ?? '?';
    const plain = this.training.nameCandidates().map((c) => ({ ...c, aliases: [] }));
    const others = plain.filter((c) => c.id !== t.id);
    const keep: string[] = [];
    const notes: string[] = [];
    for (const a of t.aliases) {
      // already understood as him without help: nothing to teach
      const own = matchName(a, plain, 0.8, lang);
      if (own?.id === t.id && own.score >= 0.95) continue;
      keep.push(a);
      const other = matchName(a, others, 0.85, lang);
      const otherName = other && this.training.trainees.find((x) => x.profile.id === other.id)?.profile.lastName;
      if (otherName) notes.push(tr ? `“${a}” ${otherName} gibi de duyuluyordu; artık ${name} demek.` : `“${a}” also sounded like ${otherName}; it now means ${name}.`);
    }
    const added = addAliases(t.id, keep);
    const all = getAliases(t.id);
    const heard = t.attempts.map((x) => `“${x}”`).join(', ');
    let msg: string;
    if (keep.length) {
      msg = tr
        ? `Duyulan: ${heard}. ${name} için kaydedildi: ${all.map((x) => `“${x}”`).join(', ')}${added.length ? '' : ' (zaten vardı)'}. Artık bunları söyleyince ${name} gelir.`
        : `Heard: ${heard}. Saved for ${name}: ${all.map((x) => `“${x}”`).join(', ')}${added.length ? '' : ' (already known)'}. Saying any of these now calls ${name}.`;
    } else {
      msg = tr
        ? `Duyulan: ${heard}. Tanıyıcı ${name} adını zaten doğru yazıyor; öğretecek bir şey yok.`
        : `Heard: ${heard}. The recogniser already writes ${name}'s name well enough; nothing to teach.`;
    }
    if (notes.length) msg += ' ' + notes.join(' ');
    this.teach = null;
    this.renderTeach(msg, true, t.id);
    this.renderTrainingRoster();
  }

  private endTeach(): void {
    if (this.teach) window.clearTimeout(this.teach.timer);
    this.teach = null;
    document.getElementById('tp-teach')?.classList.add('hidden');
  }

  private renderTeachListening(): void {
    const t = this.teach;
    if (!t?.id) return;
    const tr = this.state.voiceSettings.language === 'tr';
    const name = this.training.trainees.find((x) => x.profile.id === t.id)?.profile.lastName ?? '?';
    const heard = t.attempts.length ? ` ${tr ? 'Duyulan' : 'Heard'}: ${t.attempts.map((x) => `“${x}”`).join(', ')}` : '';
    this.renderTeach(
      (tr
        ? `🎙 “${name}” adını ${3 - t.attempts.length} kez daha söyle (yalnız adı, normal sesle).`
        : `🎙 Say “${name}” ${3 - t.attempts.length} more time(s): just the name, the way you normally say it.`) + heard
    );
  }

  /** The teach box: a message, a Cancel/Close button and, after teaching, Forget for that player. */
  private renderTeach(msg: string, done = false, forgetId: string | null = null): void {
    const box = document.getElementById('tp-teach');
    if (!box) return;
    const tr = this.state.voiceSettings.language === 'tr';
    box.classList.remove('hidden');
    box.textContent = msg + ' ';
    const btn = (label: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hud-pill-btn';
      b.style.margin = '6px 6px 0 0';
      b.textContent = label;
      b.addEventListener('click', onClick);
      box.appendChild(b);
    };
    if (forgetId && getAliases(forgetId).length) {
      btn(tr ? '🗑 Öğretileni unut' : '🗑 Forget taught names', () => {
        clearAliases(forgetId);
        this.renderTrainingRoster();
        this.renderTeach(tr ? 'Silindi.' : 'Forgotten.', true);
      });
    }
    btn(done ? (tr ? 'Kapat' : 'Close') : tr ? 'Vazgeç' : 'Cancel', () => this.endTeach());
  }

  private syncModeButtons(): void {
    const modeBtn = document.getElementById('hud-mode-btn')!;
    modeBtn.textContent =
      this.match.settings.controlMode === 'hybrid'
        ? '🎮 Hybrid (C)'
        : '👔 Coach (C)';

    const camBtn = document.getElementById('hud-cam-btn')!;
    const camLabel =
      this.match.settings.cameraMode === 'broadcast'
        ? 'TV Auto'
        : this.match.settings.cameraMode.toUpperCase();
    camBtn.textContent = `🎥 ${camLabel} (1-5)`;
  }

  private updateScorebug(hs: number, as: number, min: number, poss: number): void {
    const key = `${hs}|${as}|${min}|${poss}`;
    if (key === this.lastScorebugKey) return;
    this.lastScorebugKey = key;

    document.getElementById('sb-score')!.textContent = `${hs} - ${as}`;
    document.getElementById('sb-clock')!.textContent = `${String(min).padStart(2, '0')}'`;
    document.getElementById('sb-poss')!.textContent = `${poss}%`;

    if (this.match.homeTeam && this.match.awayTeam) {
      this.stadium.updateStadiumScreens(
        this.match.homeTeam.shortName,
        this.match.homeTeam.primaryColor,
        this.match.awayTeam.shortName,
        this.match.awayTeam.primaryColor,
        hs,
        as,
        min,
        poss,
        undefined,
        this.match.homeTeam.name,
        this.match.awayTeam.name,
        this.match.homeTeam.secondaryColor,
        this.match.awayTeam.secondaryColor
      );
    }
  }

  private showGoalBanner(
    scorerLine: string,
    teamName?: string,
    teamCode?: string,
    teamPrimary = '#2563eb',
    teamSecondary = '#facc15'
  ): void {
    const banner = document.getElementById('goal-banner')!;
    const clubLine = document.getElementById('goal-club-line');
    if (clubLine) {
      if (teamName) {
        clubLine.innerHTML = `${buildShieldSvgHtml(teamPrimary, teamSecondary, teamCode || deriveTeamShortCode(teamName), 34)} <span>${teamName.toUpperCase()}</span>`;
      } else {
        clubLine.textContent = '';
      }
    }
    document.getElementById('goal-scorer-text')!.textContent = scorerLine;
    banner.classList.remove('hidden');
    setTimeout(() => banner.classList.add('hidden'), 3000);

    const fullJumbotronLine = teamName ? `${scorerLine} (${teamName})` : scorerLine;
    if (this.match.homeTeam && this.match.awayTeam) {
      const poss = Math.round(
        (this.match.homePossessionTime /
          Math.max(1, this.match.homePossessionTime + this.match.awayPossessionTime)) *
          100
      );
      const min = Math.min(
        90,
        Math.floor((this.match.matchSecondsElapsed / Math.max(1, this.match.totalRealMatchSeconds)) * 90)
      );
      this.stadium.updateStadiumScreens(
        this.match.homeTeam.shortName,
        this.match.homeTeam.primaryColor,
        this.match.awayTeam.shortName,
        this.match.awayTeam.primaryColor,
        this.match.homeScore,
        this.match.awayScore,
        min,
        poss,
        fullJumbotronLine,
        this.match.homeTeam.name,
        this.match.awayTeam.name,
        this.match.homeTeam.secondaryColor,
        this.match.awayTeam.secondaryColor
      );
    }
  }

  private pushXpToast(msg: string, isLevelUp: boolean): void {
    const feed = document.getElementById('xp-toast-feed');
    if (!feed) return;
    const div = document.createElement('div');
    div.className = `xp-toast ${isLevelUp ? 'level-up' : ''}`;
    div.textContent = msg;
    feed.prepend(div);
    while (feed.children.length > 5) {
      feed.lastElementChild?.remove();
    }
    setTimeout(() => div.remove(), 5500);
  }

  private updateVoiceMicUi(listening: boolean, interim: string): void {
    const isTr = this.state.voiceSettings.language === 'tr';
    const btn = document.getElementById('btn-ptt');
    const status = document.getElementById('vc-status');
    const topVoiceBtn = document.getElementById('btn-toggle-voice');
    btn?.classList.toggle('listening', listening);
    topVoiceBtn?.classList.toggle('mic-live', listening);
    if (topVoiceBtn) {
      topVoiceBtn.textContent = listening ? '🔴 Mic Live' : '🎙️ Voice';
    }
    if (btn) {
      btn.textContent = listening
        ? isTr
          ? '🔴 Sürekli Dinliyor'
          : '🔴 Continuous Mic Live'
        : isTr
        ? '🎙️ Mikrofon Beklemede'
        : '🎙️ Mic Standby';
    }
    if (status) {
      status.textContent = listening
        ? interim || (isTr ? 'Sürekli dinleme aktif (TR / EN)...' : 'Continuous recognition active (TR / EN)...')
        : interim || (isTr ? 'Ses tanıma başlatmak için ekrana tıklayın' : 'Click anywhere to activate mic');
    }
  }

  private finishMatchAndShowReport(): void {
    if (!this.inActiveMatch) return;
    this.inActiveMatch = false;
    this.voice.stopContinuousListening();

    const gains = this.learning.finalizeMatchSession(this.match.entities.map((e) => e.profile));
    saveCareerState(this.state);
    this.studio.updateData(this.state.players, this.state.teams);

    const possPct = Math.round(
      (this.match.homePossessionTime /
        (this.match.homePossessionTime + this.match.awayPossessionTime)) *
        100
    );

    const report: PostMatchReport = {
      homeTeamName: this.match.homeTeam.name,
      awayTeamName: this.match.awayTeam.name,
      homeScore: this.match.homeScore,
      awayScore: this.match.awayScore,
      homePossessionPct: possPct,
      homeShots: this.match.homeShots,
      awayShots: this.match.awayShots,
      mvpName: gains[0]?.playerName || 'MVP',
      playerGains: gains,
    };

    const modal = document.getElementById('post-match-modal')!;
    const pm = document.getElementById('pm-content')!;

    const homeIds = new Set(
      this.match.entities.filter((e) => e.teamSide === 'home').map((e) => e.profile.id)
    );
    const homeGains = report.playerGains.filter((g) => homeIds.has(g.playerId));

    pm.innerHTML = `
      <div class="pm-score-header">
        <span class="pm-team-pill">${buildShieldSvgHtml(this.match.homeTeam.primaryColor, this.match.homeTeam.secondaryColor, this.match.homeTeam.shortName, 36)} ${report.homeTeamName}</span>
        <span class="pm-final-digits">${report.homeScore} — ${report.awayScore}</span>
        <span class="pm-team-pill">${report.awayTeamName} ${buildShieldSvgHtml(this.match.awayTeam.primaryColor, this.match.awayTeam.secondaryColor, this.match.awayTeam.shortName, 36)}</span>
      </div>
      <div style="text-align:center;color:#94a3b8;font-size:13px;margin-bottom:14px">
        Possession: ${report.homePossessionPct}% - ${100 - report.homePossessionPct}%  •
        Shots: ${report.homeShots} - ${report.awayShots}  •
        Man of the Match: <strong style="color:#facc15">${report.mvpName}</strong>
      </div>
      <h3>📈 Your Squad's Live Skill Growth & Coached Tactical Adaptation</h3>
      <div class="pm-grid">
        ${homeGains
          .map((g) => {
            const topStats = Object.entries(g.attributeGains)
              .sort((a, b) => (b[1] || 0) - (a[1] || 0))
              .slice(0, 4)
              .map(([k, v]) => `${k}: +${v} XP`)
              .join(' • ');
            const lvls =
              g.levelUps.length > 0
                ? `<div style="color:#4ade80;font-weight:700;margin-top:3px">⬆ +1 Attribute Level-Up: ${g.levelUps.join(', ')}</div>`
                : '';
            const traits =
              g.newTraits.length > 0
                ? `<div style="color:#38bdf8;font-weight:700;margin-top:3px">🧠 New Learned Trait: ${g.newTraits.join(', ')}</div>`
                : '';
            return `
              <div class="pm-player-row">
                <div style="display:flex;justify-content:space-between">
                  <strong>${g.playerName}</strong>
                  <span>Rating: <b style="color:#facc15">${g.matchRating}</b></span>
                </div>
                <div style="font-size:11.5px;color:#cbd5e1;margin-top:3px">
                  ${g.goals} G • ${g.assists} A • ${g.passesCompleted} Passes • ${g.coachedActions} Coached Plays
                </div>
                <div style="font-size:11px;color:#38bdf8;margin-top:3px">${topStats || 'Stamina & Match Sharpness +XP'}</div>
                ${lvls}
                ${traits}
              </div>
            `;
          })
          .join('')}
      </div>
      <button id="btn-close-pm" class="btn-kickoff" style="margin-top:12px">Continue to Club Hub (Saved to Career DB)</button>
    `;

    modal.classList.remove('hidden');
    pm.querySelector('#btn-close-pm')?.addEventListener('click', () => {
      modal.classList.add('hidden');
      this.launchMatch();
      this.toggleHubDrawer(true);
    });
  }

  private drawMinimapAndActiveCard(chargePower: number): void {
    const radarWin = document.getElementById('win-radar');
    const radarVisible = radarWin && !radarWin.classList.contains('hidden');
    this.minimapFrameSkip = (this.minimapFrameSkip + 1) % 3;

    const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    if (canvas && radarVisible && this.minimapFrameSkip === 0) {
      const ctx = canvas.getContext('2d')!;
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#14532d';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.beginPath();
      ctx.moveTo(w / 2, 6);
      ctx.lineTo(w / 2, h - 6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 18, 0, Math.PI * 2);
      ctx.stroke();

      const mapX = (px: number) => 6 + ((px + PITCH_LENGTH / 2) / PITCH_LENGTH) * (w - 12);
      const mapZ = (pz: number) => 6 + ((pz + PITCH_WIDTH / 2) / PITCH_WIDTH) * (h - 12);

      for (const e of this.match.entities) {
        const x = mapX(e.position.x);
        const y = mapZ(e.position.z);
        ctx.beginPath();
        ctx.arc(x, y, e.profile.id === this.match.controlledPlayerId ? 5.2 : 3.8, 0, Math.PI * 2);
        ctx.fillStyle =
          e.teamSide === 'home' ? this.match.homeTeam.primaryColor : this.match.awayTeam.primaryColor;
        ctx.fill();
        ctx.strokeStyle = e.profile.id === this.match.controlledPlayerId ? '#38bdf8' : '#ffffff';
        ctx.lineWidth = e.profile.id === this.match.controlledPlayerId ? 2 : 1;
        ctx.stroke();
      }

      // Ball dot
      const bx = mapX(this.match.ball.position.x);
      const by = mapZ(this.match.ball.position.z);
      ctx.beginPath();
      ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
    }

    // Active Controlled Player HUD card (only touch DOM when #win-player window is open!)
    const playerWin = document.getElementById('win-player');
    if (!playerWin || playerWin.classList.contains('hidden')) return;

    const controlled = this.match.entities.find((e) => e.profile.id === this.match.controlledPlayerId);
    const nameEl = document.getElementById('ap-name')!;
    const metaEl = document.getElementById('ap-meta')!;
    const ovrEl = document.getElementById('ap-ovr')!;
    const stamFill = document.getElementById('ap-stamina-fill') as HTMLElement;
    const powFill = document.getElementById('ap-power-fill') as HTMLElement;

    if (controlled && this.match.settings.controlMode === 'hybrid') {
      nameEl.textContent = `#${controlled.profile.appearance.shirtNumber} ${controlled.profile.lastName}`;
      metaEl.textContent = `${controlled.slot.role} • ${controlled.profile.personality}`;
      ovrEl.textContent = String(controlled.profile.overall);
      stamFill.style.width = `${Math.round(controlled.stamina)}%`;
      powFill.style.width = `${Math.round(chargePower * 100)}%`;
    } else {
      nameEl.textContent = '👔 Sideline Manager';
      metaEl.textContent = 'AI Playing • Coach Live via Voice!';
      ovrEl.textContent = 'AI';
      stamFill.style.width = '100%';
      powFill.style.width = '0%';
    }
  }

  private animate = (now: number): void => {
    requestAnimationFrame(this.animate);

    const rawDt = (now - this.lastFrameTime) / 1000;
    const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(0.05, rawDt) : 0.016;
    this.lastFrameTime = now;

    try {
      if (this.touch) {
        // Only over live play: never on top of the hub menus or the post-match modal.
        this.touchHubEl ??= document.getElementById('hub-content');
        this.touchModalEl ??= document.getElementById('post-match-modal');
        this.touch.setVisible(
          this.inActiveMatch &&
            !this.match.isPaused &&
            (this.touchHubEl?.classList.contains('hidden') ?? true) &&
            (this.touchModalEl?.classList.contains('hidden') ?? true)
        );
      }
      if (this.inTraining) {
        this.training.update(dt);
      } else if (this.inActiveMatch) {
        const frameInput = this.input.pollFrame();
        this.match.step(dt, frameInput);
        this.drawMinimapAndActiveCard(frameInput.shootChargingPower);
      } else {
        // Gentle cinematic stadium orbit camera while browsing Hub menus!
        const t = now * 0.00018;
        this.stadium.camera.position.set(Math.cos(t) * 42, 22, Math.sin(t) * 36);
        this.stadium.camera.lookAt(0, 1, 0);
        this.stadium.updateAndRender(dt, this.match.ball.position);
      }
    } catch (err) {
      console.error('[FPO Frame Error]', err);
      this.match.recoverFromFrameError();
    }
  };
}

const app = new SoccerGameApp();
app.boot();
// Dev server only: lets test scripts reach the app (camera, match). Stripped from production builds.
if (import.meta.env.DEV) (window as unknown as { __fpo: SoccerGameApp }).__fpo = app;
