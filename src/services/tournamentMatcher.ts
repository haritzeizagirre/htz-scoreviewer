import type {
  SportCategory,
  TournamentTier,
  MatchRegion,
  TournamentItem,
  TeamCatalogItem,
  Match,
} from './types';

/**
 * Palabras demasiado genéricas como para emparejar un torneo por sí solas
 * (p. ej. "Champions", "Premier", "Masters", "Major", "Worlds").
 */
export const GENERIC_TOURNAMENT_TOKENS = new Set([
  'champions',
  'championship',
  'premier',
  'masters',
  'major',
  'league',
  'cup',
  'copa',
  'series',
  'tour',
  'pro',
  'division',
  'open',
  'final',
  'finals',
  'playoffs',
  'emea',
  'vct',
  'superliga',
  'americas',
  'invitational',
  'worlds',
  'world',
  'international',
  'season',
  'split',
  'qualifier',
  'qualifiers',
  'challengers',
  'stage',
]);

/** Reglas explícitas de alias y exclusiones por torneo maestro. */
export const TOURNAMENT_MATCH_RULES: Record<
  string,
  { aliases: string[]; exclude?: string[] }
> = {
  'foot-PD': {
    aliases: [
      'laliga',
      'la liga',
      'laliga ea sports',
      'primera division',
      'spanish primera division',
    ],
    exclude: ['hypermotion', 'segunda', 'laliga 2', 'la liga 2', 'femenina', 'liga f'],
  },
  'foot-CL': {
    aliases: ['uefa champions league', 'champions league'],
    exclude: ['women', 'femenina', 'youth', 'afc', 'concacaf', 'caf', 'valorant', 'vct'],
  },
  'foot-PL': {
    aliases: ['premier league', 'english premier league', 'epl'],
    exclude: [
      'russian',
      'scottish',
      'ukrainian',
      'egyptian',
      'irish',
      'welsh',
      'canadian',
      'belarusian',
      'kazakh',
      'premiership',
      'premier league 2',
      'women',
      'u21',
      'u18',
    ],
  },
  'foot-CDR': {
    aliases: ['copa del rey'],
  },
  'foot-BL1': {
    aliases: ['bundesliga', '1 bundesliga'],
    exclude: ['2 bundesliga', 'austrian', 'frauen', 'women'],
  },
  'foot-SA': {
    aliases: ['serie a', 'italian serie a', 'serie a tim', 'serie a enilive'],
    exclude: [
      'brasileiro',
      'brasileirao',
      'brazil',
      'brasil',
      'ecuador',
      'femminile',
      'women',
      'serie b',
    ],
  },
  'foot-EL': {
    aliases: ['uefa europa league', 'europa league'],
    exclude: ['conference'],
  },
  'foot-SD': {
    aliases: [
      'laliga hypermotion',
      'la liga hypermotion',
      'laliga 2',
      'la liga 2',
      'segunda division',
    ],
  },
  'vlr-champions': {
    aliases: ['valorant champions'],
    exclude: ['tour', 'challengers', 'ascension', 'game changers'],
  },
  'vlr-masters': {
    aliases: ['vct masters', 'valorant masters'],
  },
  'vlr-emea': {
    aliases: ['vct emea'],
    exclude: ['challengers', 'ascension', 'game changers', 'qualifier', 'qualifiers'],
  },
  'vlr-americas': {
    aliases: ['vct americas'],
    exclude: ['challengers', 'ascension', 'game changers', 'qualifier', 'qualifiers'],
  },
  'vlr-pacific': {
    aliases: ['vct pacific'],
    exclude: ['challengers', 'ascension', 'game changers', 'qualifier', 'qualifiers'],
  },
  'vlr-china': {
    aliases: ['vct china', 'vct cn'],
    exclude: ['challengers', 'ascension', 'game changers', 'qualifier', 'qualifiers'],
  },
  'vlr-spain-rising': {
    aliases: ['vct challengers spain rising', 'challengers spain', 'spain rising'],
  },
  'vlr-ascension': {
    aliases: ['vct ascension emea', 'ascension emea'],
  },
  'vlr-gc': {
    aliases: ['vct game changers', 'game changers'],
  },
  'lol-worlds': {
    aliases: ['league of legends world championship', 'worlds', 'lol worlds'],
  },
  'lol-msi': {
    aliases: ['mid season invitational', 'msi'],
  },
  'lol-lec': {
    aliases: ['lec', 'league of legends emea championship'],
  },
  'lol-lck': {
    aliases: ['lck', 'league of legends champions korea'],
  },
  'lol-lpl': {
    aliases: ['lpl', 'league of legends pro league'],
  },
  'lol-lcs': {
    aliases: ['lcs', 'league championship series', 'lta'],
  },
  'lol-emea-masters': {
    aliases: ['emea masters'],
  },
  'lol-superliga': {
    aliases: ['superliga lvp', 'superliga'],
  },
  'lol-demacia-cup': {
    aliases: ['demacia cup'],
  },
  'cs2-major': {
    aliases: [
      'cs2 major',
      'cs2 major championship',
      'blast tv major',
      'pgl major',
      'iem major',
      'starladder major',
    ],
    exclude: ['qualifier', 'qualifiers', 'rmr'],
  },
  'cs2-iem': {
    aliases: ['intel extreme masters', 'iem'],
  },
  'cs2-esl-pro': {
    aliases: ['esl pro league'],
  },
  'cs2-blast': {
    aliases: ['blast open', 'blast premier', 'blast bounty', 'blast rivals'],
  },
  'r6-six-invitational': {
    aliases: ['six invitational'],
  },
  'r6-six-major': {
    aliases: ['six major', 'blast r6 major'],
    exclude: ['qualifier', 'qualifiers'],
  },
  'dota-ti': {
    aliases: ['the international'],
  },
  'dota-riyadh': {
    aliases: ['riyadh masters', 'esports world cup'],
  },
};

/** Normaliza un texto a ASCII minúsculas con espacios simples (sin tildes ni puntuación). */
export function normalizeAscii(value?: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Comprueba si `needle` aparece en `haystack` respetando límites de palabra
 * completos sobre el texto normalizado (evita "championship" -> "champions",
 * "europa league" -> "euro", "select" -> "lec", etc.).
 */
export function includesWholeWord(
  haystack: string,
  needle: string,
  minLen = 2
): boolean {
  const h = normalizeAscii(haystack);
  const n = normalizeAscii(needle);
  if (!h || !n || n.length < minLen) return false;
  return ` ${h} `.includes(` ${n} `);
}

function hasAnyExcludedTerm(normalizedText: string, excludes?: string[]): boolean {
  if (!excludes || excludes.length === 0) return false;
  return excludes.some((ex) => includesWholeWord(normalizedText, ex, 2));
}

// Catálogo Maestro de Torneos Oficiales
export const MASTER_TOURNAMENTS: TournamentItem[] = [
  // FÚTBOL
  {
    id: 'foot-PD',
    name: 'LaLiga EA Sports',
    shortName: 'LaLiga',
    slug: 'laliga',
    logo: 'https://crests.football-data.org/laliga.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'ESPAÑA',
    externalId: 'PD',
    country: 'España',
    description: 'Primera División de Fútbol Profesional de España',
  },
  {
    id: 'foot-CL',
    name: 'UEFA Champions League',
    shortName: 'Champions',
    slug: 'champions-league',
    logo: 'https://crests.football-data.org/CL.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    externalId: 'CL',
    description: 'Máxima competición continental de clubes europeos',
  },
  {
    id: 'foot-PL',
    name: 'Premier League',
    shortName: 'Premier',
    slug: 'premier-league',
    logo: 'https://crests.football-data.org/PL.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    externalId: 'PL',
    country: 'Inglaterra',
    description: 'Primera división de fútbol de Inglaterra',
  },
  {
    id: 'foot-CDR',
    name: 'Copa del Rey',
    shortName: 'Copa del Rey',
    slug: 'copa-del-rey',
    logo: 'https://crests.football-data.org/copa_del_rey.png',
    game: 'FÚTBOL',
    tier: 'A',
    region: 'ESPAÑA',
    country: 'España',
    description: 'Campeonato de España - Copa de SM El Rey',
  },
  {
    id: 'foot-BL1',
    name: 'Bundesliga',
    shortName: 'Bundesliga',
    slug: 'bundesliga',
    logo: 'https://crests.football-data.org/BL1.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    externalId: 'BL1',
    country: 'Alemania',
    description: 'Liga nacional de fútbol de Alemania',
  },
  {
    id: 'foot-SA',
    name: 'Serie A',
    shortName: 'Serie A',
    slug: 'serie-a',
    logo: 'https://crests.football-data.org/SA.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    externalId: 'SA',
    country: 'Italia',
    description: 'Primera división de fútbol de Italia',
  },
  {
    id: 'foot-EL',
    name: 'UEFA Europa League',
    shortName: 'Europa League',
    slug: 'europa-league',
    logo: 'https://crests.football-data.org/EL.png',
    game: 'FÚTBOL',
    tier: 'A',
    region: 'EMEA',
    externalId: 'EL',
    description: 'Segunda competición europea de clubes',
  },
  {
    id: 'foot-SD',
    name: 'LaLiga Hypermotion',
    shortName: 'Segunda División',
    slug: 'laliga-hypermotion',
    logo: 'https://crests.football-data.org/laliga.png',
    game: 'FÚTBOL',
    tier: 'B',
    region: 'ESPAÑA',
    externalId: 'SD',
    country: 'España',
    description: 'Segunda División de España',
  },

  // VALORANT (Tier S exclusivamente Riot VCT Tier 1 Oficial)
  {
    id: 'vlr-champions',
    name: 'Valorant Champions',
    shortName: 'Champions',
    slug: 'valorant-champions',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4531,
    externalId: '10953',
    description: 'Campeonato Mundial Oficial de Riot Games',
  },
  {
    id: 'vlr-masters',
    name: 'VCT Masters',
    shortName: 'Masters',
    slug: 'vct-masters',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4531,
    externalId: '10648',
    description: 'Torneo Internacional Mayor de Valorant (Madrid, Shanghai, London)',
  },
  {
    id: 'vlr-emea',
    name: 'VCT EMEA',
    shortName: 'VCT EMEA',
    slug: 'vct-emea',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'EMEA',
    leagueId: 4531,
    externalId: '10775',
    description: 'Liga Oficial Tier 1 de Europa, Turquía, CIS y Oriente Medio',
  },
  {
    id: 'vlr-americas',
    name: 'VCT Americas',
    shortName: 'VCT Americas',
    slug: 'vct-americas',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'AMERICAS',
    leagueId: 4531,
    externalId: '10746',
    description: 'Liga Oficial Tier 1 de Norteamérica, Brasil y LATAM',
  },
  {
    id: 'vlr-pacific',
    name: 'VCT Pacific',
    shortName: 'VCT Pacific',
    slug: 'vct-pacific',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'ASIA',
    leagueId: 4531,
    externalId: '10745',
    description: 'Liga Oficial Tier 1 de Corea, Japón, Sudeste Asiático y Oceanía',
  },
  {
    id: 'vlr-china',
    name: 'VCT China',
    shortName: 'VCT CN',
    slug: 'vct-china',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4531/800px-vct_2023_logo_lightmode-png',
    game: 'VALORANT',
    tier: 'S',
    region: 'ASIA',
    leagueId: 4531,
    externalId: '10747',
    description: 'Liga Oficial Tier 1 de China',
  },
  {
    id: 'vlr-spain-rising',
    name: 'VCT Challengers Spain: Rising',
    shortName: 'Rising Spain',
    slug: 'vct-challengers-spain',
    game: 'VALORANT',
    tier: 'A',
    region: 'ESPAÑA',
    externalId: '10553',
    description: 'Liga regional oficial de España organizada por LVP',
  },
  {
    id: 'vlr-ascension',
    name: 'VCT Ascension EMEA',
    shortName: 'Ascension',
    slug: 'vct-ascension-emea',
    game: 'VALORANT',
    tier: 'A',
    region: 'EMEA',
    externalId: '9670',
    description: 'Torneo de ascenso a la VCT EMEA Tier 1',
  },
  {
    id: 'vlr-gc',
    name: 'VCT Game Changers',
    shortName: 'Game Changers',
    slug: 'vct-game-changers',
    game: 'VALORANT',
    tier: 'A',
    region: 'EMEA',
    leagueId: 4531,
    externalId: '10798',
    description: 'Circuito mundial inclusivo de Valorant',
  },

  // LEAGUE OF LEGENDS
  {
    id: 'lol-worlds',
    name: 'League of Legends World Championship',
    shortName: 'Worlds',
    slug: 'lol-worlds',
    logo: 'https://cdn-api.pandascore.co/images/league/image/297/worlds-png',
    game: 'LOL',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 297,
    externalId: '11014',
    description: 'Campeonato Mundial Oficial de League of Legends de Riot Games',
  },
  {
    id: 'lol-msi',
    name: 'Mid-Season Invitational (MSI)',
    shortName: 'MSI',
    slug: 'lol-msi',
    logo: 'https://cdn-api.pandascore.co/images/league/image/300/900px-msi_2021_lightmode-png',
    game: 'LOL',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 300,
    externalId: '10676',
    description: 'Torneo internacional de mitad de temporada',
  },
  {
    id: 'lol-lec',
    name: 'LEC (League of Legends EMEA Championship)',
    shortName: 'LEC',
    slug: 'lec',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4197/lec_2023-png',
    game: 'LOL',
    tier: 'S',
    region: 'EMEA',
    leagueId: 4197,
    externalId: '10756',
    description: 'Máxima liga profesional de LoL en Europa',
  },
  {
    id: 'lol-lck',
    name: 'LCK (League of Legends Champions Korea)',
    shortName: 'LCK',
    slug: 'lck',
    logo: 'https://cdn-api.pandascore.co/images/league/image/293/lck_2021_logo-png',
    game: 'LOL',
    tier: 'S',
    region: 'ASIA',
    leagueId: 293,
    externalId: '10419',
    description: 'Liga coreana de élite de LoL',
  },
  {
    id: 'lol-lpl',
    name: 'LPL (League of Legends Pro League)',
    shortName: 'LPL',
    slug: 'lpl',
    logo: 'https://cdn-api.pandascore.co/images/league/image/294/lpl_2020-png',
    game: 'LOL',
    tier: 'S',
    region: 'ASIA',
    leagueId: 294,
    externalId: '10893',
    description: 'Liga china profesional de LoL',
  },
  {
    id: 'lol-lcs',
    name: 'LCS (League Championship Series)',
    shortName: 'LCS',
    slug: 'lcs',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4198/ezgif-7-4a96621112-png',
    game: 'LOL',
    tier: 'S',
    region: 'AMERICAS',
    leagueId: 4198,
    externalId: '10753',
    description: 'Liga oficial norteamericana de League of Legends',
  },
  {
    id: 'lol-superliga',
    name: 'Superliga LVP',
    shortName: 'Superliga',
    slug: 'superliga-lvp',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4213/lvp_superliga_logo-png',
    game: 'LOL',
    tier: 'A',
    region: 'ESPAÑA',
    leagueId: 4213,
    externalId: '9508',
    description: 'Liga española de League of Legends organizada por LVP',
  },
  {
    id: 'lol-lfl',
    name: 'LFL',
    shortName: 'LFL',
    slug: 'lfl',
    game: 'LOL',
    tier: 'A',
    region: 'EMEA',
    description: 'La Ligue Française — liga francesa de League of Legends',
  },
  {
    id: 'lol-prime-league',
    name: 'Prime League',
    shortName: 'Prime League',
    slug: 'prime-league',
    game: 'LOL',
    tier: 'A',
    region: 'EMEA',
    description: 'Liga alemana de League of Legends',
  },
  {
    id: 'lol-tcl',
    name: 'TCL',
    shortName: 'TCL',
    slug: 'tcl',
    game: 'LOL',
    tier: 'A',
    region: 'EMEA',
    description: 'Turkish Championship League — liga turca de League of Legends',
  },
  {
    id: 'lol-cblol',
    name: 'CBLOL',
    shortName: 'CBLOL',
    slug: 'cblol',
    game: 'LOL',
    tier: 'A',
    region: 'AMERICAS',
    description: 'Campeonato Brasileiro de League of Legends',
  },
  {
    id: 'lol-lcp',
    name: 'LCP',
    shortName: 'LCP',
    slug: 'lcp',
    game: 'LOL',
    tier: 'A',
    region: 'ASIA',
    description: 'League of Legends Championship Pacific',
  },
  {
    id: 'lol-emea-masters',
    name: 'EMEA Masters',
    shortName: 'EMEA Masters',
    slug: 'emea-masters',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4996/emea_masters_2023-png',
    game: 'LOL',
    tier: 'A',
    region: 'EMEA',
    leagueId: 4996,
    externalId: '10993',
    description: 'Torneo europeo de las mejores ERLs regionales',
  },
  {
    id: 'lol-demacia-cup',
    name: 'Demacia Cup',
    shortName: 'Demacia',
    slug: 'demacia-cup',
    game: 'LOL',
    tier: 'A',
    region: 'ASIA',
    description: 'Copa de pretemporada china organizada por Huya',
  },

  // COUNTER-STRIKE 2
  {
    id: 'cs2-major',
    name: 'CS2 Major Championship',
    shortName: 'Major',
    slug: 'cs2-major',
    game: 'CS2',
    tier: 'S',
    region: 'GLOBAL',
    externalId: '10488',
    description: 'Máximo torneo oficial auspiciado por Valve',
  },
  {
    id: 'cs2-iem',
    name: 'Intel Extreme Masters (IEM)',
    shortName: 'IEM',
    slug: 'iem',
    game: 'CS2',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4161,
    externalId: '10877',
    description: 'Circuito histórico élite de ESL (Cologne, Katowice, Beijing)',
  },
  {
    id: 'cs2-esl-pro',
    name: 'ESL Pro League',
    shortName: 'ESL Pro',
    slug: 'esl-pro-league',
    game: 'CS2',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4568,
    externalId: '11004',
    description: 'Liga mundial regular de Counter-Strike',
  },
  {
    id: 'cs2-blast',
    name: 'BLAST Open',
    shortName: 'BLAST',
    slug: 'blast-open',
    game: 'CS2',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 5370,
    externalId: '10874',
    description: 'Circuito premier de torneos BLAST (Open/Rivals/Bounty)',
  },

  // RAINBOW SIX SIEGE
  {
    id: 'r6-six-invitational',
    name: 'Six Invitational',
    shortName: 'Invitational',
    slug: 'six-invitational',
    game: 'R6',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4311,
    externalId: '10160',
    description: 'Campeonato Mundial Oficial de Ubisoft',
  },
  {
    id: 'r6-six-major',
    name: 'Six Major',
    shortName: 'Six Major',
    slug: 'six-major',
    game: 'R6',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4999,
    externalId: '10582',
    description: 'Torneo mayor intercontinental de Rainbow Six (BLAST R6 Major)',
  },
  {
    id: 'r6-europe-league',
    name: 'Europe MENA League',
    shortName: 'EML',
    slug: 'r6-siege-europe-mena-league',
    game: 'R6',
    tier: 'S',
    region: 'EMEA',
    leagueId: 5408,
    externalId: '10912',
    description: 'Liga profesional de Europa y Oriente Medio de Rainbow Six',
  },
  {
    id: 'r6-na-league',
    name: 'North America League',
    shortName: 'NAL',
    slug: 'r6-siege-north-america-league',
    game: 'R6',
    tier: 'A',
    region: 'AMERICAS',
    description: 'Liga profesional de Norteamérica de Rainbow Six',
  },
  {
    id: 'r6-south-america-league',
    name: 'South America League',
    shortName: 'SAL',
    slug: 'r6-siege-south-america-league',
    game: 'R6',
    tier: 'A',
    region: 'AMERICAS',
    description: 'Liga profesional de Sudamérica de Rainbow Six',
  },
  {
    id: 'r6-apac-league',
    name: 'Asia Pacific League',
    shortName: 'APAC',
    slug: 'r6-siege-asia-pacific-league',
    game: 'R6',
    tier: 'A',
    region: 'ASIA',
    description: 'Liga profesional de Asia-Pacífico de Rainbow Six',
  },
  {
    id: 'r6-china-league',
    name: 'CN League',
    shortName: 'CN',
    slug: 'r6-siege-cn-league',
    game: 'R6',
    tier: 'A',
    region: 'ASIA',
    description: 'Liga profesional de China de Rainbow Six',
  },

  // DOTA 2
  {
    id: 'dota-ti',
    name: 'The International',
    shortName: 'The International',
    slug: 'the-international',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4106/1200px-the_international_2023_lightmode-png',
    game: 'DOTA2',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4106,
    externalId: '10828',
    description: 'Campeonato Mundial Oficial de Dota 2 de Valve',
  },
  {
    id: 'dota-riyadh',
    name: 'Riyadh Masters / Esports World Cup',
    shortName: 'Riyadh Masters',
    slug: 'riyadh-masters-dota',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4821/riyadh_masters_lightmode-png',
    game: 'DOTA2',
    tier: 'S',
    region: 'GLOBAL',
    leagueId: 4821,
    externalId: '10728',
    description: 'Torneo mundial de máxima dotación económica (Esports World Cup)',
  },
];

// Catálogo Maestro de Equipos y Clubes Principales
export const MASTER_TEAMS: TeamCatalogItem[] = [
  // FÚTBOL
  { id: 'rma', name: 'Real Madrid', shortName: 'RMA', logo: 'https://crests.football-data.org/86.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'Madrid, España' },
  { id: 'fcb', name: 'FC Barcelona', shortName: 'BAR', logo: 'https://crests.football-data.org/81.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'Barcelona, España' },
  { id: 'rso', name: 'Real Sociedad', shortName: 'RSO', logo: 'https://crests.football-data.org/92.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'San Sebastián, España' },
  { id: 'ath', name: 'Athletic Club', shortName: 'ATH', logo: 'https://crests.football-data.org/77.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'Bilbao, España' },
  { id: 'atm', name: 'Atlético de Madrid', shortName: 'ATM', logo: 'https://crests.football-data.org/78.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'Madrid, España' },
  { id: 'gir', name: 'Girona FC', shortName: 'GIR', logo: 'https://crests.football-data.org/298.png', game: 'FÚTBOL', tier: 'S', region: 'ESPAÑA', location: 'Girona, España' },
  { id: 'vil', name: 'Villarreal CF', shortName: 'VIL', logo: 'https://crests.football-data.org/94.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Villarreal, España' },
  { id: 'bet', name: 'Real Betis', shortName: 'BET', logo: 'https://crests.football-data.org/90.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Sevilla, España' },
  { id: 'mll', name: 'RCD Mallorca', shortName: 'MLL', logo: 'https://crests.football-data.org/89.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Palma de Mallorca, España' },
  { id: 'osa', name: 'CA Osasuna', shortName: 'OSA', logo: 'https://crests.football-data.org/79.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Pamplona, España' },
  { id: 'cel', name: 'RC Celta de Vigo', shortName: 'CEL', logo: 'https://crests.football-data.org/558.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Vigo, España' },
  { id: 'sev', name: 'Sevilla FC', shortName: 'SEV', logo: 'https://crests.football-data.org/559.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Sevilla, España' },
  { id: 'ray', name: 'Rayo Vallecano', shortName: 'RAY', logo: 'https://crests.football-data.org/87.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Madrid, España' },
  { id: 'ala', name: 'Deportivo Alavés', shortName: 'ALA', logo: 'https://crests.football-data.org/263.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Vitoria-Gasteiz, España' },
  { id: 'get', name: 'Getafe CF', shortName: 'GET', logo: 'https://crests.football-data.org/82.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Getafe, España' },
  { id: 'lpa', name: 'UD Las Palmas', shortName: 'LPA', logo: 'https://crests.football-data.org/275.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Las Palmas de Gran Canaria, España' },
  { id: 'esp', name: 'RCD Espanyol', shortName: 'ESP', logo: 'https://crests.football-data.org/80.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Barcelona, España' },
  { id: 'leg', name: 'CD Leganés', shortName: 'LEG', logo: 'https://crests.football-data.org/745.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Leganés, España' },
  { id: 'val', name: 'Valencia CF', shortName: 'VAL', logo: 'https://crests.football-data.org/95.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Valencia, España' },
  { id: 'vld', name: 'Real Valladolid', shortName: 'VLD', logo: 'https://crests.football-data.org/250.png', game: 'FÚTBOL', tier: 'A', region: 'ESPAÑA', location: 'Valladolid, España' },
  { id: 'mci', name: 'Manchester City', shortName: 'MCI', logo: 'https://crests.football-data.org/65.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'Mánchester, Inglaterra' },
  { id: 'ars', name: 'Arsenal FC', shortName: 'ARS', logo: 'https://crests.football-data.org/57.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'Londres, Inglaterra' },
  { id: 'liv', name: 'Liverpool FC', shortName: 'LIV', logo: 'https://crests.football-data.org/64.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'Liverpool, Inglaterra' },
  { id: 'bay', name: 'Bayern München', shortName: 'BAY', logo: 'https://crests.football-data.org/5.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'Múnich, Alemania' },
  { id: 'psg', name: 'Paris Saint-Germain', shortName: 'PSG', logo: 'https://crests.football-data.org/524.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'París, Francia' },
  { id: 'int', name: 'Inter Milán', shortName: 'INT', logo: 'https://crests.football-data.org/108.png', game: 'FÚTBOL', tier: 'S', region: 'EMEA', location: 'Milán, Italia' },

  // ESPORTS
  { id: 'koi', name: 'Movistar KOI', shortName: 'KOI', logo: 'https://images.seeklogo.com/logo-png/43/1/koi-logo-png_seeklogo-434032.png', game: 'VALORANT', tier: 'S', region: 'ESPAÑA', location: 'España' },
  { id: 'fnc', name: 'Fnatic', shortName: 'FNC', logo: 'https://images.seeklogo.com/logo-png/38/1/fnatic-logo-png_seeklogo-385012.png', game: 'VALORANT', tier: 'S', region: 'EMEA', location: 'Londres, Reino Unido' },
  { id: 'g2', name: 'G2 Esports', shortName: 'G2', logo: 'https://images.seeklogo.com/logo-png/38/1/g2-esports-logo-png_seeklogo-385013.png', game: 'VALORANT', tier: 'S', region: 'EMEA', location: 'Berlín, Alemania' },
  { id: 'th', name: 'Team Heretics', shortName: 'TH', logo: 'https://images.seeklogo.com/logo-png/43/1/team-heretics-logo-png_seeklogo-434101.png', game: 'VALORANT', tier: 'S', region: 'ESPAÑA', location: 'Madrid, España' },
  { id: 'gx', name: 'GiantX', shortName: 'GX', logo: 'https://cdn-api.pandascore.co/images/team/image/132517/600px_giantx_allmode.png', game: 'VALORANT', tier: 'S', region: 'ESPAÑA', location: 'Málaga, España' },
  { id: 'kc', name: 'Karmine Corp', shortName: 'KC', logo: 'https://cdn-api.pandascore.co/images/team/image/128362/600px_karmine_corp_allmode.png', game: 'VALORANT', tier: 'S', region: 'EMEA', location: 'París, Francia' },
  { id: 'tl', name: 'Team Liquid', shortName: 'TL', logo: 'https://images.seeklogo.com/logo-png/38/1/team-liquid-logo-png_seeklogo-385008.png', game: 'VALORANT', tier: 'S', region: 'EMEA', location: 'Utrecht, Países Bajos' },
  { id: 'navi', name: 'NAVI', shortName: 'NAVI', logo: 'https://images.seeklogo.com/logo-png/43/1/natus-vincere-navi-logo-png_seeklogo-434031.png', game: 'CS2', tier: 'S', region: 'EMEA', location: 'Kiev, Ucrania' },
  { id: 'faze', name: 'FaZe Clan', shortName: 'FAZE', logo: 'https://images.seeklogo.com/logo-png/36/1/faze-clan-logo-png_seeklogo-360699.png', game: 'CS2', tier: 'S', region: 'GLOBAL', location: 'Los Ángeles, Estados Unidos' },
  { id: 'sen', name: 'Sentinels', shortName: 'SEN', logo: 'https://cdn-api.pandascore.co/images/team/image/127114/600px_sentinels_2020_allmode.png', game: 'VALORANT', tier: 'S', region: 'AMERICAS', location: 'Los Ángeles, Estados Unidos' },
  { id: 'vit', name: 'Team Vitality', shortName: 'VIT', logo: 'https://cdn-api.pandascore.co/images/team/image/3268/600px_team_vitality_2020_allmode.png', game: 'CS2', tier: 'S', region: 'EMEA', location: 'París, Francia' },
  { id: 't1', name: 'T1', shortName: 'T1', logo: 'https://images.seeklogo.com/logo-png/38/1/t1-logo-png_seeklogo-385010.png', game: 'LOL', tier: 'S', region: 'ASIA', location: 'Seúl, Corea del Sur' },
  { id: 'bds', name: 'BDS Esport', shortName: 'BDS', logo: 'https://cdn-api.pandascore.co/images/team/image/125863/600px_team_bds_2022_allmode.png', game: 'R6', tier: 'A', region: 'EMEA', location: 'Ginebra, Suiza' },
  { id: 'sec', name: 'Team Secret', shortName: 'SEC', logo: 'https://cdn-api.pandascore.co/images/team/image/3248/team_secret_2020_infobox.png', game: 'R6', tier: 'A', region: 'EMEA', location: 'Europa' },
];

// ==========================================
// EMPAREJAMIENTO DE EQUIPOS Y FAVORITOS
// ==========================================

const SQUAD_TAG_MAP: [RegExp, string][] = [
  [/\b(?:junior|jr)\b/i, 'junior'],
  [/\b(?:academy|acad)\b/i, 'academy'],
  [/\bchallengers?\b/i, 'challengers'],
  [/\breserves?\b/i, 'reserves'],
  [/\b(?:women|female|femenino|femenina|fe)\b/i, 'women'],
  [/\b(?:gc|game\s*changers?)\b/i, 'gc'],
  [/\b(u1[5-9]|u2[0-3])\b/i, 'youth'],
];

function extractSquadTag(name: string): string | null {
  const norm = normalizeAscii(name);
  for (const [re, tag] of SQUAD_TAG_MAP) {
    if (re.test(norm)) return tag;
  }
  return null;
}

const TEAM_PHRASE_ALIASES: [RegExp, string][] = [
  [/\bnatus vincere\b/g, 'navi'],
  [/\bteam liquid\b/g, 'liquid'],
  [/\bmovistar koi\b/g, 'koi'],
  [/\bkarmine corp\b/g, 'karmine'],
  [/\bteam heretics\b/g, 'heretics'],
  [/\bfaze clan\b/g, 'faze'],
  [/\bpaper rex\b/g, 'paperrex'],
  [/\bedward gaming\b/g, 'edg'],
  [/\b100 thieves\b/g, '100t'],
  [/\bcloud\s*9\b/g, 'cloud9'],
  [/\b(?:giantx|giants)\b/g, 'giantx'],
];

const EXACT_TEAM_ALIASES: Record<string, string> = {
  tl: 'liquid',
  fnc: 'fnatic',
  th: 'heretics',
  kc: 'karmine',
  sen: 'sentinels',
  prx: 'paperrex',
  c9: 'cloud9',
  gx: 'giantx',
};

export function cleanTeamName(name: string): string {
  let v = normalizeAscii(name);
  if (EXACT_TEAM_ALIASES[v]) return EXACT_TEAM_ALIASES[v];
  for (const [re, replacement] of TEAM_PHRASE_ALIASES) {
    v = v.replace(re, replacement);
  }
  return v
    .replace(/\b(team|esports|gaming|club|fc|cf|gg|challengers)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function isTeamMatch(name1: string, name2: string): boolean {
  const tag1 = extractSquadTag(name1);
  const tag2 = extractSquadTag(name2);
  if (tag1 !== tag2) return false;

  const c1 = cleanTeamName(name1);
  const c2 = cleanTeamName(name2);
  if (!c1 || !c2) return false;
  if (c1 === c2) return true;
  if (c1.length >= 3 && c2.length >= 3 && (c1.includes(c2) || c2.includes(c1))) {
    return true;
  }
  return false;
}

export function areTeamsMatching(
  a1: string,
  b1: string,
  a2: string,
  b2: string
): boolean {
  return (
    (isTeamMatch(a1, a2) && isTeamMatch(b1, b2)) ||
    (isTeamMatch(a1, b2) && isTeamMatch(b1, a2))
  );
}

/** Nombre en minúsculas, sin acentos y con espacios simples (comparación). */
function asciiName(value: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeClubName(value: string): string {
  let v = (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  v = v.replace(/\bbarca\b/g, 'barcelona').replace(/\bgiants\b/g, 'giantx');
  const prefixes =
    /^(?:fc|cf|rcd|rc|ca|ud|cd|sd|club|deportivo|sporting|real|atletico|racing|team)\s+/;
  let prev = '';
  while (v && v !== prev) {
    prev = v;
    v = v.replace(prefixes, '');
  }
  v = v.replace(/(?:^|\s)(?:de|del)\s+.*$/, '');
  return v.trim();
}

function wordMatch(hay: string, needle: string): boolean {
  if (!hay || !needle || needle.length < 3) return false;
  let idx = hay.indexOf(needle);
  while (idx >= 0) {
    const before = idx === 0 ? ' ' : hay[idx - 1];
    const after = idx + needle.length >= hay.length ? ' ' : hay[idx + needle.length];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) {
      const prefix = hay.slice(0, idx).trimEnd();
      if (!/\b(?:de|del)$/.test(prefix)) return true;
    }
    idx = hay.indexOf(needle, idx + 1);
  }
  return false;
}

export function isTeamFavorite(
  teamName?: string,
  shortName?: string,
  favorites?: string[],
  teamId?: string
): boolean {
  if (!teamName || !favorites || favorites.length === 0) return false;
  const tn = teamName.toLowerCase().trim();
  const sn = (shortName || '').toLowerCase().trim();
  const tid = (teamId || '').toLowerCase().trim();
  const tnAscii = asciiName(teamName);
  const tnNorm = normalizeClubName(teamName);

  return favorites.some((fav) => {
    const f = fav.toLowerCase().trim();
    if (!f) return false;
    if (f === tn || (sn && f === sn) || (tid && f === tid)) return true;

    const fAscii = asciiName(f);
    if (fAscii && tnAscii && fAscii === tnAscii) return true;

    const fNorm = normalizeClubName(f);
    if (fNorm.length >= 3 && tnNorm.length >= 3 && fNorm === tnNorm) return true;

    return wordMatch(tnAscii, fAscii) || wordMatch(fAscii, tnAscii);
  });
}

export function toggleTeamFavorite(
  favorites: string[],
  team: TeamCatalogItem | string
): string[] {
  const tName = typeof team === 'string' ? team : team.name;
  const tShort = typeof team === 'object' ? team.shortName : undefined;
  const tId = typeof team === 'object' ? team.id : undefined;

  const isFav = isTeamFavorite(tName, tShort, favorites, tId);

  if (isFav) {
    return favorites.filter((fav) => !isTeamFavorite(tName, tShort, [fav], tId));
  }
  return [...favorites, tName];
}

// ==========================================
// NORMALIZACIÓN Y RESOLUCIÓN DE TORNEOS
// ==========================================

/** Clave normalizada (minúsculas, sin signos) para comparar nombres de torneos. */
function normalizeTournamentKey(value?: string): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Quita años ("2026", "2025/2026") y etiquetas de temporada de un nombre. */
export function stripTournamentYears(value: string): string {
  return (value || '')
    .replace(/\b20\d{2}(?:\s*\/\s*\d{2,4})?\b/g, ' ')
    .replace(/\b(?:spring|summer|winter|autumn|fall|split|season|temporada|regular)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tournamentFavoriteKey(value?: string): string {
  return normalizeTournamentKey(stripTournamentYears(value || ''));
}

function favoriteMatchesTournamentName(favorite: string, candidate: string): boolean {
  const f = (favorite || '').toLowerCase().trim();
  const c = (candidate || '').toLowerCase().trim();
  if (!f || !c) return false;
  if (f === c) return true;
  const fk = tournamentFavoriteKey(f);
  const ck = tournamentFavoriteKey(c);
  return Boolean(fk && ck && fk === ck);
}

/**
 * Torneo maestro al que pertenece un favorito guardado como texto libre o ID.
 * No empareja palabras genéricas sueltas ("Champions", "Premier", "Masters", "Major").
 */
export function findMasterTournamentForFavorite(favorite: string): TournamentItem | null {
  const raw = (favorite || '').trim();
  const f = raw.toLowerCase();
  if (!f) return null;

  const exact = MASTER_TOURNAMENTS.find(
    (mt) =>
      mt.id.toLowerCase() === f ||
      (mt.slug && mt.slug.toLowerCase() === f) ||
      mt.name.toLowerCase() === f
  );
  if (exact) return exact;

  const fNorm = normalizeAscii(raw);
  const fNoYearsNorm = normalizeAscii(stripTournamentYears(raw));
  if (!fNorm || GENERIC_TOURNAMENT_TOKENS.has(fNorm)) return null;

  for (const mt of MASTER_TOURNAMENTS) {
    const rule = TOURNAMENT_MATCH_RULES[mt.id];
    const values: string[] = [mt.name];
    if (mt.shortName && !GENERIC_TOURNAMENT_TOKENS.has(normalizeAscii(mt.shortName))) {
      values.push(mt.shortName);
    }
    if (rule) {
      for (const alias of rule.aliases) {
        if (!GENERIC_TOURNAMENT_TOKENS.has(normalizeAscii(alias))) {
          values.push(alias);
        }
      }
    }
    const hit = values.some((v) => {
      const vNorm = normalizeAscii(v);
      return (
        vNorm === fNorm ||
        (fNoYearsNorm && vNorm === fNoYearsNorm) ||
        favoriteMatchesTournamentName(raw, v)
      );
    });
    if (hit) return mt;
  }

  return null;
}

export function findMasterTournamentForLeague(
  game: SportCategory,
  leagueId?: number | string,
  name?: string,
  slug?: string
): TournamentItem | null {
  const idNum = leagueId !== undefined && leagueId !== null ? String(leagueId) : '';

  for (const mt of MASTER_TOURNAMENTS) {
    if (mt.game !== game) continue;
    if (idNum && mt.leagueId !== undefined && String(mt.leagueId) === idNum) return mt;
  }

  const n = normalizeTournamentKey(name);
  const s = normalizeTournamentKey(slug);
  const nBase = normalizeTournamentKey(stripTournamentYears(name || ''));
  const sBase = normalizeTournamentKey(stripTournamentYears(slug || ''));
  if (!n && !s && !nBase && !sBase) return null;

  const combinedText = normalizeAscii(`${name || ''} ${slug || ''}`);
  let best: { mt: TournamentItem; len: number } | null = null;
  for (const mt of MASTER_TOURNAMENTS) {
    if (mt.game !== game) continue;
    const rule = TOURNAMENT_MATCH_RULES[mt.id];
    if (hasAnyExcludedTerm(combinedText, rule?.exclude)) continue;

    const candidates = [
      normalizeTournamentKey(mt.name),
      ...(mt.shortName && !GENERIC_TOURNAMENT_TOKENS.has(normalizeAscii(mt.shortName))
        ? [normalizeTournamentKey(mt.shortName)]
        : []),
      normalizeTournamentKey(mt.slug),
      ...(rule?.aliases || []).map((a) => normalizeTournamentKey(a)),
    ].filter((v) => v.length >= 3 && !GENERIC_TOURNAMENT_TOKENS.has(v));

    for (const c of candidates) {
      const equal = n === c || s === c || nBase === c || sBase === c;
      const yearSuffixed =
        c.length >= 4 &&
        n.length > c.length &&
        n.startsWith(c) &&
        /^(20\d{2}|\d{2})/.test(n.slice(c.length));
      const base = nBase.startsWith(c) ? nBase : sBase.startsWith(c) ? sBase : '';
      const remainder = base ? base.slice(c.length) : '';
      const editionVariant =
        c.length >= 4 &&
        remainder.length > 0 &&
        remainder.length <= 24 &&
        /^(?:global|international|world|major|emea|americas|pacific|china|europe|finals?|championship|invitational|masters?|series|cup|copa|playoffs?|season|split|open)/.test(
          remainder
        );
      if ((equal || yearSuffixed || editionVariant) && (!best || c.length > best.len)) {
        best = { mt, len: c.length };
      }
    }
  }
  return best?.mt ?? null;
}

export function isTournamentItemFavorite(
  tournament: TournamentItem,
  favorites?: string[]
): boolean {
  if (!tournament || !favorites || favorites.length === 0) return false;
  const tId = (tournament.id || '').toLowerCase().trim();
  const tName = (tournament.name || '').toLowerCase().trim();
  const tSlug = (tournament.slug || '').toLowerCase().trim();

  if (tId && favorites.some((f) => f.toLowerCase().trim() === tId)) {
    return true;
  }

  if (tId.startsWith('panda-') || tId.startsWith('dyn-')) {
    return false;
  }

  return favorites.some((fav) => {
    const f = fav.toLowerCase().trim();
    if (!f) return false;
    if (f === tName || (tSlug && f === tSlug)) return true;

    const resolved = findMasterTournamentForFavorite(fav);
    if (resolved && resolved.id.toLowerCase() === tId) return true;

    if (favoriteMatchesTournamentName(f, tName)) return true;
    if (tSlug && favoriteMatchesTournamentName(f, tSlug)) return true;

    return false;
  });
}

function isMasterTournamentInFavorites(
  master: TournamentItem,
  favorites: string[]
): boolean {
  const mId = master.id.toLowerCase();
  const mName = master.name.toLowerCase();
  const mSlug = (master.slug || '').toLowerCase();
  return favorites.some((fav) => {
    const f = fav.toLowerCase().trim();
    if (!f) return false;
    if (f === mId || f === mName || (mSlug && f === mSlug)) return true;
    const resolved = findMasterTournamentForFavorite(fav);
    if (resolved && resolved.id.toLowerCase() === mId) return true;
    return favoriteMatchesTournamentName(fav, master.name);
  });
}

export function isTournamentFavorite(
  leagueName?: string,
  tournamentStage?: string,
  favorites?: string[],
  tournamentId?: string,
  game?: SportCategory | string
): boolean {
  if (!leagueName || !favorites || favorites.length === 0) return false;
  const tid = (tournamentId || '').toLowerCase().trim();

  // 1. Si el partido conoce su torneo maestro, ese ID es la fuente de verdad.
  if (tid) {
    const master = MASTER_TOURNAMENTS.find((mt) => mt.id.toLowerCase() === tid);
    if (master) {
      return isMasterTournamentInFavorites(master, favorites);
    }
    return favorites.some((f) => f.toLowerCase().trim() === tid);
  }

  // 2. Si conocemos el deporte, intentar resolver el torneo maestro oficial.
  if (game) {
    const resolvedId = resolveMasterTournamentId(game, leagueName, tournamentStage);
    if (resolvedId) {
      const master = MASTER_TOURNAMENTS.find(
        (mt) => mt.id.toLowerCase() === resolvedId.toLowerCase()
      );
      if (master) {
        return isMasterTournamentInFavorites(master, favorites);
      }
    }
  }

  // 3. Emparejamiento estricto para ligas sin torneo maestro (o sin `game`).
  const lLower = leagueName.toLowerCase().trim();
  const leagueNorm = normalizeAscii(leagueName);
  const combinedNorm = normalizeAscii(`${leagueName || ''} ${tournamentStage || ''}`);

  return favorites.some((fav) => {
    const f = fav.trim();
    if (!f) return false;
    const fLower = f.toLowerCase();

    if (fLower === lLower) return true;

    const master = findMasterTournamentForFavorite(f);
    if (master) {
      if (game && master.game !== game) return false;

      const rule = TOURNAMENT_MATCH_RULES[master.id];
      if (hasAnyExcludedTerm(combinedNorm, rule?.exclude)) return false;

      if (leagueNorm === normalizeAscii(master.name)) return true;

      const candidates = [
        master.name,
        master.slug,
        ...(master.shortName && !GENERIC_TOURNAMENT_TOKENS.has(normalizeAscii(master.shortName))
          ? [master.shortName]
          : []),
        ...(rule?.aliases || []),
      ]
        .filter((v): v is string => Boolean(v))
        .map((v) => normalizeAscii(v))
        .filter((v) => v.length >= 3 && !GENERIC_TOURNAMENT_TOKENS.has(v));

      return candidates.some((c) => includesWholeWord(leagueNorm, c, 3));
    }

    // Favorito libre / dinámico (p. ej. "Demacia Cup 2026" -> "Demacia Cup Global Invitational 2026")
    const favYears: string[] = fLower.match(/\b20\d{2}\b/g) || [];
    const leagueYears: string[] = lLower.match(/\b20\d{2}\b/g) || [];
    if (
      favYears.length > 0 &&
      leagueYears.length > 0 &&
      !leagueYears.some((y) => favYears.includes(y))
    ) {
      return false;
    }

    const favKey = tournamentFavoriteKey(f);
    const leagueKey = tournamentFavoriteKey(leagueName);
    if (favKey && leagueKey) {
      if (favKey === leagueKey) return true;
      if (favKey.length >= 6 && leagueKey.startsWith(favKey)) {
        const remainder = leagueKey.slice(favKey.length);
        if (
          /^(?:global)?invitational|^international|^world|^finals?|^masters?|^championship|^cup|^copa|^series|^split/.test(
            remainder
          )
        ) {
          return true;
        }
      }
    }

    const fNorm = normalizeAscii(f);
    if (
      fNorm.length >= 6 &&
      !GENERIC_TOURNAMENT_TOKENS.has(fNorm) &&
      includesWholeWord(leagueNorm, fNorm, 6)
    ) {
      return true;
    }

    return false;
  });
}

export function toggleTournamentFavorite(
  favorites: string[],
  tournament: TournamentItem | string
): string[] {
  if (typeof tournament === 'object') {
    const isFav = isTournamentItemFavorite(tournament, favorites);
    const tId = (tournament.id || '').toLowerCase().trim();
    const tName = (tournament.name || '').toLowerCase().trim();
    const tSlug = (tournament.slug || '').toLowerCase().trim();
    const isDynamic = tId.startsWith('panda-') || tId.startsWith('dyn-');
    const master = isDynamic
      ? findMasterTournamentForLeague(
          tournament.game,
          tournament.leagueId,
          tournament.name,
          tournament.slug
        )
      : MASTER_TOURNAMENTS.find((mt) => mt.id.toLowerCase() === tId) || null;

    if (isFav) {
      return favorites.filter((fav) => {
        const f = fav.toLowerCase().trim();
        if (!f) return false;
        if (f === tId || f === tName || (tSlug && f === tSlug)) return false;
        if (master) {
          const mId = master.id.toLowerCase();
          if (f === mId || f === master.name.toLowerCase()) return false;
          const resolved = findMasterTournamentForFavorite(fav);
          if (resolved && resolved.id.toLowerCase() === mId) return false;
        }
        if (!isDynamic) {
          if (favoriteMatchesTournamentName(f, tName)) return false;
          if (tSlug && favoriteMatchesTournamentName(f, tSlug)) return false;
        }
        return true;
      });
    }

    const canonical = master ? master.id : tournament.id;
    if (favorites.some((f) => f.toLowerCase().trim() === canonical.toLowerCase())) {
      return favorites;
    }
    return [...favorites, canonical];
  }

  // Cuando se recibe una cadena libre (p. ej. al pulsar la X de un chip)
  const tName = tournament.trim();
  const lower = tName.toLowerCase();
  const master = findMasterTournamentForFavorite(tName);
  if (master) {
    const mId = master.id.toLowerCase();
    const exists = favorites.some((f) => {
      const fl = f.toLowerCase().trim();
      if (fl === mId || fl === lower) return true;
      const resolved = findMasterTournamentForFavorite(f);
      return Boolean(resolved && resolved.id.toLowerCase() === mId);
    });
    if (exists) {
      return favorites.filter((f) => {
        const fl = f.toLowerCase().trim();
        if (fl === mId || fl === lower) return false;
        const resolved = findMasterTournamentForFavorite(f);
        return !(resolved && resolved.id.toLowerCase() === mId);
      });
    }
    return [...favorites, master.id];
  }

  const exists = favorites.some((f) => f.toLowerCase().trim() === lower);
  if (exists) {
    return favorites.filter((f) => f.toLowerCase().trim() !== lower);
  }
  return [...favorites, tName];
}

/**
 * Normaliza y canonicaliza los favoritos de torneos a una única identidad por
 * torneo (ID maestro como `foot-CL`, nunca pares duplicados `id + nombre`).
 */
export function normalizeFavoriteTournaments(favorites: string[]): string[] {
  if (!favorites || favorites.length === 0) return [];
  const result: string[] = [];
  const push = (value?: string) => {
    const v = (value || '').trim();
    if (!v) return;
    if (!result.some((r) => r.toLowerCase() === v.toLowerCase())) result.push(v);
  };

  for (const fav of favorites) {
    const f = fav.trim();
    if (!f) continue;
    const lower = f.toLowerCase();

    if (lower === 'vct') {
      push('vlr-champions');
      push('vlr-masters');
      push('vlr-emea');
      continue;
    }

    if (
      lower.startsWith('panda-') ||
      lower.startsWith('dyn-') ||
      lower.startsWith('football-comp-')
    ) {
      push(f);
      continue;
    }

    const master = findMasterTournamentForFavorite(f);
    if (master) {
      push(master.id);
      continue;
    }

    push(f);
  }

  return result;
}

export function normalizeFavoriteTeams(favorites: string[]): string[] {
  if (!favorites || favorites.length === 0) return [];
  const result: string[] = [];
  const push = (value?: string) => {
    const v = (value || '').trim();
    if (!v) return;
    if (!result.some((r) => r.toLowerCase() === v.toLowerCase())) result.push(v);
  };

  for (const fav of favorites) {
    const f = fav.trim();
    if (!f) continue;
    const lower = f.toLowerCase();

    if (lower === 'barcelona' || lower === 'barça') {
      push('FC Barcelona');
      continue;
    }
    if (lower === 'giantx' || lower === 'giants') {
      push('GiantX');
      continue;
    }

    if (lower.startsWith('panda-') || lower.startsWith('dyn-')) {
      push(f);
      continue;
    }

    const exact = MASTER_TEAMS.find(
      (t) =>
        t.id.toLowerCase() === lower ||
        t.name.toLowerCase() === lower ||
        (t.shortName && t.shortName.toLowerCase() === lower)
    );
    const known =
      exact || MASTER_TEAMS.find((t) => isTeamFavorite(t.name, t.shortName, [f], t.id));
    if (known) {
      push(known.name);
      continue;
    }

    push(f);
  }

  return result;
}

export function normalizeFavoriteLists(
  tournaments: string[],
  teams: string[]
): { tournaments: string[]; teams: string[] } {
  const migratedTournaments: string[] = [...(tournaments || [])];
  const migratedTeams: string[] = [...(teams || [])];

  const isDynamicId = (value: string) =>
    value.startsWith('panda-') ||
    value.startsWith('dyn-') ||
    value.startsWith('football-comp-');

  const findKnownTeam = (favorite: string): TeamCatalogItem | null => {
    const lower = favorite.toLowerCase().trim();
    const exact = MASTER_TEAMS.find(
      (t) =>
        t.id.toLowerCase() === lower ||
        t.name.toLowerCase() === lower ||
        (t.shortName && t.shortName.toLowerCase() === lower)
    );
    return (
      exact ||
      MASTER_TEAMS.find((t) => isTeamFavorite(t.name, t.shortName, [favorite], t.id)) ||
      null
    );
  };

  for (const fav of tournaments || []) {
    const f = (fav || '').trim();
    if (!f || isDynamicId(f.toLowerCase())) continue;
    if (findMasterTournamentForFavorite(f)) continue;
    if (findKnownTeam(f)) {
      const idx = migratedTournaments.findIndex(
        (v) => v.toLowerCase().trim() === f.toLowerCase()
      );
      if (idx >= 0) migratedTournaments.splice(idx, 1);
      if (!migratedTeams.some((v) => v.toLowerCase().trim() === f.toLowerCase())) {
        migratedTeams.push(f);
      }
    }
  }

  for (const fav of teams || []) {
    const f = (fav || '').trim();
    if (!f || isDynamicId(f.toLowerCase())) continue;
    if (findKnownTeam(f)) continue;
    if (findMasterTournamentForFavorite(f)) {
      const idx = migratedTeams.findIndex(
        (v) => v.toLowerCase().trim() === f.toLowerCase()
      );
      if (idx >= 0) migratedTeams.splice(idx, 1);
      if (!migratedTournaments.some((v) => v.toLowerCase().trim() === f.toLowerCase())) {
        migratedTournaments.push(f);
      }
    }
  }

  return {
    tournaments: normalizeFavoriteTournaments(migratedTournaments),
    teams: normalizeFavoriteTeams(migratedTeams),
  };
}

export function isGameCategoryEnabled(
  game: SportCategory | string,
  enabledGames?: Record<string, boolean>
): boolean {
  if (!enabledGames) return true;

  const g = (game || '').toString().toUpperCase().trim();
  let key: string | null = null;
  if (g === 'FÚTBOL' || g === 'FOOTBALL' || g === 'SOCCER') {
    key = 'football';
  } else if (g === 'VALORANT' || g === 'VLR') {
    key = 'valorant';
  } else if (g === 'LOL' || g === 'LEAGUE_OF_LEGENDS') {
    key = 'lol';
  } else if (g === 'CS2' || g === 'CSGO' || g === 'COUNTER_STRIKE') {
    key = 'cs2';
  } else if (g === 'R6' || g === 'RAINBOW_SIX' || g === 'SIEGE') {
    key = 'r6';
  } else if (g === 'DOTA2' || g === 'DOTA') {
    key = 'dota2';
  } else {
    key = game.toLowerCase().trim();
  }

  if (key && key in enabledGames) {
    return Boolean(enabledGames[key]);
  }

  return true;
}

export function detectEsportCategory(slug?: string, name?: string): SportCategory | null {
  const s = (slug || '').toLowerCase();
  const n = (name || '').toLowerCase();

  if (s.includes('valorant') || s === 'vlr' || n.includes('valorant')) {
    return 'VALORANT';
  }
  if (
    s === 'league-of-legends' ||
    s === 'lol' ||
    (s.includes('league-of-legends') && !s.includes('wild-rift')) ||
    n.includes('league of legends')
  ) {
    return 'LOL';
  }
  if (
    s.includes('cs-go') ||
    s.includes('cs2') ||
    s.includes('counter-strike') ||
    s === 'cs' ||
    n.includes('counter-strike')
  ) {
    return 'CS2';
  }
  if (
    s.includes('rainbow-six') ||
    s.includes('r6') ||
    s.includes('siege') ||
    n.includes('rainbow six')
  ) {
    return 'R6';
  }
  if (s.includes('dota-2') || s === 'dota' || s === 'dota2' || n.includes('dota')) {
    return 'DOTA2';
  }

  return null;
}

// ==========================================
// RESOLUCIÓN DE TIER, TORNEO MAESTRO Y REGIÓN
// ==========================================

export function resolveTournamentTier(
  game: SportCategory,
  leagueName?: string,
  tournamentName?: string,
  rawTier?: string,
  serieName?: string
): TournamentTier {
  const text = normalizeAscii(`${leagueName || ''} ${serieName || ''} ${tournamentName || ''}`);
  const raw = (rawTier || '').toLowerCase().trim();

  switch (game) {
    case 'VALORANT': {
      const isChallengers =
        includesWholeWord(text, 'challenger') || includesWholeWord(text, 'challengers');
      const isAscension = includesWholeWord(text, 'ascension');
      const isGameChangers =
        includesWholeWord(text, 'game changer') ||
        includesWholeWord(text, 'game changers') ||
        includesWholeWord(text, 'gamechanger') ||
        includesWholeWord(text, 'gc');
      const isQualifier =
        includesWholeWord(text, 'qualifier') || includesWholeWord(text, 'qualifiers');

      if (isChallengers || isAscension || isGameChangers || isQualifier) {
        return 'A';
      }

      if (includesWholeWord(text, 'champions')) {
        return 'S';
      }

      if (includesWholeWord(text, 'masters')) {
        return 'S';
      }

      const isVCT =
        includesWholeWord(text, 'vct') || includesWholeWord(text, 'valorant champions tour');
      const isTier1Region =
        includesWholeWord(text, 'emea') ||
        includesWholeWord(text, 'americas') ||
        includesWholeWord(text, 'pacific') ||
        includesWholeWord(text, 'china') ||
        includesWholeWord(text, 'cn');
      const isVCTOfficialStage =
        includesWholeWord(text, 'kickoff') ||
        includesWholeWord(text, 'stage 1') ||
        includesWholeWord(text, 'stage 2') ||
        includesWholeWord(text, 'season finals');

      if (isVCT && (isTier1Region || isVCTOfficialStage)) {
        return 'S';
      }

      if (isVCT && raw === 's') {
        return 'S';
      }

      if (
        includesWholeWord(text, 'red bull') ||
        includesWholeWord(text, 'home ground') ||
        includesWholeWord(text, 'premier')
      ) {
        return 'A';
      }

      if (
        includesWholeWord(text, 'crossfire') ||
        includesWholeWord(text, 'rising') ||
        includesWholeWord(text, 'beacon') ||
        raw === 'b' ||
        raw === 'a'
      ) {
        return 'B';
      }

      return 'C';
    }

    case 'LOL': {
      if (
        includesWholeWord(text, 'worlds') ||
        includesWholeWord(text, 'world championship') ||
        includesWholeWord(text, 'mid season') ||
        includesWholeWord(text, 'msi') ||
        includesWholeWord(text, 'first stand') ||
        includesWholeWord(text, 'lck') ||
        includesWholeWord(text, 'lpl') ||
        includesWholeWord(text, 'lec') ||
        includesWholeWord(text, 'lcs') ||
        includesWholeWord(text, 'lta') ||
        includesWholeWord(text, 'lcp')
      ) {
        return 'S';
      }

      if (
        includesWholeWord(text, 'superliga') ||
        includesWholeWord(text, 'lfl') ||
        includesWholeWord(text, 'prime league') ||
        includesWholeWord(text, 'emea masters') ||
        includesWholeWord(text, 'cblol') ||
        includesWholeWord(text, 'tcl') ||
        includesWholeWord(text, 'pcs') ||
        includesWholeWord(text, 'vcs') ||
        includesWholeWord(text, 'kespa') ||
        includesWholeWord(text, 'demacia') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      if (
        includesWholeWord(text, 'segunda') ||
        includesWholeWord(text, 'division 2') ||
        raw === 'b'
      ) {
        return 'B';
      }

      return 'C';
    }

    case 'CS2': {
      const isQualifier =
        includesWholeWord(text, 'qualifier') ||
        includesWholeWord(text, 'qualifiers') ||
        includesWholeWord(text, 'rmr');
      if (
        !isQualifier &&
        (includesWholeWord(text, 'major') ||
          includesWholeWord(text, 'iem katowice') ||
          includesWholeWord(text, 'iem cologne') ||
          includesWholeWord(text, 'esl pro league') ||
          includesWholeWord(text, 'world final') ||
          (includesWholeWord(text, 'blast') &&
            (includesWholeWord(text, 'final') ||
              includesWholeWord(text, 'finals') ||
              includesWholeWord(text, 'premier'))))
      ) {
        return 'S';
      }

      if (
        includesWholeWord(text, 'iem') ||
        includesWholeWord(text, 'blast') ||
        includesWholeWord(text, 'challenger') ||
        includesWholeWord(text, 'thunderpick') ||
        includesWholeWord(text, 'roobet') ||
        includesWholeWord(text, 'skyesports') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      if (
        includesWholeWord(text, 'cct') ||
        includesWholeWord(text, 'elisa') ||
        includesWholeWord(text, 'res') ||
        raw === 'b'
      ) {
        return 'B';
      }

      return 'C';
    }

    case 'R6': {
      const isQualifier =
        includesWholeWord(text, 'qualifier') || includesWholeWord(text, 'qualifiers');
      if (
        !isQualifier &&
        (includesWholeWord(text, 'six invitational') || includesWholeWord(text, 'major'))
      ) {
        return 'S';
      }

      if (
        includesWholeWord(text, 'league') ||
        includesWholeWord(text, 'pro league') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      return raw === 'b' ? 'B' : 'C';
    }

    case 'DOTA2': {
      if (
        includesWholeWord(text, 'the international') ||
        includesWholeWord(text, 'riyadh masters') ||
        includesWholeWord(text, 'esports world cup') ||
        includesWholeWord(text, 'esl one') ||
        includesWholeWord(text, 'dreamleague')
      ) {
        return 'S';
      }

      if (
        includesWholeWord(text, 'wallachia') ||
        includesWholeWord(text, 'dacha') ||
        includesWholeWord(text, 'fissure') ||
        includesWholeWord(text, 'pgl') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      return raw === 'b' ? 'B' : 'C';
    }

    case 'FÚTBOL': {
      const c = (rawTier || '').toUpperCase().trim();

      // 1. Segundas divisiones y Supercopas antes que reglas generales
      if (
        c === 'ELC' ||
        c === 'SD' ||
        (includesWholeWord(text, 'championship') &&
          !includesWholeWord(text, 'european championship') &&
          !includesWholeWord(text, 'world championship')) ||
        includesWholeWord(text, 'hypermotion') ||
        includesWholeWord(text, 'segunda division') ||
        includesWholeWord(text, 'laliga 2') ||
        includesWholeWord(text, 'la liga 2') ||
        includesWholeWord(text, '2 bundesliga') ||
        includesWholeWord(text, 'serie b') ||
        includesWholeWord(text, 'supercopa') ||
        includesWholeWord(text, 'super cup')
      ) {
        return 'B';
      }

      // 2. Europa League, Conference League y ligas de segundo escalón europeo / Brasil
      if (
        c === 'EL' ||
        c === 'ECL' ||
        includesWholeWord(text, 'europa league') ||
        includesWholeWord(text, 'conference league') ||
        includesWholeWord(text, 'conference') ||
        text.includes('brasileir') ||
        includesWholeWord(text, 'brazil') ||
        includesWholeWord(text, 'brasil')
      ) {
        return 'A';
      }

      // Otras ligas "Premier" que no son la Premier League inglesa
      if (hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-PL'].exclude)) {
        return 'B';
      }

      // 3. Tier S: Champions League, World Cup, Eurocopa, Copa América y Top 4 ligas europeas
      if (
        c === 'CL' ||
        c === 'WC' ||
        c === 'EC' ||
        c === 'PD' ||
        c === 'PL' ||
        c === 'SA' ||
        c === 'BL1' ||
        includesWholeWord(text, 'champions league') ||
        includesWholeWord(text, 'world cup') ||
        includesWholeWord(text, 'copa mundial') ||
        includesWholeWord(text, 'european championship') ||
        includesWholeWord(text, 'uefa euro') ||
        includesWholeWord(text, 'eurocopa') ||
        includesWholeWord(text, 'copa america') ||
        includesWholeWord(text, 'laliga') ||
        includesWholeWord(text, 'la liga') ||
        includesWholeWord(text, 'primera division') ||
        includesWholeWord(text, 'premier league') ||
        includesWholeWord(text, 'serie a') ||
        includesWholeWord(text, 'bundesliga')
      ) {
        return 'S';
      }

      // 4. Tier A: Ligue 1, Eredivisie, Primeira Liga, Libertadores y Copas nacionales
      if (
        c === 'FL1' ||
        c === 'DED' ||
        c === 'PPL' ||
        c === 'CLI' ||
        includesWholeWord(text, 'ligue 1') ||
        includesWholeWord(text, 'copa del rey') ||
        includesWholeWord(text, 'fa cup') ||
        includesWholeWord(text, 'coppa italia') ||
        includesWholeWord(text, 'dfb pokal')
      ) {
        return 'A';
      }

      return 'B';
    }

    default:
      return 'C';
  }
}

export function resolveMasterTournamentId(
  game: SportCategory | string,
  leagueName?: string,
  tournamentName?: string,
  serieName?: string,
  competitionCode?: string
): string | null {
  const text = normalizeAscii(`${leagueName || ''} ${serieName || ''} ${tournamentName || ''}`);
  if (!text && !competitionCode) return null;

  const specific = ((): string | null => {
    switch (game) {
      case 'VALORANT': {
        const isChallengers =
          includesWholeWord(text, 'challenger') || includesWholeWord(text, 'challengers');
        const isAscension = includesWholeWord(text, 'ascension');
        const isGameChangers =
          includesWholeWord(text, 'game changer') ||
          includesWholeWord(text, 'game changers') ||
          includesWholeWord(text, 'gamechanger');
        const isQualifier =
          includesWholeWord(text, 'qualifier') || includesWholeWord(text, 'qualifiers');

        if (isChallengers) {
          if (includesWholeWord(text, 'spain') || includesWholeWord(text, 'rising')) {
            return 'vlr-spain-rising';
          }
          return null;
        }
        if (isAscension) return 'vlr-ascension';
        if (isGameChangers) return 'vlr-gc';
        if (isQualifier) return null;

        const isVCT =
          includesWholeWord(text, 'vct') || includesWholeWord(text, 'valorant champions tour');
        if (!isVCT && includesWholeWord(text, 'valorant') && includesWholeWord(text, 'champions')) {
          return 'vlr-champions';
        }
        if (isVCT) {
          if (includesWholeWord(text, 'emea')) return 'vlr-emea';
          if (includesWholeWord(text, 'americas')) return 'vlr-americas';
          if (includesWholeWord(text, 'pacific')) return 'vlr-pacific';
          if (includesWholeWord(text, 'china') || includesWholeWord(text, 'cn')) {
            return 'vlr-china';
          }
          if (includesWholeWord(text, 'masters')) return 'vlr-masters';
          if (includesWholeWord(text, 'champions')) return 'vlr-champions';
        }
        return null;
      }
      case 'LOL': {
        if (includesWholeWord(text, 'worlds') || includesWholeWord(text, 'world championship')) {
          return 'lol-worlds';
        }
        if (includesWholeWord(text, 'mid season') || includesWholeWord(text, 'msi')) {
          return 'lol-msi';
        }
        if (
          includesWholeWord(text, 'lec') ||
          includesWholeWord(text, 'league of legends emea championship')
        ) {
          return 'lol-lec';
        }
        if (includesWholeWord(text, 'lck')) return 'lol-lck';
        if (includesWholeWord(text, 'lpl')) return 'lol-lpl';
        if (includesWholeWord(text, 'lcs') || includesWholeWord(text, 'lta')) return 'lol-lcs';
        return null;
      }
      case 'CS2': {
        const isQualifier =
          includesWholeWord(text, 'qualifier') ||
          includesWholeWord(text, 'qualifiers') ||
          includesWholeWord(text, 'rmr');
        if (!isQualifier && includesWholeWord(text, 'major')) return 'cs2-major';
        if (includesWholeWord(text, 'iem') || includesWholeWord(text, 'intel extreme masters')) {
          return 'cs2-iem';
        }
        if (includesWholeWord(text, 'esl pro league')) return 'cs2-esl-pro';
        if (includesWholeWord(text, 'blast')) return 'cs2-blast';
        return null;
      }
      case 'R6': {
        if (includesWholeWord(text, 'six invitational') || includesWholeWord(text, 'invitational')) {
          return 'r6-six-invitational';
        }
        if (
          includesWholeWord(text, 'major') &&
          !includesWholeWord(text, 'qualifier') &&
          !includesWholeWord(text, 'qualifiers')
        ) {
          return 'r6-six-major';
        }
        if (includesWholeWord(text, 'china') || includesWholeWord(text, 'cn league')) {
          return 'r6-china-league';
        }
        if (
          includesWholeWord(text, 'asia') ||
          includesWholeWord(text, 'apac') ||
          includesWholeWord(text, 'pacific') ||
          includesWholeWord(text, 'japan') ||
          includesWholeWord(text, 'korea') ||
          includesWholeWord(text, 'oceania')
        ) {
          return 'r6-apac-league';
        }
        if (includesWholeWord(text, 'north america') || includesWholeWord(text, 'na league')) {
          return 'r6-na-league';
        }
        if (
          includesWholeWord(text, 'south america') ||
          includesWholeWord(text, 'brazil') ||
          includesWholeWord(text, 'brasil') ||
          includesWholeWord(text, 'latam')
        ) {
          return 'r6-south-america-league';
        }
        if (
          includesWholeWord(text, 'europe') ||
          includesWholeWord(text, 'mena') ||
          includesWholeWord(text, 'emea')
        ) {
          return 'r6-europe-league';
        }
        return null;
      }
      case 'DOTA2': {
        if (includesWholeWord(text, 'the international')) return 'dota-ti';
        if (
          includesWholeWord(text, 'riyadh') ||
          includesWholeWord(text, 'esports world cup')
        ) {
          return 'dota-riyadh';
        }
        return null;
      }
      case 'FÚTBOL': {
        const c = (competitionCode || '').toUpperCase().trim();

        // EFL Championship (segunda división inglesa) nunca debe mapearse a Champions League
        if (
          c === 'ELC' ||
          (includesWholeWord(text, 'championship') &&
            !includesWholeWord(text, 'european championship') &&
            !includesWholeWord(text, 'world championship'))
        ) {
          return null;
        }

        if (
          c === 'SD' ||
          includesWholeWord(text, 'hypermotion') ||
          includesWholeWord(text, 'segunda division') ||
          includesWholeWord(text, 'laliga 2') ||
          includesWholeWord(text, 'la liga 2')
        ) {
          return 'foot-SD';
        }
        if (
          (c === 'EL' || includesWholeWord(text, 'europa league')) &&
          !includesWholeWord(text, 'conference')
        ) {
          return 'foot-EL';
        }
        if (includesWholeWord(text, 'copa del rey')) {
          return 'foot-CDR';
        }
        if (
          (c === 'CL' || includesWholeWord(text, 'champions league')) &&
          !hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-CL'].exclude)
        ) {
          return 'foot-CL';
        }
        if (
          (c === 'PD' ||
            includesWholeWord(text, 'laliga') ||
            includesWholeWord(text, 'la liga') ||
            includesWholeWord(text, 'primera division')) &&
          !hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-PD'].exclude)
        ) {
          return 'foot-PD';
        }
        if (
          (c === 'PL' || includesWholeWord(text, 'premier league')) &&
          !hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-PL'].exclude)
        ) {
          return 'foot-PL';
        }
        if (
          (c === 'BL1' || includesWholeWord(text, 'bundesliga')) &&
          !hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-BL1'].exclude)
        ) {
          return 'foot-BL1';
        }
        if (
          (c === 'SA' || includesWholeWord(text, 'serie a')) &&
          !hasAnyExcludedTerm(text, TOURNAMENT_MATCH_RULES['foot-SA'].exclude)
        ) {
          return 'foot-SA';
        }
        return null;
      }
      default:
        return null;
    }
  })();

  if (specific) return specific;

  // En fútbol, si ya sabemos que es Championship (ELC), no dejar que el fallback lo mapee
  if (
    game === 'FÚTBOL' &&
    ((competitionCode || '').toUpperCase().trim() === 'ELC' ||
      (includesWholeWord(text, 'championship') &&
        !includesWholeWord(text, 'european championship') &&
        !includesWholeWord(text, 'world championship')))
  ) {
    return null;
  }

  // En Valorant, los clasificatorios no se meten en un torneo maestro Tier S por fallback
  if (
    game === 'VALORANT' &&
    (includesWholeWord(text, 'qualifier') || includesWholeWord(text, 'qualifiers'))
  ) {
    return null;
  }

  let best: { id: string; len: number } | null = null;
  for (const mt of MASTER_TOURNAMENTS) {
    if (mt.game !== game) continue;
    const rule = TOURNAMENT_MATCH_RULES[mt.id];
    if (hasAnyExcludedTerm(text, rule?.exclude)) continue;

    const variants = [
      mt.name,
      ...(mt.shortName ? [mt.shortName] : []),
      ...(mt.slug ? [mt.slug] : []),
      ...(rule?.aliases || []),
    ]
      .map((v) => normalizeAscii(v))
      .filter((v) => v.length >= 3 && !GENERIC_TOURNAMENT_TOKENS.has(v));

    for (const v of variants) {
      if (includesWholeWord(text, v, 3) && (!best || v.length > best.len)) {
        best = { id: mt.id, len: v.length };
      }
    }
  }

  return best ? best.id : null;
}

/**
 * Torneos Élite (Tier S) que se marcan como favoritos por defecto.
 * Devuelve únicamente los IDs canónicos únicos (sin duplicar nombre + ID).
 */
export function getDefaultFavoriteTournaments(): string[] {
  const result: string[] = [];
  for (const t of MASTER_TOURNAMENTS) {
    if (t.tier !== 'S') continue;
    if (!result.includes(t.id)) result.push(t.id);
  }
  return result;
}

export function resolveMatchRegion(
  game: SportCategory,
  leagueName?: string,
  tournamentName?: string,
  serieName?: string,
  rawRegion?: string,
  rawCountry?: string
): MatchRegion {
  const text = `${leagueName || ''} ${serieName || ''} ${tournamentName || ''}`.toLowerCase();
  const reg = (rawRegion || '').toUpperCase().trim();
  const cty = (rawCountry || '').toUpperCase().trim();

  if (
    text.includes('laliga') ||
    text.includes('primera division') ||
    text.includes('copa del rey') ||
    text.includes('superliga') ||
    text.includes('iberian cup') ||
    text.includes('rising') ||
    text.includes('spain') ||
    text.includes('españa') ||
    cty === 'ES' ||
    cty === 'ESP'
  ) {
    return 'ESPAÑA';
  }

  if (game !== 'FÚTBOL') {
    const isChallengers = text.includes('challenger');
    const isGameChangers = text.includes('game changer') || text.includes('gamechanger');

    if (
      (text.includes('champions') && !isChallengers && !isGameChangers) ||
      (text.includes('masters') && !isChallengers) ||
      text.includes('world championship') ||
      text.includes('worlds') ||
      text.includes('msi') ||
      text.includes('mid-season') ||
      text.includes('first stand') ||
      (text.includes('major') && !text.includes('qualifier')) ||
      text.includes('the international') ||
      text.includes('riyadh masters') ||
      text.includes('esports world cup') ||
      text.includes('six invitational') ||
      text.includes('iem katowice') ||
      text.includes('iem cologne') ||
      text.includes('world final')
    ) {
      return 'GLOBAL';
    }
  } else {
    if (
      text.includes('world cup') ||
      text.includes('copa mundial') ||
      text.includes('club world cup')
    ) {
      return 'GLOBAL';
    }
  }

  if (
    text.includes('emea') ||
    text.includes('europe') ||
    text.includes('lec') ||
    text.includes('premier league') ||
    text.includes('serie a') ||
    text.includes('bundesliga') ||
    text.includes('ligue 1') ||
    text.includes('champions league') ||
    text.includes('europa league') ||
    text.includes('conference') ||
    text.includes('lfl') ||
    text.includes('prime league') ||
    text.includes('tcl') ||
    reg === 'EEU' ||
    reg === 'WEU' ||
    reg === 'EU'
  ) {
    return 'EMEA';
  }

  if (
    text.includes('americas') ||
    text.includes('north america') ||
    text.includes('south america') ||
    text.includes('lcs') ||
    text.includes('lta') ||
    text.includes('cblol') ||
    text.includes('latam') ||
    text.includes('brazil') ||
    text.includes('copa libertadores') ||
    reg === 'NA' ||
    reg === 'SA' ||
    reg === 'BR' ||
    reg === 'LATAM' ||
    cty === 'US' ||
    cty === 'BR'
  ) {
    return 'AMERICAS';
  }

  if (
    text.includes('pacific') ||
    text.includes('china') ||
    text.includes(' cn ') ||
    text.includes('cn league') ||
    text.includes('oceania') ||
    text.includes('korea') ||
    text.includes('lck') ||
    text.includes('lpl') ||
    text.includes('lcp') ||
    text.includes('asia') ||
    text.includes('japan') ||
    text.includes('pcs') ||
    text.includes('vcs') ||
    reg === 'ASIA' ||
    reg === 'KR' ||
    reg === 'CN' ||
    reg === 'APAC' ||
    cty === 'KR' ||
    cty === 'CN' ||
    cty === 'JP'
  ) {
    return 'ASIA';
  }

  if (game === 'FÚTBOL') return 'EMEA';
  if (reg === 'WEU' || reg === 'EEU') return 'EMEA';
  if (reg === 'NA' || reg === 'SA') return 'AMERICAS';
  if (reg === 'ASIA') return 'ASIA';

  return 'GLOBAL';
}

export function inferTournamentSeason(
  game: SportCategory | string,
  name?: string,
  explicitSeason?: string
): string {
  if (explicitSeason && explicitSeason.trim()) return explicitSeason.trim();

  const yearInName = (name || '').match(/\b(20\d{2})\b/);
  if (yearInName) return yearInName[1];

  const now = new Date();
  if (game === 'FÚTBOL') {
    const y = now.getFullYear();
    const start = now.getMonth() >= 6 ? y : y - 1;
    return `${start}/${start + 1}`;
  }
  return String(now.getFullYear());
}

// ==========================================
// PERFIL DE EQUIPO DESDE PARTIDOS Y CATÁLOGO
// ==========================================

export type TeamMatchResultCode = 'W' | 'L' | 'D';

export interface TeamRecentMatchEntry {
  match: Match;
  isTeamA: boolean;
  result: TeamMatchResultCode | null;
  opponentName: string;
  opponentShortName: string;
  opponentLogo?: string;
  scoreFor: number | string;
  scoreAgainst: number | string;
}

export interface PartitionedTeamMatches {
  liveMatch: Match | null;
  nextMatch: Match | null;
  moreUpcoming: Match[];
  recentMatches: TeamRecentMatchEntry[];
  recentForm: TeamMatchResultCode[];
}

function slugifyTeamKey(name: string): string {
  const slug = (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'team';
}

/**
 * Construye o enriquece el `TeamCatalogItem` de uno de los dos equipos de un partido,
 * cruzando con `MASTER_TEAMS` cuando existe para conservar `id` canónico y metadatos.
 */
export function resolveTeamFromMatch(match: Match, side: 'A' | 'B'): TeamCatalogItem {
  const mt = side === 'A' ? match.teamA : match.teamB;
  const mtShort = (mt.shortName || '').trim();
  const master = MASTER_TEAMS.find((t) => {
    if (t.game !== match.game) return false;
    if (isTeamMatch(mt.name, t.name)) return true;
    if (mtShort.length >= 3 && t.shortName && t.shortName.toLowerCase() === mtShort.toLowerCase()) {
      return true;
    }
    return false;
  });

  if (master) {
    return {
      ...master,
      logo: mt.logo || master.logo,
      externalId: mt.id ?? master.externalId,
      region: master.region || match.region,
      tier: master.tier || match.tier,
      location: master.location || mt.location,
    };
  }

  const extIdPart = mt.id !== undefined && mt.id !== null ? String(mt.id) : slugifyTeamKey(mt.name);
  return {
    id: `match-team-${match.game.toLowerCase()}-${extIdPart}`,
    name: mt.name,
    shortName: mt.shortName,
    logo: mt.logo,
    game: match.game,
    region: match.region,
    tier: match.tier,
    externalId: mt.id,
    location: mt.location,
  };
}

/**
 * Indica si un partido involucra al equipo indicado y en qué lado ('A' o 'B').
 */
export function doesMatchIncludeTeam(
  match: Match,
  team: Pick<TeamCatalogItem, 'name' | 'shortName' | 'externalId'>
): 'A' | 'B' | null {
  if (team.externalId !== undefined && team.externalId !== null && String(team.externalId).trim() !== '') {
    const targetId = String(team.externalId).trim();
    if (match.teamA.id !== undefined && match.teamA.id !== null && String(match.teamA.id).trim() === targetId) {
      return 'A';
    }
    if (match.teamB.id !== undefined && match.teamB.id !== null && String(match.teamB.id).trim() === targetId) {
      return 'B';
    }
  }

  const teamShort = (team.shortName || '').trim();
  const matchesSide = (side: Match['teamA']): boolean => {
    if (isTeamMatch(side.name, team.name)) return true;
    if (teamShort.length >= 3 && isTeamMatch(side.name, teamShort)) return true;
    const sideShort = (side.shortName || '').trim();
    if (sideShort.length >= 3 && isTeamMatch(sideShort, team.name)) return true;
    if (teamShort.length >= 3 && sideShort.length >= 3 && teamShort.toLowerCase() === sideShort.toLowerCase()) {
      return true;
    }
    return false;
  };

  if (matchesSide(match.teamA)) return 'A';
  if (matchesSide(match.teamB)) return 'B';
  return null;
}

function scoreMatchRichness(match: Match): number {
  let score = 0;
  if (match.status === 'LIVE') score += 100;
  else if (match.status === 'FINISHED') score += 50;
  if (match.teamA.logo) score += 4;
  if (match.teamB.logo) score += 4;
  if (match.teamA.score !== '-' && match.teamB.score !== '-') score += 6;
  if (match.details?.gamesBreakdown && match.details.gamesBreakdown.length > 0) score += 8;
  if (match.liveRoundScore) score += 8;
  return score;
}

function normalizedPairKey(match: Match): string {
  const a = slugifyTeamKey(match.teamA.name);
  const b = slugifyTeamKey(match.teamB.name);
  return a <= b ? `${match.game}|${a}|${b}` : `${match.game}|${b}|${a}`;
}

/**
 * Deduplica partidos de un equipo por ID exacto y por mismo cruce dentro de una
 * ventana de 6 horas (conservando el registro más rico: LIVE > FINISHED > UPCOMING).
 */
export function dedupeTeamMatches(matches: Match[]): Match[] {
  const byId = new Map<string, Match>();
  for (const m of matches) {
    if (!m || !m.id) continue;
    const prev = byId.get(m.id);
    if (!prev || scoreMatchRichness(m) > scoreMatchRichness(prev)) {
      byId.set(m.id, m);
    }
  }

  const out: Match[] = [];
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  for (const candidate of byId.values()) {
    const pairKey = normalizedPairKey(candidate);
    const ts = new Date(candidate.startTimeIso).getTime() || 0;
    const existingIdx = out.findIndex((existing) => {
      if (normalizedPairKey(existing) !== pairKey) return false;
      const existingTs = new Date(existing.startTimeIso).getTime() || 0;
      if (ts === 0 || existingTs === 0) return true;
      return Math.abs(ts - existingTs) <= SIX_HOURS_MS;
    });

    if (existingIdx === -1) {
      out.push(candidate);
    } else if (scoreMatchRichness(candidate) > scoreMatchRichness(out[existingIdx])) {
      out[existingIdx] = candidate;
    }
  }

  return out;
}

function parseNumericScore(val: number | string | undefined): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
  }
  return null;
}

/**
 * Clasifica los partidos de un equipo en: en directo, siguiente partido, próximos
 * adicionales y últimos resultados (con W/L/D calculado desde la perspectiva del equipo).
 */
export function partitionTeamMatches(
  matches: Match[],
  team: Pick<TeamCatalogItem, 'name' | 'shortName' | 'externalId'>
): PartitionedTeamMatches {
  const deduped = dedupeTeamMatches(matches);
  const live: Match[] = [];
  const upcoming: Match[] = [];
  const finished: Array<{ match: Match; side: 'A' | 'B' }> = [];

  for (const m of deduped) {
    const side = doesMatchIncludeTeam(m, team);
    if (!side) continue;
    if (m.status === 'LIVE') {
      live.push(m);
    } else if (m.status === 'UPCOMING') {
      upcoming.push(m);
    } else if (m.status === 'FINISHED') {
      finished.push({ match: m, side });
    }
  }

  live.sort(
    (a, b) => (new Date(a.startTimeIso).getTime() || 0) - (new Date(b.startTimeIso).getTime() || 0)
  );
  upcoming.sort(
    (a, b) => (new Date(a.startTimeIso).getTime() || 0) - (new Date(b.startTimeIso).getTime() || 0)
  );
  finished.sort(
    (a, b) =>
      (new Date(b.match.startTimeIso).getTime() || 0) -
      (new Date(a.match.startTimeIso).getTime() || 0)
  );

  const recentMatches: TeamRecentMatchEntry[] = finished.slice(0, 8).map(({ match, side }) => {
    const isTeamA = side === 'A';
    const own = isTeamA ? match.teamA : match.teamB;
    const opp = isTeamA ? match.teamB : match.teamA;
    const scoreFor = own.score;
    const scoreAgainst = opp.score;
    const numFor = parseNumericScore(scoreFor);
    const numAgainst = parseNumericScore(scoreAgainst);

    let result: TeamMatchResultCode | null = null;
    if (numFor !== null && numAgainst !== null) {
      if (numFor > numAgainst) result = 'W';
      else if (numFor < numAgainst) result = 'L';
      else result = 'D';
    }

    return {
      match,
      isTeamA,
      result,
      opponentName: opp.name,
      opponentShortName: opp.shortName || opp.name,
      opponentLogo: opp.logo,
      scoreFor,
      scoreAgainst,
    };
  });

  const recentForm = recentMatches
    .map((entry) => entry.result)
    .filter((r): r is TeamMatchResultCode => r !== null)
    .slice(0, 5);

  return {
    liveMatch: live[0] ?? null,
    nextMatch: upcoming[0] ?? null,
    moreUpcoming: upcoming.slice(1, 6),
    recentMatches,
    recentForm,
  };
}
