import { Platform } from 'react-native';
import {
  Match,
  SportCategory,
  MatchStatus,
  TournamentTier,
  MatchRegion,
  PlayerInfo,
  MatchStream,
  MatchMapGame,
  MatchGoal,
  FootballMatchDetail,
  TournamentItem,
  TeamCatalogItem,
  MatchSourceState,
  MatchSourceStatus,
  TeamFormEntry,
  HeadToHeadEntry,
  MatchPreviewData,
  TeamProfileData,
} from './types';
import { formatMatchSchedule } from './dateUtils';
import { R6StatsService } from './r6StatsService';
import { EspnFootballService } from './espnFootballService';
import { VlrScraperService } from './vlrScraperService';
import {
  mergePlayers,
  translateFootballPosition,
} from './teamProfileUtils';
import {
  getKnownTeamRoster,
  getDefaultStreams,
  generateMatchGames,
} from './teamDefaults';
import {
  mapFootballDataMatch,
  mapFootballGoals,
  mapFootballMatchDetail,
  toFootballFormEntry,
  toFootballH2HEntry,
} from './footballDataMapper';
import {
  MASTER_TOURNAMENTS,
  MASTER_TEAMS,
  GENERIC_TOURNAMENT_TOKENS,
  TOURNAMENT_MATCH_RULES,
  normalizeAscii,
  includesWholeWord,
  cleanTeamName,
  isTeamMatch,
  areTeamsMatching,
  isTeamFavorite,
  toggleTeamFavorite,
  stripTournamentYears,
  tournamentFavoriteKey,
  findMasterTournamentForFavorite,
  findMasterTournamentForLeague,
  isTournamentItemFavorite,
  isTournamentFavorite,
  toggleTournamentFavorite,
  normalizeFavoriteTournaments,
  normalizeFavoriteTeams,
  normalizeFavoriteLists,
  isGameCategoryEnabled,
  detectEsportCategory,
  resolveTournamentTier,
  resolveMasterTournamentId,
  getDefaultFavoriteTournaments,
  resolveMatchRegion,
  inferTournamentSeason,
  resolveTeamFromMatch,
  doesMatchIncludeTeam,
  dedupeTeamMatches,
  partitionTeamMatches,
  type TeamMatchResultCode,
  type TeamRecentMatchEntry,
  type PartitionedTeamMatches,
} from './tournamentMatcher';

export {
  MASTER_TOURNAMENTS,
  MASTER_TEAMS,
  getKnownTeamRoster,
  getDefaultStreams,
  generateMatchGames,
  mapFootballDataMatch,
  mapFootballMatchDetail,
  GENERIC_TOURNAMENT_TOKENS,
  TOURNAMENT_MATCH_RULES,
  normalizeAscii,
  includesWholeWord,
  cleanTeamName,
  isTeamMatch,
  areTeamsMatching,
  isTeamFavorite,
  toggleTeamFavorite,
  stripTournamentYears,
  tournamentFavoriteKey,
  findMasterTournamentForFavorite,
  findMasterTournamentForLeague,
  isTournamentItemFavorite,
  isTournamentFavorite,
  toggleTournamentFavorite,
  normalizeFavoriteTournaments,
  normalizeFavoriteTeams,
  normalizeFavoriteLists,
  isGameCategoryEnabled,
  detectEsportCategory,
  resolveTournamentTier,
  resolveMasterTournamentId,
  getDefaultFavoriteTournaments,
  resolveMatchRegion,
  inferTournamentSeason,
  resolveTeamFromMatch,
  doesMatchIncludeTeam,
  dedupeTeamMatches,
  partitionTeamMatches,
  type TeamMatchResultCode,
  type TeamRecentMatchEntry,
  type PartitionedTeamMatches,
};

// Margen máximo (en horas) para mostrar partidos finalizados en la pantalla principal.
// Evita que se cuelen resultados de hace casi una semana en "Finalizados".
const FINISHED_MATCHES_MAX_AGE_HOURS = 48;

/**
 * Tiempo máximo que la app espera antes de la primera pintura. Si alguna fuente
 * tarda más, se pinta con las que ya hayan respondido y, en cuanto llegue la
 * que faltaba, se actualiza la lista sin haber bloqueado la pantalla.
 */
const PRIMARY_SOURCE_BUDGET_MS = 3800;

/**
 * Si VLR (scraper, sin API oficial) falla o bloquea, no se reintenta en cada
 * refresco: se evita sumar 3,5 s de espera una y otra vez. Se reintenta al minuto.
 */
let VLR_COOLDOWN_UNTIL = 0;
const VLR_COOLDOWN_MS = 60_000;

/**
 * Caché por endpoint de PandaScore. La carga principal lanza hasta 13 peticiones
 * y muchas se repiten al cambiar favoritos o al volver a la app; los resultados
 * ya jugados no cambian y los próximos tampoco cada pocos segundos.
 */
const PANDA_ENDPOINT_CACHE = new Map<string, { ts: number; data: any[] }>();
const PANDA_CACHE_MAX_ENTRIES = 120;

function pandaCacheTtl(endpoint: string): number {
  // Partidos terminados: estables durante minutos.
  if (endpoint.includes('/matches/past')) return 10 * 60_000;
  // En directo: margen corto para no enseñar un marcador viejo.
  if (endpoint.includes('/matches/running')) return 20_000;
  // Próximos y ligas concretas: el calendario cambia poco.
  if (endpoint.includes('/matches/upcoming') || endpoint.includes('/leagues/')) return 2 * 60_000;
  return 60_000;
}

function cachePandaEndpoint(key: string, data: any[]): void {
  if (data.length === 0) return; // No cachear vacíos: pueden aparecer partidos nuevos.
  PANDA_ENDPOINT_CACHE.set(key, { ts: Date.now(), data });
  if (PANDA_ENDPOINT_CACHE.size > PANDA_CACHE_MAX_ENTRIES) {
    for (const oldKey of [...PANDA_ENDPOINT_CACHE.keys()].slice(0, 20)) {
      PANDA_ENDPOINT_CACHE.delete(oldKey);
    }
  }
}

/**
 * Consulta GET contra la API de PandaScore (vía proxy local en web para evitar CORS).
 * Devuelve `null` si la petición falla (red, timeout, HTTP no-ok o respuesta no
 * array) para que la carga principal pueda marcar la fuente en error. Un array
 * vacío es una respuesta válida: la consulta funcionó y no había partidos.
 */
async function fetchPandaEndpoint(
  token: string,
  endpoint: string,
  forceRefresh = false
): Promise<any[] | null> {
  const cleanToken = token.trim();
  if (!cleanToken) return null;

  const cacheKey = `${cleanToken}::${endpoint}`;
  if (!forceRefresh) {
    const cached = PANDA_ENDPOINT_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.ts < pandaCacheTtl(endpoint)) {
      return cached.data;
    }
  }

  const isWeb = Platform.OS === 'web';
  const controller = new AbortController();
  // 3,5 s por petición: la carga principal tiene además un presupuesto global
  // (PRIMARY_SOURCE_BUDGET_MS) para que una cola lenta no bloquee la pantalla.
  const timeoutId = setTimeout(() => controller.abort(), 3500);

  // 1. En Web: ir directamente al proxy local para evitar bloqueos y timeouts de CORS del navegador
  if (isWeb) {
    try {
      const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(endpoint)}`;
      const res = await fetch(proxyUrl, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json)) {
          cachePandaEndpoint(cacheKey, json);
          return json;
        }
      }
    } catch (proxyErr) {
      console.warn(`Proxy PandaScore (${endpoint}) falló:`, proxyErr);
    }
    return null;
  }

  // 2. En Native (Android / iOS): llamada directa de máxima velocidad (sin proxy, sin CORS)
  try {
    const sep = endpoint.includes('?') ? '&' : '?';
    const url = `https://api.pandascore.co${endpoint}${sep}token=${encodeURIComponent(cleanToken)}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json)) {
        cachePandaEndpoint(cacheKey, json);
        return json;
      }
    }
  } catch (err) {
    console.warn(`Llamada directa PandaScore (${endpoint}) falló:`, err);
  }

  return null;
}

const ROSTER_CACHE = new Map<string | number, PlayerInfo[]>();

/**
 * Filtra una lista de partidos para quedarse solo con los de un equipo concreto
 * del catálogo (comparación tolerante con nombres cortos y sufijos de club).
 */
function filterMatchesByTeam(matches: Match[], team: TeamCatalogItem): Match[] {
  const names = [team.name, team.shortName]
    .filter((v): v is string => Boolean(v && v.trim().length >= 3))
    .map((v) => v.toLowerCase().trim());
  if (names.length === 0) return [];

  return matches.filter((m) => {
    const candidates = [m.teamA.name, m.teamA.shortName, m.teamB.name, m.teamB.shortName]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.toLowerCase().trim());
    return names.some((n) => candidates.some((c) => isTeamMatch(n, c)));
  });
}

/**
 * Consulta GET contra la API de Football-Data.org (vía proxy local en web).
 * Devuelve el JSON parseado o null si falla.
 */
async function fetchFootballEndpoint(token: string, path: string): Promise<any | null> {
  const cleanToken = token.trim();
  if (!cleanToken || !path) return null;
  const isWeb = Platform.OS === 'web';

  if (isWeb) {
    try {
      const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
      const res = await fetch(proxyUrl);
      if (res.ok) return await res.json();
    } catch (err) {
      console.warn(`Proxy Football-Data (${path}) falló:`, err);
    }
    return null;
  }

  try {
    const res = await fetch(`https://api.football-data.org${path}`, {
      headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
    });
    if (res.ok) return await res.json();
  } catch (err) {
    console.warn(`Llamada directa Football-Data (${path}) falló:`, err);
  }
  return null;
}

/**
 * Caché en memoria del detalle de fútbol (minuto, goles, tarjetas, cambios,
 * alineaciones). Los partidos en directo caducan en segundos; el resto en
 * minutos, para no gastar cuota de Football-Data al reabrir la misma ficha.
 */
const FOOTBALL_DETAIL_CACHE = new Map<
  string,
  { ts: number; live: boolean; detail: FootballMatchDetail }
>();
const FOOTBALL_DETAIL_LIVE_TTL_MS = 45 * 1000;
const FOOTBALL_DETAIL_STATIC_TTL_MS = 5 * 60 * 1000;

/**
 * Petición cruda del detalle de un partido (`/v4/matches/{id}`): minuto,
 * goles, tarjetas, cambios, alineaciones y estadísticas de equipo.
 * Devuelve null si la consulta falla (para poder reintentar).
 */
async function requestFootballMatchDetail(
  rawMatchId: string | number,
  token: string
): Promise<any | null> {
  const cleanToken = token.trim();
  if (!cleanToken || !rawMatchId) return null;

  const path = `/v4/matches/${rawMatchId}`;
  const isWeb = Platform.OS === 'web';
  let data: any = null;

  if (isWeb) {
    try {
      const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
      const res = await fetch(proxyUrl);
      if (res.ok) data = await res.json();
    } catch (proxyErr) {
      console.warn('Proxy local Football-Data (detalle) falló:', proxyErr);
    }
  }

  if (!data) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`https://api.football-data.org${path}`, {
        signal: controller.signal,
        headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
      });
      if (res.ok) data = await res.json();
    } catch (directErr) {
      console.warn('Llamada directa Football-Data (detalle) falló:', directErr);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return data;
}

/** Caché en memoria de las previas (forma + H2H) para no repetir consultas. */
const MATCH_PREVIEW_CACHE = new Map<string, { ts: number; data: MatchPreviewData }>();
const MATCH_PREVIEW_TTL_MS = 10 * 60 * 1000;

/** Caché en memoria del perfil completo de equipo (partidos + plantilla + metadatos). */
const TEAM_PROFILE_CACHE = new Map<string, { ts: number; data: TeamProfileData }>();
const TEAM_PROFILE_TTL_MS = 5 * 60 * 1000;

/** Convierte un partido crudo de PandaScore en una entrada de forma reciente. */
function toPandaFormEntry(raw: any, teamId: number | string): TeamFormEntry | null {
  const opponents = raw?.opponents || [];
  const ours = opponents.find((o: any) => o?.opponent?.id === teamId)?.opponent;
  const other = opponents.find((o: any) => o?.opponent?.id !== teamId)?.opponent;
  if (!ours || !other) return null;

  const ourScore = raw.results?.find((r: any) => r.team_id === teamId)?.score;
  const otherScore = raw.results?.find((r: any) => r.team_id === other.id)?.score;
  const draw = raw.winner_id == null;
  return {
    dateIso: raw.begin_at || raw.end_at || '',
    league: raw.league?.name || raw.serie?.full_name || undefined,
    opponentName: other.name || 'Rival',
    scoreFor: typeof ourScore === 'number' ? ourScore : '-',
    scoreAgainst: typeof otherScore === 'number' ? otherScore : '-',
    result: raw.winner_id === teamId ? 'W' : draw ? 'D' : 'L',
  };
}

/** Convierte un enfrentamiento crudo de PandaScore en una entrada de cara a cara. */
function toPandaH2HEntry(raw: any, teamAId: number | string, teamBId: number | string): HeadToHeadEntry | null {
  const oppA = (raw?.opponents || []).find((o: any) => o?.opponent?.id === teamAId)?.opponent;
  const oppB = (raw?.opponents || []).find((o: any) => o?.opponent?.id === teamBId)?.opponent;
  if (!oppA || !oppB) return null;
  const scoreA = raw.results?.find((r: any) => r.team_id === teamAId)?.score;
  const scoreB = raw.results?.find((r: any) => r.team_id === teamBId)?.score;
  return {
    dateIso: raw.begin_at || raw.end_at || '',
    league: raw.league?.name || raw.serie?.full_name || undefined,
    teamA: oppA.name || 'Equipo A',
    teamB: oppB.name || 'Equipo B',
    scoreA: typeof scoreA === 'number' ? scoreA : '-',
    scoreB: typeof scoreB === 'number' ? scoreB : '-',
  };
}

/** Limpia el texto de un bloque HTML de vlr.gg (tags y entidades básicas). */
function cleanVlrText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&ndash;/g, '-')
    .replace(/&mdash;/g, '-')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export const ScoreService = {
  async fetchAllMatches(config: {
    pandaToken?: string;
    footballToken?: string;
    favoriteTeams: string[];
    favoriteTournaments?: string[];
    enabledGames: Record<string, boolean>;
    forceRefresh?: boolean;
  }): Promise<Match[]> {
    const { matches } = await this.fetchAllMatchesWithStatus(config);
    return matches;
  },

  /**
   * Igual que fetchAllMatches, pero devuelve además el estado de cada fuente
   * consultada (VLR, PandaScore, Football-Data) para el indicador de frescura.
   */
  async fetchAllMatchesWithStatus(
    config: {
      pandaToken?: string;
      footballToken?: string;
      favoriteTeams: string[];
      favoriteTournaments?: string[];
      enabledGames: Record<string, boolean>;
      forceRefresh?: boolean;
    },
    /**
     * Se llama en cuanto están las fuentes principales (sin los enriquecimientos
     * opcionales de Gezzly/FotMob). Permite pintar la lista al instante y dejar
     * los detalles para unos segundos después.
     */
    onPartial?: (result: { matches: Match[]; sources: MatchSourceStatus[] }) => void
  ): Promise<{ matches: Match[]; sources: MatchSourceStatus[] }> {
    const loadStartedAt = Date.now();

    const hasPanda = Boolean(config.pandaToken && config.pandaToken.trim().length > 5);
    const hasFootball = Boolean(config.footballToken && config.footballToken.trim().length > 5);

    const esportsEnabled =
      !config.enabledGames ||
      config.enabledGames.valorant !== false ||
      config.enabledGames.lol !== false ||
      config.enabledGames.cs2 !== false ||
      config.enabledGames.r6 !== false ||
      config.enabledGames.dota2 !== false;

    const valEnabled = !config.enabledGames || config.enabledGames.valorant !== false;
    const footballEnabled = !config.enabledGames || config.enabledGames.football !== false;

    // Fuentes principales en paralelo. Cada una actualiza su resultado en cuanto
    // llega: la lista se pinta con las que respondan antes del presupuesto y se
    // repinta al aparecer las lentas (sin descartarlas).
    type SourceResult = { state: MatchSourceState; matches: Match[] };
    let pandaRes: SourceResult =
      hasPanda && esportsEnabled
        ? { state: 'error', matches: [] }
        : { state: 'skipped', matches: [] };
    let footballRes: SourceResult =
      hasFootball && footballEnabled
        ? { state: 'error', matches: [] }
        : { state: 'skipped', matches: [] };
    let vlrRes: SourceResult = valEnabled
      ? { state: 'error', matches: [] }
      : { state: 'skipped', matches: [] };

    // Combina las fuentes actuales (se recalcula en cada actualización parcial).
    const buildCombined = (): Match[] => {
      const pandaMatches = pandaRes.matches;
      const footballMatches = footballRes.matches;
      const vlrLiveMatches = vlrRes.matches;

      // Fusionar datos de marcadores de rondas en directo de VLR en los partidos de PandaScore
      // sin mutar los objetos originales de `pandaRes.matches`.
      const matchedVlrHrefs = new Set<string>();
      const mergedPandaMatches: Match[] = pandaMatches.map((pm) => {
        if (pm.game !== 'VALORANT') return pm;

        const vlrMatch = vlrLiveMatches.find((vm) =>
          areTeamsMatching(pm.teamA.name, pm.teamB.name, vm.teamA.name, vm.teamB.name)
        );
        if (!vlrMatch) return pm;

        matchedVlrHrefs.add(vlrMatch.id);
        const clonedDetails = pm.details
          ? {
              ...pm.details,
              roundOrMap: undefined,
              gamesBreakdown:
                vlrMatch.details?.gamesBreakdown && vlrMatch.details.gamesBreakdown.length > 0
                  ? vlrMatch.details.gamesBreakdown
                  : pm.details.gamesBreakdown,
            }
          : pm.details;

        let nextScoreA = pm.teamA.score;
        let nextScoreB = pm.teamB.score;
        if (typeof vlrMatch.teamA.score === 'number' && typeof vlrMatch.teamB.score === 'number') {
          nextScoreA = Math.max(
            typeof nextScoreA === 'number' ? nextScoreA : 0,
            vlrMatch.teamA.score
          );
          nextScoreB = Math.max(
            typeof nextScoreB === 'number' ? nextScoreB : 0,
            vlrMatch.teamB.score
          );
        }
        if (clonedDetails?.gamesBreakdown) {
          const finishedA = clonedDetails.gamesBreakdown.filter((g) => g.winnerTeam === 'A').length;
          const finishedB = clonedDetails.gamesBreakdown.filter((g) => g.winnerTeam === 'B').length;
          if (typeof nextScoreA === 'number' && nextScoreA < finishedA) nextScoreA = finishedA;
          if (typeof nextScoreB === 'number' && nextScoreB < finishedB) nextScoreB = finishedB;
        }

        return {
          ...pm,
          status: 'LIVE' as MatchStatus,
          timeInfo: 'EN DIRECTO',
          teamA: { ...pm.teamA, score: nextScoreA },
          teamB: { ...pm.teamB, score: nextScoreB },
          liveRoundScore: vlrMatch.liveRoundScore,
          details: clonedDetails,
        };
      });

      // Partidos en directo de VLR que no estuvieran en PandaScore
      const unmergedVlr = vlrLiveMatches.filter((vm) => !matchedVlrHrefs.has(vm.id));

      let rawCombined: Match[] = [];

      if (footballEnabled && footballMatches.length > 0) {
        rawCombined = [...rawCombined, ...footballMatches];
      }

      if (esportsEnabled && mergedPandaMatches.length > 0) {
        rawCombined = [...rawCombined, ...mergedPandaMatches];
      }

      if (unmergedVlr.length > 0) {
        rawCombined = [...rawCombined, ...unmergedVlr];
      }

      // Deduplicar por id antes de completar marcadores de mapa en directo.
      const seenCombinedIds = new Set<string>();
      const combined: Match[] = [];
      for (const m of rawCombined) {
        if (!m || !m.id || seenCombinedIds.has(m.id)) continue;
        seenCombinedIds.add(m.id);

        if (m.status === 'LIVE' && !m.liveRoundScore && m.details?.gamesBreakdown) {
          const runningMap = m.details.gamesBreakdown.find((g) => g.status === 'running');
          if (
            runningMap &&
            typeof runningMap.scoreA === 'number' &&
            typeof runningMap.scoreB === 'number'
          ) {
            combined.push({
              ...m,
              liveRoundScore: {
                scoreA: runningMap.scoreA,
                scoreB: runningMap.scoreB,
                mapName: runningMap.mapName,
                mapNumber: runningMap.position,
                roundOrTime: `${runningMap.mapName || 'Mapa'}: ${runningMap.scoreA}-${runningMap.scoreB}`,
              },
            });
            continue;
          }
        }
        combined.push(m);
      }

      return combined;
    };

    // Construye el resultado final (filtros, favoritos, orden y estado de fuentes).
    const buildResult = (): { matches: Match[]; sources: MatchSourceStatus[] } => {
      const combined = buildCombined();

      // Filtrar estrictamente cada deporte por si el usuario lo tiene desactivado individualmente
      const filtered = config.enabledGames
        ? combined.filter((m) => isGameCategoryEnabled(m.game, config.enabledGames))
        : combined;

      // Marcar favoritos (Equipos y Torneos)
      const favTournaments = config.favoriteTournaments || [];
      const tagged = filtered.map((m) => {
        const isFavTournament = isTournamentFavorite(
          m.league,
          m.details?.tournamentStage,
          favTournaments,
          m.masterTournamentId,
          m.game
        );
        const isFavA = isTeamFavorite(m.teamA.name, m.teamA.shortName, config.favoriteTeams);
        const isFavB = isTeamFavorite(m.teamB.name, m.teamB.shortName, config.favoriteTeams);
        const hasFav = isFavTournament || isFavA || isFavB;
        return {
          ...m,
          teamA: { ...m.teamA, isFav: isFavA },
          teamB: { ...m.teamB, isFav: isFavB },
          hasFav,
          isFavTournament,
        };
      });

      // Solo resultados recientes: se descartan los partidos finalizados que superen
      // el margen configurado (48 h). Los partidos sin fecha fiable se conservan.
      const finishedCutoff = Date.now() - FINISHED_MATCHES_MAX_AGE_HOURS * 60 * 60 * 1000;
      const recentTagged = tagged.filter((m) => {
        if (m.status !== 'FINISHED' || !m.startTimeIso) return true;
        const startMs = new Date(m.startTimeIso).getTime();
        if (isNaN(startMs)) return true;
        return startMs >= finishedCutoff;
      });

      // Ordenación profesional:
      // - 1. En Directo (LIVE) arriba de todo
      // - 2. Equipos favoritos destacados
      // - 3. Próximos partidos ordenados por cercanía (los más próximos primero)
      // - 4. Partidos finalizados ordenados por los más recientes primero
      recentTagged.sort((a, b) => {
        if (a.status === 'LIVE' && b.status !== 'LIVE') return -1;
        if (b.status === 'LIVE' && a.status !== 'LIVE') return 1;

        if (a.hasFav && !b.hasFav) return -1;
        if (!a.hasFav && b.hasFav) return 1;

        if (a.status === 'UPCOMING' && b.status === 'FINISHED') return -1;
        if (a.status === 'FINISHED' && b.status === 'UPCOMING') return 1;

        const timeA = new Date(a.startTimeIso).getTime() || 0;
        const timeB = new Date(b.startTimeIso).getTime() || 0;

        if (a.status === 'UPCOMING') {
          return timeA - timeB; // Más cercano primero
        }
        if (a.status === 'FINISHED') {
          return timeB - timeA; // Más reciente primero
        }

        return 0;
      });

      // Estado de cada fuente para el indicador de frescura de la cabecera.
      const sources: MatchSourceStatus[] = [
        {
          id: 'vlr',
          label: 'VLR',
          state: vlrRes.state,
          count: vlrRes.matches.length,
          reason: vlrRes.state === 'skipped' ? 'disabled' : undefined,
        },
        {
          id: 'pandascore',
          label: 'PandaScore',
          state: pandaRes.state,
          count: pandaRes.matches.length,
          reason: pandaRes.state === 'skipped' ? (hasPanda ? 'disabled' : 'no-token') : undefined,
        },
        {
          id: 'football',
          label: 'Fútbol',
          state: footballRes.state,
          count: footballRes.matches.length,
          reason: footballRes.state === 'skipped' ? (hasFootball ? 'disabled' : 'no-token') : undefined,
        },
      ];

      return { matches: recentTagged, sources };
    };

    // Emisión progresiva: primera pintura al vencer el presupuesto o cuando
    // terminen todas las fuentes; después se repinta al llegar cada fuente tardía.
    const totalSources = 3;
    let partialEmitted = false;
    let settledCount = 0;
    let budgetExpired = false;
    let budgetTimer: ReturnType<typeof setTimeout> | null = null;

    const emitResult = () => {
      if (!onPartial) return;
      try {
        onPartial(buildResult());
      } catch (cbErr) {
        console.warn('Error al entregar los partidos principales:', cbErr);
      }
      if (!partialEmitted) {
        partialEmitted = true;
        if (__DEV__) {
          console.log(`[ScoreViewer] Fuentes principales en ${Date.now() - loadStartedAt} ms`);
        }
      }
    };

    const maybeEmitResult = () => {
      if (!onPartial) return;
      if (!partialEmitted) {
        if (budgetExpired || settledCount >= totalSources) emitResult();
        return;
      }
      // Ya se pintó antes de tener todas las fuentes: repintar con cada fuente
      // nueva (incluida la última, para no esperar a los enriquecimientos).
      emitResult();
    };

    if (onPartial) {
      budgetTimer = setTimeout(() => {
        budgetExpired = true;
        maybeEmitResult();
      }, PRIMARY_SOURCE_BUDGET_MS);
    }

    const trackSource = (work: Promise<SourceResult>, apply: (res: SourceResult) => void) =>
      work.then((res) => {
        apply(res);
        settledCount += 1;
        if (settledCount >= totalSources && budgetTimer) {
          clearTimeout(budgetTimer);
          budgetTimer = null;
        }
        maybeEmitResult();
        return res;
      });

    const pandaWork: Promise<SourceResult> =
      hasPanda && esportsEnabled
        ? this.fetchPandaScore(
            config.pandaToken!,
            config.favoriteTeams,
            config.favoriteTournaments,
            config.enabledGames,
            config.forceRefresh
          )
            .then((matches) => ({ state: 'ok' as const, matches }))
            .catch((err) => {
              console.warn('PandaScore API error:', err);
              return { state: 'error' as const, matches: [] as Match[] };
            })
        : Promise.resolve({ state: 'skipped' as const, matches: [] as Match[] });

    const footballWork: Promise<SourceResult> =
      hasFootball && footballEnabled
        ? this.fetchFootball(config.footballToken!)
            .then((matches) => ({ state: 'ok' as const, matches }))
            .catch((err) => {
              console.warn('Football-Data API error:', err);
              return { state: 'error' as const, matches: [] as Match[] };
            })
        : Promise.resolve({ state: 'skipped' as const, matches: [] as Match[] });

    const vlrWork: Promise<SourceResult> = valEnabled
      ? this.fetchLiveVlrMatches()
          .then((matches) => ({ state: 'ok' as const, matches }))
          .catch((err) => {
            console.warn('VLR Live Scraper error:', err);
            return { state: 'error' as const, matches: [] as Match[] };
          })
      : Promise.resolve({ state: 'skipped' as const, matches: [] as Match[] });

    await Promise.all([
      trackSource(pandaWork, (res) => {
        pandaRes = res;
      }),
      trackSource(footballWork, (res) => {
        footballRes = res;
      }),
      trackSource(vlrWork, (res) => {
        vlrRes = res;
      }),
    ]);

    if (budgetTimer) {
      clearTimeout(budgetTimer);
      budgetTimer = null;
    }

    // R6: PandaScore no publica el tanteo de rondas por mapa; se completa desde
    // Gezzly. Fútbol: ESPN completa minuto y marcador real en vivo sobre la lista fuente
    // antes de construir los clones finales de `buildResult()`.
    try {
      await Promise.allSettled([
        pandaRes.matches.some((m) => m.game === 'R6')
          ? R6StatsService.enrichR6Matches(pandaRes.matches)
          : Promise.resolve(),
        footballRes.matches.some((m) => m.game === 'FÚTBOL' && m.status === 'LIVE')
          ? EspnFootballService.enrichFootballMatches(footballRes.matches)
          : Promise.resolve(),
      ]);
    } catch (enrichErr) {
      console.warn('Error enriqueciendo partidos:', enrichErr);
    }

    if (__DEV__) {
      console.log(`[ScoreViewer] Carga completa en ${Date.now() - loadStartedAt} ms`);
    }
    return buildResult();
  },

  async fetchPandaScore(
    token: string,
    favoriteTeams?: string[],
    favoriteTournaments?: string[],
    enabledGames?: Record<string, boolean>,
    forceRefresh = false
  ): Promise<Match[]> {
    const cleanToken = token.trim();
    if (!cleanToken) return [];

    const safeFetch = (endpoint: string) => fetchPandaEndpoint(cleanToken, endpoint, forceRefresh);

    // Determinar qué juegos están habilitados y mapearlos a slugs de PandaScore
    const activeVideogames: string[] = [];
    if (isGameCategoryEnabled('VALORANT', enabledGames)) activeVideogames.push('valorant');
    if (isGameCategoryEnabled('LOL', enabledGames)) activeVideogames.push('league-of-legends');
    if (isGameCategoryEnabled('CS2', enabledGames)) activeVideogames.push('cs-go');
    if (isGameCategoryEnabled('DOTA2', enabledGames)) activeVideogames.push('dota-2');
    if (isGameCategoryEnabled('R6', enabledGames)) activeVideogames.push('r6-siege');

    if (activeVideogames.length === 0) return [];

    const gamesFilter = activeVideogames.join(',');

    // Consultas consolidadas de alta velocidad
    const endpointsToFetch: string[] = [
      '/matches/running?per_page=50',
      `/matches/upcoming?filter[videogame]=${gamesFilter}&per_page=35&sort=begin_at`,
      `/matches/past?filter[videogame]=${gamesFilter}&per_page=25`,
    ];

    // Si Valorant está activo, añadir endpoints dedicados para que NUNCA quede desplazado por el gran volumen de LoL/CS2
    if (activeVideogames.includes('valorant')) {
      endpointsToFetch.push('/valorant/matches/running');
      endpointsToFetch.push('/valorant/matches/upcoming?per_page=25&sort=begin_at');
      endpointsToFetch.push('/valorant/matches/past?per_page=20');
    }

    // Búsquedas dirigidas para clubes favoritos (máximo 4 para mantener latencia ultra baja)
    const searchKeys = new Set<string>();
    let favCount = 0;
    for (const team of favoriteTeams || []) {
      if (favCount >= 4) break;
      const clean = team.trim();
      let q = clean;
      let teamGame: SportCategory | null = null;
      if (clean.includes('KOI')) { q = 'KOI'; teamGame = 'LOL'; }
      else if (clean.includes('Heretics')) { q = 'Heretics'; teamGame = 'VALORANT'; }
      else if (clean.includes('G2')) { q = 'G2'; teamGame = 'LOL'; }
      else if (clean.includes('Fnatic')) { q = 'Fnatic'; teamGame = 'LOL'; }
      else if (clean.includes('GiantX') || clean.includes('Giants')) { q = 'GiantX'; teamGame = 'LOL'; }
      else if (clean.includes('Sentinels')) { q = 'Sentinels'; teamGame = 'VALORANT'; }
      else if (clean.includes('Liquid')) { q = 'Liquid'; teamGame = 'LOL'; }
      else if (clean.includes('Karmine')) { q = 'Karmine'; teamGame = 'VALORANT'; }
      else if (clean.includes('NAVI') || clean.includes('Natus')) { q = 'NAVI'; teamGame = 'CS2'; }
      else if (clean.includes('Vitality')) { q = 'Vitality'; teamGame = 'CS2'; }

      // Descartar si el deporte específico de ese club está desactivado
      if (teamGame && !isGameCategoryEnabled(teamGame, enabledGames)) {
        continue;
      }

      if (q && q.length >= 2 && !searchKeys.has(q.toLowerCase())) {
        searchKeys.add(q.toLowerCase());
        endpointsToFetch.push(`/matches?search[name]=${encodeURIComponent(q)}&per_page=6`);
        favCount++;
      }
    }

    // Cobertura dirigida de torneos favoritos: con el volumen de LoL/CS2, los
    // próximos partidos de una liga favorita podían quedar fuera del top global
    // de "upcoming". Se consulta directamente su liga (deduplicando leagueId:
    // todo el circuito VCT comparte liga) sin disparar el número de peticiones.
    const favLeagueIds = new Set<number | string>();
    for (const fav of favoriteTournaments || []) {
      if (favLeagueIds.size >= 3) break;
      const master = findMasterTournamentForFavorite(fav);
      if (master?.leagueId !== undefined && master.leagueId !== null) {
        favLeagueIds.add(master.leagueId);
      }
    }
    for (const leagueId of favLeagueIds) {
      endpointsToFetch.push(
        `/leagues/${leagueId}/matches?filter[status]=not_started&per_page=10&sort=begin_at`
      );
    }

    // Ejecutar todas las peticiones en paralelo de alta velocidad
    const rawResponses = await Promise.all(endpointsToFetch.map((ep) => safeFetch(ep)));
    // Si absolutamente todas fallaron, es un problema de red, de token o de
    // rate-limit: se lanza para que la fuente se marque en error y no se
    // confunda "sin conexión" con "no hay partidos".
    if (rawResponses.length > 0 && rawResponses.every((r) => r === null)) {
      throw new Error('PandaScore: todas las peticiones fallaron');
    }
    const combinedRaw = rawResponses.flatMap((r) => r ?? []);

    // Deduplicar por id
    const seen = new Set<number | string>();
    const validMatches: any[] = [];
    for (const item of combinedRaw) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);

      // Descartar partidos cancelados o sin al menos 2 contrincantes
      if (!item.opponents || item.opponents.length < 2) continue;
      if (item.status === 'canceled') continue;

      // Descartar si ambos equipos son 'TBD'
      const oppA = item.opponents[0]?.opponent;
      const oppB = item.opponents[1]?.opponent;
      if (oppA?.name === 'TBD' && oppB?.name === 'TBD') continue;

      validMatches.push(item);
    }

    return this.mapPandaScoreItems(validMatches);
  },

  /**
   * Convierte los partidos crudos de PandaScore al modelo Match de la app
   * (tier, región, plantillas, streams, desglose de mapas...). Se reutiliza en
   * la carga global y en la ficha de equipo.
   */
  mapPandaScoreItems(validMatches: any[]): Match[] {
    const resultMatches: Match[] = [];
    for (const item of validMatches) {
      const category = detectEsportCategory(item.videogame?.slug, item.videogame?.name);
      if (!category) {
        // Descartar torneos y juegos no soportados (ej. King of Glory 'kog', Mobile Legends, etc.)
        continue;
      }

      let status: MatchStatus = 'UPCOMING';
      if (item.status === 'running') status = 'LIVE';
      else if (item.status === 'finished') status = 'FINISHED';

      const oppA = item.opponents[0]?.opponent || {};
      const oppB = item.opponents[1]?.opponent || {};

      let scoreA: number | string = status === 'UPCOMING' ? '-' : 0;
      let scoreB: number | string = status === 'UPCOMING' ? '-' : 0;
      if (Array.isArray(item.results) && item.results.length >= 2) {
        const resA = item.results.find((r: any) => r.team_id === oppA.id);
        const resB = item.results.find((r: any) => r.team_id === oppB.id);
        if (resA && typeof resA.score === 'number') scoreA = resA.score;
        else if (typeof item.results[0]?.score === 'number') scoreA = item.results[0].score;

        if (resB && typeof resB.score === 'number') scoreB = resB.score;
        else if (typeof item.results[1]?.score === 'number') scoreB = item.results[1].score;
      }

      const matchDateIso = item.begin_at || item.scheduled_at || item.end_at || null;
      const schedule = formatMatchSchedule(matchDateIso, status);
      // Próximos: fecha/hora real ("Mañana 21:00h"), no "EN DIRECTO" (la ficha
      // de equipo mostraba el estado en directo en partidos aún por jugar).
      const timeInfo =
        status === 'FINISHED'
          ? `${scoreA} - ${scoreB}`
          : status === 'LIVE'
          ? 'EN DIRECTO'
          : schedule.badgeText || 'Programado';

      const leagueName = (item.league?.name || '').trim();
      const serieName = (item.serie?.full_name || item.serie?.name || '').trim();
      const tournamentName = (item.tournament?.name || '').trim();

      // Resolver Tier oficial y estricto pasando la serie del torneo
      const tier = resolveTournamentTier(
        category,
        leagueName,
        tournamentName,
        item.tournament?.tier || item.league?.tier,
        serieName
      );

      // Título de la competición legible y completo (ej: 'VCT • Champions 2026')
      let displayLeague = leagueName;
      if (serieName) {
        if (!leagueName) {
          displayLeague = serieName;
        } else if (serieName.toLowerCase().includes(leagueName.toLowerCase())) {
          displayLeague = serieName;
        } else {
          displayLeague = `${leagueName} • ${serieName}`;
        }
      }
      // Resolver Región competitiva
      const region = resolveMatchRegion(
        category,
        leagueName,
        tournamentName,
        serieName,
        item.tournament?.region,
        item.tournament?.country
      );

      // Equipos y Plantillas
      const playersA = getKnownTeamRoster(oppA.name || '', category);
      const playersB = getKnownTeamRoster(oppB.name || '', category);

      // Emisiones y canales oficiales
      let streams: MatchStream[] = (item.streams_list || []).map((s: any) => ({
        name: s.main ? 'Retransmisión Principal' : `Canal ${s.language?.toUpperCase() || ''}`,
        language: s.language || 'en',
        rawUrl: s.raw_url,
        embedUrl: s.embed_url,
        official: Boolean(s.official || s.main),
        platform: (s.raw_url || '').includes('twitch') ? 'twitch' : (s.raw_url || '').includes('youtu') ? 'youtube' : 'other',
      }));
      if (streams.length === 0) {
        streams = getDefaultStreams(category, displayLeague);
      }

      // Desglose de mapas / partidas
      const gamesBreakdown = generateMatchGames(
        category,
        item.number_of_games || 3,
        item.games,
        oppA,
        oppB
      );

      if (gamesBreakdown && gamesBreakdown.length > 0 && status !== 'UPCOMING') {
        const finishedA = gamesBreakdown.filter((g) => g.winnerTeam === 'A').length;
        const finishedB = gamesBreakdown.filter((g) => g.winnerTeam === 'B').length;
        if (typeof scoreA === 'number' && scoreA < finishedA) scoreA = finishedA;
        if (typeof scoreB === 'number' && scoreB < finishedB) scoreB = finishedB;
      }

      // Cara a cara

      resultMatches.push({
        id: `panda-${item.id}`,
        game: category,
        league: displayLeague,
        status,
        timeInfo,
        startTimeIso: matchDateIso || new Date().toISOString(),
        tier,
        region,
        masterTournamentId:
          resolveMasterTournamentId(category, leagueName, tournamentName, serieName) || undefined,
        seriesId: item.serie?.id ?? item.serie_id,
        teamA: {
          id: oppA.id,
          name: oppA.name || 'Equipo A',
          shortName: oppA.acronym || oppA.name?.slice(0, 4)?.toUpperCase() || 'EQA',
          score: scoreA,
          logo: oppA.image_url || undefined,
          location: oppA.location,
          players: playersA,
        },
        teamB: {
          id: oppB.id,
          name: oppB.name || 'Equipo B',
          shortName: oppB.acronym || oppB.name?.slice(0, 4)?.toUpperCase() || 'EQB',
          score: scoreB,
          logo: oppB.image_url || undefined,
          location: oppB.location,
          players: playersB,
        },
        details: {
          venue: item.tournament?.country ? `Arena LAN Oficial (${item.tournament.country})` : 'Competición Oficial LAN / Online',
          tournamentStage: serieName
            ? tournamentName
              ? `${serieName} (${tournamentName})`
              : serieName
            : tournamentName || leagueName,
          bestOf: item.number_of_games || 3,
          roundOrMap: undefined,
          streams,
          gamesBreakdown,
          rosterA: playersA.length > 0 ? { teamName: oppA.name || 'Equipo A', players: playersA } : undefined,
          rosterB: playersB.length > 0 ? { teamName: oppB.name || 'Equipo B', players: playersB } : undefined,
        },
      });
    }

    return resultMatches;
  },

  /**
   * Partidos de un equipo concreto para su ficha en el catálogo: usa PandaScore
   * (esports) o Football-Data (fútbol) según el deporte del equipo.
   */
  async fetchTeamMatches(
    team: TeamCatalogItem,
    tokens: { pandaToken?: string; footballToken?: string }
  ): Promise<Match[]> {
    if (!team || !team.name) return [];

    // Fútbol: descargar la ventana de partidos y filtrar por el equipo.
    if (team.game === 'FÚTBOL') {
      const footballToken = (tokens.footballToken || '').trim();
      if (!footballToken) return [];
      try {
        const all = await this.fetchFootball(footballToken);
        return filterMatchesByTeam(all, team);
      } catch (err) {
        console.warn('Error cargando partidos del equipo (fútbol):', err);
        return [];
      }
    }

    // Esports: búsqueda dirigida por nombre en PandaScore.
    const pandaToken = (tokens.pandaToken || '').trim();
    if (!pandaToken) return [];

    const raw = await fetchPandaEndpoint(
      pandaToken,
      `/matches?search[name]=${encodeURIComponent(team.name.trim())}&per_page=25&sort=begin_at`
    );

    // Mismo criterio de validación que la carga global: deduplicar y descartar
    // entradas incompletas, canceladas o con ambos equipos TBD.
    const seen = new Set<number | string>();
    const valid: any[] = [];
    for (const item of raw ?? []) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      if (!item.opponents || item.opponents.length < 2) continue;
      if (item.status === 'canceled') continue;
      const oppA = item.opponents[0]?.opponent;
      const oppB = item.opponents[1]?.opponent;
      if (oppA?.name === 'TBD' && oppB?.name === 'TBD') continue;
      valid.push(item);
    }

    const matches = this.mapPandaScoreItems(valid);
    return filterMatchesByTeam(matches, team);
  },

  /**
   * Perfil completo de un equipo para su ficha (desde partido o Explorar):
   * combina partidos pasados, en directo y próximos, plantilla oficial/conocida
   * y metadatos del club (estadio, entrenador, país).
   */
  async fetchTeamProfile(
    team: TeamCatalogItem,
    options: {
      pandaToken?: string;
      footballToken?: string;
      seedMatches?: Match[];
      initialPlayers?: PlayerInfo[];
      forceRefresh?: boolean;
    } = {}
  ): Promise<TeamProfileData> {
    if (!team || !team.name) {
      return { matches: [], players: [] };
    }

    const seedMatched = (options.seedMatches || []).filter(
      (m) => doesMatchIncludeTeam(m, team) !== null
    );
    const initialPlayers = options.initialPlayers || [];
    const vlrPlayers =
      team.game === 'VALORANT' ? VlrScraperService.getCachedPlayersForTeam(team.name) : [];
    const catalogPlayers = getKnownTeamRoster(team.name, team.game);

    const cacheKey = `${team.game}::${team.externalId ?? ''}::${cleanTeamName(team.name)}`;
    const cached = !options.forceRefresh ? TEAM_PROFILE_CACHE.get(cacheKey) : undefined;
    if (cached && Date.now() - cached.ts < TEAM_PROFILE_TTL_MS) {
      const mergedMatches = dedupeTeamMatches(
        [...cached.data.matches, ...seedMatched].filter(
          (m) => doesMatchIncludeTeam(m, team) !== null
        )
      );
      const hasApiPlayers = cached.data.rosterSource === 'api' && cached.data.players.length > 0;
      const players = hasApiPlayers
        ? cached.data.players
        : mergePlayers(initialPlayers, vlrPlayers, cached.data.players, catalogPlayers);
      return {
        ...cached.data,
        matches: mergedMatches,
        players,
      };
    }

    const asNumericId = (v?: string | number): string | null => {
      if (v === undefined || v === null) return null;
      const s = String(v).trim();
      return /^\d+$/.test(s) ? s : null;
    };

    const resolveIdFromSeeds = (): string | null => {
      for (const m of seedMatched) {
        const side = doesMatchIncludeTeam(m, team);
        if (side === 'A') {
          const id = asNumericId(m.teamA.id);
          if (id) return id;
        } else if (side === 'B') {
          const id = asNumericId(m.teamB.id);
          if (id) return id;
        }
      }
      return null;
    };

    let apiMatches: Match[] = [];
    let apiPlayers: PlayerInfo[] = [];
    let resolvedExternalId: string | number | undefined = team.externalId;
    let venue: string | undefined;
    let coach: string | undefined;
    let founded: number | undefined;
    let country: string | undefined;

    if (team.game === 'FÚTBOL') {
      const footballToken = (options.footballToken || '').trim();
      if (footballToken) {
        try {
          let numericId = asNumericId(team.externalId) || resolveIdFromSeeds();
          let fallbackAll: Match[] | null = null;

          if (!numericId) {
            fallbackAll = await this.fetchFootball(footballToken);
            for (const m of fallbackAll) {
              const side = doesMatchIncludeTeam(m, team);
              if (side === 'A' && asNumericId(m.teamA.id)) {
                numericId = asNumericId(m.teamA.id);
                break;
              }
              if (side === 'B' && asNumericId(m.teamB.id)) {
                numericId = asNumericId(m.teamB.id);
                break;
              }
            }
          }

          if (numericId) {
            resolvedExternalId = numericId;
            const from90d = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
              .toISOString()
              .split('T')[0];
            const to45d = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000)
              .toISOString()
              .split('T')[0];

            const [matchesRes, teamRes] = await Promise.all([
              fetchFootballEndpoint(
                footballToken,
                `/v4/teams/${numericId}/matches?dateFrom=${from90d}&dateTo=${to45d}`
              ),
              fetchFootballEndpoint(footballToken, `/v4/teams/${numericId}`),
            ]);

            if (Array.isArray(matchesRes?.matches)) {
              apiMatches = matchesRes.matches.map((m: any) => mapFootballDataMatch(m));
            } else if (fallbackAll) {
              apiMatches = filterMatchesByTeam(fallbackAll, team);
            }

            if (teamRes) {
              venue = teamRes.venue || undefined;
              coach = teamRes.coach?.name || undefined;
              founded = typeof teamRes.founded === 'number' ? teamRes.founded : undefined;
              country = teamRes.area?.name || undefined;
              if (Array.isArray(teamRes.squad) && teamRes.squad.length > 0) {
                apiPlayers = teamRes.squad.map((p: any, idx: number) => ({
                  id: p.id != null ? String(p.id) : `fd-${numericId}-${idx}`,
                  name: p.name || 'Jugador',
                  role: translateFootballPosition(p.position),
                  nationality: p.nationality || undefined,
                  number: typeof p.shirtNumber === 'number' ? p.shirtNumber : undefined,
                }));
              }
            }
          } else {
            const all = fallbackAll ?? (await this.fetchFootball(footballToken));
            apiMatches = filterMatchesByTeam(all, team);
          }
        } catch (err) {
          console.warn('Error cargando perfil de equipo (fútbol):', err);
        }
      }
    } else {
      const pandaToken = (options.pandaToken || '').trim();
      if (pandaToken) {
        try {
          let pandaTeamId = asNumericId(team.externalId) || resolveIdFromSeeds();

          if (!pandaTeamId) {
            const candidates = await fetchPandaEndpoint(
              pandaToken,
              `/teams?search[name]=${encodeURIComponent(team.name.trim())}&per_page=8`,
              options.forceRefresh
            );
            if (Array.isArray(candidates) && candidates.length > 0) {
              const matchingByName = candidates.filter(
                (t) => t && t.id && isTeamMatch(t.name || '', team.name)
              );
              const pool = matchingByName.length > 0 ? matchingByName : candidates;
              const best =
                pool.find(
                  (t) =>
                    detectEsportCategory(t.current_videogame?.slug, t.current_videogame?.name) ===
                    team.game
                ) || pool[0];
              pandaTeamId = asNumericId(best?.id);
              if (best?.location && !country) country = best.location;
            }
          }

          if (pandaTeamId) {
            resolvedExternalId = pandaTeamId;
            const [rawFinished, rawUpcoming, roster] = await Promise.all([
              fetchPandaEndpoint(
                pandaToken,
                `/matches?filter[opponent_id]=${pandaTeamId}&filter[status]=finished&sort=-begin_at&per_page=10`,
                options.forceRefresh
              ),
              fetchPandaEndpoint(
                pandaToken,
                `/matches?filter[opponent_id]=${pandaTeamId}&filter[status]=running,not_started&sort=begin_at&per_page=10`,
                options.forceRefresh
              ),
              this.fetchTeamRoster(pandaTeamId, pandaToken),
            ]);

            const seen = new Set<number | string>();
            const validRaw: any[] = [];
            for (const item of [...(rawUpcoming ?? []), ...(rawFinished ?? [])]) {
              if (!item || !item.id || seen.has(item.id)) continue;
              seen.add(item.id);
              if (!item.opponents || item.opponents.length < 2) continue;
              if (item.status === 'canceled') continue;
              const oppA = item.opponents[0]?.opponent;
              const oppB = item.opponents[1]?.opponent;
              if (oppA?.name === 'TBD' && oppB?.name === 'TBD') continue;
              validRaw.push(item);
            }

            apiMatches = this.mapPandaScoreItems(validRaw);
            if (roster.length > 0) apiPlayers = roster;
          } else {
            apiMatches = await this.fetchTeamMatches(team, { pandaToken });
          }
        } catch (err) {
          console.warn('Error cargando perfil de equipo (esports):', err);
        }
      }
    }

    const matchFilterTeam = { ...team, externalId: resolvedExternalId };
    const mergedMatches = dedupeTeamMatches(
      [...apiMatches, ...seedMatched].filter(
        (m) => doesMatchIncludeTeam(m, matchFilterTeam) !== null
      )
    );

    let players: PlayerInfo[] = [];
    let rosterSource: TeamProfileData['rosterSource'];
    if (apiPlayers.length > 0) {
      players = mergePlayers(apiPlayers);
      rosterSource = 'api';
    } else {
      const matchOrVlr = mergePlayers(initialPlayers, vlrPlayers);
      if (matchOrVlr.length > 0) {
        players = matchOrVlr;
        rosterSource = 'match';
      } else if (catalogPlayers.length > 0) {
        players = mergePlayers(catalogPlayers);
        rosterSource = 'catalog';
      }
    }

    const profile: TeamProfileData = {
      matches: mergedMatches,
      players,
      venue,
      coach,
      founded,
      country,
      rosterSource,
    };

    if (apiMatches.length > 0 || apiPlayers.length > 0) {
      TEAM_PROFILE_CACHE.set(cacheKey, { ts: Date.now(), data: profile });
    }

    return profile;
  },

  /**
   * Previa de un partido: forma reciente de ambos equipos y cara a cara.
   * Usa PandaScore (esports) o Football-Data (fútbol) según el partido y los
   * tokens disponibles. Devuelve null si no hay fuente aplicable.
   */
  async fetchMatchPreview(
    match: Match,
    tokens: { pandaToken?: string; footballToken?: string }
  ): Promise<MatchPreviewData | null> {
    if (!match || match.teamA?.id == null || match.teamB?.id == null) return null;

    const cacheKey =
      match.game === 'FÚTBOL'
        ? `foot-${match.id}`
        : `panda-${match.teamA.id}-${match.teamB.id}`;
    const cached = MATCH_PREVIEW_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.ts < MATCH_PREVIEW_TTL_MS) return cached.data;

    let data: MatchPreviewData | null = null;
    if (match.game === 'FÚTBOL') {
      const token = (tokens.footballToken || '').trim();
      if (!token) return null;
      data = await this.fetchFootballPreview(match, token);
    } else {
      const token = (tokens.pandaToken || '').trim();
      if (!token) return null;
      data = await this.fetchPandaPreview(match, token);
    }

    if (data) MATCH_PREVIEW_CACHE.set(cacheKey, { ts: Date.now(), data });
    return data;
  },

  /** Previa con PandaScore: últimos partidos de cada equipo + cruces entre ambos. */
  async fetchPandaPreview(match: Match, token: string): Promise<MatchPreviewData | null> {
    const teamAId = match.teamA.id!;
    const teamBId = match.teamB.id!;
    try {
      const [rawA, rawB] = await Promise.all([
        fetchPandaEndpoint(
          token,
          `/matches?filter[opponent_id]=${teamAId}&filter[status]=finished&sort=-begin_at&per_page=50`
        ),
        fetchPandaEndpoint(
          token,
          `/matches?filter[opponent_id]=${teamBId}&filter[status]=finished&sort=-begin_at&per_page=50`
        ),
      ]);

      const formA = (rawA ?? [])
        .slice(0, 5)
        .map((r) => toPandaFormEntry(r, teamAId))
        .filter((e): e is TeamFormEntry => Boolean(e));
      const formB = (rawB ?? [])
        .slice(0, 5)
        .map((r) => toPandaFormEntry(r, teamBId))
        .filter((e): e is TeamFormEntry => Boolean(e));
      const h2h = (rawA ?? [])
        .filter((r) => (r.opponents || []).some((o: any) => o?.opponent?.id === teamBId))
        .slice(0, 5)
        .map((r) => toPandaH2HEntry(r, teamAId, teamBId))
        .filter((e): e is HeadToHeadEntry => Boolean(e));

      if (formA.length === 0 && formB.length === 0 && h2h.length === 0) return null;
      return { formA, formB, h2h };
    } catch (err) {
      console.warn('Error consultando la previa (PandaScore):', err);
      return null;
    }
  },

  /** Previa con Football-Data: forma de ambos equipos + H2H del partido. */
  async fetchFootballPreview(match: Match, token: string): Promise<MatchPreviewData | null> {
    const teamAId = match.teamA.id!;
    const teamBId = match.teamB.id!;
    const rawMatchId = String(match.id).replace(/^foot-/, '');
    const today = new Date().toISOString().split('T')[0];
    const from = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    try {
      const [formARes, formBRes, h2hRes] = await Promise.all([
        fetchFootballEndpoint(token, `/v4/teams/${teamAId}/matches?status=FINISHED&dateFrom=${from}&dateTo=${today}`),
        fetchFootballEndpoint(token, `/v4/teams/${teamBId}/matches?status=FINISHED&dateFrom=${from}&dateTo=${today}`),
        fetchFootballEndpoint(token, `/v4/matches/${rawMatchId}/head2head?limit=10`),
      ]);

      // Ordenar en cliente por fecha descendente (la API no garantiza orden).
      const recentFirst = (res: any) =>
        [...((res?.matches as any[]) || [])].sort(
          (x, y) => new Date(y.utcDate).getTime() - new Date(x.utcDate).getTime()
        );

      const formA = recentFirst(formARes)
        .slice(0, 5)
        .map((r) => toFootballFormEntry(r, teamAId))
        .filter((e): e is TeamFormEntry => Boolean(e));
      const formB = recentFirst(formBRes)
        .slice(0, 5)
        .map((r) => toFootballFormEntry(r, teamBId))
        .filter((e): e is TeamFormEntry => Boolean(e));
      const h2h = recentFirst(h2hRes)
        .slice(0, 5)
        .map((r) => toFootballH2HEntry(r))
        .filter((e): e is HeadToHeadEntry => Boolean(e));

      if (formA.length === 0 && formB.length === 0 && h2h.length === 0) return null;
      return { formA, formB, h2h };
    } catch (err) {
      console.warn('Error consultando la previa (Football-Data):', err);
      return null;
    }
  },

  async fetchFootball(token: string): Promise<Match[]> {
    const cleanToken = token.trim();
    if (!cleanToken) return [];

    let data: any = null;
    // Distingue "la API no respondió" (error) de "respondió sin partidos"
    // (válido): sin esto, un corte de red se veía como una lista vacía y podía
    // borrar la caché buena de la app.
    let primaryFailed = false;
    let fallbackResponded = false;
    const isWeb = Platform.OS === 'web';

    // Rango dinámico de 9 días: desde 3 días atrás (resultados recientes) hasta 6 días adelante (próximos)
    const now = new Date();
    const pastDate = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const futureDate = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000);
    const dateFrom = pastDate.toISOString().split('T')[0];
    const dateTo = futureDate.toISOString().split('T')[0];

    const matchPath = `/v4/matches?dateFrom=${dateFrom}&dateTo=${dateTo}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    // 1. En navegador web, consultar proxy local
    if (isWeb) {
      try {
        const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(matchPath)}`;
        const res = await fetch(proxyUrl, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          data = await res.json();
        }
      } catch (proxyErr) {
        console.warn('Proxy local Football-Data falló:', proxyErr);
      }
    }

    // 2. Llamada directa si no estamos en web o si el proxy no respondió
    if (!data) {
      try {
        const res = await fetch(`https://api.football-data.org${matchPath}`, {
          signal: controller.signal,
          headers: {
            'X-Auth-Token': cleanToken,
            Accept: 'application/json',
          },
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          data = await res.json();
        }
      } catch (directErr) {
        console.warn('Llamada directa Football-Data falló:', directErr);
      }
    }

    if (!data) primaryFailed = true;

    let rawMatches = data && Array.isArray(data.matches) ? data.matches : [];

    // 3. Fallback inteligente de competición:
    // Si no hay partidos en la ventana de 9 días (p.ej. parón de selecciones o liga sin partidos hoy),
    // consultar los partidos de LaLiga EA Sports (PD) directamente para asegurar que siempre haya partidos reales.
    if (rawMatches.length === 0) {
      const laLigaPath = `/v4/competitions/PD/matches`;
      let laLigaData: any = null;

      if (isWeb) {
        try {
          const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(laLigaPath)}`;
          const res = await fetch(proxyUrl);
          if (res.ok) laLigaData = await res.json();
        } catch {}
      }

      if (!laLigaData) {
        try {
          const res = await fetch(`https://api.football-data.org${laLigaPath}`, {
            headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
          });
          if (res.ok) laLigaData = await res.json();
        } catch {}
      }

      if (laLigaData && Array.isArray(laLigaData.matches)) {
        fallbackResponded = true;
        // Combinar partidos en vivo, los 15 más recientes finalizados y los 15 próximos
        const live = laLigaData.matches.filter((m: any) => m.status === 'IN_PLAY' || m.status === 'PAUSED');
        const finished = laLigaData.matches.filter((m: any) => m.status === 'FINISHED').slice(-15);
        const upcoming = laLigaData.matches.filter((m: any) => m.status === 'TIMED' || m.status === 'SCHEDULED').slice(0, 15);
        rawMatches = [...live, ...upcoming, ...finished];
      }
    }

    if (primaryFailed && !fallbackResponded && rawMatches.length === 0) {
      throw new Error('Football-Data no respondió');
    }

    return rawMatches.map(mapFootballDataMatch);
  },

  /**
   * Goles reales (minuto + goleador) de un partido de Football-Data. Se pide el
   * detalle `/v4/matches/{id}` solo cuando hace falta (cambió el marcador y el
   * partido interesa para las alertas), porque el listado no trae los goles.
   * Devuelve [] si no hay goles y null si la consulta falló (para reintentar).
   * No usa caché: cada llamada debe ver el último gol al instante.
   */
  async fetchFootballMatchGoals(
    rawMatchId: string | number,
    token: string
  ): Promise<MatchGoal[] | null> {
    const data = await requestFootballMatchDetail(rawMatchId, token);
    if (!data) return null;
    return mapFootballGoals(data);
  },

  /**
   * Detalle ampliado de un partido de fútbol para la pestaña Stats: minuto de
   * juego, goles, tarjetas, cambios, alineaciones y estadísticas de equipo.
   * Cacheado en memoria (los partidos en directo caducan pronto; los
   * finalizados aguantan minutos) para no repetir consultas al abrir la ficha.
   * Devuelve null si la consulta falló y no había caché previa.
   */
  async fetchFootballMatchDetail(
    rawMatchId: string | number,
    token: string,
    force = false
  ): Promise<FootballMatchDetail | null> {
    const key = String(rawMatchId);
    const cached = FOOTBALL_DETAIL_CACHE.get(key);
    const now = Date.now();

    if (!force && cached) {
      const ttl = cached.live ? FOOTBALL_DETAIL_LIVE_TTL_MS : FOOTBALL_DETAIL_STATIC_TTL_MS;
      if (now - cached.ts < ttl) return cached.detail;
    }

    const data = await requestFootballMatchDetail(rawMatchId, token);
    if (!data) return cached ? cached.detail : null;

    const detail = mapFootballMatchDetail(data);
    const live = data.status === 'IN_PLAY' || data.status === 'PAUSED';
    FOOTBALL_DETAIL_CACHE.set(key, { ts: now, live, detail });
    if (FOOTBALL_DETAIL_CACHE.size > 120) {
      const oldest = FOOTBALL_DETAIL_CACHE.keys().next().value;
      if (oldest) FOOTBALL_DETAIL_CACHE.delete(oldest);
    }
    return detail;
  },

  /**
   * Descarga la temporada completa de una competición de fútbol concreta
   * (Football-Data.org) para la pestaña de partidos del torneo.
   */
  async fetchFootballCompetitionMatches(
    competitionCode: string,
    token: string,
    season?: string
  ): Promise<Match[]> {
    const cleanToken = token.trim();
    if (!cleanToken || !competitionCode) return [];

    const isWeb = Platform.OS === 'web';
    const seasonMatch = (season || '').match(/\b(20\d{2})\b/);
    const query = seasonMatch ? `?season=${seasonMatch[1]}` : '';
    const path = `/v4/competitions/${encodeURIComponent(competitionCode)}/matches${query}`;
    let data: any = null;

    if (isWeb) {
      try {
        const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
        const res = await fetch(proxyUrl);
        if (res.ok) data = await res.json();
      } catch (e) {
        console.warn('Proxy local Football-Data (competición) falló:', e);
      }
    }

    if (!data) {
      try {
        const res = await fetch(`https://api.football-data.org${path}`, {
          headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
        });
        if (res.ok) data = await res.json();
      } catch (e) {
        console.warn('Llamada directa Football-Data (competición) falló:', e);
      }
    }

    const rawMatches: any[] = data && Array.isArray(data.matches) ? data.matches : [];
    const mapped: Match[] = rawMatches.map(mapFootballDataMatch);

    // Una temporada completa (300+ partidos) hacía la pestaña de partidos muy
    // lenta. Se limita a una ventana útil: directos + próximos + resultados
    // recientes. La clasificación y los participantes usan endpoints aparte.
    const byDateAsc = (a: Match, b: Match) =>
      new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime();
    const byDateDesc = (a: Match, b: Match) =>
      new Date(b.startTimeIso).getTime() - new Date(a.startTimeIso).getTime();

    const live = mapped.filter((m) => m.status === 'LIVE');
    const upcoming = mapped
      .filter((m) => m.status === 'UPCOMING')
      .sort(byDateAsc)
      .slice(0, 20);
    const finished = mapped
      .filter((m) => m.status === 'FINISHED')
      .sort(byDateDesc)
      .slice(0, 20);

    return [...live, ...upcoming, ...finished];
  },

  async fetchLiveVlrMatches(): Promise<Match[]> {
    if (Date.now() < VLR_COOLDOWN_UNTIL) {
      throw new Error('VLR: en espera tras un fallo anterior');
    }

    const isWeb = Platform.OS === 'web';
    const baseUrl = isWeb ? '/api/proxy/vlr?url=' : '';
    const vlrMatchesUrl = isWeb
      ? `${baseUrl}${encodeURIComponent('https://www.vlr.gg/matches')}`
      : 'https://www.vlr.gg/matches';

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(vlrMatchesUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        VLR_COOLDOWN_UNTIL = Date.now() + VLR_COOLDOWN_MS;
        throw new Error(`VLR: HTTP ${res.status}`);
      }
      const html = await res.text();

      // Cloudflare devuelve 200 con una página de challenge: no es un listado.
      if (/Just a moment|cf-chl|Attention Required|Checking your browser/i.test(html)) {
        VLR_COOLDOWN_UNTIL = Date.now() + VLR_COOLDOWN_MS;
        throw new Error('VLR: bloqueado por Cloudflare');
      }

      // Buscar bloques de partidos marcados como mod-live o LIVE
      const liveItems: { href: string; teams: string[]; league?: string; series?: string }[] = [];
      const chunks = html.split(/<a[^>]+href="(\/[0-9]+\/[^"]+)"[^>]*class="[^"]*match-item[^"]*"[^>]*>/i);
      for (let i = 1; i < chunks.length; i += 2) {
        const href = chunks[i];
        const chunk = chunks[i + 1] || '';
        if (chunk.includes('mod-live') || chunk.includes('LIVE')) {
          const teams = [...chunk.matchAll(/<div class="match-item-vs-team-name"[^>]*>([\s\S]*?)<\/div>/g)]
            .map((m) => m[1].replace(/<[^>]+>/g, '').trim())
            .filter(Boolean);

          // El bloque del evento anida la fase/serie en un div interno
          // (`match-item-event-series`). Si se captura el primer `</div>` se guarda
          // la serie ("Playoffs-Upper Quarterfinals") como nombre del torneo y el
          // partido deja de casar con los favoritos del usuario. Se extrae primero
          // la serie, se elimina del bloque y el resto es el torneo real
          // ("Valorant Champions 2026").
          const seriesMatch = chunk.match(
            /<div class="match-item-event-series[^"]*"[^>]*>([\s\S]*?)<\/div>/i
          );
          const series = seriesMatch ? cleanVlrText(seriesMatch[1]) : undefined;
          const chunkWithoutSeries = seriesMatch ? chunk.replace(seriesMatch[0], '') : chunk;
          const eventMatch = chunkWithoutSeries.match(/<div class="match-item-event[^"]*"[^>]*>([\s\S]*?)<\/div>/);
          const league = eventMatch ? cleanVlrText(eventMatch[1]) : series || 'VCT Valorant';
          liveItems.push({ href, teams, league, series });
        }
      }

      if (liveItems.length === 0) return [];

      // Descargar detalles de las partidas en directo en paralelo (máximo 4 simultáneas)
      const detailPromises = liveItems.slice(0, 4).map(async (item) => {
        try {
          const detailUrl = isWeb
            ? `${baseUrl}${encodeURIComponent(`https://www.vlr.gg${item.href}`)}`
            : `https://www.vlr.gg${item.href}`;

          const dController = new AbortController();
          const dTimeout = setTimeout(() => dController.abort(), 3000);
          const dRes = await fetch(detailUrl, {
            signal: dController.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
              Accept: 'text/html',
            },
          });
          clearTimeout(dTimeout);
          if (!dRes.ok) return null;
          const dHtml = await dRes.text();

          let nameA = item.teams[0];
          let nameB = item.teams[1];
          if (!nameA || !nameB) {
            const teamAHeader = dHtml.match(/<a[^>]+class="match-header-link wf-link-hover mod-1"[^>]*>([\s\S]*?)<\/a>/i);
            const teamBHeader = dHtml.match(/<a[^>]+class="match-header-link wf-link-hover mod-2"[^>]*>([\s\S]*?)<\/a>/i);
            if (teamAHeader) nameA = teamAHeader[1].replace(/<[^>]+>/g, '').trim();
            if (teamBHeader) nameB = teamBHeader[1].replace(/<[^>]+>/g, '').trim();
          }
          if (!nameA || !nameB) return null;

          // Marcador de serie (mapas ganados)
          let seriesA = 0;
          let seriesB = 0;
          const scoreMatch = dHtml.match(
            /<div class="match-header-vs-score">[\s\S]*?<span[^>]*>\s*([0-9]+)\s*<\/span>[\s\S]*?<span class="match-header-vs-score-colon">[\s\S]*?<span[^>]*>\s*([0-9]+)\s*<\/span>/i
          );
          if (scoreMatch) {
            seriesA = parseInt(scoreMatch[1], 10) || 0;
            seriesB = parseInt(scoreMatch[2], 10) || 0;
          }

          // Mapas y marcadores de rondas
          const gameHeaders = dHtml.split(/class="vm-stats-game-header"/i);
          const gamesBreakdown: MatchMapGame[] = [];
          let currentLiveMap: { mapName: string; scoreA: number; scoreB: number; mapNumber: number } | null = null;

          for (let g = 1; g < gameHeaders.length; g++) {
            const gChunk = gameHeaders[g];
            const mapMatch = gChunk.match(/class="map"[^>]*>[\s\S]*?<span[^>]*>\s*([A-Za-z0-9]+)/i);
            const leftScore = gChunk.match(/<div class="team">[\s\S]*?<div class="score[^"]*"[^>]*>\s*([0-9]+)\s*<\/div>/i);
            const rightScore = gChunk.match(/<div class="team mod-right">[\s\S]*?<div class="score[^"]*"[^>]*>\s*([0-9]+)\s*<\/div>/i);

            const mapName = mapMatch ? mapMatch[1].trim() : `Mapa ${g}`;
            const sA = leftScore ? parseInt(leftScore[1], 10) : 0;
            const sB = rightScore ? parseInt(rightScore[1], 10) : 0;

            let mapStatus: 'finished' | 'running' | 'not_started' = 'not_started';
            let winnerTeam: 'A' | 'B' | undefined;

            if (sA >= 13 && sA - sB >= 2) {
              mapStatus = 'finished';
              winnerTeam = 'A';
            } else if (sB >= 13 && sB - sA >= 2) {
              mapStatus = 'finished';
              winnerTeam = 'B';
            } else if (sA > 0 || sB > 0 || (!currentLiveMap && g === 1)) {
              mapStatus = 'running';
              if (!currentLiveMap) {
                currentLiveMap = { mapName, scoreA: sA, scoreB: sB, mapNumber: g };
              }
            }

            gamesBreakdown.push({
              position: g,
              mapName,
              status: mapStatus,
              winnerTeam,
              scoreA: sA,
              scoreB: sB,
            });
          }

          // Computar victorias de mapa en la serie si el marcador de cabecera venía en 0 o incompleto
          const finishedA = gamesBreakdown.filter((g) => g.winnerTeam === 'A').length;
          const finishedB = gamesBreakdown.filter((g) => g.winnerTeam === 'B').length;
          seriesA = Math.max(seriesA, finishedA);
          seriesB = Math.max(seriesB, finishedB);

          // Si no hay ningún mapa en curso (p. ej. acaba de terminar un mapa y el
          // siguiente aún no ha empezado) no se inventa un marcador de rondas: antes
          // se reutilizaba el del último mapa terminado (13-8) y se confundía con el
          // tanteo de mapas de la serie (1-0).
          if (!currentLiveMap) {
            const runningNow = gamesBreakdown.find((g) => g.status === 'running');
            if (runningNow) {
              const parsedA =
                typeof runningNow.scoreA === 'number' ? runningNow.scoreA : parseInt(String(runningNow.scoreA), 10);
              const parsedB =
                typeof runningNow.scoreB === 'number' ? runningNow.scoreB : parseInt(String(runningNow.scoreB), 10);
              currentLiveMap = {
                mapName: runningNow.mapName || 'Mapa 1',
                scoreA: isNaN(parsedA) ? 0 : parsedA,
                scoreB: isNaN(parsedB) ? 0 : parsedB,
                mapNumber: runningNow.position || 1,
              };
            }
          }

          const liveScoreStr = currentLiveMap
            ? `${currentLiveMap.mapName}: ${currentLiveMap.scoreA}-${currentLiveMap.scoreB}`
            : 'En directo';

          const matchObj: Match = {
            id: `vlr-live-${item.href.replace(/[^a-zA-Z0-9]/g, '-')}`,
            game: 'VALORANT',
            league: item.league || 'VCT Valorant Champions Tour',
            status: 'LIVE',
            timeInfo: 'EN DIRECTO',
            startTimeIso: new Date().toISOString(),
            tier: resolveTournamentTier('VALORANT', item.league, item.series),
            region: resolveMatchRegion('VALORANT', item.league, item.series),
            masterTournamentId:
              resolveMasterTournamentId('VALORANT', item.league, item.series) || undefined,
            teamA: {
              name: nameA,
              shortName: nameA.slice(0, 4).toUpperCase(),
              score: seriesA,
              players: getKnownTeamRoster(nameA, 'VALORANT'),
            },
            teamB: {
              name: nameB,
              shortName: nameB.slice(0, 4).toUpperCase(),
              score: seriesB,
              players: getKnownTeamRoster(nameB, 'VALORANT'),
            },
            liveRoundScore: currentLiveMap
              ? {
                  scoreA: currentLiveMap.scoreA,
                  scoreB: currentLiveMap.scoreB,
                  mapName: currentLiveMap.mapName,
                  mapNumber: currentLiveMap.mapNumber,
                  roundOrTime: liveScoreStr,
                }
              : undefined,
            details: {
              // La fase/serie real del partido ("Playoffs-Upper Quarterfinals") va
              // aparte; el torneo ya va en `league`.
              tournamentStage: item.series || item.league,
              bestOf: gamesBreakdown.length || 3,
              roundOrMap: undefined,
              streams: getDefaultStreams('VALORANT', item.league),
              gamesBreakdown,
              rosterA: { teamName: nameA, players: getKnownTeamRoster(nameA, 'VALORANT') },
              rosterB: { teamName: nameB, players: getKnownTeamRoster(nameB, 'VALORANT') },
            },
          };
          return matchObj;
        } catch (err) {
          console.warn('Error fetching VLR match detail:', err);
          return null;
        }
      });

      const parsedMatches = (await Promise.all(detailPromises)).filter(Boolean) as Match[];
      return parsedMatches;
    } catch (e) {
      VLR_COOLDOWN_UNTIL = Date.now() + VLR_COOLDOWN_MS;
      // Se relanza para que la carga principal marque la fuente en error (y no
      // confunda un fallo de red con "no hay partidos en directo").
      throw e;
    }
  },

  // Métodos de diagnóstico para probar credenciales en la pestaña de APIs
  async testPandaScore(token: string): Promise<{ success: boolean; message: string; count?: number }> {
    try {
      const cleanToken = token.trim();
      if (!cleanToken) return { success: false, message: 'El token está vacío.' };

      let data: any = null;
      let status: number | null = null;

      try {
        const url = `https://api.pandascore.co/matches/upcoming?token=${encodeURIComponent(cleanToken)}&per_page=10`;
        const res = await fetch(url);
        status = res.status;
        if (res.ok) data = await res.json();
      } catch {}

      if (!data && Platform.OS === 'web') {
        try {
          const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent('/matches/upcoming?per_page=10')}`;
          const res = await fetch(proxyUrl);
          status = res.status;
          if (res.ok) data = await res.json();
        } catch {}
      }

      if (data && Array.isArray(data)) {
        return {
          success: true,
          message: `Conexión verificada con PandaScore (${data.length} partidos próximos y en vivo activos).`,
          count: data.length,
        };
      }

      if (status === 401) return { success: false, message: 'Token de PandaScore no válido o revocado (HTTP 401).' };
      if (status === 403) return { success: false, message: 'Acceso no autorizado en PandaScore (HTTP 403).' };
      return { success: false, message: `Error HTTP ${status || 'desconocido'} al conectar con PandaScore.` };
    } catch (err: any) {
      return { success: false, message: `Error de red: ${err.message || 'No se pudo conectar'}` };
    }
  },

  async testFootball(token: string): Promise<{ success: boolean; message: string; count?: number }> {
    try {
      const cleanToken = token.trim();
      if (!cleanToken) return { success: false, message: 'El token está vacío.' };

      const now = new Date();
      const pastDate = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
      const futureDate = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000);
      const matchPath = `/v4/matches?dateFrom=${pastDate.toISOString().split('T')[0]}&dateTo=${futureDate.toISOString().split('T')[0]}`;

      let data: any = null;
      let status: number | null = null;

      if (Platform.OS === 'web') {
        try {
          const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(matchPath)}`;
          const res = await fetch(proxyUrl);
          status = res.status;
          if (res.ok) data = await res.json();
        } catch {}
      }

      if (!data) {
        try {
          const res = await fetch(`https://api.football-data.org${matchPath}`, {
            headers: { 'X-Auth-Token': cleanToken, Accept: 'application/json' },
          });
          status = res.status;
          if (res.ok) data = await res.json();
        } catch {}
      }

      if (data && Array.isArray(data.matches)) {
        const count = data.matches.length;
        if (count > 0) {
          return {
            success: true,
            message: `Conexión verificada con Football-Data.org (${count} partidos de fútbol encontrados).`,
            count,
          };
        } else {
          return {
            success: true,
            message: `Token válido verificado (Sin partidos en la ventana actual, se cargará LaLiga de respaldo).`,
            count: 0,
          };
        }
      }

      if (status === 403) return { success: false, message: 'Token de Football-Data no válido o sin permisos (HTTP 403).' };
      if (status === 400) return { success: false, message: 'Petición rechazada por Football-Data (HTTP 400).' };
      return { success: false, message: `Error HTTP ${status || 'desconocido'} en Football-Data.` };
    } catch (err: any) {
      return { success: false, message: `Error de red: ${err.message || 'No se pudo conectar'}` };
    }
  },

  /**
   * Obtiene la plantilla oficial de jugadores de un equipo de PandaScore si no está en caché.
   */
  async fetchTeamRoster(teamId: number | string, token?: string): Promise<PlayerInfo[]> {
    if (!teamId) return [];
    if (ROSTER_CACHE.has(teamId)) {
      return ROSTER_CACHE.get(teamId)!;
    }
    const cleanToken = (token || '').trim();
    if (!cleanToken) return [];

    let data: any = null;
    const path = `/teams/${teamId}`;

    // 1. En web, probar proxy local
    if (Platform.OS === 'web') {
      try {
        const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanToken)}&path=${encodeURIComponent(path)}`;
        const res = await fetch(proxyUrl);
        if (res.ok) data = await res.json();
      } catch {}
    }

    // 2. Fetch directo si no estamos en web o falló proxy
    if (!data) {
      try {
        const url = `https://api.pandascore.co${path}?token=${encodeURIComponent(cleanToken)}`;
        const res = await fetch(url);
        if (res.ok) data = await res.json();
      } catch {}
    }

    if (data && Array.isArray(data.players) && data.players.length > 0) {
      const players: PlayerInfo[] = data.players.map((p: any) => ({
        id: String(p.id),
        name: [p.first_name, p.last_name].filter(Boolean).join(' ') || p.name || 'Jugador',
        nickname: p.name || 'Player',
        role: p.role || undefined,
        nationality: p.nationality || undefined,
        photoUrl: p.image_url || undefined,
      }));
      ROSTER_CACHE.set(teamId, players);
      return players;
    }

    return [];
  },

  /**
   * Obtiene el catálogo de torneos filtrado por búsqueda, deporte, tier y región.
   */
  getTournamentsCatalog(filters?: {
    query?: string;
    game?: SportCategory | 'TODOS';
    tier?: TournamentTier | 'TODOS';
    region?: MatchRegion | 'TODOS';
    favorites?: string[];
  }): TournamentItem[] {
    const q = (filters?.query || '').toLowerCase().trim();
    const game = filters?.game || 'TODOS';
    const tier = filters?.tier || 'TODOS';
    const region = filters?.region || 'TODOS';
    const favs = filters?.favorites || [];

    return MASTER_TOURNAMENTS.map((t) => ({
      ...t,
      season: inferTournamentSeason(t.game, t.name, t.season),
      isFav: isTournamentItemFavorite(t, favs),
    })).filter((t) => {
      if (game !== 'TODOS' && t.game !== game) return false;
      if (tier !== 'TODOS' && t.tier !== tier) return false;
      if (region !== 'TODOS' && t.region !== region) return false;
      if (q) {
        // Coincidencia por palabras: "demacia cup 2026" encuentra "Demacia Cup"
        // aunque el nombre del torneo no incluya el año (la temporada sí lo tiene).
        const haystack = `${t.name} ${t.shortName || ''} ${t.description || ''} ${t.country || ''} ${t.slug || ''} ${t.season || ''}`.toLowerCase();
        const tokens = q.split(/\s+/).filter(Boolean);
        if (!tokens.every((tok) => haystack.includes(tok))) return false;
      }
      return true;
    });
  },

  /**
   * Obtiene el catálogo de equipos filtrado por búsqueda, deporte, región y favoritos.
   */
  getTeamsCatalog(filters?: {
    query?: string;
    game?: SportCategory | 'TODOS';
    region?: MatchRegion | 'TODOS';
    favorites?: string[];
  }): TeamCatalogItem[] {
    const q = (filters?.query || '').toLowerCase().trim();
    const game = filters?.game || 'TODOS';
    const region = filters?.region || 'TODOS';
    const favs = filters?.favorites || [];

    return MASTER_TEAMS.map((team) => ({
      ...team,
      isFav: isTeamFavorite(team.name, team.shortName, favs, team.id),
    })).filter((team) => {
      if (game !== 'TODOS' && team.game !== game) return false;
      if (region !== 'TODOS' && team.region !== region) return false;
      if (q) {
        const matchesName = team.name.toLowerCase().includes(q);
        const matchesShort = (team.shortName || '').toLowerCase().includes(q);
        const matchesLoc = (team.location || '').toLowerCase().includes(q);
        if (!matchesName && !matchesShort && !matchesLoc) return false;
      }
      return true;
    });
  },

  /**
   * Búsqueda en vivo de torneos / competiciones adicionales en PandaScore o Football-Data.
   */
  async searchOnlineTournaments(
    query: string,
    pandaToken?: string,
    footballToken?: string
  ): Promise<TournamentItem[]> {
    const q = (query || '').trim();
    if (!q || q.length < 2) return [];

    const results: TournamentItem[] = [];
    const seenIds = new Set<string>();
    const seenExternalKeys = new Set<string>();
    const cleanPanda = (pandaToken || '').trim();

    if (cleanPanda) {
      try {
        const path = `/leagues?search[name]=${encodeURIComponent(q)}&per_page=50`;
        let data: any = null;

        if (Platform.OS === 'web') {
          try {
            const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanPanda)}&path=${encodeURIComponent(path)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) data = await res.json();
          } catch {}
        }

        if (!data) {
          const url = `https://api.pandascore.co${path}&token=${encodeURIComponent(cleanPanda)}`;
          const res = await fetch(url);
          if (res.ok) data = await res.json();
        }

        if (data && Array.isArray(data)) {
          for (const item of data) {
            const category = detectEsportCategory(item.videogame?.slug, item.videogame?.name);
            if (category) {
              const tier = resolveTournamentTier(category, item.name);
              const region = resolveMatchRegion(category, item.name);

              let shortName = item.name.length <= 8 ? item.name : item.name.slice(0, 8);
              if (item.slug) {
                const cleanSlug = item.slug.replace(/^(league-of-legends|valorant|cs-go|cs2|rainbow-six|dota-2)-/, '');
                const firstPart = cleanSlug.split('-')?.[0];
                if (firstPart && firstPart.length >= 2) {
                  shortName = firstPart.toUpperCase();
                }
              }

              // Si la liga online es en realidad un torneo del catálogo maestro
              // (p. ej. "Demacia Cup"), se devuelve con el ID maestro: así la estrella,
              // los favoritos y los partidos del feed casan entre sí.
              const master = findMasterTournamentForLeague(category, item.id, item.name, item.slug);
              const resolvedId = master ? master.id : `panda-league-${item.id}`;
              const extKey = item.id !== undefined && item.id !== null ? `${category}::${item.id}` : '';
              if (seenIds.has(resolvedId)) {
                const existing = results.find((r) => r.id === resolvedId);
                if (existing) {
                  if (!existing.logo && item.image_url) existing.logo = item.image_url;
                  if (!existing.leagueId && item.id) existing.leagueId = item.id;
                }
                continue;
              }
              if (extKey && seenExternalKeys.has(extKey)) continue;
              seenIds.add(resolvedId);
              if (extKey) seenExternalKeys.add(extKey);

              results.push({
                id: resolvedId,
                name: master ? master.name : item.name,
                shortName,
                slug: item.slug,
                logo: item.image_url || master?.logo,
                game: category,
                tier,
                region,
                leagueId: item.id,
                externalId: item.id,
                season: inferTournamentSeason(category, item.name),
                description:
                  master?.description ||
                  (item.videogame?.name ? `Competición de ${item.videogame.name}` : undefined),
              });
            }
          }
        }
      } catch (err) {
        console.warn('Error searching PandaScore online leagues:', err);
      }
    }

    // Football-Data.org: la API no tiene búsqueda por nombre, así que se descarga el
    // listado de competiciones y se filtra en cliente.
    const cleanFootball = (footballToken || '').trim();
    if (cleanFootball) {
      try {
        const path = '/v4/competitions';
        let data: any = null;

        if (Platform.OS === 'web') {
          try {
            const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanFootball)}&path=${encodeURIComponent(path)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) data = await res.json();
          } catch {}
        }

        if (!data) {
          const res = await fetch(`https://api.football-data.org${path}`, {
            headers: { 'X-Auth-Token': cleanFootball, Accept: 'application/json' },
          });
          if (res.ok) data = await res.json();
        }

        const competitions = data && Array.isArray(data.competitions) ? data.competitions : [];
        const qLowerComp = q.toLowerCase();
        for (const comp of competitions) {
          const name = (comp?.name || '').trim();
          if (!name || !name.toLowerCase().includes(qLowerComp)) continue;

          const compCodeUpper = typeof comp.code === 'string' ? comp.code.toUpperCase().trim() : '';
          const compNameNorm = normalizeAscii(name);

          // Evitar duplicar competiciones que ya existen en el catálogo maestro
          // (por código oficial, p. ej. PD, o por nombre normalizado).
          if (
            MASTER_TOURNAMENTS.some(
              (t) =>
                t.game === 'FÚTBOL' &&
                ((compCodeUpper &&
                  t.externalId &&
                  String(t.externalId).toUpperCase().trim() === compCodeUpper) ||
                  normalizeAscii(t.name) === compNameNorm)
            )
          ) {
            continue;
          }

          const resolvedId = `football-comp-${comp.id}`;
          const extKey = compCodeUpper ? `FÚTBOL::${compCodeUpper}` : `FÚTBOL::${comp.id}`;
          if (seenIds.has(resolvedId) || seenExternalKeys.has(extKey)) continue;
          seenIds.add(resolvedId);
          seenExternalKeys.add(extKey);

          // Temporada real de la competición según sus fechas de inicio/fin.
          const seasonStart = (comp.currentSeason?.startDate || '').slice(0, 4);
          const seasonEnd = (comp.currentSeason?.endDate || '').slice(0, 4);
          const season =
            seasonStart && seasonEnd
              ? seasonStart === seasonEnd
                ? seasonStart
                : `${seasonStart}/${seasonEnd}`
              : inferTournamentSeason('FÚTBOL', name);

          results.push({
            id: resolvedId,
            name,
            shortName: typeof comp.code === 'string' && comp.code.length <= 8 ? comp.code : undefined,
            logo: comp.emblem || undefined,
            game: 'FÚTBOL',
            tier: resolveTournamentTier('FÚTBOL', name, undefined, comp.code),
            region: resolveMatchRegion('FÚTBOL', name, undefined, undefined, undefined, comp.area?.code),
            externalId: comp.code || comp.id,
            season,
            description: comp.area?.name ? `Competición de ${comp.area.name}` : undefined,
          });
        }
      } catch (err) {
        console.warn('Error searching Football-Data online competitions:', err);
      }
    }

    // Priorizar coincidencias exactas arriba
    const qLower = q.toLowerCase();
    results.sort((a, b) => {
      const aExact = a.name.toLowerCase() === qLower || (a.shortName && a.shortName.toLowerCase() === qLower);
      const bExact = b.name.toLowerCase() === qLower || (b.shortName && b.shortName.toLowerCase() === qLower);
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;
      return 0;
    });

    return results;
  },

  /**
   * Búsqueda en vivo de equipos adicionales en PandaScore (esports) y
   * Football-Data.org (clubes de fútbol).
   */
  async searchOnlineTeams(
    query: string,
    pandaToken?: string,
    footballToken?: string
  ): Promise<TeamCatalogItem[]> {
    const q = (query || '').trim();
    if (!q || q.length < 2) return [];

    const results: TeamCatalogItem[] = [];
    const cleanPanda = (pandaToken || '').trim();
    const cleanFootball = (footballToken || '').trim();

    if (cleanPanda) {
      try {
        const path = `/teams?search[name]=${encodeURIComponent(q)}&per_page=50`;
        let data: any = null;

        if (Platform.OS === 'web') {
          try {
            const proxyUrl = `/api/proxy/pandascore?token=${encodeURIComponent(cleanPanda)}&path=${encodeURIComponent(path)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) data = await res.json();
          } catch {}
        }

        if (!data) {
          const url = `https://api.pandascore.co${path}&token=${encodeURIComponent(cleanPanda)}`;
          const res = await fetch(url);
          if (res.ok) data = await res.json();
        }

        if (data && Array.isArray(data)) {
          for (const item of data) {
            const category = detectEsportCategory(item.current_videogame?.slug, item.current_videogame?.name) || 'VALORANT';
            results.push({
              id: `panda-team-${item.id}`,
              name: item.name,
              shortName: item.acronym || item.name.slice(0, 4).toUpperCase(),
              logo: item.image_url || undefined,
              game: category,
              externalId: item.id,
              location: item.location || undefined,
            });
          }
        }
      } catch (err) {
        console.warn('Error searching online teams:', err);
      }
    }

    // Football-Data.org: búsqueda de clubes por nombre. Se verifica en cliente
    // (por si el endpoint ignora el filtro) y se descartan los equipos que ya
    // están en el catálogo maestro.
    if (cleanFootball) {
      try {
        const path = `/v4/teams?name=${encodeURIComponent(q)}&limit=50`;
        let data: any = null;

        if (Platform.OS === 'web') {
          try {
            const proxyUrl = `/api/proxy/football?token=${encodeURIComponent(cleanFootball)}&path=${encodeURIComponent(path)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) data = await res.json();
          } catch {}
        }

        if (!data) {
          const res = await fetch(`https://api.football-data.org${path}`, {
            headers: { 'X-Auth-Token': cleanFootball, Accept: 'application/json' },
          });
          if (res.ok) data = await res.json();
        }

        const teams = data && Array.isArray(data.teams) ? data.teams : [];
        const qTokens = q.toLowerCase().split(/\s+/).filter(Boolean);
        for (const t of teams) {
          const name = (t?.name || '').trim();
          if (!name) continue;
          const haystack = `${name} ${t.tla || ''} ${t.shortName || ''}`.toLowerCase();
          if (!qTokens.every((tok) => haystack.includes(tok))) continue;
          if (MASTER_TEAMS.some((mt) => mt.name.toLowerCase() === name.toLowerCase())) continue;
          if (results.some((r) => r.name.toLowerCase() === name.toLowerCase())) continue;
          results.push({
            id: `football-team-${t.id}`,
            name,
            shortName: t.tla || t.shortName || undefined,
            logo: t.crest || undefined,
            game: 'FÚTBOL',
            externalId: t.id,
            location: t.area?.name || undefined,
          });
        }
      } catch (err) {
        console.warn('Error searching Football-Data online teams:', err);
      }
    }

    const qLower = q.toLowerCase();
    results.sort((a, b) => {
      const aExact = a.name.toLowerCase() === qLower || (a.shortName && a.shortName.toLowerCase() === qLower);
      const bExact = b.name.toLowerCase() === qLower || (b.shortName && b.shortName.toLowerCase() === qLower);
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;
      return 0;
    });

    return results;
  },

  /**
   * Descarga los partidos exclusivos de un torneo específico bajo demanda.
   */
  async fetchMatchesForTournament(
    tournament: TournamentItem,
    tokens: { pandaToken?: string; footballToken?: string }
  ): Promise<Match[]> {
    // Fútbol: descargar la temporada completa de la competición oficial
    if (tournament.game === 'FÚTBOL' && tournament.externalId && tokens.footballToken) {
      const competitionMatches = await this.fetchFootballCompetitionMatches(
        String(tournament.externalId),
        tokens.footballToken,
        tournament.season
      );
      if (competitionMatches.length > 0) return competitionMatches;
    }

    const allMatches = await this.fetchAllMatches({
      pandaToken: tokens.pandaToken,
      footballToken: tokens.footballToken,
      favoriteTeams: [],
      enabledGames: {
        football: true,
        valorant: true,
        lol: true,
        cs2: true,
        r6: true,
        dota2: true,
      },
    });

    const tnNorm = normalizeAscii(tournament.name);
    const tShortNorm = normalizeAscii(tournament.shortName);
    const tSlugNorm = normalizeAscii(tournament.slug);

    // Año objetivo del torneo abierto: solo se exige estrictamente en partidos
    // finalizados o cuando el propio torneo/serie fija una edición concreta. Así
    // un circuito cuyo año oficial empieza en diciembre (p. ej. "VCT 2027") no
    // queda oculto cuando el catálogo aún marca el año natural anterior.
    const explicitTournamentYear =
      /\b20\d{2}\b/.test(tournament.name || '') || tournament.pinnedSeriesId !== undefined;
    const targetYearMatch = `${tournament.season || ''} ${tournament.name || ''}`.match(/\b(20\d{2})\b/);
    const targetYear = targetYearMatch ? parseInt(targetYearMatch[1], 10) : undefined;

    return allMatches.filter((m) => {
      if (m.game !== tournament.game) return false;
      if (targetYear !== undefined && (m.status === 'FINISHED' || explicitTournamentYear)) {
        const years = `${m.league} ${m.details?.tournamentStage || ''}`.match(/\b20\d{2}\b/g);
        if (years && years.every((y) => parseInt(y, 10) !== targetYear)) return false;
      }
      // Vía fiable: el partido conoce su torneo maestro
      if (m.masterTournamentId) {
        return m.masterTournamentId === tournament.id;
      }

      const mlNorm = normalizeAscii(m.league);
      const msNorm = normalizeAscii(m.details?.tournamentStage);
      if (
        (tnNorm.length >= 3 &&
          !GENERIC_TOURNAMENT_TOKENS.has(tnNorm) &&
          (includesWholeWord(mlNorm, tnNorm, 3) ||
            includesWholeWord(tnNorm, mlNorm, 3) ||
            includesWholeWord(msNorm, tnNorm, 3))) ||
        (tShortNorm.length >= 3 &&
          !GENERIC_TOURNAMENT_TOKENS.has(tShortNorm) &&
          includesWholeWord(mlNorm, tShortNorm, 3)) ||
        (tSlugNorm.length >= 3 &&
          !GENERIC_TOURNAMENT_TOKENS.has(tSlugNorm) &&
          includesWholeWord(mlNorm, tSlugNorm, 3))
      ) {
        return true;
      }

      if (
        (tournament.id === 'foot-PD' || tShortNorm === 'laliga') &&
        ((includesWholeWord(mlNorm, 'laliga', 3) || includesWholeWord(mlNorm, 'la liga', 3)) &&
          !includesWholeWord(mlNorm, 'hypermotion', 3))
      ) {
        return true;
      }
      if (
        tournament.id === 'foot-CL' &&
        (includesWholeWord(mlNorm, 'champions league', 3) ||
          includesWholeWord(mlNorm, 'uefa champions', 3))
      ) {
        return true;
      }
      if (tShortNorm === 'lec' && includesWholeWord(mlNorm, 'lec', 3)) return true;
      if (
        includesWholeWord(tnNorm, 'vct', 3) &&
        includesWholeWord(mlNorm, 'vct', 3) &&
        tShortNorm.length >= 3 &&
        !GENERIC_TOURNAMENT_TOKENS.has(tShortNorm) &&
        includesWholeWord(mlNorm, tShortNorm, 3)
      ) {
        return true;
      }
      return false;
    });
  },

  // Métodos de ayuda para gestión de favoritos y juegos
  isGameCategoryEnabled,
  isTournamentFavorite,
  isTournamentItemFavorite,
  toggleTournamentFavorite,
  isTeamFavorite,
  toggleTeamFavorite,
  normalizeFavoriteTournaments,
  normalizeFavoriteTeams,
  normalizeFavoriteLists,
  resolveMasterTournamentId,
  getDefaultFavoriteTournaments,
  findMasterTournamentForFavorite,
  tournamentFavoriteKey,
};

