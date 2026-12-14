import { REAL_WEIGHT_KG } from './playerBodyMass';
import {
  AttributeKey,
  FacialHairStyle,
  PersonalityType,
  PlayerAppearance,
  PlayerAttributes,
  PlayerProfile,
  PlayerRoleCategory,
  PositionCode,
  TeamConfig,
} from '../types/game';
import { ALL_ATTRIBUTE_KEYS } from './playerGenerator';
import { getFormationSlots } from '../engine/Formations';
import { getUniformById, pickContrastingComputerUniform } from './uniformCatalog';

export const TRANSFER_BUDGET_MILLIONS = 1000;
export const REQUIRED_SQUAD_SIZE = 20;

interface NationMeta {
  name: string;
  flag: string;
  /** accent of the browser voice fallback */
  lang: string;
  /** male Azure neural voices of the nation (players are spread over them); reading English they give the accent */
  voice: string;
  voices?: string[];
}

const NATION_META: Record<string, NationMeta> = {
  FRA: { name: 'France', flag: '🇫🇷', lang: 'fr-FR', voice: 'fr-FR-HenriNeural', voices: ['fr-FR-HenriNeural', 'fr-FR-AlainNeural', 'fr-FR-ClaudeNeural', 'fr-FR-JeromeNeural', 'fr-FR-YvesNeural'] },
  NOR: { name: 'Norway', flag: '🇳🇴', lang: 'nb-NO', voice: 'nb-NO-FinnNeural' },
  ENG: { name: 'England', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', lang: 'en-GB', voice: 'en-GB-RyanNeural', voices: ['en-GB-RyanNeural', 'en-GB-ThomasNeural', 'en-GB-AlfieNeural', 'en-GB-ElliotNeural', 'en-GB-EthanNeural', 'en-GB-NoahNeural', 'en-GB-OliverNeural'] },
  BRA: { name: 'Brazil', flag: '🇧🇷', lang: 'pt-BR', voice: 'pt-BR-AntonioNeural', voices: ['pt-BR-AntonioNeural', 'pt-BR-DonatoNeural', 'pt-BR-FabioNeural', 'pt-BR-HumbertoNeural', 'pt-BR-JulioNeural', 'pt-BR-NicolauNeural'] },
  ESP: { name: 'Spain', flag: '🇪🇸', lang: 'es-ES', voice: 'es-ES-AlvaroNeural', voices: ['es-ES-AlvaroNeural', 'es-ES-ArnauNeural', 'es-ES-DarioNeural', 'es-ES-EliasNeural', 'es-ES-SaulNeural', 'es-ES-TeoNeural'] },
  ARG: { name: 'Argentina', flag: '🇦🇷', lang: 'es-AR', voice: 'es-AR-TomasNeural' },
  GER: { name: 'Germany', flag: '🇩🇪', lang: 'de-DE', voice: 'de-DE-ConradNeural', voices: ['de-DE-ConradNeural', 'de-DE-KillianNeural', 'de-DE-BerndNeural', 'de-DE-ChristophNeural', 'de-DE-KasperNeural', 'de-DE-RalfNeural'] },
  POR: { name: 'Portugal', flag: '🇵🇹', lang: 'pt-PT', voice: 'pt-PT-DuarteNeural' },
  NED: { name: 'Netherlands', flag: '🇳🇱', lang: 'nl-NL', voice: 'nl-NL-MaartenNeural' },
  ITA: { name: 'Italy', flag: '🇮🇹', lang: 'it-IT', voice: 'it-IT-DiegoNeural', voices: ['it-IT-DiegoNeural', 'it-IT-BenignoNeural', 'it-IT-CalimeroNeural', 'it-IT-CataldoNeural', 'it-IT-GianniNeural', 'it-IT-LisandroNeural', 'it-IT-RinaldoNeural'] },
  BEL: { name: 'Belgium', flag: '🇧🇪', lang: 'fr-BE', voice: 'fr-BE-GerardNeural', voices: ['fr-BE-GerardNeural', 'nl-BE-ArnaudNeural'] },
  TUR: { name: 'Türkiye', flag: '🇹🇷', lang: 'tr-TR', voice: 'tr-TR-AhmetNeural' },
  CRO: { name: 'Croatia', flag: '🇭🇷', lang: 'hr-HR', voice: 'hr-HR-SreckoNeural' },
  URU: { name: 'Uruguay', flag: '🇺🇾', lang: 'es-UY', voice: 'es-UY-MateoNeural' },
  EGY: { name: 'Egypt', flag: '🇪🇬', lang: 'ar-EG', voice: 'ar-EG-ShakirNeural' },
  NGA: { name: 'Nigeria', flag: '🇳🇬', lang: 'en-NG', voice: 'en-NG-AbeoNeural' },
  MAR: { name: 'Morocco', flag: '🇲🇦', lang: 'fr-FR', voice: 'fr-FR-HenriNeural', voices: ['fr-FR-HenriNeural', 'ar-MA-JamalNeural'] },
  KOR: { name: 'South Korea', flag: '🇰🇷', lang: 'ko-KR', voice: 'ko-KR-InJoonNeural' },
  JPN: { name: 'Japan', flag: '🇯🇵', lang: 'ja-JP', voice: 'ja-JP-KeitaNeural' },
  COL: { name: 'Colombia', flag: '🇨🇴', lang: 'es-CO', voice: 'es-CO-GonzaloNeural' },
  POL: { name: 'Poland', flag: '🇵🇱', lang: 'pl-PL', voice: 'pl-PL-MarekNeural' },
  SWE: { name: 'Sweden', flag: '🇸🇪', lang: 'sv-SE', voice: 'sv-SE-MattiasNeural' },
  SUI: { name: 'Switzerland', flag: '🇨🇭', lang: 'de-CH', voice: 'de-CH-JanNeural' },
  SVN: { name: 'Slovenia', flag: '🇸🇮', lang: 'sl-SI', voice: 'sl-SI-RokNeural' },
  GEO: { name: 'Georgia', flag: '🇬🇪', lang: 'ka-GE', voice: 'ka-GE-GiorgiNeural' },
  UKR: { name: 'Ukraine', flag: '🇺🇦', lang: 'uk-UA', voice: 'uk-UA-OstapNeural' },
  CAN: { name: 'Canada', flag: '🇨🇦', lang: 'en-CA', voice: 'en-CA-LiamNeural' },
  SCO: { name: 'Scotland', flag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', lang: 'en-GB', voice: 'en-GB-ThomasNeural' },
  HUN: { name: 'Hungary', flag: '🇭🇺', lang: 'hu-HU', voice: 'hu-HU-TamasNeural' },
  ECU: { name: 'Ecuador', flag: '🇪🇨', lang: 'es-EC', voice: 'es-EC-LuisNeural' },
  USA: { name: 'USA', flag: '🇺🇸', lang: 'en-US', voice: 'en-US-GuyNeural', voices: ['en-US-GuyNeural', 'en-US-AndrewNeural', 'en-US-BrianNeural', 'en-US-ChristopherNeural', 'en-US-EricNeural'] },
  SRB: { name: 'Serbia', flag: '🇷🇸', lang: 'sr-RS', voice: 'hr-HR-SreckoNeural' },
  SEN: { name: 'Senegal', flag: '🇸🇳', lang: 'fr-FR', voice: 'fr-FR-AlainNeural' },
  GUI: { name: 'Guinea', flag: '🇬🇳', lang: 'fr-FR', voice: 'fr-FR-JeromeNeural' },
  BIH: { name: 'Bosnia', flag: '🇧🇦', lang: 'bs-BA', voice: 'bs-BA-GoranNeural' },
  DEN: { name: 'Denmark', flag: '🇩🇰', lang: 'da-DK', voice: 'da-DK-JeppeNeural' },
  RUS: { name: 'Russia', flag: '🇷🇺', lang: 'ru-RU', voice: 'ru-RU-DmitryNeural' },
};

type SkinPreset = 'fair' | 'light' | 'med' | 'olive' | 'tan' | 'brown' | 'dark' | 'asian';

const SKIN_PRESET_MAP: Record<
  SkinPreset,
  { hex: string; tex: string; african: number; asian: number }
> = {
  fair: { hex: '#f2ccb2', tex: 'skin_light_1.jpg', african: 0.0, asian: 0.0 },
  light: { hex: '#e6b89c', tex: 'skin_light_1.jpg', african: 0.05, asian: 0.0 },
  med: { hex: '#d8a07c', tex: 'skin_light_2.jpg', african: 0.1, asian: 0.05 },
  olive: { hex: '#c88e68', tex: 'skin_olive_mature.jpg', african: 0.12, asian: 0.05 },
  tan: { hex: '#b57952', tex: 'skin_olive_mature.jpg', african: 0.35, asian: 0.05 },
  brown: { hex: '#865032', tex: 'skin_dark_1.jpg', african: 0.75, asian: 0.0 },
  dark: { hex: '#59321c', tex: 'skin_dark_2.jpg', african: 0.92, asian: 0.0 },
  asian: { hex: '#e7bc9b', tex: 'skin_asian_1.jpg', african: 0.0, asian: 0.88 },
};

/**
 * Compact tuple for each of the 200 world-famous players:
 * [fullName, shirtNum, nation, pos, cat, ovr, priceM, age, heightCm, foot, pac, sho, pas, dri, def, phy, skin, hairStyle, hairHex, beard, eyeColor, wikiSlug, mask?]
 */
type StarTuple = [
  string,
  number,
  string,
  PositionCode,
  PlayerRoleCategory,
  number,
  number,
  number,
  number,
  'Right' | 'Left' | 'Both',
  number,
  number,
  number,
  number,
  number,
  number,
  SkinPreset,
  PlayerAppearance['hairStyle'],
  string,
  FacialHairStyle,
  'brown' | 'blue' | 'green' | 'hazel',
  string,
  boolean?
];

const WORLD_200_TUPLES: StarTuple[] = [
  // ===================== 1. GOALKEEPERS (20) =====================
  ['Thibaut Courtois', 1, 'BEL', 'GK', 'GK', 91, 48, 32, 200, 'Left', 90, 89, 78, 92, 52, 90, 'light', 'short', '#2b211a', 'chin_strap', 'brown', 'Thibaut_Courtois'],
  ['Alisson Becker', 1, 'BRA', 'GK', 'GK', 90, 42, 32, 193, 'Right', 87, 88, 86, 90, 54, 90, 'med', 'long', '#231914', 'full_beard', 'hazel', 'Alisson_Becker'],
  ['Gianluigi Donnarumma', 99, 'ITA', 'GK', 'GK', 89, 44, 26, 196, 'Right', 90, 85, 79, 91, 50, 87, 'olive', 'short', '#1c1613', 'full_beard', 'brown', 'Gianluigi_Donnarumma'],
  ['Ederson Moraes', 31, 'BRA', 'GK', 'GK', 89, 38, 31, 188, 'Left', 87, 84, 92, 88, 62, 87, 'tan', 'short', '#141110', 'chin_strap', 'brown', 'Ederson_(footballer,_born_1993)'],
  ['Mike Maignan', 16, 'FRA', 'GK', 'GK', 88, 36, 29, 191, 'Right', 87, 85, 85, 89, 56, 86, 'brown', 'fade', '#121010', 'goatee', 'brown', 'Mike_Maignan'],
  ['Marc-André ter Stegen', 1, 'GER', 'GK', 'GK', 89, 35, 32, 187, 'Right', 86, 86, 89, 90, 48, 87, 'fair', 'short', '#6e5236', 'stubble', 'blue', 'Marc-André_ter_Stegen'],
  ['Jan Oblak', 13, 'SVN', 'GK', 'GK', 88, 32, 32, 188, 'Right', 86, 90, 78, 88, 49, 88, 'fair', 'short', '#9a7046', 'full_beard', 'blue', 'Jan_Oblak'],
  ['Emiliano Martínez', 23, 'ARG', 'GK', 'GK', 88, 34, 32, 195, 'Right', 87, 86, 83, 89, 55, 88, 'med', 'fade', '#1f1916', 'stubble', 'brown', 'Emiliano_Martínez'],
  ['Gregor Kobel', 1, 'SUI', 'GK', 'GK', 88, 34, 27, 195, 'Right', 88, 85, 77, 90, 48, 87, 'light', 'short', '#3d2c1e', 'stubble', 'hazel', 'Gregor_Kobel'],
  ['Yann Sommer', 1, 'SUI', 'GK', 'GK', 87, 22, 35, 183, 'Right', 86, 84, 83, 89, 50, 86, 'light', 'long', '#35251a', 'stubble', 'hazel', 'Yann_Sommer'],
  ['Manuel Neuer', 1, 'GER', 'GK', 'GK', 87, 20, 38, 193, 'Right', 84, 85, 90, 86, 56, 88, 'fair', 'short', '#9e8256', 'none', 'blue', 'Manuel_Neuer'],
  ['David Raya', 22, 'ESP', 'GK', 'GK', 87, 30, 29, 183, 'Right', 86, 85, 87, 88, 52, 86, 'olive', 'bun', '#1e1714', 'full_beard', 'hazel', 'David_Raya'],
  ['Unai Simón', 1, 'ESP', 'GK', 'GK', 86, 26, 27, 190, 'Right', 86, 83, 80, 88, 49, 85, 'light', 'short', '#2e2219', 'full_beard', 'brown', 'Unai_Simón'],
  ['Diogo Costa', 99, 'POR', 'GK', 'GK', 86, 28, 25, 192, 'Right', 85, 83, 86, 87, 50, 85, 'olive', 'short', '#201815', 'full_beard', 'brown', 'Diogo_Costa'],
  ['Giorgi Mamardashvili', 25, 'GEO', 'GK', 'GK', 86, 27, 24, 197, 'Left', 87, 84, 76, 88, 46, 85, 'light', 'curly', '#221a15', 'full_beard', 'brown', 'Giorgi_Mamardashvili'],
  ['Guglielmo Vicario', 13, 'ITA', 'GK', 'GK', 85, 22, 28, 194, 'Right', 86, 81, 79, 88, 48, 83, 'light', 'short', '#2c2018', 'stubble', 'brown', 'Guglielmo_Vicario'],
  ['Andriy Lunin', 13, 'UKR', 'GK', 'GK', 84, 19, 26, 191, 'Right', 84, 82, 79, 86, 46, 83, 'fair', 'bun', '#7a5a38', 'none', 'blue', 'Andriy_Lunin'],
  ['Jordan Pickford', 1, 'ENG', 'GK', 'GK', 84, 16, 30, 185, 'Left', 84, 80, 87, 86, 51, 82, 'fair', 'short', '#b8945e', 'none', 'blue', 'Jordan_Pickford'],
  ['Mert Günok', 34, 'TUR', 'GK', 'GK', 82, 10, 35, 196, 'Right', 81, 80, 78, 84, 46, 82, 'light', 'short', '#7d6040', 'stubble', 'brown', 'Mert_Günok'],
  ['Uğurcan Çakır', 1, 'TUR', 'GK', 'GK', 82, 11, 28, 191, 'Right', 83, 79, 76, 85, 47, 81, 'light', 'short', '#2b2018', 'full_beard', 'hazel', 'Uğurcan_Çakır'],

  // ===================== 2. DEFENDERS (54) =====================
  ['Virgil van Dijk', 4, 'NED', 'CB', 'DEF', 90, 50, 33, 195, 'Right', 80, 62, 74, 73, 91, 88, 'tan', 'curly', '#1a1512', 'goatee', 'brown', 'Virgil_van_Dijk'],
  ['Rúben Dias', 3, 'POR', 'CB', 'DEF', 89, 48, 27, 187, 'Right', 72, 55, 73, 71, 90, 88, 'olive', 'curly', '#221a14', 'full_beard', 'brown', 'Rúben_Dias'],
  ['William Saliba', 2, 'FRA', 'CB', 'DEF', 89, 52, 24, 192, 'Right', 84, 52, 74, 75, 89, 86, 'brown', 'buzz', '#141110', 'stubble', 'brown', 'William_Saliba'],
  ['Antonio Rüdiger', 22, 'GER', 'CB', 'DEF', 89, 44, 32, 190, 'Right', 85, 56, 71, 70, 88, 88, 'dark', 'buzz', '#100e0d', 'full_beard', 'brown', 'Antonio_Rüdiger'],
  ['Gabriel Magalhães', 6, 'BRA', 'CB', 'DEF', 88, 42, 27, 190, 'Left', 77, 56, 69, 68, 88, 87, 'brown', 'fade', '#141110', 'chin_strap', 'brown', 'Gabriel_Magalhães'],
  ['Alessandro Bastoni', 95, 'ITA', 'CB', 'DEF', 88, 45, 25, 190, 'Left', 78, 56, 79, 77, 88, 84, 'fair', 'short', '#4e3929', 'none', 'hazel', 'Alessandro_Bastoni'],
  ['Marquinhos', 5, 'BRA', 'CB', 'DEF', 88, 38, 30, 183, 'Right', 81, 56, 77, 76, 89, 82, 'tan', 'curly', '#1d1613', 'chin_strap', 'brown', 'Marquinhos'],
  ['Achraf Hakimi', 2, 'MAR', 'RB', 'DEF', 88, 44, 26, 181, 'Right', 93, 76, 82, 84, 80, 79, 'olive', 'curly', '#191412', 'chin_strap', 'brown', 'Achraf_Hakimi'],
  ['Trent Alexander-Arnold', 66, 'ENG', 'RB', 'DEF', 88, 45, 26, 175, 'Right', 78, 78, 91, 82, 80, 75, 'brown', 'curly', '#161210', 'stubble', 'brown', 'Trent_Alexander-Arnold'],
  ['Dani Carvajal', 2, 'ESP', 'RB', 'DEF', 88, 34, 33, 168, 'Right', 82, 68, 81, 82, 85, 82, 'olive', 'short', '#1f1814', 'full_beard', 'brown', 'Dani_Carvajal'],
  ['Theo Hernández', 19, 'FRA', 'LB', 'DEF', 88, 44, 27, 184, 'Left', 94, 76, 79, 84, 81, 86, 'light', 'short', '#2a1f18', 'stubble', 'brown', 'Theo_Hernández'],
  ['Joško Gvardiol', 24, 'CRO', 'LB', 'DEF', 87, 42, 23, 185, 'Left', 82, 69, 77, 79, 86, 85, 'light', 'curly', '#201813', 'full_beard', 'brown', 'Joško_Gvardiol'],
  ['Alphonso Davies', 19, 'CAN', 'LB', 'DEF', 86, 36, 24, 185, 'Left', 95, 69, 78, 85, 78, 79, 'dark', 'fade', '#110e0d', 'goatee', 'brown', 'Alphonso_Davies'],
  ['Jules Koundé', 23, 'FRA', 'RB', 'DEF', 87, 38, 26, 180, 'Right', 85, 58, 77, 80, 87, 81, 'brown', 'ponytail', '#141110', 'goatee', 'brown', 'Jules_Koundé'],
  ['Ronald Araújo', 4, 'URU', 'CB', 'DEF', 87, 38, 26, 192, 'Right', 83, 55, 68, 69, 87, 87, 'tan', 'short', '#7a5c3c', 'stubble', 'brown', 'Ronald_Araújo'],
  ['Éder Militão', 3, 'BRA', 'CB', 'DEF', 87, 38, 27, 186, 'Right', 85, 54, 72, 73, 86, 84, 'brown', 'fade', '#161210', 'chin_strap', 'brown', 'Éder_Militão'],
  ['Alejandro Grimaldo', 20, 'ESP', 'LB', 'DEF', 87, 35, 29, 171, 'Left', 85, 81, 87, 85, 78, 73, 'olive', 'fade', '#211915', 'chin_strap', 'brown', 'Álex_Grimaldo'],
  ['Federico Dimarco', 32, 'ITA', 'LB', 'DEF', 87, 35, 27, 175, 'Left', 83, 78, 86, 83, 81, 77, 'fair', 'buzz', '#5a4030', 'full_beard', 'blue', 'Federico_Dimarco'],
  ['Jeremie Frimpong', 30, 'NED', 'RB', 'DEF', 86, 34, 24, 171, 'Right', 94, 74, 79, 86, 75, 73, 'dark', 'ponytail', '#12100f', 'none', 'brown', 'Jeremie_Frimpong'],
  ['Gleison Bremer', 3, 'BRA', 'CB', 'DEF', 87, 34, 27, 188, 'Right', 82, 53, 66, 68, 88, 87, 'brown', 'fade', '#141110', 'full_beard', 'brown', 'Bremer_(footballer)'],
  ['John Stones', 5, 'ENG', 'CB', 'DEF', 86, 28, 30, 188, 'Right', 74, 58, 80, 79, 86, 80, 'light', 'curly', '#36271d', 'none', 'hazel', 'John_Stones'],
  ['Kyle Walker', 2, 'ENG', 'RB', 'DEF', 85, 20, 34, 178, 'Right', 90, 64, 77, 78, 81, 82, 'tan', 'curly', '#1a1512', 'chin_strap', 'brown', 'Kyle_Walker'],
  ['Nathan Aké', 6, 'NED', 'LB', 'DEF', 85, 24, 30, 180, 'Left', 78, 56, 75, 76, 86, 80, 'brown', 'ponytail', '#1e1713', 'goatee', 'brown', 'Nathan_Aké'],
  ['Ibrahima Konaté', 5, 'FRA', 'CB', 'DEF', 86, 32, 25, 194, 'Right', 82, 50, 68, 70, 86, 87, 'dark', 'buzz', '#110f0e', 'goatee', 'brown', 'Ibrahima_Konaté'],
  ['Andrew Robertson', 26, 'SCO', 'LB', 'DEF', 86, 26, 30, 178, 'Left', 82, 64, 83, 81, 82, 78, 'fair', 'short', '#443123', 'none', 'blue', 'Andy_Robertson'],
  ['Ben White', 4, 'ENG', 'RB', 'DEF', 85, 26, 27, 186, 'Right', 79, 57, 78, 78, 85, 80, 'tan', 'short', '#4a3526', 'chin_strap', 'brown', 'Ben_White'],
  ['Jurriën Timber', 12, 'NED', 'RB', 'DEF', 84, 24, 23, 179, 'Right', 83, 58, 78, 81, 84, 81, 'brown', 'curly', '#151210', 'goatee', 'brown', 'Jurriën_Timber'],
  ['Riccardo Calafiori', 33, 'ITA', 'LB', 'DEF', 84, 25, 22, 188, 'Left', 80, 62, 78, 80, 84, 82, 'light', 'long', '#6b5030', 'none', 'brown', 'Riccardo_Calafiori'],
  ['Cristian Romero', 17, 'ARG', 'CB', 'DEF', 86, 32, 26, 188, 'Right', 77, 52, 69, 70, 87, 86, 'olive', 'short', '#1f1814', 'stubble', 'brown', 'Cristian_Romero'],
  ['Micky van de Ven', 37, 'NED', 'CB', 'DEF', 85, 29, 23, 193, 'Left', 93, 52, 70, 74, 84, 84, 'fair', 'short', '#594230', 'none', 'blue', 'Micky_van_de_Ven'],
  ['Pedro Porro', 23, 'ESP', 'RB', 'DEF', 84, 23, 25, 176, 'Right', 83, 75, 82, 82, 78, 76, 'light', 'short', '#32241a', 'stubble', 'brown', 'Pedro_Porro'],
  ['Destiny Udogie', 13, 'ITA', 'LB', 'DEF', 83, 21, 22, 186, 'Left', 88, 66, 75, 81, 79, 81, 'dark', 'fade', '#12100f', 'goatee', 'brown', 'Destiny_Udogie'],
  ['Lisandro Martínez', 6, 'ARG', 'CB', 'DEF', 85, 26, 27, 175, 'Left', 76, 59, 80, 79, 86, 83, 'olive', 'short', '#241b15', 'stubble', 'brown', 'Lisandro_Martínez'],
  ['Matthijs de Ligt', 4, 'NED', 'CB', 'DEF', 85, 25, 25, 189, 'Right', 73, 60, 70, 70, 85, 86, 'fair', 'short', '#c9a66b', 'none', 'blue', 'Matthijs_de_Ligt'],
  ['Reece James', 24, 'ENG', 'RB', 'DEF', 84, 22, 25, 179, 'Right', 81, 74, 83, 82, 81, 83, 'brown', 'curly', '#191412', 'full_beard', 'brown', 'Reece_James'],
  ['Dayot Upamecano', 2, 'FRA', 'CB', 'DEF', 85, 25, 26, 186, 'Right', 83, 50, 71, 73, 84, 86, 'dark', 'buzz', '#12100f', 'full_beard', 'brown', 'Dayot_Upamecano'],
  ['Kim Min-jae', 3, 'KOR', 'CB', 'DEF', 85, 25, 28, 190, 'Right', 81, 48, 68, 69, 85, 86, 'asian', 'short', '#171413', 'none', 'brown', 'Kim_Min-jae'],
  ['Jonathan Tah', 4, 'GER', 'CB', 'DEF', 86, 27, 29, 195, 'Right', 77, 52, 70, 69, 86, 87, 'brown', 'buzz', '#151210', 'full_beard', 'brown', 'Jonathan_Tah'],
  ['Nico Schlotterbeck', 4, 'GER', 'CB', 'DEF', 85, 25, 25, 191, 'Left', 78, 60, 77, 75, 85, 83, 'fair', 'short', '#8a6a48', 'none', 'blue', 'Nico_Schlotterbeck'],
  ['Pau Cubarsí', 2, 'ESP', 'CB', 'DEF', 84, 26, 18, 184, 'Right', 76, 48, 79, 76, 84, 78, 'fair', 'short', '#3b2b1e', 'none', 'brown', 'Pau_Cubarsí'],
  ['Alejandro Balde', 3, 'ESP', 'LB', 'DEF', 83, 22, 21, 175, 'Left', 91, 58, 76, 82, 76, 73, 'dark', 'curly', '#12100f', 'none', 'brown', 'Alejandro_Balde'],
  ['Nuno Mendes', 25, 'POR', 'LB', 'DEF', 85, 28, 22, 180, 'Left', 92, 64, 78, 83, 79, 79, 'dark', 'fade', '#12100f', 'goatee', 'brown', 'Nuno_Mendes'],
  ['Benjamin Pavard', 28, 'FRA', 'CB', 'DEF', 85, 23, 28, 186, 'Right', 76, 66, 77, 75, 86, 81, 'light', 'curly', '#2a1f18', 'stubble', 'brown', 'Benjamin_Pavard'],
  ['Denzel Dumfries', 2, 'NED', 'RB', 'DEF', 84, 20, 28, 188, 'Right', 86, 68, 75, 77, 80, 86, 'brown', 'fade', '#151210', 'goatee', 'brown', 'Denzel_Dumfries'],
  ['Francesco Acerbi', 15, 'ITA', 'CB', 'DEF', 84, 12, 36, 192, 'Left', 66, 54, 70, 68, 86, 83, 'light', 'short', '#5a4434', 'stubble', 'brown', 'Francesco_Acerbi'],
  ['Aymeric Laporte', 14, 'ESP', 'CB', 'DEF', 84, 16, 30, 191, 'Left', 71, 55, 77, 73, 85, 82, 'light', 'fade', '#241b15', 'stubble', 'brown', 'Aymeric_Laporte'],
  ['João Cancelo', 20, 'POR', 'RB', 'DEF', 85, 22, 30, 182, 'Right', 83, 73, 85, 86, 78, 73, 'olive', 'short', '#1f1814', 'stubble', 'brown', 'João_Cancelo'],
  ['Kieran Trippier', 2, 'ENG', 'RB', 'DEF', 83, 12, 34, 178, 'Right', 72, 70, 85, 79, 80, 74, 'light', 'short', '#8a6a48', 'stubble', 'blue', 'Kieran_Trippier'],
  ['Ferdi Kadıoğlu', 20, 'TUR', 'LB', 'DEF', 83, 18, 25, 174, 'Right', 86, 72, 80, 84, 77, 75, 'light', 'curly', '#38281c', 'stubble', 'hazel', 'Ferdi_Kadıoğlu'],
  ['Abdülkerim Bardakcı', 42, 'TUR', 'CB', 'DEF', 81, 10, 30, 190, 'Left', 72, 58, 73, 71, 82, 84, 'olive', 'short', '#1f1814', 'full_beard', 'brown', 'Abdülkerim_Bardakcı'],
  ['Merih Demiral', 28, 'TUR', 'CB', 'DEF', 81, 11, 27, 190, 'Right', 76, 50, 64, 65, 82, 86, 'light', 'short', '#251c16', 'full_beard', 'brown', 'Merih_Demiral'],
  ['Davinson Sánchez', 6, 'COL', 'CB', 'DEF', 82, 13, 28, 187, 'Right', 81, 49, 66, 68, 82, 85, 'dark', 'fade', '#12100f', 'none', 'brown', 'Davinson_Sánchez'],
  ['Mats Hummels', 15, 'GER', 'CB', 'DEF', 84, 11, 36, 191, 'Right', 62, 58, 79, 74, 87, 82, 'light', 'short', '#221a14', 'stubble', 'brown', 'Mats_Hummels'],
  ['Çağlar Söyüncü', 4, 'TUR', 'CB', 'DEF', 80, 9, 28, 185, 'Right', 75, 52, 68, 69, 80, 83, 'light', 'bun', '#2e2118', 'stubble', 'brown', 'Çağlar_Söyüncü'],

  // ===================== 3. MIDFIELDERS (50) =====================
  ['Rodri', 16, 'ESP', 'CDM', 'MID', 92, 82, 28, 191, 'Right', 74, 82, 89, 86, 89, 87, 'light', 'short', '#2b2018', 'none', 'brown', 'Rodri_(footballer,_born_1996)'],
  ['Jude Bellingham', 5, 'ENG', 'CAM', 'MID', 92, 90, 21, 186, 'Right', 84, 88, 86, 90, 78, 85, 'brown', 'curly', '#151210', 'goatee', 'brown', 'Jude_Bellingham'],
  ['Kevin De Bruyne', 17, 'BEL', 'CAM', 'MID', 91, 56, 33, 181, 'Right', 74, 87, 95, 87, 65, 77, 'fair', 'short', '#d19756', 'stubble', 'blue', 'Kevin_De_Bruyne'],
  ['Federico Valverde', 8, 'URU', 'CM', 'MID', 90, 66, 26, 182, 'Right', 89, 84, 86, 85, 83, 85, 'light', 'short', '#2a1f17', 'none', 'brown', 'Federico_Valverde'],
  ['Jamal Musiala', 42, 'GER', 'CAM', 'MID', 90, 68, 22, 184, 'Right', 86, 83, 84, 94, 65, 69, 'tan', 'curly', '#1c1613', 'none', 'brown', 'Jamal_Musiala'],
  ['Florian Wirtz', 10, 'GER', 'CAM', 'MID', 90, 68, 21, 177, 'Right', 83, 83, 89, 92, 62, 69, 'fair', 'short', '#7a5a3a', 'none', 'blue', 'Florian_Wirtz'],
  ['Martin Ødegaard', 8, 'NOR', 'CAM', 'MID', 89, 60, 26, 178, 'Left', 78, 82, 91, 90, 67, 70, 'fair', 'short', '#d9b56f', 'stubble', 'blue', 'Martin_Ødegaard'],
  ['Declan Rice', 41, 'ENG', 'CDM', 'MID', 89, 58, 26, 188, 'Right', 78, 74, 83, 81, 88, 87, 'fair', 'short', '#3a2b1f', 'stubble', 'blue', 'Declan_Rice'],
  ['Pedri', 8, 'ESP', 'CM', 'MID', 89, 56, 22, 174, 'Right', 79, 74, 88, 91, 74, 73, 'light', 'short', '#251c16', 'stubble', 'brown', 'Pedri'],
  ['Cole Palmer', 20, 'ENG', 'CAM', 'MID', 89, 60, 22, 185, 'Left', 83, 87, 87, 89, 56, 70, 'fair', 'short', '#8a5a3a', 'none', 'blue', 'Cole_Palmer'],
  ['Bruno Fernandes', 8, 'POR', 'CAM', 'MID', 88, 46, 30, 183, 'Right', 75, 86, 90, 84, 69, 77, 'olive', 'short', '#1e1713', 'full_beard', 'brown', 'Bruno_Fernandes'],
  ['Bernardo Silva', 20, 'POR', 'CM', 'MID', 89, 48, 30, 173, 'Left', 77, 79, 87, 92, 72, 70, 'olive', 'short', '#231a15', 'full_beard', 'brown', 'Bernardo_Silva'],
  ['Nicolò Barella', 23, 'ITA', 'CM', 'MID', 88, 48, 28, 175, 'Right', 81, 78, 85, 87, 82, 81, 'light', 'short', '#8a6a48', 'stubble', 'hazel', 'Nicolò_Barella'],
  ['Hakan Çalhanoğlu', 20, 'TUR', 'CDM', 'MID', 88, 38, 31, 178, 'Right', 73, 83, 90, 84, 82, 76, 'olive', 'short', '#1f1814', 'stubble', 'brown', 'Hakan_Çalhanoğlu'],
  ['Eduardo Camavinga', 6, 'FRA', 'CM', 'MID', 87, 42, 22, 182, 'Left', 82, 70, 83, 86, 83, 83, 'dark', 'ponytail', '#12100f', 'goatee', 'brown', 'Eduardo_Camavinga'],
  ['Aurélien Tchouaméni', 14, 'FRA', 'CDM', 'MID', 87, 40, 25, 188, 'Right', 76, 72, 81, 80, 86, 86, 'dark', 'curly', '#12100f', 'goatee', 'brown', 'Aurélien_Tchouaméni'],
  ['Vitinha', 17, 'POR', 'CM', 'MID', 87, 42, 25, 172, 'Right', 79, 77, 87, 89, 76, 72, 'light', 'curly', '#2b2018', 'goatee', 'brown', 'Vitinha_(footballer,_born_February_2000)'],
  ['Alexis Mac Allister', 10, 'ARG', 'CM', 'MID', 87, 40, 26, 176, 'Right', 75, 81, 86, 85, 79, 78, 'fair', 'buzz', '#8c5332', 'full_beard', 'hazel', 'Alexis_Mac_Allister'],
  ['Frenkie de Jong', 21, 'NED', 'CM', 'MID', 87, 38, 27, 181, 'Right', 82, 71, 87, 89, 78, 78, 'fair', 'short', '#d8b774', 'none', 'blue', 'Frenkie_de_Jong'],
  ['Gavi', 6, 'ESP', 'CM', 'MID', 86, 36, 20, 173, 'Right', 79, 70, 82, 86, 78, 80, 'light', 'short', '#5a4030', 'none', 'brown', 'Gavi_(footballer)'],
  ['Dani Olmo', 20, 'ESP', 'CAM', 'MID', 87, 38, 26, 176, 'Right', 81, 82, 85, 88, 60, 68, 'fair', 'short', '#c9a668', 'none', 'blue', 'Dani_Olmo'],
  ['Joshua Kimmich', 6, 'GER', 'CDM', 'MID', 88, 40, 30, 177, 'Right', 73, 75, 89, 84, 83, 79, 'fair', 'short', '#6e5237', 'stubble' as FacialHairStyle, 'blue', 'Joshua_Kimmich'],
  ['İlkay Gündoğan', 19, 'GER', 'CM', 'MID', 87, 24, 34, 180, 'Right', 68, 81, 87, 86, 74, 73, 'olive', 'short', '#1b1512', 'stubble', 'brown', 'İlkay_Gündoğan'],
  ['Luka Modrić', 10, 'CRO', 'CM', 'MID', 87, 20, 39, 172, 'Right', 71, 76, 90, 88, 72, 67, 'fair', 'long', '#b89862', 'none', 'blue', 'Luka_Modrić'],
  ['Toni Kroos', 8, 'GER', 'CM', 'MID', 89, 32, 35, 183, 'Right', 62, 81, 93, 83, 74, 72, 'fair', 'short', '#bda06c', 'none', 'blue', 'Toni_Kroos'],
  ['Granit Xhaka', 34, 'SUI', 'CDM', 'MID', 87, 28, 32, 186, 'Left', 68, 78, 87, 80, 82, 84, 'light', 'short', '#251c16', 'stubble', 'brown', 'Granit_Xhaka'],
  ['Bruno Guimarães', 39, 'BRA', 'CM', 'MID', 86, 36, 27, 182, 'Right', 74, 75, 85, 85, 81, 82, 'light', 'short', '#1f1814', 'stubble', 'brown', 'Bruno_Guimarães'],
  ['Sandro Tonali', 8, 'ITA', 'CDM', 'MID', 85, 30, 24, 181, 'Right', 81, 74, 83, 82, 82, 83, 'light', 'long', '#2e2219', 'stubble', 'brown', 'Sandro_Tonali'],
  ['Dominik Szoboszlai', 8, 'HUN', 'CAM', 'MID', 85, 30, 24, 186, 'Right', 83, 83, 85, 84, 66, 77, 'light', 'long', '#2c2018', 'full_beard', 'brown', 'Dominik_Szoboszlai'],
  ['Ryan Gravenberch', 38, 'NED', 'CM', 'MID', 85, 30, 22, 190, 'Right', 80, 74, 82, 86, 79, 81, 'dark', 'buzz', '#13100f', 'goatee', 'brown', 'Ryan_Gravenberch'],
  ['Enzo Fernández', 8, 'ARG', 'CM', 'MID', 85, 29, 24, 178, 'Right', 73, 76, 85, 83, 78, 78, 'light', 'short', '#2b2018', 'stubble', 'brown', 'Enzo_Fernández'],
  ['Moisés Caicedo', 25, 'ECU', 'CDM', 'MID', 85, 30, 23, 178, 'Right', 79, 66, 79, 81, 84, 83, 'dark', 'buzz', '#d8c8a0', 'none', 'brown', 'Moisés_Caicedo'],
  ['João Neves', 87, 'POR', 'CDM', 'MID', 85, 32, 20, 174, 'Right', 80, 71, 83, 85, 82, 81, 'light', 'curly', '#5a4030', 'none', 'brown', 'João_Neves_(footballer)'],
  ['Warren Zaïre-Emery', 33, 'FRA', 'CM', 'MID', 84, 26, 19, 178, 'Right', 81, 72, 81, 83, 78, 81, 'brown', 'curly', '#161210', 'none', 'brown', 'Warren_Zaïre-Emery'],
  ['Fabián Ruiz', 8, 'ESP', 'CM', 'MID', 86, 28, 28, 189, 'Left', 73, 80, 86, 85, 77, 78, 'olive', 'short', '#201814', 'stubble', 'brown', 'Fabián_Ruiz'],
  ['Martín Zubimendi', 4, 'ESP', 'CDM', 'MID', 85, 28, 26, 181, 'Right', 74, 69, 83, 82, 83, 79, 'light', 'short', '#2d2118', 'stubble', 'brown', 'Martín_Zubimendi'],
  ['Mikel Merino', 23, 'ESP', 'CM', 'MID', 84, 22, 28, 189, 'Left', 72, 77, 81, 80, 81, 84, 'light', 'short', '#291e16', 'full_beard', 'brown', 'Mikel_Merino'],
  ['Arda Güler', 15, 'TUR', 'CAM', 'MID', 85, 32, 20, 175, 'Left', 80, 82, 86, 89, 55, 64, 'light', 'curly', '#241b15', 'none', 'brown', 'Arda_Güler'],
  ['Xavi Simons', 10, 'NED', 'CAM', 'MID', 86, 36, 21, 179, 'Right', 85, 80, 83, 89, 61, 72, 'brown', 'ponytail', '#2c1e14', 'none', 'brown', 'Xavi_Simons'],
  ['James Maddison', 10, 'ENG', 'CAM', 'MID', 85, 25, 28, 175, 'Right', 76, 81, 87, 86, 57, 66, 'light', 'fade', '#291e17', 'stubble', 'brown', 'James_Maddison'],
  ['Kobbie Mainoo', 37, 'ENG', 'CM', 'MID', 83, 20, 19, 175, 'Right', 79, 71, 80, 85, 77, 76, 'dark', 'curly', '#12100f', 'none', 'brown', 'Kobbie_Mainoo'],
  ['João Palhinha', 16, 'POR', 'CDM', 'MID', 85, 24, 29, 190, 'Right', 68, 67, 75, 74, 86, 88, 'olive', 'short', '#211915', 'stubble', 'brown', 'João_Palhinha'],
  ['Leon Goretzka', 8, 'GER', 'CM', 'MID', 84, 19, 30, 189, 'Right', 76, 78, 80, 80, 79, 85, 'light', 'short', '#2c2018', 'full_beard', 'brown', 'Leon_Goretzka'],
  ['Aleksandar Pavlović', 45, 'GER', 'CDM', 'MID', 83, 20, 20, 188, 'Right', 74, 68, 82, 81, 79, 78, 'light', 'curly', '#2e2219', 'none', 'brown', 'Aleksandar_Pavlović'],
  ['Tijjani Reijnders', 14, 'NED', 'CM', 'MID', 85, 26, 26, 185, 'Right', 81, 77, 83, 84, 76, 78, 'tan', 'fade', '#1c1613', 'goatee', 'brown', 'Tijjani_Reijnders'],
  ['Teun Koopmeiners', 8, 'NED', 'CAM', 'MID', 84, 23, 27, 184, 'Left', 74, 82, 84, 81, 76, 80, 'fair', 'short', '#b8945e', 'none', 'blue', 'Teun_Koopmeiners'],
  ['Lucas Paquetá', 10, 'BRA', 'CAM', 'MID', 84, 21, 27, 180, 'Left', 76, 78, 83, 87, 73, 79, 'tan', 'short', '#1d1613', 'full_beard', 'brown', 'Lucas_Paquetá'],
  ['Youri Tielemans', 8, 'BEL', 'CM', 'MID', 84, 20, 27, 177, 'Right', 68, 80, 86, 82, 73, 74, 'tan', 'fade', '#1e1714', 'goatee', 'brown', 'Youri_Tielemans'],
  ['Orkun Kökçü', 10, 'TUR', 'CM', 'MID', 83, 17, 24, 175, 'Right', 75, 79, 85, 83, 71, 74, 'light', 'fade', '#241b15', 'full_beard', 'brown', 'Orkun_Kökçü'],
  ['İsmail Yüksek', 5, 'TUR', 'CDM', 'MID', 80, 9, 26, 183, 'Right', 77, 66, 75, 76, 80, 83, 'light', 'short', '#261d17', 'stubble', 'brown', 'İsmail_Yüksek'],

  // ===================== 4. WINGS (38) =====================
  ['Vinícius Júnior', 7, 'BRA', 'LW', 'WING', 93, 92, 24, 176, 'Right', 96, 87, 83, 94, 34, 71, 'dark', 'curly', '#110f0e', 'goatee', 'brown', 'Vinícius_Júnior'],
  ['Lamine Yamal', 19, 'ESP', 'RW', 'WING', 91, 88, 17, 180, 'Left', 91, 83, 87, 93, 36, 64, 'brown', 'curly', '#8a6a40', 'none', 'brown', 'Lamine_Yamal'],
  ['Mohamed Salah', 11, 'EGY', 'RW', 'WING', 91, 65, 32, 175, 'Left', 89, 90, 84, 90, 45, 76, 'olive', 'short', '#181311', 'full_beard', 'brown', 'Mohamed_Salah'],
  ['Bukayo Saka', 7, 'ENG', 'RW', 'WING', 90, 68, 23, 178, 'Left', 88, 86, 86, 90, 60, 74, 'dark', 'fade', '#12100f', 'none', 'brown', 'Bukayo_Saka'],
  ['Phil Foden', 47, 'ENG', 'RW', 'WING', 90, 64, 24, 171, 'Left', 86, 87, 87, 92, 57, 65, 'fair', 'fade', '#2c2118', 'none', 'hazel', 'Phil_Foden'],
  ['Raphinha', 11, 'BRA', 'RW', 'WING', 89, 54, 28, 176, 'Left', 91, 85, 84, 88, 54, 76, 'tan', 'fade', '#221914', 'goatee', 'brown', 'Raphinha'],
  ['Rodrygo', 11, 'BRA', 'RW', 'WING', 88, 52, 24, 174, 'Right', 89, 84, 81, 90, 38, 66, 'brown', 'fade', '#151210', 'none', 'brown', 'Rodrygo'],
  ['Khvicha Kvaratskhelia', 77, 'GEO', 'LW', 'WING', 88, 50, 24, 183, 'Both', 87, 83, 83, 91, 46, 75, 'light', 'short', '#4a3526', 'stubble', 'brown', 'Khvicha_Kvaratskhelia'],
  ['Rafael Leão', 10, 'POR', 'LW', 'WING', 88, 48, 25, 188, 'Right', 94, 81, 80, 90, 34, 79, 'dark', 'ponytail', '#13100f', 'goatee', 'brown', 'Rafael_Leão'],
  ['Luis Díaz', 7, 'COL', 'LW', 'WING', 87, 40, 28, 180, 'Right', 90, 82, 78, 89, 44, 75, 'tan', 'curly', '#1c1613', 'chin_strap', 'brown', 'Luis_Díaz_(Colombian_footballer)'],
  ['Nico Williams', 10, 'ESP', 'LW', 'WING', 87, 42, 22, 181, 'Both', 93, 79, 80, 88, 38, 70, 'dark', 'ponytail', '#141110', 'none', 'brown', 'Nico_Williams'],
  ['Ousmane Dembélé', 10, 'FRA', 'RW', 'WING', 87, 38, 27, 178, 'Both', 92, 79, 82, 91, 38, 62, 'dark', 'buzz', '#12100f', 'chin_strap', 'brown', 'Ousmane_Dembélé'],
  ['Son Heung-min', 7, 'KOR', 'LW', 'WING', 88, 36, 32, 183, 'Both', 87, 89, 82, 86, 42, 71, 'asian', 'short', '#181513', 'none', 'brown', 'Son_Heung-min'],
  ['Leroy Sané', 10, 'GER', 'RW', 'WING', 86, 30, 29, 183, 'Left', 91, 82, 80, 87, 40, 71, 'brown', 'ponytail', '#181411', 'goatee', 'brown', 'Leroy_Sané'],
  ['Michael Olise', 17, 'FRA', 'RW', 'WING', 87, 38, 23, 180, 'Left', 84, 82, 86, 89, 50, 68, 'brown', 'ponytail', '#151210', 'goatee', 'brown', 'Michael_Olise'],
  ['Bradley Barcola', 29, 'FRA', 'LW', 'WING', 85, 30, 22, 182, 'Right', 91, 78, 78, 87, 38, 66, 'brown', 'ponytail', '#161210', 'none', 'brown', 'Bradley_Barcola'],
  ['Gabriel Martinelli', 11, 'BRA', 'LW', 'WING', 85, 29, 23, 178, 'Right', 90, 80, 77, 86, 46, 73, 'light', 'short', '#281e17', 'goatee', 'brown', 'Gabriel_Martinelli'],
  ['Leandro Trossard', 19, 'BEL', 'LW', 'WING', 84, 20, 30, 172, 'Right', 81, 83, 82, 86, 42, 65, 'fair', 'short', '#4e3c2c', 'stubble', 'blue', 'Leandro_Trossard'],
  ['Jérémy Doku', 11, 'BEL', 'LW', 'WING', 84, 24, 22, 173, 'Right', 93, 73, 75, 91, 35, 68, 'dark', 'ponytail', '#141110', 'none', 'brown', 'Jérémy_Doku'],
  ['Savinho', 26, 'BRA', 'RW', 'WING', 84, 24, 20, 176, 'Left', 89, 76, 80, 89, 36, 64, 'brown', 'fade', '#161210', 'none', 'brown', 'Savinho'],
  ['Jack Grealish', 10, 'ENG', 'LW', 'WING', 84, 21, 29, 180, 'Right', 76, 76, 84, 88, 52, 74, 'light', 'short', '#35261b', 'stubble', 'brown', 'Jack_Grealish'],
  ['Cody Gakpo', 18, 'NED', 'LW', 'WING', 85, 27, 25, 193, 'Right', 86, 83, 80, 85, 46, 79, 'brown', 'short', '#151210', 'full_beard', 'brown', 'Cody_Gakpo'],
  ['Christian Pulisic', 11, 'USA', 'RW', 'WING', 85, 26, 26, 177, 'Right', 88, 81, 79, 87, 42, 68, 'light', 'curly', '#5a4030', 'stubble', 'brown', 'Christian_Pulisic'],
  ['Kingsley Coman', 11, 'FRA', 'LW', 'WING', 85, 24, 28, 181, 'Right', 90, 77, 79, 88, 36, 64, 'brown', 'curly', '#6a3a22', 'goatee', 'brown', 'Kingsley_Coman'],
  ['Serge Gnabry', 7, 'GER', 'RW', 'WING', 84, 20, 29, 181, 'Right', 83, 83, 79, 85, 44, 73, 'brown', 'ponytail', '#161210', 'goatee', 'brown', 'Serge_Gnabry'],
  ['Kenan Yıldız', 10, 'TUR', 'LW', 'WING', 84, 24, 19, 187, 'Both', 86, 81, 80, 87, 44, 75, 'light', 'fade', '#231a14', 'none', 'brown', 'Kenan_Yıldız'],
  ['Kerem Aktürkoğlu', 17, 'TUR', 'LW', 'WING', 83, 17, 26, 173, 'Right', 87, 80, 78, 84, 42, 66, 'light', 'short', '#2c2018', 'stubble', 'hazel', 'Kerem_Aktürkoğlu'],
  ['Barış Alper Yılmaz', 53, 'TUR', 'RW', 'WING', 82, 15, 24, 186, 'Right', 90, 76, 74, 81, 62, 86, 'fair', 'short', '#4a3526', 'stubble', 'hazel', 'Barış_Alper_Yılmaz'],
  ['İrfan Can Kahveci', 17, 'TUR', 'RW', 'WING', 81, 11, 29, 175, 'Left', 75, 81, 83, 83, 58, 72, 'olive', 'short', '#221a14', 'stubble', 'brown', 'İrfan_Can_Kahveci'],
  ['Yunus Akgün', 11, 'TUR', 'RW', 'WING', 80, 10, 24, 173, 'Left', 84, 75, 77, 84, 42, 64, 'light', 'short', '#291e16', 'stubble', 'brown', 'Yunus_Akgün'],
  ['Anthony Gordon', 10, 'ENG', 'LW', 'WING', 84, 24, 24, 183, 'Right', 91, 78, 77, 84, 48, 73, 'fair', 'curly', '#d8b46c', 'none', 'blue', 'Anthony_Gordon'],
  ['Jarrod Bowen', 20, 'ENG', 'RW', 'WING', 84, 22, 28, 175, 'Left', 84, 82, 77, 84, 52, 76, 'light', 'short', '#c8a870', 'stubble', 'blue', 'Jarrod_Bowen'],
  ['Kaoru Mitoma', 22, 'JPN', 'LW', 'WING', 83, 19, 27, 178, 'Right', 86, 75, 77, 88, 48, 66, 'asian', 'short', '#171413', 'none', 'brown', 'Kaoru_Mitoma'],
  ['Pedro Neto', 7, 'POR', 'RW', 'WING', 83, 19, 25, 172, 'Left', 91, 75, 79, 86, 40, 66, 'olive', 'short', '#241b15', 'full_beard', 'brown', 'Pedro_Neto'],
  ['Alejandro Garnacho', 17, 'ARG', 'LW', 'WING', 83, 21, 20, 180, 'Right', 88, 78, 75, 85, 38, 66, 'light', 'short', '#2c2018', 'none', 'brown', 'Alejandro_Garnacho'],
  ['Marcus Rashford', 10, 'ENG', 'LW', 'WING', 83, 19, 27, 188, 'Right', 88, 82, 76, 83, 40, 74, 'brown', 'fade', '#151210', 'goatee', 'brown', 'Marcus_Rashford'],
  ['Takefusa Kubo', 14, 'JPN', 'RW', 'WING', 83, 20, 23, 169, 'Left', 85, 76, 80, 87, 43, 64, 'asian', 'short', '#4a3526', 'none', 'brown', 'Takefusa_Kubo'],
  ['Brahim Díaz', 21, 'MAR', 'RW', 'WING', 83, 19, 25, 170, 'Both', 84, 77, 80, 88, 40, 62, 'olive', 'short', '#201814', 'full_beard', 'brown', 'Brahim_Díaz'],

  // ===================== 5. FORWARDS / FORVETS (38) =====================
  ['Kylian Mbappé', 9, 'FRA', 'ST', 'FWD', 94, 95, 26, 178, 'Right', 97, 91, 82, 93, 39, 78, 'brown', 'buzz', '#141110', 'goatee', 'brown', 'Kylian_Mbappé'],
  ['Erling Haaland', 9, 'NOR', 'ST', 'FWD', 94, 95, 24, 195, 'Left', 90, 94, 68, 81, 45, 90, 'fair', 'bun', '#e6c575', 'none', 'blue', 'Erling_Haaland'],
  ['Harry Kane', 9, 'ENG', 'ST', 'FWD', 92, 70, 31, 188, 'Right', 72, 94, 86, 84, 49, 83, 'fair', 'short', '#8c6943', 'stubble', 'blue', 'Harry_Kane'],
  ['Lautaro Martínez', 10, 'ARG', 'ST', 'FWD', 90, 60, 27, 174, 'Right', 84, 89, 76, 86, 52, 84, 'olive', 'short', '#1f1814', 'stubble', 'brown', 'Lautaro_Martínez'],
  ['Robert Lewandowski', 9, 'POL', 'ST', 'FWD', 90, 42, 36, 185, 'Right', 75, 91, 80, 86, 44, 83, 'light', 'short', '#281e17', 'none', 'blue', 'Robert_Lewandowski'],
  ['Lionel Messi', 10, 'ARG', 'ST', 'FWD', 90, 36, 37, 170, 'Left', 79, 88, 92, 94, 35, 65, 'light', 'short', '#2b2018', 'full_beard', 'brown', 'Lionel_Messi'],
  ['Cristiano Ronaldo', 7, 'POR', 'ST', 'FWD', 88, 30, 39, 187, 'Right', 78, 90, 77, 81, 35, 78, 'olive', 'fade', '#1b1512', 'none', 'brown', 'Cristiano_Ronaldo'],
  ['Victor Osimhen', 45, 'NGA', 'ST', 'FWD', 88, 46, 26, 185, 'Right', 90, 87, 68, 82, 42, 85, 'dark', 'fade', '#e3c36f', 'goatee', 'brown', 'Victor_Osimhen', true],
  ['Viktor Gyökeres', 9, 'SWE', 'ST', 'FWD', 88, 46, 26, 189, 'Right', 89, 88, 76, 84, 46, 89, 'fair', 'short', '#a88452', 'none', 'blue', 'Viktor_Gyökeres'],
  ['Alexander Isak', 14, 'SWE', 'ST', 'FWD', 88, 46, 25, 192, 'Right', 88, 87, 76, 87, 40, 77, 'dark', 'short', '#13100f', 'goatee', 'brown', 'Alexander_Isak'],
  ['Julián Álvarez', 19, 'ARG', 'ST', 'FWD', 88, 45, 25, 170, 'Right', 86, 86, 81, 87, 56, 78, 'light', 'curly', '#5a4030', 'none', 'brown', 'Julián_Álvarez'],
  ['Antoine Griezmann', 7, 'FRA', 'ST', 'FWD', 88, 32, 33, 176, 'Left', 80, 87, 87, 88, 58, 74, 'fair', 'short', '#5a4030', 'stubble', 'blue', 'Antoine_Griezmann'],
  ['Neymar', 10, 'BRA', 'ST', 'FWD', 87, 28, 33, 175, 'Right', 84, 83, 86, 93, 37, 61, 'tan', 'fade', '#1e1713', 'chin_strap', 'hazel', 'Neymar'],
  ['Karim Benzema', 9, 'FRA', 'ST', 'FWD', 87, 24, 37, 185, 'Right', 76, 88, 83, 86, 39, 77, 'olive', 'buzz', '#1c1613', 'full_beard', 'brown', 'Karim_Benzema'],
  ['Ollie Watkins', 11, 'ENG', 'ST', 'FWD', 86, 30, 29, 180, 'Right', 86, 85, 75, 82, 46, 80, 'brown', 'curly', '#181311', 'goatee', 'brown', 'Ollie_Watkins'],
  ['Marcus Thuram', 9, 'FRA', 'ST', 'FWD', 86, 32, 27, 192, 'Right', 88, 84, 75, 83, 46, 85, 'dark', 'curly', '#12100f', 'goatee', 'brown', 'Marcus_Thuram'],
  ['Dušan Vlahović', 9, 'SRB', 'ST', 'FWD', 85, 28, 25, 190, 'Left', 82, 86, 71, 79, 38, 83, 'light', 'short', '#281e16', 'stubble', 'brown', 'Dušan_Vlahović'],
  ['Kai Havertz', 29, 'GER', 'ST', 'FWD', 85, 28, 25, 193, 'Left', 82, 81, 80, 84, 55, 78, 'light', 'curly', '#5a4030', 'stubble', 'brown', 'Kai_Havertz'],
  ['Omar Marmoush', 7, 'EGY', 'ST', 'FWD', 86, 32, 26, 180, 'Right', 91, 84, 78, 86, 42, 75, 'olive', 'curly', '#1c1613', 'full_beard', 'brown', 'Omar_Marmoush'],
  ['Darwin Núñez', 9, 'URU', 'ST', 'FWD', 84, 24, 25, 187, 'Right', 90, 82, 70, 78, 44, 86, 'olive', 'long', '#1f1814', 'goatee', 'brown', 'Darwin_Núñez'],
  ['Diogo Jota', 20, 'POR', 'ST', 'FWD', 85, 25, 28, 178, 'Both', 84, 85, 76, 85, 52, 76, 'olive', 'curly', '#5a4030', 'stubble', 'brown', 'Diogo_Jota'],
  ['Christopher Nkunku', 18, 'FRA', 'ST', 'FWD', 85, 24, 27, 177, 'Right', 84, 83, 82, 88, 48, 68, 'brown', 'ponytail', '#161210', 'goatee', 'brown', 'Christopher_Nkunku'],
  ['Nicolas Jackson', 15, 'SEN', 'ST', 'FWD', 83, 19, 23, 187, 'Right', 88, 80, 71, 81, 40, 78, 'dark', 'buzz', '#110f0e', 'none', 'brown', 'Nicolas_Jackson'],
  ['Benjamin Šeško', 30, 'SVN', 'ST', 'FWD', 84, 24, 21, 195, 'Right', 88, 83, 70, 80, 42, 84, 'fair', 'short', '#443223', 'none', 'blue', 'Benjamin_Šeško'],
  ['Loïs Openda', 11, 'BEL', 'ST', 'FWD', 85, 26, 25, 177, 'Right', 94, 84, 72, 83, 38, 79, 'dark', 'curly', '#13100f', 'goatee', 'brown', 'Loïs_Openda'],
  ['Victor Boniface', 22, 'NGA', 'ST', 'FWD', 84, 23, 24, 190, 'Right', 84, 84, 73, 83, 40, 85, 'dark', 'fade', '#12100f', 'goatee', 'brown', 'Victor_Boniface'],
  ['Serhou Guirassy', 9, 'GUI', 'ST', 'FWD', 85, 24, 28, 187, 'Right', 79, 87, 73, 81, 42, 84, 'dark', 'buzz', '#110f0e', 'chin_strap', 'brown', 'Serhou_Guirassy'],
  ['Artem Dovbyk', 11, 'UKR', 'ST', 'FWD', 84, 21, 27, 189, 'Left', 82, 85, 69, 77, 38, 86, 'fair', 'short', '#8c6b45', 'stubble', 'blue', 'Artem_Dovbyk'],
  ['Álvaro Morata', 7, 'ESP', 'ST', 'FWD', 83, 15, 32, 189, 'Right', 80, 83, 74, 80, 44, 80, 'light', 'short', '#281e16', 'stubble', 'brown', 'Álvaro_Morata'],
  ['Mauro Icardi', 9, 'ARG', 'ST', 'FWD', 83, 15, 32, 181, 'Right', 76, 86, 71, 79, 36, 77, 'light', 'short', '#e3c578', 'stubble', 'brown', 'Mauro_Icardi'],
  ['Edin Džeko', 9, 'BIH', 'ST', 'FWD', 82, 9, 38, 193, 'Both', 64, 85, 76, 77, 44, 81, 'light', 'short', '#32251b', 'stubble', 'brown', 'Edin_Džeko'],
  ['Ciro Immobile', 17, 'ITA', 'ST', 'FWD', 82, 10, 35, 182, 'Right', 77, 85, 70, 78, 38, 76, 'light', 'short', '#b8945c', 'stubble', 'blue', 'Ciro_Immobile'],
  ['Jonathan David', 9, 'CAN', 'ST', 'FWD', 84, 20, 25, 178, 'Both', 85, 84, 75, 82, 42, 76, 'dark', 'curly', '#12100f', 'goatee', 'brown', 'Jonathan_David'],
  ['Randal Kolo Muani', 23, 'FRA', 'ST', 'FWD', 83, 18, 26, 187, 'Right', 90, 80, 73, 83, 42, 77, 'dark', 'curly', '#13100f', 'goatee', 'brown', 'Randal_Kolo_Muani'],
  ['Endrick', 16, 'BRA', 'ST', 'FWD', 82, 18, 18, 173, 'Left', 88, 82, 70, 84, 38, 79, 'brown', 'fade', '#141110', 'none', 'brown', 'Endrick'],
  ['Rasmus Højlund', 9, 'DEN', 'ST', 'FWD', 82, 17, 22, 191, 'Left', 88, 81, 68, 78, 40, 83, 'fair', 'short', '#d4b26e', 'none', 'blue', 'Rasmus_Højlund'],
  ['Romelu Lukaku', 11, 'BEL', 'ST', 'FWD', 84, 18, 31, 191, 'Left', 82, 84, 72, 76, 39, 89, 'dark', 'bald', '#110f0e', 'full_beard', 'brown', 'Romelu_Lukaku'],
  ['Semih Kılıçsoy', 9, 'TUR', 'ST', 'FWD', 80, 11, 19, 178, 'Right', 82, 80, 73, 82, 42, 79, 'light', 'short', '#6b4a30', 'none', 'brown', 'Semih_Kılıçsoy'],
  // ===================== 6. ADDED LATER (append only: ids continue at ws_201 so saves keep their players) =====================
  ['Aleksey Batrakov', 83, 'RUS', 'CAM', 'MID', 84, 30, 21, 173, 'Right', 80, 85, 85, 86, 50, 66, 'fair', 'short', '#6e5236', 'none', 'hazel', 'Aleksey_Batrakov'],
];

const BOOT_PALETTE = ['#f97316', '#38bdf8', '#facc15', '#22c55e', '#f8fafc', '#ef4444', '#a855f7'];

function clamp(v: number): number {
  return Math.max(28, Math.min(98, Math.round(v)));
}

function pickPersonalityForStar(
  cat: PlayerRoleCategory,
  pac: number,
  pas: number,
  dri: number,
  ovr: number
): PersonalityType {
  if (cat === 'GK' || (cat === 'DEF' && ovr >= 88)) return 'Leader';
  if (pac >= 91) return 'Speedster';
  if (pas >= 88) return 'Playmaker';
  if (dri >= 90) return 'Maverick';
  if (cat === 'DEF') return 'Anchor';
  return 'Workhorse';
}

export function createWorld200PlayerPool(): PlayerProfile[] {
  return WORLD_200_TUPLES.map((t, index) => {
    const [
      fullName,
      shirtNumber,
      nationCode,
      pos,
      roleCategory,
      overall,
      priceMillions,
      age,
      heightCm,
      preferredFoot,
      pac,
      sho,
      pas,
      dri,
      def,
      phy,
      skinKey,
      hairStyle,
      hairColorHex,
      facialHair,
      eyeCol,
      wikiSlug,
      hasMask,
    ] = t;

    const parts = fullName.split(' ');
    const firstName = parts[0];
    const lastName = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
    const nat = NATION_META[nationCode] || NATION_META.ENG;
    const skinInfo = SKIN_PRESET_MAP[skinKey];
    const isGK = pos === 'GK';

    const attributes: PlayerAttributes = isGK
      ? {
          // For GK tuple: pac=Diving, sho=Handling, pas=Kicking/Pass, dri=Reflexes, def=Speed, phy=Positioning
          acceleration: clamp(def + 2),
          sprintSpeed: clamp(def),
          stamina: 78,
          strength: clamp(phy - 4),
          agility: clamp(dri - 4),
          jumping: clamp(pac - 2),
          dribbling: 48,
          ballControl: 58,
          shortPassing: clamp(pas),
          longPassing: clamp(pas + 2),
          crossing: 42,
          finishing: 32,
          shotPower: clamp(pas + 4),
          tackling: 38,
          interceptions: 46,
          vision: clamp(pas - 2),
          offTheBall: 40,
          positioning: clamp(phy),
          composure: clamp(overall - 2),
          reactions: clamp(dri),
          coachability: 84,
          reflexes: clamp(dri),
          diving: clamp(pac),
          handling: clamp(sho),
        }
      : {
          acceleration: clamp(pac + (heightCm < 178 ? 2 : -1)),
          sprintSpeed: clamp(pac),
          stamina: clamp(phy + 3),
          strength: clamp(phy),
          agility: clamp(dri + (heightCm < 180 ? 2 : -3)),
          jumping: clamp(phy + (heightCm > 186 ? 5 : -1)),
          dribbling: clamp(dri),
          ballControl: clamp((dri + pas) * 0.5 + 2),
          shortPassing: clamp(pas + 2),
          longPassing: clamp(pas - 2),
          crossing: clamp(roleCategory === 'WING' || pos === 'LB' || pos === 'RB' ? pas + 3 : pas - 4),
          finishing: clamp(sho),
          shotPower: clamp(sho + 2),
          tackling: clamp(def),
          interceptions: clamp(def - 1),
          vision: clamp(pas + 1),
          offTheBall: clamp(Math.max(sho, pas) + 1),
          positioning: clamp(roleCategory === 'DEF' ? def + 2 : sho),
          composure: clamp(overall),
          reactions: clamp(overall),
          coachability: clamp(80 + (index % 14)),
          reflexes: 32,
          diving: 30,
          handling: 30,
        };

    const attributeXp = {} as Record<AttributeKey, number>;
    for (const k of ALL_ATTRIBUTE_KEYS) attributeXp[k] = 0;

    const secondaries: PositionCode[] =
      pos === 'GK'
        ? []
        : roleCategory === 'DEF'
        ? pos === 'CB'
          ? ['CDM']
          : ['CB', pos === 'LB' ? 'LW' : 'RW']
        : roleCategory === 'MID'
        ? ['CM', 'CAM', 'CDM'].filter((x) => x !== pos) as PositionCode[]
        : roleCategory === 'WING'
        ? [pos === 'LW' ? 'RW' : 'LW', 'ST', 'CAM']
        : ['LW', 'RW', 'CAM'];

    // Real weight where known (Wikidata), else an estimate; the body build follows the BMI (lean ~19.5 → 0.88, stocky ~27 → 1.14)
    const weightKg = REAL_WEIGHT_KG[fullName] ?? Math.round((heightCm - 102) * (phy >= 85 ? 1.05 : 0.96));
    const bmi = weightKg / (heightCm / 100) ** 2;
    const buildMorph = Number(Math.max(0.88, Math.min(1.14, 1 + (bmi - 22.8) * 0.036)).toFixed(2));
    const potential = Math.min(96, Math.max(overall, overall + Math.max(0, 25 - age)));

    return {
      id: `ws_${String(index + 1).padStart(3, '0')}`,
      firstName,
      lastName,
      fullName,
      nationality: nat.name,
      nationalityCode: nationCode,
      flag: nat.flag,
      age,
      preferredFoot,
      primaryPosition: pos,
      secondaryPositions: secondaries,
      personality: pickPersonalityForStar(roleCategory, pac, pas, dri, overall),
      attributes,
      attributeXp,
      overall,
      potential,
      learningRate: age <= 22 ? 1.55 : age <= 27 ? 1.15 : 0.8,
      habits: {
        passVsDribble: Number(((pas - dri) / 30).toFixed(2)),
        shootTendency: Number(((sho - 72) / 26).toFixed(2)),
        attackingRuns: roleCategory === 'FWD' || roleCategory === 'WING' ? 0.65 : roleCategory === 'MID' ? 0.25 : -0.25,
        pressIntensity: 0.45,
        insideVsWide: roleCategory === 'WING' ? 0.35 : 0,
        riskTolerance: Number(((pas - 75) / 25).toFixed(2)),
        earlyCrossBias: pos === 'LB' || pos === 'RB' || roleCategory === 'WING' ? 0.4 : 0,
      },
      learnedTraits:
        overall >= 91
          ? ['World Class Icon', 'Big Match Winner']
          : overall >= 87
          ? ['Elite International']
          : [],
      appearance: {
        heightCm,
        weightKg,
        buildMorph,
        skinToneHex: skinInfo.hex,
        skinTextureId: skinInfo.tex,
        eyeTextureId: `eye_${eyeCol}.png`,
        faceMorphs: {
          african: skinInfo.african,
          asian: skinInfo.asian,
          mature: age >= 32 ? 0.52 : age >= 26 ? 0.24 : 0.06,
        },
        hairStyle,
        hairColorHex,
        facialHair,
        faceAccessory: hasMask ? 'mask' : 'none',
        shirtNumber,
        bootColorHex: BOOT_PALETTE[index % BOOT_PALETTE.length],
      },
      voice: {
        lang: nat.lang,
        accentLabel: nat.name,
        neuralVoice: nat.voices ? nat.voices[index % nat.voices.length] : nat.voice,
        pitch: Number((0.92 + ((index * 7) % 16) * 0.01).toFixed(2)),
        rate: 1.03,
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
      priceMillions,
      roleCategory,
      wikiSlug,
      isWorldStar: true,
    };
  });
}

/**
 * Intelligently assigns a 20-player squad (or partial squad completed from pool) into the Team's 11 tactical formation slots + 9 bench subs!
 */
export function assignSquadToTeamFormation(
  squadIds: string[],
  allPlayers: PlayerProfile[],
  team: TeamConfig,
  uniformId?: string,
  preferredFirst11Ids?: string[]
): void {
  if (uniformId) {
    const u = getUniformById(uniformId);
    team.uniformId = u.id;
    team.primaryColor = u.primaryColor;
    team.secondaryColor = u.secondaryColor;
    team.shortsColor = u.shortsColor;
    team.gkColor = u.gkColor;
  }

  const squad = squadIds
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter((p): p is PlayerProfile => Boolean(p));

  if (squad.length === 0) return;

  const preferredSet = new Set(
    (preferredFirst11Ids || []).filter((id) => squad.some((p) => p.id === id)).slice(0, 11)
  );
  const slots = getFormationSlots(team.formation, '11v11');
  const used = new Set<string>();
  const starters: string[] = [];

  for (const slot of slots) {
    // Score each remaining squad player for this tactical slot (prioritizing user-checked First 11 players!)
    let best: PlayerProfile | null = null;
    let bestScore = -1e9;
    for (const p of squad) {
      if (used.has(p.id)) continue;
      let fit = p.overall + (preferredSet.has(p.id) ? 2000 : 0);
      if (slot.role === 'GK') {
        fit += p.primaryPosition === 'GK' ? 500 : -400;
      } else if (p.primaryPosition === 'GK') {
        fit -= 350;
      } else if (p.primaryPosition === slot.role) {
        fit += 60;
      } else if (p.secondaryPositions.includes(slot.role)) {
        fit += 32;
      } else if (
        (slot.group === 'DEF' && p.roleCategory === 'DEF') ||
        (slot.group === 'MID' && p.roleCategory === 'MID') ||
        (slot.group === 'FWD' && (p.roleCategory === 'FWD' || p.roleCategory === 'WING'))
      ) {
        fit += 18;
      }
      if (fit > bestScore) {
        bestScore = fit;
        best = p;
      }
    }

    if (!best) {
      // Fallback if user selected < 11 players: borrow an unselected player matching slot
      best =
        allPlayers.find((p) => !used.has(p.id) && p.primaryPosition === slot.role) ||
        allPlayers.find((p) => !used.has(p.id))!;
    }
    used.add(best.id);
    starters.push(best.id);
  }

  const subs = squad
    .filter((p) => !used.has(p.id))
    .sort((a, b) => b.overall - a.overall)
    .map((p) => p.id);

  team.starterIds = starters;
  team.subIds = subs;
  team.captainId = starters[2] || starters[0];
}

/**
 * Picks a balanced 20-player squad within the $500M transfer budget (2 GK, 6 DEF, 5 MID, 4 WING, 3 FWD).
 */
export function buildBalanced20WithinBudget(
  allPlayers: PlayerProfile[],
  existingIds: string[],
  excludedIds: Set<string>,
  budgetMillions = TRANSFER_BUDGET_MILLIONS
): string[] {
  const chosen: PlayerProfile[] = existingIds
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter((p): p is PlayerProfile => Boolean(p) && !excludedIds.has(p!.id))
    .slice(0, REQUIRED_SQUAD_SIZE);

  const chosenSet = new Set(chosen.map((p) => p.id));
  let spent = chosen.reduce((sum, p) => sum + (p.priceMillions || 15), 0);

  const targetCounts: Record<PlayerRoleCategory, number> = {
    GK: 2,
    DEF: 6,
    MID: 5,
    WING: 4,
    FWD: 3,
  };

  const countCat = (cat: PlayerRoleCategory) =>
    chosen.filter((p) => (p.roleCategory || 'MID') === cat).length;

  const categories: PlayerRoleCategory[] = ['GK', 'DEF', 'MID', 'WING', 'FWD'];

  // Fill needed positional quotas while always reserving at least $9M per remaining slot!
  while (chosen.length < REQUIRED_SQUAD_SIZE) {
    const slotsLeft = REQUIRED_SQUAD_SIZE - chosen.length;
    const reserveForRest = (slotsLeft - 1) * 10;
    const maxForThisPick = Math.max(9, budgetMillions - spent - reserveForRest);

    const neededCat =
      categories.find((c) => countCat(c) < targetCounts[c]) || 'MID';

    const pool = allPlayers
      .filter(
        (p) =>
          !chosenSet.has(p.id) &&
          !excludedIds.has(p.id) &&
          (p.roleCategory || 'MID') === neededCat &&
          (p.priceMillions || 15) <= maxForThisPick
      )
      .sort((a, b) => b.overall - a.overall);

    const pick =
      pool[Math.min(pool.length - 1, Math.floor(Math.random() * Math.min(4, Math.max(1, pool.length))))] ||
      allPlayers
        .filter((p) => !chosenSet.has(p.id) && !excludedIds.has(p.id))
        .sort((a, b) => (a.priceMillions || 15) - (b.priceMillions || 15))[0];

    if (!pick) break;
    chosen.push(pick);
    chosenSet.add(pick.id);
    spent += pick.priceMillions || 15;
  }

  return chosen.map((p) => p.id);
}

export function deriveTeamShortCode(name: string, fallback = 'CLUB'): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim();
  if (!cleaned) return fallback.slice(0, 3).toUpperCase();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    return (words[0][0] + words[1][0] + words[2][0]).toUpperCase();
  }
  if (words.length === 2 && words[0].length >= 2) {
    return (words[0].slice(0, 2) + words[1][0]).toUpperCase();
  }
  return words.join('').slice(0, 3).toUpperCase() || fallback.slice(0, 3).toUpperCase();
}

/**
 * Automatically drafts a competitive 20-player squad + contrasting uniform for the Computer opponent team,
 * while preserving any custom opponent team name entered by the user!
 */
export function autoDraftComputerOpponentTeam(
  allPlayers: PlayerProfile[],
  userSquadIds: string[],
  userUniformId: string,
  computerTeam: TeamConfig
): void {
  const excluded = new Set(userSquadIds);
  const compSquadIds = buildBalanced20WithinBudget(
    allPlayers,
    [],
    excluded,
    TRANSFER_BUDGET_MILLIONS
  );
  const compUniform = pickContrastingComputerUniform(userUniformId);
  if (!computerTeam.customName || !computerTeam.name?.trim()) {
    computerTeam.name = `World XI (${compUniform.name.split(' ').slice(0, 2).join(' ')})`;
    computerTeam.shortName = deriveTeamShortCode(compUniform.name, 'CPU');
  } else {
    computerTeam.shortName = deriveTeamShortCode(computerTeam.name, 'OPP');
  }
  assignSquadToTeamFormation(compSquadIds, allPlayers, computerTeam, compUniform.id);
}
