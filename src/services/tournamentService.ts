import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  TournamentItem,
  TournamentFullDetail,
  TournamentBracket,
  TournamentFormat,
  TournamentStage,
  TournamentStageFormat,
  SwissRound,
  StandingGroup,
  StandingRow,
  BracketRound,
  BracketMatch,
  TournamentParticipant,
  Match,
  MatchStatus,
  SportCategory,
} from './types';
import { ScoreService, areTeamsMatching } from './scoreService';
import { inferTournamentSeason } from './tournamentMatcher';
import { EspnFootballService } from './espnFootballService';
import {
  extractMatchName,
  buildBracketFromMatches,
  projectBracketFromStandings,
  resolveStageGroupName,
  buildStandingGroupFromPanda,
  buildStandingsFromMatches,
  applyEsportsStandingZones,
  applyBracketZonesToStandings,
  extractParticipantsFromMatches,
  participantsFromStandings,
  completeParticipantsWithStandings,
  collectParticipantsWithStageTeams,
  applySwissZones,
  buildSwissRounds,
  buildStagesFromMatches,
  inferTournamentFormat,
  stagesAreInformative,
} from './tournamentBuilders';

export {
  extractMatchName,
  buildBracketFromMatches,
  projectBracketFromStandings,
  buildStandingsFromMatches,
  applyEsportsStandingZones,
  applyBracketZonesToStandings,
  extractParticipantsFromMatches,
  participantsFromStandings,
  buildSwissRounds,
  buildStagesFromMatches,
  inferTournamentFormat,
};

// ==========================================
// CACHÉ DE DOBLE NIVEL (L1 MEMORIA + L2 STORAGE)
// ==========================================
const MEMORY_CACHE = new Map<string, { data: TournamentFullDetail; timestamp: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos para datos en directo
const STORAGE_PREFIX = 'sv_tourn_detail_real_v18_';
// Caducidad de la caché persistida del detalle de torneo (12 h): evita mostrar
// clasificaciones o partidos viejos indefinidamente entre versiones de la clave.
const STORAGE_DETAIL_TTL_MS = 12 * 60 * 60 * 1000;

// Caché para resolución dinámica de series (evita llamadas API redundantes de búsqueda)
const SERIES_RESOLUTION_CACHE = new Map<
  string,
  { seriesId: number | string; year?: number | string; fullName?: string; beginAt?: string; endAt?: string; leagueName?: string; leagueLogo?: string; timestamp: number }
>();
const SERIES_TTL_MS = 30 * 60 * 1000; // 30 minutos de vigencia para el descubrimiento de series

// Caché para resolver la liga PandaScore de torneos dinámicos (sin leagueId en catálogo)
const LEAGUE_RESOLUTION_CACHE = new Map<
  string,
  { leagueId: number | string; name?: string; slug?: string; logo?: string; timestamp: number }
>();
const LEAGUE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas

// Última edición (serie) conocida por torneo maestro, aprendida al abrir el
// torneo desde un partido concreto. Permite que la apertura desde el catálogo
// use la misma edición en vez de resolver por heurísticas de año.
const LAST_KNOWN_SERIES = new Map<string, { seriesId: number | string; year?: number }>();

const PANDA_VIDEOGAME_SLUGS: Record<string, string> = {
  VALORANT: 'valorant',
  LOL: 'league-of-legends',
  CS2: 'cs-go',
  DOTA2: 'dota-2',
  R6: 'r6-siege',
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch tolerante a los límites de tasa de PandaScore: ante un HTTP 429
 * espera un instante y reintenta una vez, evitando que el torneo quede vacío.
 */
async function fetchPandaResilient(url: string, init?: any): Promise<any | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status === 429 && attempt === 0) {
        await sleep(1300);
        continue;
      }
      return res;
    } catch {
      if (attempt === 0) {
        await sleep(400);
        continue;
      }
      return null;
    }
  }
  return null;
}

// ==========================================
// METADATOS ESTRUCTURALES POR DEFECTO (SIN DATOS INVENTADOS)
// ==========================================

const makeStructuralSeed = (
  partial: Pick<TournamentFullDetail, 'id' | 'name' | 'shortName' | 'game' | 'tier' | 'region' | 'format' | 'description'> &
    Partial<Pick<TournamentFullDetail, 'logo' | 'dates' | 'location'>>
): TournamentFullDetail => ({
  ...partial,
  season: inferTournamentSeason(partial.game, partial.name),
  standings: [],
  participants: [],
  matches: [],
});

const MASTER_SEEDS: Record<string, TournamentFullDetail> = {
  'foot-PD': makeStructuralSeed({
    id: 'foot-PD',
    name: 'LaLiga EA Sports',
    shortName: 'LaLiga',
    logo: 'https://crests.football-data.org/laliga.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'ESPAÑA',
    format: 'LEAGUE',
    dates: 'Agosto - Mayo',
    location: 'España',
    description: 'Primera División de Fútbol Profesional de España',
  }),
  'foot-CL': makeStructuralSeed({
    id: 'foot-CL',
    name: 'UEFA Champions League',
    shortName: 'Champions',
    logo: 'https://crests.football-data.org/CL.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    format: 'HYBRID_GROUPS_PLAYOFFS',
    dates: 'Septiembre - Junio',
    location: 'Europa',
    description: 'Máxima competición continental de clubes europeos',
  }),
  'foot-PL': makeStructuralSeed({
    id: 'foot-PL',
    name: 'Premier League',
    shortName: 'Premier',
    logo: 'https://crests.football-data.org/PL.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    format: 'LEAGUE',
    dates: 'Agosto - Mayo',
    location: 'Inglaterra',
    description: 'Primera división de fútbol de Inglaterra',
  }),
  'foot-BL1': makeStructuralSeed({
    id: 'foot-BL1',
    name: 'Bundesliga',
    shortName: 'Bundesliga',
    logo: 'https://crests.football-data.org/BL1.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    format: 'LEAGUE',
    dates: 'Agosto - Mayo',
    location: 'Alemania',
    description: 'Liga nacional de fútbol de Alemania',
  }),
  'foot-SA': makeStructuralSeed({
    id: 'foot-SA',
    name: 'Serie A',
    shortName: 'Serie A',
    logo: 'https://crests.football-data.org/SA.png',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
    format: 'LEAGUE',
    dates: 'Agosto - Mayo',
    location: 'Italia',
    description: 'Primera división de fútbol de Italia',
  }),
  'foot-EL': makeStructuralSeed({
    id: 'foot-EL',
    name: 'UEFA Europa League',
    shortName: 'Europa League',
    logo: 'https://crests.football-data.org/EL.png',
    game: 'FÚTBOL',
    tier: 'A',
    region: 'EMEA',
    format: 'HYBRID_GROUPS_PLAYOFFS',
    dates: 'Septiembre - Mayo',
    location: 'Europa',
    description: 'Segunda competición europea de clubes',
  }),
  'foot-SD': makeStructuralSeed({
    id: 'foot-SD',
    name: 'LaLiga Hypermotion',
    shortName: 'Segunda División',
    logo: 'https://crests.football-data.org/laliga.png',
    game: 'FÚTBOL',
    tier: 'B',
    region: 'ESPAÑA',
    format: 'LEAGUE',
    dates: 'Agosto - Junio',
    location: 'España',
    description: 'Segunda División de España',
  }),
  'vlr-champions': makeStructuralSeed({
    id: 'vlr-champions',
    name: 'Valorant Champions',
    shortName: 'Champions',
    game: 'VALORANT',
    tier: 'S',
    region: 'GLOBAL',
    format: 'PLAYOFFS',
    description: 'Campeonato Mundial Oficial de Riot Games',
  }),
  'lol-lec': makeStructuralSeed({
    id: 'lol-lec',
    name: 'LEC (League of Legends EMEA Championship)',
    shortName: 'LEC',
    game: 'LOL',
    tier: 'S',
    region: 'EMEA',
    format: 'HYBRID_GROUPS_PLAYOFFS',
    location: 'Berlín, Alemania',
    description: 'Máxima liga profesional de LoL en Europa',
  }),
  'cs2-major': makeStructuralSeed({
    id: 'cs2-major',
    name: 'CS2 Major Championship',
    shortName: 'Major',
    game: 'CS2',
    tier: 'S',
    region: 'GLOBAL',
    format: 'PLAYOFFS',
    description: 'Máximo torneo oficial auspiciado por Valve',
  }),
  'r6-six-invitational': makeStructuralSeed({
    id: 'r6-six-invitational',
    name: 'Six Invitational',
    shortName: 'Invitational',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4243/600px-six_invitational_2020.png',
    game: 'R6',
    tier: 'S',
    region: 'GLOBAL',
    format: 'PLAYOFFS',
    description: 'Campeonato Mundial Oficial de Ubisoft',
  }),
  'dota-ti': makeStructuralSeed({
    id: 'dota-ti',
    name: 'The International',
    shortName: 'The International',
    logo: 'https://cdn-api.pandascore.co/images/league/image/4164/500px-The_International.png',
    game: 'DOTA2',
    tier: 'S',
    region: 'GLOBAL',
    format: 'PLAYOFFS',
    description: 'Campeonato Mundial Oficial de Dota 2 de Valve',
  }),
};

// ==========================================
// TOURNAMENT SERVICE IMPLEMENTATION
// ==========================================

export const TournamentService = {
  /**
   * Obtiene la semilla o modelo maestro por defecto para un torneo.
   */
  getMasterSeed(tournament: TournamentItem): TournamentFullDetail {
    const inferredSeason = inferTournamentSeason(
      tournament.game,
      tournament.name,
      tournament.season
    );

    if (MASTER_SEEDS[tournament.id]) {
      const seed = JSON.parse(JSON.stringify(MASTER_SEEDS[tournament.id])) as TournamentFullDetail;
      seed.id = tournament.id;
      seed.name = tournament.name;
      seed.shortName = tournament.shortName || seed.shortName || tournament.name;
      seed.logo = tournament.logo ?? seed.logo;
      seed.game = tournament.game;
      seed.tier = tournament.tier;
      seed.region = tournament.region;
      seed.description = tournament.description || seed.description;
      seed.season = inferredSeason;
      seed.dataSource = 'seed';
      seed.participants = completeParticipantsWithStandings(seed);
      return seed;
    }

    const isLeague = tournament.game === 'FÚTBOL' && !tournament.name.toLowerCase().includes('copa');
    return {
      id: tournament.id,
      name: tournament.name,
      shortName: tournament.shortName || tournament.name,
      logo: tournament.logo,
      game: tournament.game,
      tier: tournament.tier,
      region: tournament.region,
      format: isLeague ? 'LEAGUE' : 'PLAYOFFS',
      dataSource: 'seed',
      season: inferredSeason,
      description: tournament.description || `Competición oficial de ${tournament.game}`,
      participants: [],
      matches: [],
    };
  },

  /**
   * Obtiene los detalles completos de un torneo aplicando SWR:
   * 1. Devuelve inmediatamente la copia en RAM (0ms) o almacenamiento local.
   * 2. Si no hay datos, devuelve la semilla maestra real.
   * 3. Sincroniza en background con PandaScore y Football-Data oficial.
   */
  async getTournamentDetails(
    tournament: TournamentItem,
    tokens: { pandaToken?: string; footballToken?: string },
    forceRefresh = false
  ): Promise<TournamentFullDetail> {
    // Temporada efectiva: la solicitada o, si no hay, la de la semilla del torneo
    // (año en curso para esports). Sin esto, un torneo abierto desde el catálogo
    // sin temporada podía resolver la edición más reciente finalizada (año anterior).
    const masterSeed = this.getMasterSeed(tournament);
    const effectiveSeason = tournament.season || masterSeed.season;
    const effectiveTournament: TournamentItem = effectiveSeason
      ? { ...tournament, season: effectiveSeason }
      : tournament;

    const seasonKey = effectiveSeason ? `_${effectiveSeason.replace(/\s+/g, '_')}` : '';
    const pinKey =
      tournament.pinnedSeriesId !== undefined && tournament.pinnedSeriesId !== null
        ? `_p${tournament.pinnedSeriesId}`
        : '';
    const leagueKey =
      tournament.leagueId !== undefined && tournament.leagueId !== null
        ? `_l${tournament.leagueId}`
        : '';
    const key = `${tournament.id}${seasonKey}${pinKey}${leagueKey}`;
    const now = Date.now();

    // 1. Comprobar caché L1 (RAM)
    if (!forceRefresh) {
      const cached = MEMORY_CACHE.get(key);
      if (cached && now - cached.timestamp < CACHE_TTL_MS) {
        return cached.data;
      }
    }

    // 2. Comprobar caché L2 (AsyncStorage)
    let baseDetail: TournamentFullDetail = masterSeed;
    if (effectiveSeason) {
      baseDetail.season = effectiveSeason;
    }
    try {
      const stored = await AsyncStorage.getItem(STORAGE_PREFIX + key);
      if (stored) {
        const rawParsed = JSON.parse(stored) as
          | TournamentFullDetail
          | { ts?: number; data?: TournamentFullDetail };
        // Formato nuevo: { ts, data } con caducidad. Formato antiguo: detalle plano
        // (se acepta como válido y se reescribirá con ts en el próximo guardado).
        const isWrapped =
          typeof rawParsed === 'object' && rawParsed !== null && 'data' in rawParsed;
        const storedTs = isWrapped ? (rawParsed as { ts?: number }).ts : undefined;
        const isExpired = typeof storedTs === 'number' && now - storedTs > STORAGE_DETAIL_TTL_MS;

        if (isExpired) {
          AsyncStorage.removeItem(STORAGE_PREFIX + key).catch(() => {});
        } else {
          const parsed = (isWrapped
            ? (rawParsed as { data?: TournamentFullDetail }).data
            : rawParsed) as TournamentFullDetail | undefined;
          if (parsed) {
            baseDetail = {
              ...baseDetail,
              ...parsed,
              // La caché real conserva su origen ('live'); sin marca (entradas
              // antiguas o semilla) se mantiene el valor de la semilla.
              dataSource: parsed.dataSource ?? baseDetail.dataSource,
              bracket: parsed.bracket || baseDetail.bracket,
              standings: (parsed.standings && parsed.standings.length > 0) ? parsed.standings : baseDetail.standings,
              stages: (parsed.stages && parsed.stages.length > 0) ? parsed.stages : baseDetail.stages,
              participants: (parsed.participants && parsed.participants.length > 0) ? parsed.participants : baseDetail.participants,
            };
          }
        }
      }
    } catch (e) {
      console.warn('Error leyendo storage de torneo:', e);
    }

    // Guardar en memoria inmediatamente para que el render inicial sea instantáneo
    MEMORY_CACHE.set(key, { data: baseDetail, timestamp: now });

    // 3. Si es Esports y hay token de PandaScore, sincronizar datos oficiales en vivo
    let hasLoadedLiveMatches = false;
    if (tournament.game !== 'FÚTBOL' && tokens.pandaToken) {
      try {
        const pandaData = await this.fetchPandaTournamentData(effectiveTournament, tokens.pandaToken);
        if (pandaData && pandaData.matches && pandaData.matches.length > 0) {
          baseDetail.matches = pandaData.matches;

          // Los datos oficiales SIEMPRE sustituyen a la semilla (aunque vengan vacíos,
          // es mejor no mostrar una clasificación/cuadro inventados).
          baseDetail.standings = pandaData.standings || [];
          baseDetail.bracket = pandaData.bracket;
          baseDetail.stages = pandaData.stages;
          baseDetail.participants =
            pandaData.participants && pandaData.participants.length > 0
              ? pandaData.participants
              : extractParticipantsFromMatches(pandaData.matches);

          // Metadatos dinámicos siempre actualizados a la temporada en vigor
          if (pandaData.resolvedSeries?.fullName) {
            baseDetail.season = pandaData.resolvedSeries.fullName;
          } else if (pandaData.resolvedSeries?.year) {
            baseDetail.season = String(pandaData.resolvedSeries.year);
          }
          if (!baseDetail.logo && pandaData.resolvedSeries?.leagueLogo) {
            baseDetail.logo = pandaData.resolvedSeries.leagueLogo;
          }
          if (pandaData.resolvedSeries?.beginAt && pandaData.resolvedSeries?.endAt) {
            const b = new Date(pandaData.resolvedSeries.beginAt);
            const e = new Date(pandaData.resolvedSeries.endAt);
            baseDetail.dates = `${b.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} - ${e.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}`;
          }
          baseDetail.dataSource = 'live';
          hasLoadedLiveMatches = true;
        }
      } catch (err) {
        console.warn('Error sincronizando PandaScore tournament:', err);
      }
    }

    // Fallback a partidos locales o de scoreService si no se cargaron por PandaScore
    if (!hasLoadedLiveMatches) {
      try {
        const matches = await ScoreService.fetchMatchesForTournament(effectiveTournament, tokens);
        if (matches && matches.length > 0) {
          baseDetail.matches = matches;
          baseDetail.dataSource = 'live';
          if (!baseDetail.bracket) {
            baseDetail.bracket = buildBracketFromMatches(matches);
          }
          if ((!baseDetail.standings || baseDetail.standings.length === 0) && tournament.game !== 'FÚTBOL') {
            const dynamicStandings = buildStandingsFromMatches(matches);
            if (dynamicStandings.length > 0) baseDetail.standings = dynamicStandings;
          }
          if (tournament.game !== 'FÚTBOL') {
            const fallbackStages = buildStagesFromMatches(matches);
            if (stagesAreInformative(fallbackStages)) baseDetail.stages = fallbackStages;
          }
          if (!baseDetail.participants || baseDetail.participants.length === 0) {
            baseDetail.participants = extractParticipantsFromMatches(matches);
          } else if (tournament.game === 'FÚTBOL') {
            // La plantilla de la semilla puede ser parcial: si los partidos
            // reales cubren más clubes, se usan como fuente de participantes.
            const derived = extractParticipantsFromMatches(matches);
            if (derived.length > baseDetail.participants.length) {
              baseDetail.participants = derived;
            }
          }
        }
      } catch (err) {
        console.warn('Error fetching tournament matches fallback:', err);
      }
    }

    // 4. Si es de Fútbol y tenemos externalId o token, sincronizar clasificación y temporada real en vivo
    if (tournament.game === 'FÚTBOL' && tournament.externalId && tokens.footballToken) {
      try {
        const liveFoot = await this.fetchLiveFootballStandings(
          String(tournament.externalId),
          tokens.footballToken
        );
        if (liveFoot && liveFoot.standings && liveFoot.standings.length > 0) {
          baseDetail.standings = liveFoot.standings;
          if (liveFoot.season) baseDetail.season = liveFoot.season;
          if (liveFoot.dates) baseDetail.dates = liveFoot.dates;
          baseDetail.dataSource = 'live';
        }
      } catch (err) {
        console.warn('Error actualizando clasificación de fútbol en vivo:', err);
      }
    }

    // 4.4. Respaldo ESPN: clasificación oficial y partidos actuales de fútbol sin
    // necesidad de token ni proxy (funciona para Champions, Europa League, ligas, etc.).
    if (tournament.game === 'FÚTBOL') {
      const isSeedData = baseDetail.dataSource !== 'live';
      const needsMatches = isSeedData || !baseDetail.matches || baseDetail.matches.length === 0;
      const needsStandings =
        isSeedData || !baseDetail.standings || baseDetail.standings.length === 0;
      if (needsMatches || needsStandings) {
        try {
          const espnData = await EspnFootballService.getLeagueData(
            effectiveTournament,
            forceRefresh
          );
          if (espnData) {
            if (needsStandings && espnData.standings.length > 0) {
              baseDetail.standings = espnData.standings;
            }
            if (needsMatches && espnData.matches.length > 0) {
              baseDetail.matches = espnData.matches;
            }
            if (espnData.season) baseDetail.season = espnData.season;
            if (espnData.standings.length > 0 || espnData.matches.length > 0) {
              baseDetail.dataSource = 'live';
            }
          }
        } catch (err) {
          console.warn('Error consultando la competición en ESPN:', err);
        }
      }
    }

    // 4.5. Formato real del torneo y zonas de color de la clasificación.
    // Ya no se proyectan cuadros inventados: el cuadro solo se pinta si existen
    // partidos eliminatorios reales, para no mostrar un bracket a torneos que se
    // juegan en liga, suizo o liguillas de clasificación.
    // Los torneos con semilla maestra propia conservan el formato declarado en
    // el catálogo (Champions League, ligas...) salvo que haya fases reales.
    // La clasificación oficial manda sobre la plantilla de participantes.
    baseDetail.participants = completeParticipantsWithStandings(baseDetail);
    if ((baseDetail.stages?.length || 0) > 0 || !MASTER_SEEDS[tournament.id]) {
      baseDetail.format = inferTournamentFormat(baseDetail);
    }
    applyEsportsStandingZones(baseDetail);

    // 5. Persistir en caché L1 y (solo si tiene datos reales en vivo) en L2
    MEMORY_CACHE.set(key, { data: baseDetail, timestamp: now });
    if (baseDetail.dataSource === 'live') {
      try {
        AsyncStorage.setItem(
          STORAGE_PREFIX + key,
          JSON.stringify({ ts: Date.now(), data: baseDetail })
        ).catch(() => {});
      } catch {}
    }

    return baseDetail;
  },

  /**
   * Resuelve dinámicamente la edición activa (serie) para cualquier torneo de Esports.
   * Prioridades:
   * 0. Año / Split explícito solicitado (ej. "Summer 2026", "2026")
   * 1. En curso (RUNNING: begin_at <= now <= end_at)
   * 2. Próxima más cercana (UPCOMING: begin_at > now)
   * 3. Más reciente finalizada (RECENT FINISHED - garantizada la más moderna, nunca años antiguos)
   */
  async resolveActiveEsportsSeries(
    tournament: TournamentItem,
    token: string
  ): Promise<{
    seriesId: number | string;
    year?: number | string;
    fullName?: string;
    beginAt?: string;
    endAt?: string;
    leagueName?: string;
    leagueLogo?: string;
    /** Series hermanas (play-in / fase principal / playoffs) de la misma edición. */
    siblingSeriesIds?: (number | string)[];
  } | null> {
    const cleanToken = token.trim();
    if (!cleanToken) return null;

    const cacheKey = `${tournament.game}_${tournament.id}_${
      tournament.pinnedSeriesId !== undefined && tournament.pinnedSeriesId !== null
        ? `p${tournament.pinnedSeriesId}`
        : 'nopin'
    }_${tournament.season || 'default'}_${
      tournament.leagueId !== undefined && tournament.leagueId !== null ? `l${tournament.leagueId}` : 'noleague'
    }`;
    const now = Date.now();
    const cached = SERIES_RESOLUTION_CACHE.get(cacheKey);
    if (cached && now - cached.timestamp < SERIES_TTL_MS) {
      return cached;
    }

    const isWeb = Platform.OS === 'web';
    const safeFetchPanda = async (path: string) => {
      let data: any = null;
      if (isWeb) {
        try {
          const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
          const res = await fetchPandaResilient(proxyUrl);
          if (res?.ok) data = await res.json();
        } catch {}
      }
      if (!data) {
        try {
          const url = `https://api.pandascore.co${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(cleanToken)}`;
          const res = await fetchPandaResilient(url);
          if (res?.ok) data = await res.json();
        } catch {}
      }
      return Array.isArray(data) ? data : null;
    };

    const safeFetchPandaOne = async (path: string): Promise<any | null> => {
      let data: any = null;
      if (isWeb) {
        try {
          const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
          const res = await fetchPandaResilient(proxyUrl);
          if (res?.ok) data = await res.json();
        } catch {}
      }
      if (!data) {
        try {
          const url = `https://api.pandascore.co${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(cleanToken)}`;
          const res = await fetchPandaResilient(url);
          if (res?.ok) data = await res.json();
        } catch {}
      }
      return data && !Array.isArray(data) ? data : null;
    };

    try {
      let seriesCandidates: any[] = [];

      // 0. Año/split objetivo (de la temporada o del nombre del torneo). Se usa
      //    tanto para buscar la liga como para priorizar la edición correcta,
      //    evitando caer en la edición del año anterior.
      const seasonStr = `${tournament.season || ''} ${tournament.name || ''}`;
      const yearMatch = seasonStr.match(/\b(202\d)\b/);
      const splitMatch = seasonStr.match(/\b(Summer|Spring|Winter|Autumn|Fall)\b/i);
      const targetYear = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const vgSlug =
        tournament.game === 'VALORANT' ? 'valorant' :
        tournament.game === 'LOL' ? 'lol' :
        tournament.game === 'CS2' ? 'csgo' :
        tournament.game === 'DOTA2' ? 'dota2' :
        tournament.game === 'R6' ? 'r6siege' : null;

      // Edición fijada: la del partido clicado o, si no, la última aprendida para
      // este torneo. La recordada solo se usa si su año coincide con el año
      // objetivo: una edición recordada sin año o de otro año no debe pisar la
      // edición solicitada (p. ej. abrir "Demacia Cup 2026" y cargar la de 2025).
      const rememberedSeries = LAST_KNOWN_SERIES.get(tournament.id);
      const effectivePinId =
        tournament.pinnedSeriesId ??
        (rememberedSeries &&
        rememberedSeries.year !== undefined &&
        (targetYear === undefined || rememberedSeries.year === targetYear)
          ? rememberedSeries.seriesId
          : undefined);

      // 0a. Resolver la liga PandaScore si el torneo no la trae del catálogo
      //    (caso de los torneos dinámicos abiertos desde la lista de partidos).
      let effectiveLeagueId: number | string | undefined = tournament.leagueId;
      let resolvedLeague: { leagueId: number | string; name?: string; slug?: string; logo?: string } | undefined;
      // Ligas alternativas plausibles (p. ej. "Demacia Cup" y "Demacia Cup
      // Global Invitational"): sus series también entran como candidatas para
      // encontrar la edición del año objetivo aunque la liga principal solo
      // tenga ediciones antiguas.
      let extraLeagueIds: (number | string)[] = [];
      const rawName = (tournament.name || '').replace(/\s*•.*$/, '').trim();

      if (!effectiveLeagueId && tournament.game !== 'FÚTBOL') {
        const leagueCacheKey = `${tournament.game}_${rawName.toLowerCase()}`;
        const cachedLeague = LEAGUE_RESOLUTION_CACHE.get(leagueCacheKey);
        if (cachedLeague && now - cachedLeague.timestamp < LEAGUE_TTL_MS) {
          effectiveLeagueId = cachedLeague.leagueId;
          resolvedLeague = cachedLeague;
        } else {
          const vg = PANDA_VIDEOGAME_SLUGS[tournament.game];
          // PandaScore devuelve el slug del videojuego a veces largo ("league-of-legends")
          // y a veces corto ("lol"): se aceptan ambas variantes.
          const vgMatches = (slug: string) => {
            const s = (slug || '').toLowerCase();
            if (!vg || !s) return false;
            if (s === vg) return true;
            const aliases: Record<string, string[]> = {
              'league-of-legends': ['lol'],
              'cs-go': ['csgo'],
              'dota-2': ['dota2'],
              'r6-siege': ['r6siege'],
            };
            return (aliases[vg] || []).includes(s);
          };
          const attempts: string[] = [];
          if (rawName) {
            // Primero con el año: cubre ligas que separan ediciones por nombre
            if (targetYear) attempts.push(`${rawName} ${targetYear}`);
            attempts.push(rawName);
            const words = rawName.split(/\s+/);
            if (words.length >= 3) attempts.push(words.slice(0, 2).join(' '));
            if (words.length >= 2) attempts.push(words.slice(0, -1).join(' '));

            // Acrónimo (p. ej. "LoL Championship Series" -> "LCS")
            const acronym = words
              .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
              .filter((w) => w.length > 0)
              .map((w) => (w === w.toUpperCase() && w.length <= 4 ? w : w[0]))
              .join('');
            if (acronym.length >= 2 && acronym.length <= 6) attempts.push(acronym);
          }
          const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const target = norm(rawName);

          const plausibleById = new Map<string, any>();
          for (const q of attempts) {
            const list = await safeFetchPanda(`/leagues?search[name]=${encodeURIComponent(q)}&per_page=25`);
            if (!list || list.length === 0) continue;
            const sameGame = vg
              ? list.filter((l: any) => vgMatches(l.videogame?.slug))
              : [];
            const pool = sameGame.length > 0 ? sameGame : list;
            for (const l of pool) {
              if (!l || !l.id) continue;
              const n = norm(l.name);
              const plausible =
                n === target ||
                (n.length >= 4 && target.length >= 4 && (target.includes(n) || n.includes(target)));
              if (plausible) plausibleById.set(String(l.id), l);
            }
            // Coincidencia exacta: no hace falta seguir probando variantes.
            if (pool.some((l: any) => norm(l.name) === target)) break;
          }

          const plausible = [...plausibleById.values()];
          const primary =
            plausible.find((l: any) => norm(l.name) === target) ||
            plausible.sort((a: any, b: any) => norm(b.name).length - norm(a.name).length)[0];
          if (primary && primary.id) {
            effectiveLeagueId = primary.id;
            resolvedLeague = { leagueId: primary.id, name: primary.name, slug: primary.slug, logo: primary.image_url };
            LEAGUE_RESOLUTION_CACHE.set(leagueCacheKey, { ...resolvedLeague, timestamp: now });
            extraLeagueIds = plausible
              .filter((l: any) => String(l.id) !== String(primary.id))
              .slice(0, 2)
              .map((l: any) => l.id);
          }
        }
      }

      // 0b. Serie configurada explícitamente en el catálogo o fijada por el
      //     partido desde el que se abrió el torneo (effectivePinId). En los
      //     ítems de la búsqueda online, `externalId` guarda el id de la LIGA
      //     (no de una serie): usarlo como serie cargaba datos de otra
      //     competición o de la edición del año anterior.
      const externalIdIsLeague =
        tournament.leagueId !== undefined &&
        tournament.externalId !== undefined &&
        String(tournament.externalId) === String(tournament.leagueId);
      const catalogueSeriesId = externalIdIsLeague ? undefined : tournament.externalId;
      const explicitSeriesId = effectivePinId ?? catalogueSeriesId;
      if (explicitSeriesId !== undefined && explicitSeriesId !== null) {
        const directSeries = await safeFetchPandaOne(`/series/${explicitSeriesId}`);
        if (directSeries && directSeries.id) {
          seriesCandidates.push(directSeries);
        }
      }

      // 1. Si hay liga (del catálogo o resuelta por nombre), obtener sus series recientes
      if (effectiveLeagueId) {
        // A) Consultar /series filtrando por league_id con sort descendente
        const listA = await safeFetchPanda(`/series?filter[league_id]=${effectiveLeagueId}&sort=-begin_at&per_page=50`);
        if (listA && listA.length > 0) {
          seriesCandidates.push(...listA);
        }
        // B) Consultar además sub-recurso /leagues/{id}/series con per_page=100
        const listB = await safeFetchPanda(`/leagues/${effectiveLeagueId}/series?per_page=100`);
        if (listB && listB.length > 0) {
          seriesCandidates.push(...listB);
        }
      }

      // 1a. Ligas alternativas plausibles: sus series también son candidatas.
      for (const leagueId of extraLeagueIds) {
        const list = await safeFetchPanda(`/leagues/${leagueId}/series?per_page=100`);
        if (list && list.length > 0) {
          seriesCandidates.push(...list);
        }
      }

      // 1b. Refuerzo: búsqueda directa de la edición del año objetivo por slug.
      //     Cubre ligas cuyos listados no incluyen la edición en curso.
      if (targetYear && tournament.slug && vgSlug) {
        const baseSlug = tournament.slug.replace(/^(valorant|lol|cs2|cs-go|r6|dota2)-/, '');
        const yearList = await safeFetchPanda(
          `/${vgSlug}/series?search[slug]=${encodeURIComponent(`${baseSlug}-${targetYear}`)}&per_page=20`
        );
        if (yearList && yearList.length > 0) {
          seriesCandidates.push(...yearList);
        }
      }

      // 1c. Búsqueda transversal por nombre de serie: hay ediciones que en
      //     PandaScore viven en una liga con nombre distinto al del catálogo
      //     (p. ej. "Demacia Cup Global Invitational 2026"), así que además de
      //     la liga se busca la serie por su nombre y se filtra por año abajo.
      if (vgSlug && rawName) {
        const nameKeyword = rawName.replace(/\b20\d{2}\b/g, '').trim();
        if (nameKeyword.length >= 4) {
          const nameList = await safeFetchPanda(
            `/${vgSlug}/series?search[name]=${encodeURIComponent(nameKeyword)}&per_page=50&sort=-begin_at`
          );
          if (nameList && nameList.length > 0) {
            seriesCandidates.push(...nameList);
          }
        }
      }

      // 2. Si no hay candidatos o el torneo no tiene leagueId, buscar por slug o nombre
      if (seriesCandidates.length === 0) {
        if (vgSlug) {
          const searchKeyword = tournament.slug
            ? tournament.slug.replace(/^(valorant|lol|cs2|cs-go|r6|dota2)-/, '').replace(/-(2024|2025|2026|2027)$/, '')
            : tournament.shortName || tournament.name;

          const list = await safeFetchPanda(`/${vgSlug}/series?search[slug]=${encodeURIComponent(searchKeyword)}&sort=-begin_at&per_page=50`);
          if (list && list.length > 0) {
            seriesCandidates.push(...list);
          }
        }
      }

      // Deduplicar series por ID único
      const seenIds = new Set<number | string>();
      seriesCandidates = seriesCandidates.filter((s: any) => {
        if (!s || !s.id || seenIds.has(s.id)) return false;
        seenIds.add(s.id);
        return true;
      });

      // 3. Filtrar series relevantes si es una subcompetición específica (ej. Champions, Masters, EMEA, Major)
      const tSlug = (tournament.slug || '').toLowerCase();
      const tName = (tournament.name || '').toLowerCase();
      const tId = (tournament.id || '').toLowerCase();
      const tRef = `${tId} ${tSlug} ${tName}`;

      const wantsQualifier = /qualifier|clasificator|\blcq\b|promotion|relegation|ascenso|descenso|ascension/.test(tRef);
      const isGameChangers = /game changers|gamechangers|\bgc\b/.test(tRef);

      let filtered = seriesCandidates.filter((s: any) => {
        const sText = `${s.full_name || ''} ${s.name || ''} ${s.slug || ''}`.toLowerCase();

        // Descartar clasificatorios, promociones y descensos (open/closed/LCQ/
        // promotion...) salvo que el torneo sea uno de ellos. Sin esto, la LFL
        // 2026 podía resolver a "LFL 2027 Promotion" (se juega a finales de 2026).
        if (
          !wantsQualifier &&
          /qualifier|closed qual|open qual|\blcq\b|last chance|\bpromotion\b|relegation|ascenso|descenso/.test(sText)
        ) {
          return false;
        }

        // Descartar los circuitos Game Changers salvo que el torneo sea Game Changers
        if (!isGameChangers && /game changers/.test(sText)) {
          return false;
        }

        if (tId.includes('champions') || tSlug.includes('champions')) {
          return sText.includes('champions');
        }
        if (tId.includes('world') || tSlug.includes('world') || /world championship/.test(tName)) {
          return sText.includes('world');
        }
        if (tId.includes('masters') || tSlug.includes('masters')) {
          return sText.includes('masters');
        }
        if (tId.includes('emea') || tSlug.includes('emea')) {
          return sText.includes('emea');
        }
        if (tId.includes('americas') || tSlug.includes('americas')) {
          return sText.includes('americas');
        }
        if (tId.includes('pacific') || tSlug.includes('pacific')) {
          return sText.includes('pacific');
        }
        if (tId.includes('china') || tSlug.includes('china')) {
          return sText.includes('china');
        }
        if (tId.includes('major') || tSlug.includes('major')) {
          return sText.includes('major') || sText.includes('cologne') || sText.includes('katowice');
        }

        // IEM y otras ligas genéricas: cualquier evento que no sea clasificatorio
        return true;
      });

      if (filtered.length === 0) {
        filtered = seriesCandidates;
      }

      // Descartar series obsoletas o archivadas (anteriores a 2024) si existen series contemporáneas
      const modernSeries = filtered.filter((s: any) => {
        const y = s.year || (s.begin_at ? new Date(s.begin_at).getFullYear() : 0);
        return y >= 2024;
      });
      if (modernSeries.length > 0) {
        filtered = modernSeries;
      }

      // La serie fijada desde el partido nunca se descarta por filtros de nombre
      if (effectivePinId !== undefined && effectivePinId !== null) {
        const pinId = String(effectivePinId);
        if (!filtered.some((s: any) => String(s.id) === pinId)) {
          const rawPin = seriesCandidates.find((s: any) => String(s.id) === pinId);
          if (rawPin) filtered = [rawPin, ...filtered];
        }
      }

      if (filtered.length === 0) {
        if (catalogueSeriesId) {
          return { seriesId: catalogueSeriesId };
        }
        return null;
      }

      // Ordenar rigurosamente los candidatos en JavaScript de más reciente a más antiguo (2026 primero, años antiguos al final)
      const getSeriesTime = (s: any) => {
        if (s.begin_at) return new Date(s.begin_at).getTime();
        if (s.year) return new Date(`${s.year}-06-01`).getTime();
        return 0;
      };
      filtered.sort((a: any, b: any) => {
        const diff = getSeriesTime(b) - getSeriesTime(a);
        if (diff !== 0) return diff;
        // Sin fechas fiables, las series con id mayor son las más recientes
        return Number(b.id || 0) - Number(a.id || 0);
      });

      const nowDate = new Date();

      const isRunningSeries = (s: any) => {
        if (!s || !s.begin_at) return false;
        const b = new Date(s.begin_at);
        const e = s.end_at ? new Date(s.end_at) : new Date(b.getTime() + 30 * 24 * 60 * 60 * 1000);
        return b <= nowDate && e >= nowDate;
      };

      const buildRes = (s: any) => ({
        seriesId: s.id,
        year: s.year,
        fullName: s.full_name,
        beginAt: s.begin_at,
        endAt: s.end_at,
        leagueName: resolvedLeague?.name,
        leagueLogo: resolvedLeague?.logo,
        timestamp: now,
      });

      /**
       * Clave normalizada de una serie sin año (para casar "EMEA Masters 2026
       * Play-In" con "EMEA Masters").
       */
      const seriesKey = (value: string) =>
        (value || '')
          .toLowerCase()
          .replace(/\b20\d{2}\b/g, ' ')
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();

      /**
       * Series hermanas de la edición elegida que representan FASES del mismo
       * evento (play-in, fase principal, playoffs...). Algunos torneos se
       * publican en PandaScore como varias series separadas; sin unirlas, el
       * detalle solo mostraba una parte del torneo.
       */
      const findSiblingSeriesIds = (chosen: any): (number | string)[] => {
        const chosenText = `${chosen.full_name || ''} ${chosen.name || ''} ${chosen.slug || ''}`.toLowerCase();
        // Nunca mezclar splits de una liga (Spring/Summer/...) entre sí.
        if (/spring|summer|winter|autumn|split/.test(chosenText)) return [];

        const referenceKeys = [rawName, tournament.slug, tournament.shortName]
          .map((v) => seriesKey(v || ''))
          .filter((v) => v.length >= 4);
        if (referenceKeys.length === 0) return [];

        const phaseRe = /play-?in|playoff|main event|group stage|swiss|finals?|last chance|gauntlet/i;
        return filtered
          .filter((s: any) => String(s.id) !== String(chosen.id))
          .filter((s: any) => {
            const text = `${s.full_name || ''} ${s.name || ''} ${s.slug || ''}`;
            if (!phaseRe.test(text)) return false;
            const base = seriesKey(text);
            if (!referenceKeys.some((key) => base.includes(key))) return false;
            if (targetYear !== undefined) {
              const year = s.year || (s.begin_at ? new Date(s.begin_at).getFullYear() : undefined);
              const namedYear = new RegExp(`(^|[^0-9])${targetYear}([^0-9]|$)`).test(text);
              if (year !== targetYear && !namedYear) return false;
            }
            return true;
          })
          .slice(0, 2)
          .map((s: any) => s.id);
      };

      const buildSeriesResult = (s: any) => {
        const res = buildRes(s);
        (res as any).siblingSeriesIds = findSiblingSeriesIds(s);
        return res;
      };

      // Prioridad absoluta: la serie fijada desde el partido es la edición exacta
      // que el usuario está viendo, así que gana a cualquier heurística de año.
      const matchPinnedSeries =
        effectivePinId !== undefined && effectivePinId !== null
          ? filtered.find((s: any) => String(s.id) === String(effectivePinId))
          : undefined;
      if (matchPinnedSeries) {
        const res = buildSeriesResult(matchPinnedSeries);
        SERIES_RESOLUTION_CACHE.set(cacheKey, res);
        return res;
      }

      // Serie configurada explícitamente en el catálogo (si sigue siendo válida)
      const pinnedSeries = catalogueSeriesId
        ? filtered.find((s: any) => String(s.id) === String(catalogueSeriesId))
        : undefined;

      // Prioridad 0: edición del año objetivo (ej. "Summer 2026", "2026",
      // "Demacia Cup 2026"). El año puede venir en el campo year, en las fechas
      // o directamente en el nombre/slug de la serie.
      if (targetYear !== undefined) {
        const yearTag = new RegExp(`(^|[^0-9])${targetYear}([^0-9]|$)`);
        const seriesText = (s: any) => `${s.full_name || ''} ${s.name || ''} ${s.slug || ''}`;
        const yearMatches = filtered.filter((s: any) => {
          if (s.year === targetYear) return true;
          if (s.begin_at && new Date(s.begin_at).getFullYear() === targetYear) return true;
          return yearTag.test(seriesText(s));
        });

        if (yearMatches.length > 0) {
          // Prioridad dentro del año: las series que DECLARAN el año en su
          // nombre ("LFL 2026") por delante de las que solo lo tocan por fecha
          // (una promoción de finales de 2026 no es la temporada 2026).
          const namedYearMatches = yearMatches.filter((s: any) => yearTag.test(seriesText(s)));
          const pool = namedYearMatches.length > 0 ? namedYearMatches : yearMatches;

          if (splitMatch) {
            const splitWord = splitMatch[1].toLowerCase();
            const splitMatchFound = pool.find((s: any) => seriesText(s).toLowerCase().includes(splitWord));
            if (splitMatchFound) {
              const res = buildSeriesResult(splitMatchFound);
              SERIES_RESOLUTION_CACHE.set(cacheKey, res);
              return res;
            }
          }
          const runningYear = pool.find((s: any) => isRunningSeries(s));
          const upcomingYear = pool
            .filter((s: any) => s.begin_at && new Date(s.begin_at) > nowDate)
            .sort((a: any, b: any) => new Date(a.begin_at).getTime() - new Date(b.begin_at).getTime())[0];
          const bestYear = runningYear || upcomingYear || pool[0];
          const res = buildSeriesResult(bestYear);
          SERIES_RESOLUTION_CACHE.set(cacheKey, res);
          return res;
        }

        // Prioridad 0b: ninguna serie declara el año objetivo (ni year, ni fechas,
        // ni nombre). Los ids de PandaScore son crecientes, así que se elige la
        // serie más moderna para no caer en una edición antigua.
        const newestById = filtered
          .slice()
          .sort((a: any, b: any) => Number(b.id || 0) - Number(a.id || 0))[0];
        if (newestById) {
          const res = buildSeriesResult(newestById);
          SERIES_RESOLUTION_CACHE.set(cacheKey, res);
          return res;
        }
      }

      // Prioridad 1: En curso (RUNNING: begin_at <= now <= end_at)
      if (pinnedSeries && isRunningSeries(pinnedSeries)) {
        const res = buildSeriesResult(pinnedSeries);
        SERIES_RESOLUTION_CACHE.set(cacheKey, res);
        return res;
      }
      const running = filtered.find((s: any) => isRunningSeries(s));
      if (running) {
        const res = buildSeriesResult(running);
        SERIES_RESOLUTION_CACHE.set(cacheKey, res);
        return res;
      }

      // Prioridad 2: Próxima más cercana (UPCOMING)
      const upcomingList = filtered
        .filter((s: any) => s.begin_at && new Date(s.begin_at) > nowDate)
        .sort((a: any, b: any) => new Date(a.begin_at).getTime() - new Date(b.begin_at).getTime());
      const upcoming = (pinnedSeries && new Date(pinnedSeries.begin_at) > nowDate ? pinnedSeries : undefined) || upcomingList[0];
      if (upcoming) {
        const res = buildSeriesResult(upcoming);
        SERIES_RESOLUTION_CACHE.set(cacheKey, res);
        return res;
      }

      // Prioridad 3: Serie configurada si es de la temporada en curso, o la más reciente finalizada
      const currentYear = nowDate.getFullYear();
      const pinnedIsCurrent =
        pinnedSeries &&
        (pinnedSeries.year === currentYear ||
          (pinnedSeries.begin_at && new Date(pinnedSeries.begin_at).getFullYear() >= currentYear - 1));
      const recent = pinnedIsCurrent ? pinnedSeries : filtered[0];
      const res = buildSeriesResult(recent);
      SERIES_RESOLUTION_CACHE.set(cacheKey, res);
      return res;
    } catch (e) {
      console.warn('Error resolviendo serie activa de PandaScore:', e);
      const externalIdIsLeague =
        tournament.leagueId !== undefined &&
        tournament.externalId !== undefined &&
        String(tournament.externalId) === String(tournament.leagueId);
      if (tournament.externalId && !externalIdIsLeague) {
        return { seriesId: tournament.externalId };
      }
      return null;
    }
  },

  /**
   * Consulta los datos oficiales de la serie activa de PandaScore:
   * partidos completos de todas las fases, clasificaciones oficiales por fase
   * (/tournaments/{id}/standings) y cuadro de eliminatorias.
   */
  async fetchPandaTournamentData(
    tournament: TournamentItem,
    token: string
  ): Promise<{ matches?: Match[]; bracket?: TournamentBracket; standings?: StandingGroup[]; stages?: TournamentStage[]; participants?: TournamentParticipant[]; resolvedSeries?: any } | null> {
    const isWeb = Platform.OS === 'web';
    const cleanToken = token.trim();
    if (!cleanToken) return null;

    const fetchPandaArray = async (path: string): Promise<any[] | null> => {
      if (isWeb) {
        try {
          const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
          const res = await fetchPandaResilient(proxyUrl);
          if (res?.ok) {
            const json = await res.json();
            if (Array.isArray(json)) return json;
          }
        } catch {}
      }
      try {
        const url = `https://api.pandascore.co${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(cleanToken)}`;
        const res = await fetchPandaResilient(url);
        if (res?.ok) {
          const json = await res.json();
          if (Array.isArray(json)) return json;
        }
      } catch (err) {
        console.warn('PandaScore tournament fetch error:', path, err);
      }
      return null;
    };

    try {
      // 1. Resolver dinámicamente la edición activa
      const resolved = await this.resolveActiveEsportsSeries(tournament, cleanToken);
      // En ítems de búsqueda online `externalId` es el id de la LIGA, no de una
      // serie: no debe usarse como id de serie (cargaría otra competición).
      const externalIdIsLeague =
        tournament.leagueId !== undefined &&
        tournament.externalId !== undefined &&
        String(tournament.externalId) === String(tournament.leagueId);
      const seriesId = resolved?.seriesId || (externalIdIsLeague ? undefined : tournament.externalId);
      if (!seriesId) return null;

      // Recordar la edición abierta desde un partido para futuras aperturas
      // desde el catálogo (misma edición, sin heurísticas).
      if (tournament.pinnedSeriesId && resolved?.seriesId) {
        const yearFromName = resolved.fullName?.match(/\b(20\d\d)\b/);
        const year =
          typeof resolved.year === 'number'
            ? resolved.year
            : yearFromName
            ? parseInt(yearFromName[1], 10)
            : resolved.beginAt
            ? new Date(resolved.beginAt).getFullYear()
            : undefined;
        LAST_KNOWN_SERIES.set(tournament.id, { seriesId: resolved.seriesId, year });
      }

      // 2. Fases internas del torneo (Group A, Play-In, Playoffs...) de todas
      //    las series de la edición: un evento puede repartirse en varias
      //    series separadas (play-in, fase principal, playoffs).
      const siblingSeriesIds = ((resolved as any)?.siblingSeriesIds || []).filter(
        (id: any) => id !== undefined && id !== null && String(id) !== String(seriesId)
      );
      const seriesIds: (number | string)[] = [seriesId, ...siblingSeriesIds];

      const stageListRaw: any[] = [];
      const seenStageIds = new Set<string>();
      for (const sid of seriesIds) {
        const list =
          (await fetchPandaArray(`/series/${sid}/tournaments?per_page=50&sort=begin_at`)) || [];
        for (const stage of list) {
          if (!stage || stage.id === undefined || stage.id === null) continue;
          if (seenStageIds.has(String(stage.id))) continue;
          seenStageIds.add(String(stage.id));
          stageListRaw.push(stage);
        }
      }

      // 3. Cargar los partidos de todas las series de la edición con paginación
      const PER_PAGE = 100;
      const seriesSources: { seriesId: number | string; raw: any[] }[] = [];
      const seenMatchIds = new Set<string>();

      for (const sid of seriesIds) {
        const raw: any[] = [];
        // La serie principal puede tener cientos de partidos; las hermanas
        // (play-in, playoffs) son cortas.
        const maxPages = String(sid) === String(seriesId) ? 5 : 2;
        for (let page = 1; page <= maxPages; page++) {
          const pageData = await fetchPandaArray(
            `/series/${sid}/matches?per_page=${PER_PAGE}&page=${page}&sort=begin_at`
          );
          if (!pageData || pageData.length === 0) break;
          raw.push(...pageData);
          if (pageData.length < PER_PAGE) break;
        }
        const unique = raw.filter((item: any) => {
          if (!item || item.id === undefined || item.id === null) return false;
          const key = String(item.id);
          if (seenMatchIds.has(key)) return false;
          seenMatchIds.add(key);
          return true;
        });
        if (unique.length > 0) seriesSources.push({ seriesId: sid, raw: unique });
      }

      const allRawMatches = seriesSources.flatMap((s) => s.raw);
      if (allRawMatches.length === 0) return null;

      const matches: Match[] = [];
      for (const source of seriesSources) {
        for (const item of source.raw) {
          if (item.status === 'canceled' || item.status === 'postponed') continue;

        const oppA = item.opponents?.[0]?.opponent;
        const oppB = item.opponents?.[1]?.opponent;

        const nameA = oppA?.name || 'TBD';
        const nameB = oppB?.name || 'TBD';

        let status: Match['status'] = 'UPCOMING';
        if (item.status === 'running') status = 'LIVE';
        else if (item.status === 'finished') status = 'FINISHED';

        const resA = oppA?.id ? item.results?.find((r: any) => r.team_id === oppA.id)?.score : undefined;
        const resB = oppB?.id ? item.results?.find((r: any) => r.team_id === oppB.id)?.score : undefined;

        const scoreA = status === 'UPCOMING' ? '-' : resA ?? 0;
        const scoreB = status === 'UPCOMING' ? '-' : resB ?? 0;

        const stageName = item.tournament?.name || '';
        const matchName = item.name || '';
        const stage = stageName
          ? matchName
            ? `${stageName} • ${matchName}`
            : stageName
          : matchName || 'Partido Oficial';

        const scheduleDate = item.scheduled_at || item.begin_at;
        const timeInfo =
          status === 'FINISHED'
            ? `${scoreA} - ${scoreB}`
            : scheduleDate
            ? new Date(scheduleDate).toLocaleDateString('es-ES', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })
            : 'Por jugar';

        matches.push({
          id: `panda-${item.id}`,
          game: tournament.game,
          league: tournament.name,
          status,
          timeInfo,
          startTimeIso: scheduleDate || new Date().toISOString(),
          tier: tournament.tier,
          region: tournament.region,
          masterTournamentId: tournament.id,
          seriesId: source.seriesId,
          teamA: {
            id: oppA?.id,
            name: nameA,
            shortName: oppA?.acronym || nameA,
            score: scoreA,
            logo: oppA?.image_url || undefined,
            location: oppA?.location,
          },
          teamB: {
            id: oppB?.id,
            name: nameB,
            shortName: oppB?.acronym || nameB,
            score: scoreB,
            logo: oppB?.image_url || undefined,
            location: oppB?.location,
          },
          details: {
            tournamentStage: stage,
            stageName: stageName || undefined,
            stageId: item.tournament?.id,
            bestOf: item.number_of_games || 3,
          },
        });
        }
      }

      if (matches.length === 0) return null;

      // 4. Fases internas construidas a partir de los partidos reales (Play-In,
      //    Fase Suiza, Grupos, Playoffs...) con la tabla/cuadro de cada una.
      const stageList = buildStagesFromMatches(matches, stageListRaw);

      // 5. Clasificaciones oficiales por fase (solo fases con tabla real).
      //    Se asignan a su fase correspondiente; si la API no ofrece tabla, se
      //    conserva la calculada con los partidos de la propia fase.
      const tableStages = (Array.isArray(stageListRaw) ? stageListRaw : [])
        .filter(
          (s: any) =>
            s &&
            s.id &&
            s.name &&
            !/playoff|play-off|knockout|bracket|elimination|eliminatoria|grand final/i.test(s.name)
        )
        .slice(0, 8);

      const officialByStageId = new Map<string, StandingGroup>();
      if (tableStages.length > 0) {
        // Peticiones secuenciales con una pequeña pausa para respetar los límites de PandaScore
        const standingsRaw: (any[] | null)[] = [];
        for (const stage of tableStages) {
          standingsRaw.push(await fetchPandaArray(`/tournaments/${stage.id}/standings`));
          await sleep(120);
        }
        tableStages.forEach((stage: any, idx: number) => {
          const entries = standingsRaw[idx];
          if (!entries || entries.length === 0) return;

          // Las fases "Play-In" suelen ser cuadros eliminatorios: solo se muestran
          // como tabla si la API ofrece estadísticas reales (wins/total/game_wins).
          const isPlayIn = /play-?in/i.test(stage.name);
          const hasRealStats = entries.some(
            (e: any) =>
              typeof e.wins === 'number' || typeof e.total === 'number' || typeof e.game_wins === 'number'
          );
          if (isPlayIn && !hasRealStats) return;

          const stageMatches = matches.filter(
            (m) => m.details?.stageId === stage.id || (stage.name && m.details?.stageName === stage.name)
          );
          officialByStageId.set(
            String(stage.id),
            buildStandingGroupFromPanda(resolveStageGroupName(stage.name) || stage.name, entries, stageMatches)
          );
        });
      }

      // Volcar las tablas oficiales en su fase correspondiente
      for (const stage of stageList) {
        const rawIds = new Set(
          (stage.matches || [])
            .map((m) => m.details?.stageId)
            .filter((id): id is string | number => id !== undefined && id !== null)
            .map(String)
        );
        const officialGroups = Array.from(rawIds)
          .map((id) => officialByStageId.get(id))
          .filter((g): g is StandingGroup => Boolean(g));
        if (officialGroups.length > 0) {
          if (stage.format === 'SWISS') applySwissZones(officialGroups);
          stage.standings = officialGroups;
        }
      }

      // Lista global de clasificaciones (compatibilidad con la vista heredada)
      const stageTables = stageList.flatMap((s) => s.standings || []);
      const fallbackStandings = buildStandingsFromMatches(matches);
      const standings = stageTables.length > 0 ? stageTables : fallbackStandings;

      // 6. Cuadro de eliminatorias real (sin proyecciones inventadas) y participantes
      const bracket = buildBracketFromMatches(matches);
      // Colorear la última tabla de clasificación (temporada regular / grupos) con
      // las plazas del cuadro real de playoffs
      const lastTableStage = stageList
        .slice()
        .reverse()
        .find((s) => !s.bracket && (s.standings?.length || 0) > 0);
      if (bracket && lastTableStage?.standings) {
        applyBracketZonesToStandings(lastTableStage.standings, bracket);
      }
      const participants = await collectParticipantsWithStageTeams(
        stageList,
        matches,
        fetchPandaArray,
        stageListRaw
      );

      return { matches, bracket, standings, stages: stageList, participants, resolvedSeries: resolved };
    } catch (e) {
      console.warn('Error fetching PandaScore tournament live data:', e);
      return null;
    }
  },

  /**
   * Consulta la clasificación y temporada en tiempo real de Football-Data.org
   */
  async fetchLiveFootballStandings(
    competitionCode: string,
    token: string
  ): Promise<{ standings: StandingGroup[]; season?: string; dates?: string } | null> {
    const isWeb = Platform.OS === 'web';
    const targetPath = `/v4/competitions/${encodeURIComponent(competitionCode)}/standings`;
    const cleanToken = token.trim();

    let json: any = null;

    if (isWeb) {
      try {
        const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(targetPath)}`;
        const res = await fetch(proxyUrl);
        if (res.ok) json = await res.json();
      } catch (e) {
        console.warn('Proxy local falló para standings:', e);
      }
    }

    if (!json) {
      try {
        const res = await fetch(`https://api.football-data.org${targetPath}`, {
          headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
        });
        if (res.ok) json = await res.json();
      } catch (e) {
        console.warn('Llamada directa Football-Data falló para standings:', e);
      }
    }

    if (!json || !Array.isArray(json.standings)) {
      return null;
    }

    let season: string | undefined = undefined;
    let dates: string | undefined = undefined;
    if (json.season?.startDate && json.season?.endDate) {
      const yStart = new Date(json.season.startDate).getFullYear();
      const yEnd = new Date(json.season.endDate).getFullYear();
      season = yStart === yEnd ? String(yStart) : `${yStart}/${yEnd}`;

      const s = new Date(json.season.startDate).toLocaleDateString('es-ES', { month: 'short' });
      const e = new Date(json.season.endDate).toLocaleDateString('es-ES', { month: 'short' });
      dates = `${s} - ${e}`;
    }

    const groups: StandingGroup[] = [];
    // Las zonas de clasificación (Champions/Europa/descenso) son específicas de
    // cada competición: solo se colorean las de LaLiga, no las de cualquier liga
    // (Bundesliga, Serie A, Champions...) que tienen plazas distintas.
    const isLaLiga = competitionCode.toUpperCase() === 'PD';
    for (const st of json.standings) {
      if (st.type === 'TOTAL' && Array.isArray(st.table)) {
        const rows: StandingRow[] = st.table.map((item: any) => {
          let zone: StandingRow['zone'] = undefined;
          if (isLaLiga) {
            if (item.position <= 4) zone = 'champions';
            else if (item.position === 5) zone = 'europa';
            else if (item.position === 6) zone = 'conference';
            else if (item.position >= st.table.length - 2) zone = 'relegation';
          }

          return {
            position: item.position,
            teamId: item.team?.id,
            teamName: item.team?.name || 'Equipo',
            shortName: item.team?.tla || item.team?.shortName,
            teamLogo: item.team?.crest,
            playedGames: item.playedGames ?? 0,
            won: item.won ?? 0,
            draw: item.draw ?? 0,
            lost: item.lost ?? 0,
            points: item.points ?? 0,
            goalsFor: item.goalsFor ?? 0,
            goalsAgainst: item.goalsAgainst ?? 0,
            goalDifference: item.goalDifference ?? 0,
            form: item.form ? (item.form.split(',') as ('W' | 'D' | 'L')[]) : undefined,
            zone,
          };
        });

        const name = st.group
          ? st.group.replace(/_/g, ' ')
          : st.stage === 'REGULAR_SEASON'
          ? 'Clasificación General'
          : 'Tabla';

        groups.push({
          groupName: name,
          table: rows,
        });
      }
    }

    return { standings: groups, season, dates };
  },
};
