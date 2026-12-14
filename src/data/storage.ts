import { MatchSettings, PlayerProfile, TeamConfig, VoiceSettings } from '../types/game';
import {
  assignSquadToTeamFormation,
  autoDraftComputerOpponentTeam,
  buildBalanced20WithinBudget,
  createWorld200PlayerPool,
  TRANSFER_BUDGET_MILLIONS,
} from './worldPlayers200';
import { UNIFORM_CATALOG } from './uniformCatalog';

const DB_NAME = 'ai_voice_soccer_db_v3_world200';
const DB_VERSION = 1;

export interface SavedCareerState {
  players: PlayerProfile[];
  teams: TeamConfig[];
  matchSettings: MatchSettings;
  voiceSettings: VoiceSettings;
  transferBudgetMillions: number;
  selectedSquadIds: string[];
  first11Ids?: string[];
  selectedUniformId: string;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: true,
  language:
    typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('tr')
      ? 'tr'
      : 'en',
  continuousListening: true,
  useLocalNeuralTts: true,
  voiceSettingsRev: 1,
  useOllamaBrain: false,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:3b',
  aiApiKey: '',
  ttsVolume: 0.9,
  stadiumAudioVolume: 0.65,
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet<T>(key: string, val: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadOrCreateCareerState(): Promise<SavedCareerState> {
  try {
    const saved = await idbGet<SavedCareerState>('career_state');
    if (
      saved &&
      Array.isArray(saved.players) &&
      saved.players.length >= 200 &&
      saved.players[0]?.isWorldStar &&
      saved.teams?.length >= 2
    ) {
      if (!saved.voiceSettings.language) {
        saved.voiceSettings.language = DEFAULT_VOICE_SETTINGS.language;
      }
      saved.voiceSettings.continuousListening = true;
      // the server now has neural accented voices: switch them on once (the browser's stay the fallback)
      if ((saved.voiceSettings.voiceSettingsRev ?? 0) < 1) {
        saved.voiceSettings.useLocalNeuralTts = true;
        saved.voiceSettings.voiceSettingsRev = 1;
      }
      saved.transferBudgetMillions = TRANSFER_BUDGET_MILLIONS;
      // Looks (hair, beard, height, weight, build) and voices come from the code's player data, not the save, so data fixes reach old saves
      const freshPool = createWorld200PlayerPool();
      const freshById = new Map(freshPool.map((p) => [p.id, p]));
      // players added to the pool after this save was made (ids continue at ws_201) join the transfer market
      const savedIds = new Set(saved.players.map((p) => p.id));
      for (const p of freshPool) if (!savedIds.has(p.id)) saved.players.push(p);
      for (const p of saved.players) {
        const fresh = freshById.get(p.id);
        if (fresh) {
          p.appearance = { ...fresh.appearance, shirtNumber: p.appearance.shirtNumber, bootColorHex: p.appearance.bootColorHex };
          p.voice = fresh.voice; // accent and neural voice come from the code too
        }
      }
      if (!Array.isArray(saved.selectedSquadIds)) {
        saved.selectedSquadIds = [...saved.teams[0].starterIds, ...saved.teams[0].subIds].slice(0, 20);
      }
      const squadSet = new Set(saved.selectedSquadIds);
      if (!Array.isArray(saved.first11Ids)) {
        saved.first11Ids = (saved.teams[0].starterIds || []).filter((id) => squadSet.has(id)).slice(0, 11);
      } else {
        saved.first11Ids = saved.first11Ids.filter((id) => squadSet.has(id)).slice(0, 11);
      }
      if (!saved.selectedUniformId) {
        saved.selectedUniformId = saved.teams[0].uniformId || UNIFORM_CATALOG[0].id;
      }
      return saved;
    }
  } catch (err) {
    console.warn('IndexedDB load warning, seeding fresh 200 world-star transfer pool:', err);
  }

  return createFreshCareerState();
}

export async function createFreshCareerState(): Promise<SavedCareerState> {
  const players = createWorld200PlayerPool();
  const userUniform = UNIFORM_CATALOG[0];
  const initialUserSquadIds = buildBalanced20WithinBudget(
    players,
    [],
    new Set(),
    TRANSFER_BUDGET_MILLIONS
  );

  const userTeam: TeamConfig = {
    id: 'team_user',
    name: 'My Dream FC',
    shortName: 'MYT',
    primaryColor: userUniform.primaryColor,
    secondaryColor: userUniform.secondaryColor,
    shortsColor: userUniform.shortsColor,
    gkColor: userUniform.gkColor,
    uniformId: userUniform.id,
    crestStyle: 'crown',
    formation: '4-3-3',
    starterIds: [],
    subIds: [],
    captainId: '',
    tactics: { defensiveLine: 0.62, pressIntensity: 0.68, tempo: 0.72, width: 0.75 },
    isCustom: true,
  };
  assignSquadToTeamFormation(initialUserSquadIds, players, userTeam, userUniform.id);

  const computerTeam: TeamConfig = {
    id: 'team_computer',
    name: 'World XI',
    shortName: 'WXI',
    primaryColor: UNIFORM_CATALOG[1].primaryColor,
    secondaryColor: UNIFORM_CATALOG[1].secondaryColor,
    shortsColor: UNIFORM_CATALOG[1].shortsColor,
    gkColor: UNIFORM_CATALOG[1].gkColor,
    uniformId: UNIFORM_CATALOG[1].id,
    crestStyle: 'shield',
    formation: '4-3-3',
    starterIds: [],
    subIds: [],
    captainId: '',
    tactics: { defensiveLine: 0.58, pressIntensity: 0.65, tempo: 0.68, width: 0.72 },
  };
  autoDraftComputerOpponentTeam(players, initialUserSquadIds, userUniform.id, computerTeam);

  const state: SavedCareerState = {
    players,
    teams: [userTeam, computerTeam],
    matchSettings: {
      homeTeamId: userTeam.id,
      awayTeamId: computerTeam.id,
      format: '11v11',
      halfDurationMinutes: 4,
      controlMode: 'hybrid',
      cameraMode: 'broadcast',
      lighting: 'floodlight_night',
      difficulty: 'professional',
    },
    voiceSettings: { ...DEFAULT_VOICE_SETTINGS },
    transferBudgetMillions: TRANSFER_BUDGET_MILLIONS,
    selectedSquadIds: initialUserSquadIds,
    first11Ids: [...userTeam.starterIds].slice(0, 11),
    selectedUniformId: userUniform.id,
  };
  await saveCareerState(state);
  return state;
}

export async function saveCareerState(state: SavedCareerState): Promise<void> {
  try {
    await idbSet('career_state', state);
  } catch (err) {
    console.warn('IndexedDB save failed:', err);
  }
}
