import { assetUrl } from '../assetUrl';
import {
  PlayerProfile,
  PositionGroup,
  TacticalCommand,
  TacticalIntentType,
  VoiceLanguage,
  VoiceSettings,
} from '../types/game';
import { MatchPlayerEntity } from '../engine/MatchEngine';
import { MatchSoundEngine } from '../audio/MatchSoundEngine';
import { OpenDomainAiEngine, cleanAndCapWords } from './OpenDomainAiEngine';
import { pickMaleVoice, voiceSeed } from './maleVoice';
import { findAliasIn } from './nameAliases';
import type { SpeechSync as LipSyncHandle } from '../rendering/FaceAnimator';

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onstart?: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [idx: number]: {
      isFinal: boolean;
      length?: number;
      /** 0: the best guess, then the recogniser's other guesses (names often only appear right in one of them) */
      [alt: number]: { transcript: string } | undefined;
      0: { transcript: string };
    };
  };
}

export interface LiveMatchAiContext {
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number;
  awayScore: number;
  matchMinute: number;
  homePossessionPct: number;
  homeShots: number;
  awayShots: number;
  formation: string;
  selectedPlayer: MatchPlayerEntity | null;
  /** Every player on the pitch (both teams), for name matching and squad questions. */
  allEntities?: MatchPlayerEntity[];
}

export interface VoiceHudCallbacks {
  onMicStateChange: (listening: boolean, interimTranscript: string) => void;
  onSpeechRecognized: (recognizedText: string, isFinal: boolean) => void;
  onTtsSpoken: (ttsText: string, speakerLabel?: string) => void;
  onCommandParsed: (cmd: TacticalCommand | null, responder: MatchPlayerEntity | null, replyText: string) => void;
}

function enforceMaxWords(text: string, maxWords = 20): string {
  return cleanAndCapWords(text, maxWords);
}

function isGeneralQuestionUtterance(rawText: string, norm: string): boolean {
  if (rawText.includes('?')) return true;
  if (
    /^(is|are|was|were|do|does|did|can|could|will|would|should|have|has|may|might|what|who|why|where|when|how|which|tell|explain|describe|define|calculate)\b/.test(
      norm
    )
  ) {
    return true;
  }
  return /\b(nedir|kimdir|neresi|neresidir|nere|nerede|nerededir|ne zaman|kac|kactir|neden|niye|nasil|hangi|hangisi|hangisidir|kacinci|baskenti|anlat|acikla|soyle|hesapla|fark ne|ne demek|biliyor musun|sence|acaba|mi|mu|misin|musun|midir|mudur|miyiz|muyuz|what|who|why|where|when|how|which|capital|explain|tell me|define|calculate|plus|minus|times|divided|meaning|weather|hava)\b/.test(
    norm
  );
}

/** Football / this-game vocabulary (diacritics stripped). */
const GAME_TOPIC_RX =
  /\b(mac|maci|macta|skor|skoru|gol|golu|goller|sut|pas|ofsayt|faul|penalti|korner|kart|sari|kirmizi|hakem|kaleci|defans|forvet|orta saha|takim|takimi|takimin|kadro|oyuncu|oyuncular|futbolcu|dakika|devre|uzatma|top|kale|taktik|dizilis|formasyon|yorgun|kondisyon|degisiklik|transfer|forma|tribun|taraftar|seyirci|replay|tekrar|match|score|goal|goals|shot|shots|pass|offside|foul|penalty|corner|card|referee|keeper|goalkeeper|defender|striker|midfield|team|squad|lineup|player|players|minute|half|ball|tactic|tactics|formation|tired|stamina|substitute|sub|kit|fans|crowd|football|soccer)\b/;
/** Words that mean the user is talking to the assistant / coach box. */
const ADDRESS_RX = /\b(hocam|hoca|koc|koc bey|asistan|yapay zeka|hey|merhaba|selam|coach|assistant|boss|hello|hi)\b/;

/**
 * Open-mic gate: answer only questions, talk about this game / football / its players, or speech clearly
 * addressed to the assistant. Everything else (room chatter, TV, singing along) is ignored without an AI call.
 */
function isRelevantForAssistant(rawText: string, norm: string, ctx: LiveMatchAiContext, addressedPlayer: boolean): boolean {
  if (addressedPlayer) return true;
  if (isGeneralQuestionUtterance(rawText, norm)) return true;
  if (GAME_TOPIC_RX.test(norm) || ADDRESS_RX.test(norm)) return true;
  const names = [ctx.homeTeamName, ctx.awayTeamName];
  for (const e of ctx.allEntities ?? []) names.push(e.profile.lastName, e.profile.firstName);
  return names.some((n) => {
    const t = stripDiacritics(n || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length >= 3 && ` ${norm.replace(/\s+/g, ' ')} `.includes(` ${t} `);
  });
}

/** Compact squad list for the AI prompt (both teams), so it can answer "who is our number 9?" style questions. */
function buildSquadSummary(ctx: LiveMatchAiContext): string {
  const all = ctx.allEntities ?? [];
  const side = (team: 'home' | 'away', name: string) =>
    `${name}: ` +
    all
      .filter((e) => e.teamSide === team)
      .map((e) => {
        const p = e.profile;
        return `#${p.appearance.shirtNumber} ${p.fullName} ${e.slot.role} age ${p.age} ${p.nationality} ${p.appearance.heightCm}cm stamina ${Math.round(e.stamina)}%`;
      })
      .join('; ');
  return all.length ? `${side('home', ctx.homeTeamName)}. ${side('away', ctx.awayTeamName)}.` : '';
}

function detectSpokenLanguage(rawText: string, fallback: VoiceLanguage): VoiceLanguage {
  if (/[çğıöşüİ]/i.test(rawText)) return 'tr';
  const norm = stripDiacritics(rawText);
  const trMatches =
    norm.match(
      /\b(bir|ve|bu|ne|mi|mu|misin|musun|midir|mudur|nasil|neden|niye|kim|kimdir|nedir|nerede|neresi|hangisi|kac|var|yok|icin|ile|daha|cok|bana|sen|ben|biz|hocam|pas|sut|kos|pres|skor|dakika|merhaba|selam|takim|kaleci|defans|forvet|numara|orta|evet|hayir|baskenti|dunya|turkiye|bugun|saat)\b/g
    )?.length || 0;
  const enMatches =
    norm.match(
      /\b(the|is|are|was|were|what|why|how|who|where|when|which|can|could|will|would|should|do|does|did|have|has|you|your|me|my|we|our|in|of|to|for|with|about|tell|explain|please|hello|coach|boss|pass|shoot|press|score|minute|time|team|keeper|number|cross)\b/g
    )?.length || 0;

  if (trMatches > enMatches) return 'tr';
  if (enMatches > trMatches) return 'en';
  return fallback;
}

function stripDiacritics(str: string): string {
  return str
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/Ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/Ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/Ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const TURKISH_WORD_NUMBERS: Record<string, number> = {
  bir: 1,
  iki: 2,
  uc: 3,
  dort: 4,
  bes: 5,
  alti: 6,
  yedi: 7,
  sekiz: 8,
  dokuz: 9,
  on: 10,
  onbir: 11,
};

export class VoiceCoachSystem {
  private recognitionCtor: (new () => SpeechRecognitionLike) | null = null;
  private recognition: SpeechRecognitionLike | null = null;
  private isListening = false;
  private wantListening = false;
  private interimBuffer = '';
  private settings: VoiceSettings;
  private sound: MatchSoundEngine;
  private hudCallbacks: VoiceHudCallbacks;
  private neuralTtsAvailable: boolean | null = null;
  private neuralRetryAt = 0;
  private currentAudio: HTMLAudioElement | null = null;
  private cachedVoices: SpeechSynthesisVoice[] = [];
  private speakTimerId: number | null = null;
  private restartTimerId: number | null = null;
  private interimCommitTimerId: number | null = null;
  private watchdogIntervalId: number | null = null;
  private micPermissionBlocked = false;
  private lastRecEventAt = 0;
  private sessionStartedAt = 0;
  private sessionResultCount = 0;
  /** the current recognizer session has delivered at least one event (a start that never does is hung) */
  private sessionAlive = false;
  /** mic is off while a player / the assistant speaks, so the recognizer never hears the TTS voice */
  private micHeldForTts = false;
  private micHoldTimer: number | null = null;
  private ttsSpeakId = 0;
  private ttsCtx: AudioContext | null = null;
  private lastDispatchedNorm = '';
  private lastDispatchedAt = 0;
  private lastTtsNormalized = '';
  private lastTtsExpiresAt = 0;
  private openDomainAi = new OpenDomainAiEngine();

  constructor(
    settings: VoiceSettings,
    sound: MatchSoundEngine,
    hudCallbacks: VoiceHudCallbacks
  ) {
    this.settings = { ...settings, continuousListening: true };
    this.sound = sound;
    this.hudCallbacks = hudCallbacks;
    this.initSpeechRecognition();
    this.initCachedBrowserVoices();
    this.installGestureAndFocusAutoWake();
    this.startWatchdogHeartbeat();
  }

  private installGestureAndFocusAutoWake(): void {
    if (typeof window === 'undefined') return;
    const tryWake = () => {
      if (this.wantListening && this.settings.enabled && !this.micPermissionBlocked && !this.micHeldForTts) {
        if (!this.isListening || Date.now() - this.lastRecEventAt > 20000) {
          this.hardRecycleRecognition();
        }
      }
    };
    window.addEventListener('pointerdown', tryWake, { passive: true });
    window.addEventListener('keydown', tryWake, { passive: true });
    window.addEventListener('focus', tryWake);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        tryWake();
      }
    });
  }

  private startWatchdogHeartbeat(): void {
    if (typeof window === 'undefined') return;
    if (this.watchdogIntervalId !== null) {
      window.clearInterval(this.watchdogIntervalId);
    }
    // Every 3.5s, check for Chromium silent zombie streams (>18s idle or >10 accumulated results) and rotate cleanly when not mid-word!
    this.watchdogIntervalId = window.setInterval(() => {
      if (!this.wantListening || !this.settings.enabled || this.micPermissionBlocked || !this.recognitionCtor || this.micHeldForTts) {
        return;
      }
      const now = Date.now();
      // an interim result that never got a final or a timer flush must not block recovery for ever
      if (this.interimBuffer && now - this.lastRecEventAt < 6000) {
        return;
      }
      const idleTooLong = now - this.lastRecEventAt > 15000;
      // started but no event at all (not even audiostart) for 4 s: Chromium sometimes never begins a session
      const startHung = this.isListening && !this.sessionAlive && now - this.sessionStartedAt > 4000;
      const resultListBloated = this.sessionResultCount >= 10;

      if (!this.isListening || idleTooLong || startHung || resultListBloated) {
        this.hardRecycleRecognition();
      }
    }, 3500);
  }

  private initCachedBrowserVoices(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const refresh = () => {
      try {
        this.cachedVoices = window.speechSynthesis.getVoices();
      } catch {
        // Ignore SAPI5 init warning
      }
    };
    refresh();
    window.speechSynthesis.addEventListener?.('voiceschanged', refresh);
  }

  public get isEnabled(): boolean {
    return Boolean(this.settings.enabled);
  }

  public setSpeechEnabled(enabled: boolean): void {
    this.settings.enabled = enabled;
    if (enabled) {
      this.startContinuousListening();
    } else {
      this.stopContinuousListening();
      this.cancelAllSpeechOutput();
    }
  }

  public cancelAllSpeechOutput(): void {
    if (this.speakTimerId !== null) {
      window.clearTimeout(this.speakTimerId);
      this.speakTimerId = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio = null;
      } catch {
        // Ignore audio stop warning
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // Ignore SAPI5 cancel warning
      }
    }
  }

  public updateSettings(settings: VoiceSettings): void {
    this.settings = { ...settings, continuousListening: true };
    if (typeof window !== 'undefined') {
      (window as unknown as { __fpoLang?: string }).__fpoLang = this.settings.language || 'en';
    }
    if (this.recognition) {
      this.recognition.continuous = true;
      this.recognition.lang = this.settings.language === 'tr' ? 'tr-TR' : 'en-US';
    }
    if (this.settings.enabled) {
      this.startContinuousListening();
    } else {
      this.stopContinuousListening();
      this.cancelAllSpeechOutput();
    }
  }

  public setLanguage(lang: VoiceLanguage): void {
    this.settings.language = lang;
    if (typeof window !== 'undefined') {
      (window as unknown as { __fpoLang?: string }).__fpoLang = lang;
    }
    if (this.wantListening && this.settings.enabled) {
      this.hardRecycleRecognition();
    } else if (this.recognition) {
      this.recognition.lang = lang === 'tr' ? 'tr-TR' : 'en-US';
    }
  }

  public get language(): VoiceLanguage {
    return this.settings.language || 'en';
  }

  public get isSpeechSupported(): boolean {
    return Boolean(this.recognitionCtor);
  }

  private clearInterimCommitTimer(): void {
    if (this.interimCommitTimerId !== null) {
      window.clearTimeout(this.interimCommitTimerId);
      this.interimCommitTimerId = null;
    }
  }

  private emitValidatedFinalTranscript(rawChunk: string, alternatives: string[] = []): void {
    const cleanedFinal = rawChunk.trim();
    if (!cleanedFinal) return;

    const normFinal = stripDiacritics(cleanedFinal).replace(/[^a-z0-9\s]/g, '').trim();
    if (!normFinal) return;

    // 1. Guard against speaker self-echo of our own TTS voice
    if (
      Date.now() < this.lastTtsExpiresAt &&
      normFinal.length >= 6 &&
      this.lastTtsNormalized.includes(normFinal)
    ) {
      return;
    }

    // 2. Guard against duplicate commit when stuck-interim timer fires right before late browser isFinal
    if (normFinal === this.lastDispatchedNorm && Date.now() - this.lastDispatchedAt < 1400) {
      return;
    }

    this.lastDispatchedNorm = normFinal;
    this.lastDispatchedAt = Date.now();
    this.hudCallbacks.onSpeechRecognized(cleanedFinal, true);
    this.onTranscriptReady?.(cleanedFinal, alternatives.map((a) => a.trim()).filter((a) => a && a !== cleanedFinal));
  }

  private createAndBindRecognizer(): SpeechRecognitionLike | null {
    if (!this.recognitionCtor) return null;
    const rec = new this.recognitionCtor();
    rec.lang = this.settings.language === 'tr' ? 'tr-TR' : 'en-US';
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 4;

    const markAlive = () => {
      this.lastRecEventAt = Date.now();
      if (rec === this.recognition) this.sessionAlive = true;
    };
    rec.onstart = () => {
      this.isListening = true;
      markAlive();
      this.hudCallbacks.onMicStateChange(true, '');
    };
    rec.onaudiostart = markAlive;
    rec.onsoundstart = markAlive;
    rec.onspeechstart = markAlive;

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      markAlive();
      this.sessionResultCount = ev.results.length;

      let interim = '';
      let finalChunk = '';
      const alts = ['', '', ''];
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) {
          finalChunk += res[0].transcript + ' ';
          for (let k = 0; k < alts.length; k++) alts[k] += (res[k + 1]?.transcript ?? res[0].transcript) + ' ';
        } else {
          interim += res[0].transcript;
        }
      }

      this.interimBuffer = interim.trim();
      this.clearInterimCommitTimer();
      this.hudCallbacks.onMicStateChange(true, this.interimBuffer);

      if (this.interimBuffer) {
        this.hudCallbacks.onSpeechRecognized(this.interimBuffer, false);
        // Stuck-Interim Flusher: if room/stadium noise prevents Chromium from detecting silence after 1.35s, commit immediately & rotate!
        this.interimCommitTimerId = window.setTimeout(() => {
          this.interimCommitTimerId = null;
          if (this.interimBuffer) {
            const stuckText = this.interimBuffer;
            this.interimBuffer = '';
            this.emitValidatedFinalTranscript(stuckText);
            if (this.wantListening && this.settings.enabled) {
              this.hardRecycleRecognition();
            }
          }
        }, 1350);
      }

      if (finalChunk.trim()) {
        this.interimBuffer = '';
        this.clearInterimCommitTimer();
        this.emitValidatedFinalTranscript(finalChunk, [...new Set(alts.map((a) => a.trim()))]);
        // Proactively rotate recognizer once result list reaches 10 entries to prevent Chromium memory/IPC stall
        if (this.sessionResultCount >= 10 && this.wantListening && this.settings.enabled) {
          this.scheduleRestart(120, true);
        }
      }
    };

    rec.onerror = (ev: { error: string }) => {
      if (rec !== this.recognition) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.micPermissionBlocked = true;
        this.isListening = false;
        this.hudCallbacks.onMicStateChange(false, 'Mic permission blocked');
        return;
      }
      this.isListening = false;
      if (this.wantListening && this.settings.enabled) {
        // Fresh instance recovery on network / audio-capture / aborted glitches; fast restart on no-speech
        const needsFresh = ev.error !== 'no-speech';
        this.scheduleRestart(needsFresh ? 280 : 120, needsFresh);
      }
    };

    rec.onend = () => {
      if (rec !== this.recognition) return;
      this.isListening = false;
      if (this.interimBuffer) {
        const pending = this.interimBuffer;
        this.interimBuffer = '';
        this.clearInterimCommitTimer();
        this.emitValidatedFinalTranscript(pending);
      }
      if (this.wantListening && this.settings.enabled && !this.micPermissionBlocked) {
        this.scheduleRestart(140, this.sessionResultCount >= 8);
        return;
      }
      this.hudCallbacks.onMicStateChange(false, '');
    };

    return rec;
  }

  private scheduleRestart(delayMs: number, freshInstance: boolean): void {
    if (this.restartTimerId !== null) {
      window.clearTimeout(this.restartTimerId);
    }
    this.restartTimerId = window.setTimeout(() => {
      this.restartTimerId = null;
      if (!this.wantListening || !this.settings.enabled || this.micPermissionBlocked || this.micHeldForTts) return;
      if (freshInstance || !this.recognition) {
        this.hardRecycleRecognition();
      } else if (!this.isListening) {
        try {
          this.recognition.lang = this.settings.language === 'tr' ? 'tr-TR' : 'en-US';
          this.sessionStartedAt = Date.now();
          this.sessionAlive = false;
          this.recognition.start();
          this.isListening = true;
        } catch {
          this.hardRecycleRecognition();
        }
      }
    }, delayMs);
  }

  private hardRecycleRecognition(): void {
    if (!this.recognitionCtor) return;
    if (this.restartTimerId !== null) {
      window.clearTimeout(this.restartTimerId);
      this.restartTimerId = null;
    }

    const oldRec = this.recognition;
    this.recognition = null;
    this.isListening = false;

    if (oldRec) {
      // Detach callbacks first so async teardown never blocks main thread or triggers stale onend cascades
      oldRec.onstart = null;
      oldRec.onaudiostart = null;
      oldRec.onsoundstart = null;
      oldRec.onspeechstart = null;
      oldRec.onresult = null;
      oldRec.onerror = null;
      oldRec.onend = null;
      window.setTimeout(() => {
        try {
          oldRec.abort();
        } catch {
          // Ignore teardown error
        }
      }, 0);
    }

    if (!this.wantListening || !this.settings.enabled || this.micPermissionBlocked || this.micHeldForTts) {
      return;
    }

    const fresh = this.createAndBindRecognizer();
    if (!fresh) return;
    this.recognition = fresh;
    this.sessionStartedAt = Date.now();
    this.lastRecEventAt = Date.now();
    this.sessionAlive = false;
    this.sessionResultCount = 0;
    this.interimBuffer = '';
    this.clearInterimCommitTimer();

    try {
      fresh.start();
      this.isListening = true;
      this.hudCallbacks.onMicStateChange(true, '');
    } catch {
      this.isListening = false;
    }
  }

  private initSpeechRecognition(): void {
    if (typeof window === 'undefined') return;
    const Win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = Win.SpeechRecognition || Win.webkitSpeechRecognition;
    if (!Ctor) return;
    this.recognitionCtor = Ctor;
    if (typeof window !== 'undefined') {
      (window as unknown as { __fpoLang?: string }).__fpoLang = this.settings.language || 'en';
    }
    this.recognition = this.createAndBindRecognizer();
  }

  private onTranscriptReady: ((text: string, alternatives: string[]) => void) | null = null;

  public bindMatchCommandHandler(handler: (text: string, alternatives: string[]) => void): void {
    this.onTranscriptReady = handler;
  }

  public startContinuousListening(): void {
    if (!this.settings.enabled || !this.recognitionCtor) return;
    this.wantListening = true;
    this.micPermissionBlocked = false;
    if (this.micHeldForTts) return; // starts when the current TTS line ends
    if (!this.isListening) {
      this.interimBuffer = '';
      this.clearInterimCommitTimer();
      if (!this.recognition) {
        this.hardRecycleRecognition();
        return;
      }
      try {
        this.recognition.continuous = true;
        this.recognition.lang = this.settings.language === 'tr' ? 'tr-TR' : 'en-US';
        this.sessionStartedAt = Date.now();
        this.lastRecEventAt = Date.now();
        this.sessionAlive = false;
        this.recognition.start();
        this.isListening = true;
        this.hudCallbacks.onMicStateChange(true, '');
      } catch {
        this.hardRecycleRecognition();
      }
    }
  }

  public stopContinuousListening(): void {
    this.wantListening = false;
    this.clearInterimCommitTimer();
    if (this.restartTimerId !== null) {
      window.clearTimeout(this.restartTimerId);
      this.restartTimerId = null;
    }
    const oldRec = this.recognition;
    this.recognition = null;
    this.isListening = false;
    if (oldRec) {
      oldRec.onresult = null;
      oldRec.onerror = null;
      oldRec.onend = null;
      try {
        oldRec.abort();
      } catch {
        // Ignore
      }
    }
    this.hudCallbacks.onMicStateChange(false, '');
  }

  public setPushToTalk(active: boolean): void {
    if (active) this.startContinuousListening();
  }

  public async processSpokenText(
    rawText: string,
    homeEntities: MatchPlayerEntity[],
    matchCtx: LiveMatchAiContext,
    applyToEngine: (cmd: TacticalCommand) => MatchPlayerEntity | null
  ): Promise<void> {
    const cleaned = rawText.trim();
    if (!cleaned) return;

    // Always display user's recognized text on the bottom-centered light-blue label immediately
    this.hudCallbacks.onSpeechRecognized(cleaned, true);

    const norm = stripDiacritics(cleaned).replace(/[^a-z0-9\s]/g, ' ').trim();
    // Ignore unaddressable single-syllable background noise from an open continuous mic
    if (norm.length < 2 || /^(uh+|um+|hmm+|mm+|ah+|oh+|eh+|ii+|ee+)$/.test(norm)) {
      return;
    }

    const spokenLang = detectSpokenLanguage(cleaned, this.settings.language);
    const scoreDiff = matchCtx.homeScore - matchCtx.awayScore;
    const parsedFast = this.parseFastSoccerIntentWithMatchFlag(cleaned, homeEntities);

    // 1. All non-command speech (any general question on any topic, casual chat, or match question) goes straight to the Frontier AI Brain!
    if (!parsedFast.matchedTacticalVerb) {
      const addressedPlayer =
        (parsedFast.cmd.targetPlayerId
          ? homeEntities.find((e) => e.profile.id === parsedFast.cmd.targetPlayerId) || null
          : null) || null;
      if (!isRelevantForAssistant(cleaned, norm, matchCtx, addressedPlayer !== null)) return;
      const outfield = homeEntities.filter((e) => e.slot.role !== 'GK');
      const tiredest = [...outfield].sort((a, b) => a.stamina - b.stamina)[0];
      const fatigueInfo = tiredest
        ? `, most tired starter #${tiredest.profile.appearance.shirtNumber} ${tiredest.profile.lastName} (${Math.round(tiredest.stamina)}% stamina)`
        : '';
      const matchSummary = `${matchCtx.homeTeamName} ${matchCtx.homeScore}-${matchCtx.awayScore} ${matchCtx.awayTeamName}, minute ${matchCtx.matchMinute}/90, formation ${matchCtx.formation}, possession ${matchCtx.homePossessionPct}%, shots ${matchCtx.homeShots}-${matchCtx.awayShots}${fatigueInfo}. Squads (the user coaches ${matchCtx.homeTeamName}) — ${buildSquadSummary(matchCtx)}`;

      this.hudCallbacks.onTtsSpoken(
        '…',
        addressedPlayer
          ? `#${addressedPlayer.profile.appearance.shirtNumber} ${addressedPlayer.profile.lastName}`
          : 'AI'
      );

      const generalAiReply = await this.openDomainAi.askGeneralAi(
        cleaned,
        spokenLang,
        this.settings,
        matchSummary,
        addressedPlayer?.profile || null
      );

      if (generalAiReply) {
        const capped = enforceMaxWords(generalAiReply, 20);
        if (addressedPlayer) {
          addressedPlayer.athlete.showSpeechBubble(capped, 3.6);
          await this.speakPlayerVoice(
            addressedPlayer.profile,
            capped,
            spokenLang,
            `#${addressedPlayer.profile.appearance.shirtNumber} ${addressedPlayer.profile.lastName}`
          );
        } else {
          await this.speakAiAssistantVoice(capped, spokenLang);
        }
        this.hudCallbacks.onCommandParsed(null, addressedPlayer, capped);
      }
      return;
    }

    // 2. Explicit Tactical Soccer Command on the 3D Pitch
    let cmd: TacticalCommand = parsedFast.cmd;
    if (this.settings.useOllamaBrain) {
      const enriched = await this.tryOllamaParse(cleaned, homeEntities, scoreDiff, spokenLang);
      if (enriched) {
        cmd = enriched;
      }
    }

    const responder = applyToEngine(cmd);
    const rawReply =
      cmd.customReply || this.generateInCharacterReply(cmd, responder, scoreDiff, spokenLang);
    const reply = enforceMaxWords(rawReply, 20);

    if (responder) {
      responder.athlete.showSpeechBubble(reply, 3.6);
      await this.speakPlayerVoice(
        responder.profile,
        reply,
        spokenLang,
        `#${responder.profile.appearance.shirtNumber} ${responder.profile.lastName}`
      );
    } else {
      await this.speakAiAssistantVoice(reply, spokenLang);
    }

    this.hudCallbacks.onCommandParsed(cmd, responder, reply);
  }

  private adaptToneForPlayer(
    player: PlayerProfile,
    baseTr: string,
    baseEn: string,
    lang: VoiceLanguage
  ): string {
    const isTr = lang === 'tr';
    switch (player.personality) {
      case 'Leader':
        return isTr ? `Merak etme hocam! ${baseTr}` : `Count on me Boss! ${baseEn}`;
      case 'Maverick':
        return isTr ? `Bende bu iş! ${baseTr}` : `Watch this! ${baseEn}`;
      case 'Workhorse':
        return isTr ? `Sonuna kadar koşarım! ${baseTr}` : `Non-stop effort! ${baseEn}`;
      case 'Playmaker':
        return isTr ? `Oyunu okudum hocam. ${baseTr}` : `I see the angle Coach. ${baseEn}`;
      case 'Speedster':
        return isTr ? `Tam gaz gidiyorum! ${baseTr}` : `Full throttle! ${baseEn}`;
      case 'Anchor':
      default:
        return isTr ? `Disiplinle uyguluyorum. ${baseTr}` : `Locked in Coach. ${baseEn}`;
    }
  }

  public parseFastSoccerIntent(
    rawText: string,
    homeEntities: MatchPlayerEntity[]
  ): TacticalCommand {
    return this.parseFastSoccerIntentWithMatchFlag(rawText, homeEntities).cmd;
  }

  private parseFastSoccerIntentWithMatchFlag(
    rawText: string,
    homeEntities: MatchPlayerEntity[]
  ): { cmd: TacticalCommand; matchedTacticalVerb: boolean } {
    const norm = stripDiacritics(rawText);

    // 1. Identify Target Scope (Specific Player by Name / Shirt #, Positional Line, or Whole Team)
    let targetScope: TacticalCommand['targetScope'] = 'nearest';
    let targetPlayerId: string | undefined;
    let targetLine: PositionGroup | undefined;

    // Check explicit shirt number addressing in English ("number 9", "#10") or Turkish ("9 numara", "numara 9", "dokuz numara")
    const numMatch =
      norm.match(/(?:number|numara|#)\s*(\d{1,2})\b/) ||
      norm.match(/\b(\d{1,2})\s*numara\b/);
    let explicitNum: number | undefined = numMatch ? Number(numMatch[1]) : undefined;
    if (!explicitNum) {
      for (const [w, nVal] of Object.entries(TURKISH_WORD_NUMBERS)) {
        if (new RegExp(`\\b${w}\\s*numara\\b`).test(norm)) {
          explicitNum = nVal;
          break;
        }
      }
    }
    if (explicitNum !== undefined) {
      const byNum = homeEntities.find((e) => e.profile.appearance.shirtNumber === explicitNum);
      if (byNum) {
        targetScope = 'player';
        targetPlayerId = byNum.profile.id;
      }
    }

    // Fuzzy match player firstName or lastName
    if (!targetPlayerId) {
      for (const ent of homeEntities) {
        const fn = stripDiacritics(ent.profile.firstName);
        const ln = stripDiacritics(ent.profile.lastName);
        if (
          (ln.length >= 3 && norm.includes(ln)) ||
          (fn.length >= 3 && norm.includes(fn))
        ) {
          targetScope = 'player';
          targetPlayerId = ent.profile.id;
          break;
        }
      }
    }

    // A name the coach taught ("camel" = Yamal on this computer's recogniser)
    if (!targetPlayerId) {
      const taughtId = findAliasIn(rawText, homeEntities.map((e) => e.profile.id));
      if (taughtId) {
        targetScope = 'player';
        targetPlayerId = taughtId;
      }
    }

    // Role or Line addressing (Bilingual English + Turkish!)
    if (!targetPlayerId) {
      if (/\b(everyone|everybody|team|all of you|boys|lads|guys|takim|herkes|cocuklar|beyler|hepiniz)\b/.test(norm)) {
        targetScope = 'team';
      } else if (/\b(defenders|defense|defence|back line|backs|defans|savunma|bekler|stoperler|geri dortlu)\b/.test(norm)) {
        targetScope = 'line';
        targetLine = 'DEF';
      } else if (/\b(midfield|midfielders|middle|orta saha|orta sahalar|merkez)\b/.test(norm)) {
        targetScope = 'line';
        targetLine = 'MID';
      } else if (/\b(forwards|attackers|front three|strikers|forvet|forvetler|hucum|ileri uclu)\b/.test(norm)) {
        targetScope = 'line';
        targetLine = 'FWD';
      } else {
        const roleKeywords: [RegExp, string][] = [
          [/\b(striker|nine|santrafor|golcu)\b/, 'ST'],
          [/\b(left wing|left winger|sol kanat|sol acik)\b/, 'LW'],
          [/\b(right wing|right winger|sag kanat|sag acik)\b/, 'RW'],
          [/\b(playmaker|ten|cam|oyun kurucu|on numara)\b/, 'CAM'],
          [/\b(left back|sol bek)\b/, 'LB'],
          [/\b(right back|sag bek)\b/, 'RB'],
          [/\b(center back|centre back|stoper)\b/, 'CB'],
          [/\b(keeper|goalkeeper|goalie|kaleci)\b/, 'GK'],
        ];
        for (const [rx, roleCode] of roleKeywords) {
          if (rx.test(norm)) {
            const p = homeEntities.find((e) => e.slot.role === roleCode);
            if (p) {
              targetScope = 'player';
              targetPlayerId = p.profile.id;
              break;
            }
          }
        }
      }
    }

    // 2. Match Unambiguous Soccer Tactical Commands Only (never hijack normal conversation or questions!)
    let intent: TacticalIntentType = 'ENCOURAGE';
    let matchedTacticalVerb = true;
    let durationSec = 9;
    let markOpponentNumber: number | undefined;

    if (isGeneralQuestionUtterance(rawText, norm)) {
      matchedTacticalVerb = false;
    } else if (/\b(overlap|bomb down|underlap|kanattan bindir|cizgiden bindir|bindirme yap|bindir)\b/.test(norm)) {
      intent = 'OVERLAP_WING';
      durationSec = 10;
    } else if (/\b(make a run|run behind|run in behind|in behind|sprint forward|break the line|attack space|arkaya kos|savunma arkasina|arkaya sark|depar at|ileri kos|bosluga kos|kosu yap)\b/.test(norm)) {
      intent = 'MAKE_RUN_BEHIND';
      durationSec = 9;
    } else if (/\b(pass to me|pass here|pass the ball|square it|i am open|im open|bana pas|bana at|buraya pas|bosum pas|topu bana ver|pas ver|pas at)\b/.test(norm)) {
      intent = 'PASS_TO_ME';
      targetScope = 'ballCarrier';
      durationSec = 5;
    } else if (/\b(through ball|slip him through|play it through|thread it|ara pas|ara pasi|derinlemesine pas|kosu yoluna|araya birak)\b/.test(norm)) {
      intent = 'THROUGH_BALL';
      if (targetScope === 'nearest') targetScope = 'ballCarrier';
      durationSec = 6;
    } else if (/\b(shoot now|take the shot|shoot the ball|pull the trigger|have a go|sut cek|kaleye sut|kaleye vur|sutu cek)\b|^ *(shoot|sut) *$/i.test(norm)) {
      intent = 'SHOOT_NOW';
      if (targetScope === 'nearest') targetScope = 'ballCarrier';
      durationSec = 6;
    } else if (/\b(cross it|cross the ball|whip a cross|whip it in|orta ac|orta yap|iceri orta|ceza sahasina orta|arka direge orta)\b/.test(norm)) {
      intent = 'CROSS_NOW';
      if (targetScope === 'nearest') targetScope = 'ballCarrier';
      durationSec = 7;
    } else if (/\b(switch play|switch the play|change flank|oyunu degistir|ters kanada|kanat degistir)\b/.test(norm)) {
      intent = 'SWITCH_PLAY';
      if (targetScope === 'nearest') targetScope = 'ballCarrier';
      durationSec = 6;
    } else if (/\b(stay wide|hug the line|hug the touchline|cizgiye bas|kanatta kal|oyunu genislet|cizgide kal)\b/.test(norm)) {
      intent = 'STAY_WIDE';
      durationSec = 22;
    } else if (/\b(cut inside|invert inside|ice katet|iceri katet|merkeze katet)\b/.test(norm)) {
      intent = 'CUT_INSIDE';
      durationSec = 22;
    } else if (/\b(man mark|mark number|mark their|adam adama|markaj yap|yakindan markaj|numarayi tut)\b/.test(norm)) {
      intent = 'MAN_MARK';
      durationSec = 25;
      const oppMatch =
        norm.match(/(?:mark|tut|markaj)\s+(?:their\s+)?(?:number\s+|numara\s+|#)?(\d{1,2})\b/) ||
        norm.match(/\b(\d{1,2})\s*numarayi\s*tut\b/);
      if (oppMatch) markOpponentNumber = Number(oppMatch[1]);
    } else if (/\b(press high|everyone press|high press|close them down|gegenpress|onde bas|onde pres|pres yap|pres yapsin|sok pres|topa bas)\b/.test(norm)) {
      intent = 'PRESS_HIGH';
      if (targetScope === 'nearest') targetScope = 'team';
      durationSec = 20;
    } else if (/\b(park the bus|hold shape|stay compact|defend deep|dizilisi koru|kompakt kal|geride kapan|pozisyonunu koru)\b/.test(norm)) {
      intent = 'HOLD_SHAPE';
      targetScope = 'team';
      durationSec = 25;
    } else if (/\b(drop deep|drop back|track back|geriye don|defansa don|derine gel|yardima don)\b/.test(norm)) {
      intent = 'DROP_DEEP';
      durationSec = 18;
    } else if (/\b(push up|step the line up|high line|ileri cik|one cik|hatti cikar)\b/.test(norm)) {
      intent = 'PUSH_UP';
      if (targetScope === 'nearest') targetScope = 'team';
      durationSec = 18;
    } else if (/\b(keep possession|calm possession|hold the ball|sakin top cevir|top cevirin|top cevir|topu tutalim)\b/.test(norm)) {
      intent = 'CALM_POSSESSION';
      targetScope = 'team';
      durationSec = 20;
    } else if (/\b(fast tempo|speed up play|counter attack|tempoyu artir|hizli hucum|kontra atak)\b/.test(norm)) {
      intent = 'FAST_TEMPO';
      targetScope = 'team';
      durationSec = 20;
    } else if (/\b(conserve stamina|save energy|pace yourself|enerjini koru|kondisyonunu koru)\b/.test(norm)) {
      intent = 'CONSERVE_STAMINA';
      durationSec = 24;
    } else {
      matchedTacticalVerb = false;
    }

    return {
      cmd: {
        id: `cmd_${Date.now()}`,
        timestamp: Date.now(),
        rawText,
        targetScope,
        targetPlayerId,
        targetLine,
        markOpponentNumber,
        intent,
        durationSec,
        urgency: 0.85,
      },
      matchedTacticalVerb,
    };
  }

  private async tryOllamaParse(
    rawText: string,
    homeEntities: MatchPlayerEntity[],
    scoreDiff: number,
    lang: VoiceLanguage
  ): Promise<TacticalCommand | null> {
    try {
      const rosterSummary = homeEntities
        .map((e) => `#${e.profile.appearance.shirtNumber} ${e.profile.fullName} (${e.slot.role}, ${e.profile.personality}, Stamina ${Math.round(e.stamina)}%)`)
        .join('; ');

      const replyLangNote = lang === 'tr' ? 'Turkish (Türkçe)' : 'English';
      const prompt = `You are a real-time soccer AI coach & player brain. Roster: ${rosterSummary}. Score diff: ${scoreDiff}.
User says: "${rawText}".
If meaningless noise, return {"addressable": false}. Otherwise respond ONLY in JSON (reply MUST be 20 words MAX in ${replyLangNote}): {"addressable": true, "targetNumber": number|null, "teamWide": boolean, "intent": "MAKE_RUN_BEHIND"|"OVERLAP_WING"|"PASS_TO_ME"|"THROUGH_BALL"|"SHOOT_NOW"|"CROSS_NOW"|"SWITCH_PLAY"|"STAY_WIDE"|"CUT_INSIDE"|"DROP_DEEP"|"PUSH_UP"|"PRESS_HIGH"|"HOLD_SHAPE"|"MAN_MARK"|"CALM_POSSESSION"|"FAST_TEMPO"|"ENCOURAGE", "reply": "concise reply <= 20 words"}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2200);
      const res = await fetch(`${this.settings.ollamaUrl.replace(/\/$/, '')}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.settings.ollamaModel,
          prompt,
          format: 'json',
          stream: false,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as { response?: string };
      if (!data.response) return null;
      const parsed = JSON.parse(data.response) as {
        addressable?: boolean;
        targetNumber?: number | null;
        teamWide?: boolean;
        intent?: TacticalIntentType;
        reply?: string;
      };
      if (parsed.addressable === false) return null;
      const matched = parsed.targetNumber
        ? homeEntities.find((e) => e.profile.appearance.shirtNumber === parsed.targetNumber)
        : undefined;

      return {
        id: `cmd_llm_${Date.now()}`,
        timestamp: Date.now(),
        rawText,
        targetScope: parsed.teamWide ? 'team' : matched ? 'player' : 'nearest',
        targetPlayerId: matched?.profile.id,
        intent: parsed.intent || 'ENCOURAGE',
        durationSec: 12,
        urgency: 0.9,
        customReply: parsed.reply ? enforceMaxWords(parsed.reply, 20) : undefined,
      };
    } catch {
      return null;
    }
  }

  private generateInCharacterReply(
    cmd: TacticalCommand,
    responder: MatchPlayerEntity | null,
    scoreDiff: number,
    langOverride?: VoiceLanguage
  ): string {
    const isTr = (langOverride || this.settings.language) === 'tr';
    if (!responder) {
      return isTr ? 'Anlaşıldı hocam, hemen uyguluyoruz!' : 'Copy that Coach, adjusting now!';
    }
    const p = responder.profile;
    const tired = responder.stamina < 28;

    if (tired && (cmd.intent === 'MAKE_RUN_BEHIND' || cmd.intent === 'PRESS_HIGH' || cmd.intent === 'OVERLAP_WING')) {
      return isTr
        ? 'Ciğerlerim yanıyor hocam ama son bir depar daha atıyorum!'
        : `Legs are burning Boss, pushing one more sprint!`;
    }

    if (isTr) {
      const trByIntent: Record<TacticalIntentType, string[]> = {
        MAKE_RUN_BEHIND: [
          'Savunma arkasına sarkıyorum hocam, at topu!',
          'Boşluğu gördüm, arkaya depar atıyorum!',
          'Koşumu yaptım hocam, pası bekliyorum!',
        ],
        OVERLAP_WING: [
          'Çizgiden bindiriyorum hocam, kanada bak!',
          'Kanattan hızla geliyorum!',
        ],
        PASS_TO_ME: [
          'Hemen ayağına oynuyorum!',
          'Pas geliyor, baskıya dikkat!',
        ],
        THROUGH_BALL: [
          'Savunma arasına ara pası bırakıyorum!',
          'Koşu yoluna derin oynuyorum!',
        ],
        SHOOT_NOW: [
          'Kaleyi gördüm hocam, vuruyorum!',
          'Şutu çekiyorum!',
        ],
        CROSS_NOW: [
          'Ceza sahasına kesiyorum ortayı!',
          'Arka direğe ortalıyorum!',
        ],
        SWITCH_PLAY: [
          'Oyunu ters kanada açıyorum!',
          'Diğer kanada uzun dönüyorum!',
        ],
        STAY_WIDE: [
          'Tamam hocam, çizgiye basıp oyunu genişletiyorum.',
          'Kanatta açık bekliyorum!',
        ],
        CUT_INSIDE: [
          'Merkeze doğru içe katediyorum!',
          'İçeri girip şut açısı arıyorum!',
        ],
        DROP_DEEP: [
          'Geriye gelip oyun kurulumuna yardım ediyorum!',
          'Defansa yardıma dönüyorum hocam!',
        ],
        PUSH_UP: [
          'Savunma hattını öne çıkarıyoruz, sıkıştırın!',
          'Hep birlikte ileri çıkıyoruz!',
        ],
        PRESS_HIGH: [
          'Önde şok pres başlıyor! Nefes aldırmayın!',
          'Topa basıyoruz çocuklar, kapalım şu topu!',
        ],
        HOLD_SHAPE: [
          'Dizilişi koruyoruz, bloklar arası kapalı!',
          'Kompakt kalıyoruz hocam, geçit yok!',
        ],
        MAN_MARK: [
          'Adama yapıştım hocam, adım attırmam!',
          'Bire bir markajdayım, bende o!',
        ],
        CALM_POSSESSION: [
          'Tempoyu düşürüp sakin top çeviriyoruz.',
          'Acele yok çocuklar, ayağa paslarla tutalım.',
        ],
        FAST_TEMPO: [
          'Tempoyu artırıyoruz! Tek paslarla hızlı çıkalım!',
          'Hızlı hücum, çabuk oynuyoruz!',
        ],
        CONSERVE_STAMINA: [
          'Nefeslenip pozisyonumu koruyorum hocam.',
          'Anlaşıldı hocam, enerjimi dengeliyorum.',
        ],
        ENCOURAGE: [
          scoreDiff < 0
            ? 'Pes etmek yok hocam, bu maçı çevireceğiz!'
            : 'Eyvallah hocam, sahada kendimi çok iyi hissediyorum!',
          'Motivasyon tam hocam, devam ediyoruz!',
        ],
      };
      const trPool = trByIntent[cmd.intent] || trByIntent.ENCOURAGE;
      const baseTr = trPool[Math.floor(Math.random() * trPool.length)];
      return cmd.targetScope === 'player'
        ? enforceMaxWords(this.adaptToneForPlayer(p, baseTr, baseTr, 'tr'), 20)
        : enforceMaxWords(baseTr, 20);
    }

    const byIntent: Record<TacticalIntentType, string[]> = {
      MAKE_RUN_BEHIND: [
        `On my horse! Play it in behind!`,
        `Breaking their back line now, hit me!`,
        `I see the gap Coach, sprinting through!`,
      ],
      OVERLAP_WING: [
        `Overlapping wide now, look down the flank!`,
        `Flying down the touchline Boss!`,
      ],
      PASS_TO_ME: [
        `Playing it to your feet right now!`,
        `Coming to you, watch the press!`,
      ],
      THROUGH_BALL: [
        `Threading it through the channel!`,
        `Splitting the defenders now!`,
      ],
      SHOOT_NOW: [
        `Lining it up—taking the shot!`,
        `Going for goal!`,
      ],
      CROSS_NOW: [
        `Whipping it into the danger area!`,
        `Sending it across to the box now!`,
      ],
      SWITCH_PLAY: [
        `Switching fields to the far side!`,
        `Opening it up wide!`,
      ],
      STAY_WIDE: [
        `Got it Coach, hugging the touchline to stretch them.`,
        `Staying wide on the chalk!`,
      ],
      CUT_INSIDE: [
        `Drifting into the half-space now!`,
        `Cutting inside onto my ${p.preferredFoot.toLowerCase()} foot!`,
      ],
      DROP_DEEP: [
        `Dropping into the pocket to help build up!`,
        `Tracking back now Boss!`,
      ],
      PUSH_UP: [
        `Stepping the line up! Squeeze them!`,
        `Pushing high together!`,
      ],
      PRESS_HIGH: [
        `Hunting the ball! Everybody press!`,
        `Closing them down high! No time on the ball!`,
      ],
      HOLD_SHAPE: [
        `Locking the block down, staying compact!`,
        `Holding our shape, nobody gets through!`,
      ],
      MAN_MARK: [
        `Glued to him Coach, he won't breathe!`,
        `I've got him locked down tight!`,
      ],
      CALM_POSSESSION: [
        `Slowing the tempo down, keeping it clean.`,
        `Composure boys, let's work the ball.`,
      ],
      FAST_TEMPO: [
        `Picking up the pace! Quick combinations!`,
        `Let's go direct, hit them fast!`,
      ],
      CONSERVE_STAMINA: [
        `Catching my breath and holding position.`,
        `Understood Coach, managing my tank.`,
      ],
      ENCOURAGE: [
        scoreDiff < 0
          ? `Heads up, we're still in this fight Coach!`
          : `Appreciate you Boss, feeling sharp out here!`,
        `Focused and ready, let's get another!`,
      ],
    };

    const pool = byIntent[cmd.intent] || byIntent.ENCOURAGE;
    const baseEn = pool[Math.floor(Math.random() * pool.length)];
    return cmd.targetScope === 'player'
      ? enforceMaxWords(this.adaptToneForPlayer(p, baseEn, baseEn, 'en'), 20)
      : enforceMaxWords(baseEn, 20);
  }

  public async speakAiAssistantVoice(text: string, langOverride?: VoiceLanguage): Promise<void> {
    const capped = enforceMaxWords(text, 20);
    const useLang = langOverride || this.settings.language;
    const aiVoiceProfile = {
      voice: {
        lang: useLang === 'tr' ? 'tr-TR' : 'en-US',
        accentLabel: 'AI Assistant',
        neuralVoice: useLang === 'tr' ? 'tr-TR-AhmetNeural' : 'en-US-GuyNeural',
        pitch: 0.98,
        rate: 1.03,
      },
    } as unknown as PlayerProfile;
    await this.speakPlayerVoice(aiVoiceProfile, capped, useLang, 'AI');
  }

  /** true while a TTS line is playing (the microphone is off meanwhile) */
  public get speakingTts(): boolean {
    return this.micHeldForTts;
  }

  /** Turns the recognizer off for a TTS line (it would hear the voice and answer itself). Returns the line's id. */
  private holdMicForTts(maxSec: number): number {
    const id = ++this.ttsSpeakId;
    this.micHeldForTts = true;
    if (this.micHoldTimer !== null) window.clearTimeout(this.micHoldTimer);
    // safety net: speech engines do not always report the end
    this.micHoldTimer = window.setTimeout(() => this.releaseMicAfterTts(id, 0), maxSec * 1000);
    this.clearInterimCommitTimer();
    this.interimBuffer = '';
    if (this.restartTimerId !== null) {
      window.clearTimeout(this.restartTimerId);
      this.restartTimerId = null;
    }
    const old = this.recognition;
    this.recognition = null;
    this.isListening = false;
    if (old) {
      old.onstart = null;
      old.onaudiostart = null;
      old.onsoundstart = null;
      old.onspeechstart = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      try {
        old.abort();
      } catch {
        // ignore
      }
    }
    this.hudCallbacks.onMicStateChange(
      false,
      this.settings.language === 'tr' ? '🔇 Oyuncu konuşuyor, mikrofon bekliyor…' : '🔇 Player speaking, mic paused…'
    );
    return id;
  }

  /** Mic back on shortly after the TTS line `id` ended (a newer line keeps it off). */
  private releaseMicAfterTts(id: number, delayMs = 350): void {
    if (id !== this.ttsSpeakId) return;
    if (this.micHoldTimer !== null) window.clearTimeout(this.micHoldTimer);
    this.micHoldTimer = window.setTimeout(() => {
      this.micHoldTimer = null;
      if (id !== this.ttsSpeakId) return;
      this.micHeldForTts = false;
      if (this.wantListening && this.settings.enabled && !this.micPermissionBlocked) this.hardRecycleRecognition();
    }, delayMs);
  }

  /** Loudness of a playing TTS audio element (for lip sync), through a WebAudio analyser. */
  private audioLevel(audio: HTMLAudioElement): (() => number) | undefined {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return undefined;
      this.ttsCtx ??= new Ctx();
      if (this.ttsCtx.state === 'suspended') void this.ttsCtx.resume();
      const src = this.ttsCtx.createMediaElementSource(audio);
      const an = this.ttsCtx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      an.connect(this.ttsCtx.destination);
      const buf = new Float32Array(an.fftSize);
      return () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        return Math.sqrt(sum / buf.length);
      };
    } catch {
      return undefined;
    }
  }

  public async speakPlayerVoice(
    player: PlayerProfile,
    text: string,
    langOverride?: VoiceLanguage,
    speakerLabel?: string,
    /** Lip sync for the line actually spoken (it may be shortened); gets the text and the speech rate. */
    lipSync?: (spokenText: string, rate: number) => LipSyncHandle | null
  ): Promise<void> {
    if (!this.settings.enabled) return;
    const capped = enforceMaxWords(text, 20);
    this.lastTtsNormalized = stripDiacritics(capped).replace(/[^a-z0-9\s]/g, '').trim();
    this.lastTtsExpiresAt = Date.now() + 4500;
    this.hudCallbacks.onTtsSpoken(
      capped,
      speakerLabel || (player.lastName ? `#${player.appearance?.shirtNumber ?? ''} ${player.lastName}`.trim() : 'AI')
    );

    if (this.settings.ttsVolume <= 0.01) return;

    const isTr = (langOverride || this.settings.language) === 'tr';
    const holdId = this.holdMicForTts(4 + capped.split(/\s+/).length * 0.6);
    const targetNeuralVoice = isTr ? 'tr-TR-AhmetNeural' : player.voice.neuralVoice;

    // 1. Neural accented male voice from /api/tts (server: Azure Speech; dev: the same, or the local sidecar).
    // When it is not there (no key, offline) the browser voices take over and it is tried again a few minutes later.
    if (this.settings.useLocalNeuralTts && (this.neuralTtsAvailable !== false || Date.now() > this.neuralRetryAt)) {
      try {
        const params = new URLSearchParams({
          voice: targetNeuralVoice,
          lang: isTr ? 'tr-TR' : player.voice.lang,
          text: capped,
          rate: String(player.voice.rate ?? 1),
        });
        const controller = new AbortController();
        const t = window.setTimeout(() => controller.abort(), 5000);
        const res = await fetch(assetUrl(`/api/tts?${params.toString()}`), { signal: controller.signal });
        clearTimeout(t);

        if (res.ok && res.headers.get('content-type')?.includes('audio')) {
          this.neuralTtsAvailable = true;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          if (this.currentAudio) {
            this.currentAudio.pause();
          }
          const audio = new Audio(url);
          audio.volume = this.settings.ttsVolume;
          this.currentAudio = audio;
          const sync = lipSync?.(capped, 1) ?? null;
          const level = sync ? this.audioLevel(audio) : undefined;
          audio.onplaying = () =>
            sync?.start(Number.isFinite(audio.duration) ? audio.duration : undefined, () => audio.currentTime, level);
          audio.onpause = () => {
            sync?.end();
            this.releaseMicAfterTts(holdId);
          };
          audio.onended = () => {
            sync?.end();
            this.releaseMicAfterTts(holdId);
            URL.revokeObjectURL(url);
          };
          audio.onerror = () => this.releaseMicAfterTts(holdId);
          await audio.play();
          return;
        } else if (res.status === 503 || res.status === 404 || !res.headers.get('content-type')?.includes('json')) {
          // no voice service here (no key, no route): browser voices for a while; any other failure (one voice,
          // the daily budget) only sends this line to the browser voice
          this.neuralTtsAvailable = false;
          this.neuralRetryAt = Date.now() + 180_000;
        }
      } catch {
        this.neuralTtsAvailable = false;
        this.neuralRetryAt = Date.now() + 180_000;
      }
    }

    // 2. Non-blocking Free Browser Web Speech Synthesis (avoids Windows SAPI5 synchronous getVoices/cancel freeze & recovers mic after playback!)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      if (this.speakTimerId !== null) {
        window.clearTimeout(this.speakTimerId);
        this.speakTimerId = null;
      }
      // a line still speaking or queued (Chrome can leave one queued for ever) is dropped first
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore SAPI5 cancel warning
        }
      }

      const desiredLang = isTr ? 'tr-TR' : player.voice.lang;
      const voices = this.cachedVoices;

      this.speakTimerId = window.setTimeout(() => {
        this.speakTimerId = null;
        try {
          const utter = new SpeechSynthesisUtterance(capped);
          utter.volume = this.settings.ttsVolume;
          utter.rate = player.voice.rate;
          utter.lang = desiredLang;

          // every player is a man with his own accent: a male voice of his language, else his language's voice made deeper
          const choice = pickMaleVoice(
            voices,
            desiredLang,
            isTr ? 'tr-TR' : 'en-US',
            voiceSeed(`${player.id ?? ''}${player.lastName ?? speakerLabel ?? ''}`)
          );
          if (choice.voice) {
            utter.voice = choice.voice;
            utter.lang = choice.voice.lang;
          }
          utter.pitch = choice.male ? Math.min(player.voice.pitch, 1.05) : Math.min(player.voice.pitch, 1) * 0.65;

          const checkMicAfterTts = () => {
            if (this.wantListening && this.settings.enabled && !this.micPermissionBlocked && !this.micHeldForTts) {
              if (!this.isListening || Date.now() - this.lastRecEventAt > 8000) {
                this.scheduleRestart(180, true);
              }
            }
          };
          const sync = lipSync?.(capped, utter.rate) ?? null;
          let started = false;
          utter.onstart = () => {
            started = true;
            sync?.start();
          };
          if (sync) {
            utter.onboundary = (e) => {
              if (e.name === 'word') sync.boundary(e.charIndex);
            };
          }
          utter.onend = () => {
            sync?.end();
            this.releaseMicAfterTts(holdId);
            checkMicAfterTts();
          };
          utter.onerror = () => {
            sync?.end();
            this.releaseMicAfterTts(holdId);
            checkMicAfterTts();
          };

          window.speechSynthesis.speak(utter);
          // the speech engine sometimes never starts a line (stuck queue): reset it and give the mic back
          window.setTimeout(() => {
            if (started || holdId !== this.ttsSpeakId) return;
            try {
              window.speechSynthesis.cancel();
            } catch {
              // ignore
            }
            sync?.end();
            this.releaseMicAfterTts(holdId, 0);
          }, 3000);
        } catch {
          // speech engine hiccup: nothing will be said, the mic comes back
          this.releaseMicAfterTts(holdId);
        }
      }, 45);
    } else {
      this.releaseMicAfterTts(holdId);
    }
  }
}
