import { Platform } from 'react-native';
import {
  Match,
  SportCategory,
  MatchStatus,
  TournamentTier,
  MatchRegion,
  PlayerInfo,
  TeamRoster,
  MatchStream,
  MatchMapGame,
  FootballEvent,
  MatchGoal,
  FootballBooking,
  FootballSubstitution,
  FootballLineupPlayer,
  FootballTeamLineup,
  FootballTeamStats,
  FootballMatchDetail,
  TournamentItem,
  TeamCatalogItem,
  LiveRoundScore,
  MatchSourceState,
  MatchSourceStatus,
  TeamFormEntry,
  HeadToHeadEntry,
  MatchPreviewData,
} from './types';
import { formatMatchSchedule } from './dateUtils';
import { R6StatsService } from './r6StatsService';
import { FootballStatsService } from './footballStatsService';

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

export function cleanTeamName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/\b(team|esports|gaming|club|fc|cf|gg|challengers)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function isTeamMatch(name1: string, name2: string): boolean {
  const c1 = cleanTeamName(name1);
  const c2 = cleanTeamName(name2);
  if (!c1 || !c2) return false;
  if (c1 === c2) return true;
  if (c1.length >= 3 && c2.length >= 3 && (c1.includes(c2) || c2.includes(c1))) return true;
  return false;
}

export function areTeamsMatching(a1: string, b1: string, a2: string, b2: string): boolean {
  return (
    (isTeamMatch(a1, a2) && isTeamMatch(b1, b2)) ||
    (isTeamMatch(a1, b2) && isTeamMatch(b1, a2))
  );
}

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

/** Nombre en minúsculas, sin acentos y con espacios simples (comparación). */
function asciiName(value: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normaliza el nombre base de un club/equipo para comparar:
 * - sin acentos ni signos,
 * - sin prefijos de club encadenados ("RCD", "FC", "Team"...),
 * - sin sufijo de ciudad ("Espanyol de Barcelona" -> "Espanyol"),
 * - con alias de grafía ("Barça" -> "Barcelona", "Giants" -> "GiantX").
 *
 * Así "FC Barcelona" ~ "Barcelona" pero "RCD Espanyol de Barcelona" NO es el
 * Barça (antes se marcaba por contener la palabra "barcelona").
 */
function normalizeClubName(value: string): string {
  let v = (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  v = v.replace(/\bbarca\b/g, 'barcelona').replace(/\bgiants\b/g, 'giantx');
  const prefixes = /^(?:fc|cf|rcd|rc|ca|ud|cd|sd|club|deportivo|sporting|real|atlético|atletico|racing|team)\s+/;
  let prev = '';
  while (v && v !== prev) {
    prev = v;
    v = v.replace(prefixes, '');
  }
  v = v.replace(/(?:^|\s)(?:de|del)\s+.*$/, '');
  return v.trim();
}

/**
 * ¿`needle` aparece como palabra completa en `hay`? Se descartan las
 * coincidencias que son solo la ciudad del club ("Barcelona" dentro de
 * "RCD Espanyol de Barcelona" o "Madrid" dentro de "Atlético de Madrid").
 */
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

    // Nombre base del club: "FC Barcelona" ~ "Barcelona"; "Espanyol" ~
    // "RCD Espanyol de Barcelona"; "Heretics" ~ "Team Heretics".
    const fNorm = normalizeClubName(f);
    if (fNorm.length >= 3 && tnNorm.length >= 3 && fNorm === tnNorm) return true;

    // Palabra completa en cualquiera de los dos nombres, sin contar ciudades.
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
    // Simetría exacta con el encendido: se eliminan solo los favoritos que
    // casan con este equipo con las mismas reglas (evita borrar favoritos de
    // otros clubes por coincidencias de ciudad).
    return favorites.filter((fav) => !isTeamFavorite(tName, tShort, [fav], tId));
  }
  return [...favorites, tName];
}

/**
 * Evalúa si un TournamentItem concreto es favorito por su ID exacto o coincidencia estricta.
 * Es rigurosamente independiente para evitar que torneos de diferentes IDs se marquen juntos en catálogos y búsquedas.
 */
export function isTournamentItemFavorite(
  tournament: TournamentItem,
  favorites?: string[]
): boolean {
  if (!tournament || !favorites || favorites.length === 0) return false;
  const tId = (tournament.id || '').toLowerCase().trim();
  const tName = (tournament.name || '').toLowerCase().trim();
  const tSlug = (tournament.slug || '').toLowerCase().trim();

  // 1. Coincidencia exacta por ID único (máxima prioridad para cualquier ítem)
  if (tId && favorites.some((f) => f.toLowerCase().trim() === tId)) {
    return true;
  }

  // 2. Si es un torneo dinámico de PandaScore / búsqueda online (ID panda- o dyn-),
  // se requiere que su ID específico esté en favoritos para evitar colisiones con ítems locales
  if (tId.startsWith('panda-') || tId.startsWith('dyn-')) {
    return false;
  }

  // 3. Para torneos del catálogo local / maestros, comprobar coincidencia con nombres y alias de favoritos
  return favorites.some((fav) => {
    const f = fav.toLowerCase().trim();
    if (!f) return false;
    if (f === tName || (tSlug && f === tSlug)) return true;

    // El favorito puede llevar la edición en el nombre ("Demacia Cup 2026"):
    // el torneo maestro no está atado a un año, así que la comparación se hace
    // sobre el nombre sin años. Esto evita además favoritos "fantasma" que no
    // casaban con ninguna tarjeta y no se podían quitar desde la estrella.
    if (favoriteMatchesTournamentName(f, tName)) return true;
    if (tSlug && favoriteMatchesTournamentName(f, tSlug)) return true;

    // Normalización de IDs maestros comunes
    if (tId === 'foot-pd' && (f === 'laliga ea sports' || f === 'laliga' || f === 'primera division')) return true;
    if (tId === 'foot-cl' && (f === 'uefa champions league' || f === 'champions league')) return true;
    if (tId === 'foot-pl' && (f === 'premier league' || f === 'premier')) return true;
    if (tId === 'foot-bl1' && f === 'bundesliga') return true;
    if (tId === 'foot-sa' && f === 'serie a') return true;
    if (tId === 'vlr-champions' && (f === 'valorant champions' || f === 'vlr-champions')) return true;
    if (tId === 'vlr-masters' && (f === 'vct masters' || f === 'vlr-masters')) return true;
    if (tId === 'lol-worlds' && (f === 'league of legends world championship' || f === 'worlds')) return true;
    if (tId === 'lol-lec' && (f === 'lec' || f.includes('league of legends emea championship'))) return true;
    if (tId === 'lol-emea-masters' && (f === 'emea masters' || f === 'lol-emea-masters')) return true;
    
    return false;
  });
}

export function isTournamentFavorite(
  leagueName?: string,
  tournamentStage?: string,
  favorites?: string[],
  tournamentId?: string
): boolean {
  if (!leagueName || !favorites || favorites.length === 0) return false;
  const l = leagueName.toLowerCase().trim();
  const tid = (tournamentId || '').toLowerCase().trim();

  // Si conocemos el torneo maestro del partido, ese torneo es la fuente de verdad:
  // el partido es favorito sólo si ESE torneo está en favoritos. Así, al quitar un
  // torneo de favoritos desaparece de verdad, sin que otros torneos del mismo
  // circuito (p. ej. "Valorant Champions Tour" frente a "Valorant Champions") lo rescaten.
  if (tid) {
    const master = MASTER_TOURNAMENTS.find((mt) => mt.id.toLowerCase() === tid);
    if (master) {
      const candidates = [master.id, master.name, master.shortName, master.slug]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase().trim());
      return favorites.some((fav) => {
        const f = fav.toLowerCase().trim();
        if (!f) return false;
        return candidates.some((c) => favoriteMatchesTournamentName(f, c));
      });
    }
    // ID no reconocido (favorito dinámico de PandaScore / búsqueda online)
    return favorites.some((f) => f.toLowerCase().trim() === tid);
  }

  return favorites.some((fav) => {
    const f = fav.toLowerCase().trim();
    if (!f) return false;

    // Coincidencia exacta directa
    if (f === l || (tid && f === tid)) return true;

    // Edición explícita en el favorito: "Demacia Cup 2026" debe marcar los
    // partidos de "Demacia Cup Global Invitational 2026" (mismo nombre base y
    // mismo año) cuando el partido no trae ID maestro.
    const favKey = tournamentFavoriteKey(f);
    const leagueKey = tournamentFavoriteKey(l);
    if (favKey && leagueKey) {
      if (favKey === leagueKey) return true;
      if (favKey.length >= 6 && leagueKey.startsWith(favKey)) {
        const remainder = leagueKey.slice(favKey.length);
        if (/^(?:global)?invitational|^international|^world|^finals?|^masters?|^championship|^cup|^copa|^series|^split/.test(remainder)) {
          return true;
        }
      }
    }

    // Palabras genéricas que NO deben activar coincidencia difusa por subcadena
    const GENERIC_WORDS = new Set([
      'league', 'champions', 'masters', 'emea', 'vct', 'copa', 'cup',
      'major', 'series', 'tour', 'pro', 'division', 'superliga', 'americas', 'invitational'
    ]);

    // Subcadena sólo si el favorito es largo y no genérico
    if (!GENERIC_WORDS.has(f) && f.length >= 6 && l.includes(f)) {
      return true;
    }

    // Coincidencia si el favorito es un ID de torneo del catálogo maestro
    const master = MASTER_TOURNAMENTS.find((mt) => mt.id.toLowerCase() === f);
    if (master) {
      const mn = master.name.toLowerCase();
      const ms = (master.shortName || '').toLowerCase();
      if (l.includes(mn) || mn.includes(l) || (ms && l.includes(ms))) {
        return true;
      }
    }

    // Alias oficiales de torneos
    if (
      (f.includes('laliga') || f === 'primera division') &&
      (l.includes('laliga') || l.includes('primera division'))
    ) {
      return true;
    }
    // UEFA Champions League (no debe coincidir con Valorant Champions)
    if (
      (f.includes('uefa') || f === 'champions league' || (f.includes('champions') && f.includes('league'))) &&
      (l.includes('uefa') || l === 'champions league' || (l.includes('champions') && l.includes('league') && !l.includes('valorant') && !l.includes('vct')))
    ) {
      return true;
    }
    // Premier League
    if (
      (f.includes('premier league') || f === 'premier') &&
      (l.includes('premier league') || l === 'premier')
    ) {
      return true;
    }
    // Serie A
    if (f === 'serie a' && l === 'serie a') return true;
    // Bundesliga
    if (f === 'bundesliga' && l === 'bundesliga') return true;

    // League of Legends ligas principales
    if (
      (f === 'lec' || f.includes('league of legends emea championship')) &&
      (l === 'lec' || l.includes('league of legends emea championship') || l.startsWith('lec '))
    ) {
      return true;
    }
    if ((f === 'emea masters' || f === 'lol-emea-masters') && l.includes('emea masters')) {
      return true;
    }
    if (
      (f === 'lcs' || f.includes('league championship series')) &&
      (l === 'lcs' || l.includes('league championship series') || l.includes('lta'))
    ) {
      return true;
    }
    if (f === 'lck' && (l === 'lck' || l.includes('champions korea'))) {
      return true;
    }
    if (f === 'lpl' && (l === 'lpl' || l.includes('pro league'))) {
      return true;
    }

    // Valorant Champions
    if (
      (f.includes('valorant champions') || f === 'vlr-champions') &&
      (l.includes('valorant') || l.includes('vct')) && l.includes('champions')
    ) {
      return true;
    }

    // VCT Masters
    if (
      (f.includes('vct masters') || f === 'vlr-masters') &&
      (l.includes('valorant') || l.includes('vct')) && l.includes('masters')
    ) {
      return true;
    }

    // Six Invitational (R6)
    if (
      (f.includes('six') && f.includes('invitational')) &&
      (l.includes('six') && l.includes('invitational'))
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

    if (isFav) {
      // Eliminar estrictamente este torneo sin afectar a los demás
      return favorites.filter((fav) => {
        const f = fav.toLowerCase().trim();
        if (!f) return false;
        // Si es un torneo dinámico/online, retirar únicamente su ID exacto
        // (y el torneo maestro equivalente si la liga está en el catálogo).
        if (isDynamic) {
          const master = findMasterTournamentForLeague(
            tournament.game,
            tournament.leagueId,
            tournament.name,
            tournament.slug
          );
          if (master) {
            const mId = master.id.toLowerCase();
            const mName = master.name.toLowerCase();
            if (f === mId || f === mName) return false;
          }
          return f !== tId;
        }
        // Si es local maestro, eliminar su ID y sus nombres/alias exactos
        if (f === tId || f === tName || (tSlug && f === tSlug)) return false;
        // También las variantes con edición ("Demacia Cup 2026") del mismo torneo.
        if (favoriteMatchesTournamentName(f, tName)) return false;
        if (tSlug && favoriteMatchesTournamentName(f, tSlug)) return false;
        if (tId === 'foot-pd' && (f === 'laliga ea sports' || f === 'laliga')) return false;
        if (tId === 'foot-cl' && (f === 'uefa champions league' || f === 'champions league')) return false;
        if (tId === 'vlr-champions' && (f === 'valorant champions' || f === 'vlr-champions')) return false;
        if (tId === 'lol-emea-masters' && (f === 'emea masters' || f === 'lol-emea-masters')) return false;
        return true;
      });
    } else {
      if (isDynamic) {
        // Si la liga online equivale a un torneo del catálogo, el favorito se
        // guarda con el ID maestro para que case con los partidos del feed.
        const master = findMasterTournamentForLeague(
          tournament.game,
          tournament.leagueId,
          tournament.name,
          tournament.slug
        );
        if (master) {
          const result = [...favorites];
          if (!result.some((f) => f.toLowerCase().trim() === master.id.toLowerCase())) {
            result.push(master.id);
          }
          if (!result.some((f) => f.toLowerCase().trim() === master.name.toLowerCase())) {
            result.push(master.name);
          }
          return result;
        }
        return [...favorites, tournament.id];
      }
      // Para local maestro, añadir ID y Nombre (si no está ya) para sincronización con reloj y feed
      const result = [...favorites];
      if (!result.some((f) => f.toLowerCase().trim() === tId)) {
        result.push(tournament.id);
      }
      if (!result.some((f) => f.toLowerCase().trim() === tName)) {
        result.push(tournament.name);
      }
      return result;
    }
  }

  // Si tournament es un string
  const tName = tournament.trim();
  const lower = tName.toLowerCase();
  const exists = favorites.some((f) => f.toLowerCase().trim() === lower);
  if (exists) {
    return favorites.filter((f) => f.toLowerCase().trim() !== lower);
  }
  return [...favorites, tName];
}


/**
 * Normaliza y canonicaliza los favoritos de torneos.
 *
 * Además de los alias históricos, cada favorito que se reconoce en el catálogo
 * maestro se guarda como ID + nombre canónicos: así la estrella, los partidos,
 * las alertas y el reloj comparten una única identidad y desaparecen los
 * "favoritos fantasma" o duplicados por variantes con año/split.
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
      push('Valorant Champions');
      push('VCT Masters');
      push('VCT EMEA');
      continue;
    }

    // IDs dinámicos (búsqueda online / torneos sin catálogo): se conservan.
    if (lower.startsWith('panda-') || lower.startsWith('dyn-')) {
      push(f);
      continue;
    }

    // Canonicalizar al torneo maestro si se reconoce (id + nombre).
    const master = findMasterTournamentForFavorite(f);
    if (master) {
      push(master.id);
      push(master.name);
      continue;
    }

    push(f);
  }

  return result;
}

/**
 * Normaliza ambas listas de favoritos a la vez y corrige datos heredados
 * guardados en la lista equivocada (p. ej. un equipo como "Espanyol" dentro de
 * torneos, o un torneo como "LaLiga" dentro de equipos). Devuelve cada entrada
 * en su lista correcta y canonicalizada.
 */
export function normalizeFavoriteLists(
  tournaments: string[],
  teams: string[]
): { tournaments: string[]; teams: string[] } {
  const migratedTournaments: string[] = [...(tournaments || [])];
  const migratedTeams: string[] = [...(teams || [])];

  const isDynamicId = (value: string) =>
    value.startsWith('panda-') || value.startsWith('dyn-');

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

  // Torneos que en realidad son equipos -> se migran a equipos.
  for (const fav of tournaments || []) {
    const f = (fav || '').trim();
    if (!f || isDynamicId(f.toLowerCase())) continue;
    if (findMasterTournamentForFavorite(f)) continue;
    if (findKnownTeam(f)) {
      const idx = migratedTournaments.findIndex((v) => v.toLowerCase().trim() === f.toLowerCase());
      if (idx >= 0) migratedTournaments.splice(idx, 1);
      if (!migratedTeams.some((v) => v.toLowerCase().trim() === f.toLowerCase())) {
        migratedTeams.push(f);
      }
    }
  }

  // Equipos que en realidad son torneos -> se migran a torneos.
  for (const fav of teams || []) {
    const f = (fav || '').trim();
    if (!f || isDynamicId(f.toLowerCase())) continue;
    if (findKnownTeam(f)) continue;
    if (findMasterTournamentForFavorite(f)) {
      const idx = migratedTeams.findIndex((v) => v.toLowerCase().trim() === f.toLowerCase());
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

/**
 * Normaliza y canonicaliza los favoritos de equipos: los alias comunes y los
 * nombres que coinciden con un equipo del catálogo maestro se guardan con su
 * nombre canónico (p. ej. "Espanyol" -> "RCD Espanyol").
 */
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

    // IDs dinámicos de búsqueda online: se conservan.
    if (lower.startsWith('panda-') || lower.startsWith('dyn-')) {
      push(f);
      continue;
    }

    // Canonicalizar contra el catálogo maestro (exacto primero, luego difuso).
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

/**
 * Comprueba si un deporte o categoría de juego está habilitado en la configuración.
 * Mapea las categorías de SportCategory ('FÚTBOL', 'VALORANT', etc.) a las claves de enabledGames.
 */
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

/**
 * Detecta si el slug o nombre del juego corresponde a una de las categorías soportadas.
 * Si es un juego no soportado (ej. King of Glory 'kog', Mobile Legends 'mlbb', Overwatch, etc.),
 * devuelve null para descartarlo inmediatamente y evitar que se clasifique erróneamente.
 */
export function detectEsportCategory(slug?: string, name?: string): SportCategory | null {
  const s = (slug || '').toLowerCase();
  const n = (name || '').toLowerCase();

  // 1. Valorant
  if (s.includes('valorant') || s === 'vlr' || n.includes('valorant')) {
    return 'VALORANT';
  }
  // 2. League of Legends (excluyendo Wild Rift móvil)
  if (
    s === 'league-of-legends' ||
    s === 'lol' ||
    (s.includes('league-of-legends') && !s.includes('wild-rift')) ||
    n.includes('league of legends')
  ) {
    return 'LOL';
  }
  // 3. Counter-Strike 2 / CS:GO
  if (
    s.includes('cs-go') ||
    s.includes('cs2') ||
    s.includes('counter-strike') ||
    s === 'cs' ||
    n.includes('counter-strike')
  ) {
    return 'CS2';
  }
  // 4. Rainbow Six Siege
  if (
    s.includes('rainbow-six') ||
    s.includes('r6') ||
    s.includes('siege') ||
    n.includes('rainbow six')
  ) {
    return 'R6';
  }
  // 5. Dota 2
  if (s.includes('dota-2') || s === 'dota' || s === 'dota2' || n.includes('dota')) {
    return 'DOTA2';
  }

  // Cualquier otro videojuego no soportado (ej. kog, mlbb, ow, pubg, fifa, etc.)
  return null;
}

/**
 * Resuelve de forma rigurosa y oficial el Tier de un torneo.
 * Regla de Oro para VALORANT:
 * Tier S son EXCLUSIVAMENTE los torneos del circuito oficial VCT Tier 1 de Riot Games:
 * - Valorant Champions (Mundial)
 * - VCT Masters (Madrid, Shanghai, etc.)
 * - Ligas Regionales VCT Tier 1 oficiales (VCT EMEA, VCT Americas, VCT Pacific, VCT China)
 * Los torneos VCT Challengers, VCT Ascension o Game Changers son Tier A / B, NUNCA Tier S.
 */
export function resolveTournamentTier(
  game: SportCategory,
  leagueName?: string,
  tournamentName?: string,
  rawTier?: string,
  serieName?: string
): TournamentTier {
  const text = `${leagueName || ''} ${serieName || ''} ${tournamentName || ''}`.toLowerCase();
  const raw = (rawTier || '').toLowerCase().trim();

  switch (game) {
    case 'VALORANT': {
      const isChallengers = text.includes('challenger');
      const isAscension = text.includes('ascension');
      const isGameChangers =
        text.includes('game changer') ||
        text.includes('gamechanger') ||
        text.includes(' gc ');

      // 1. Champions (Mundial Riot VCT)
      if (text.includes('champions') && !isChallengers && !isGameChangers) {
        return 'S';
      }

      // 2. Masters (Torneos Internacionales VCT)
      if (text.includes('masters') && !isChallengers) {
        return 'S';
      }

      // 3. Ligas Regionales VCT Tier 1 (EMEA, Americas, Pacific, China)
      const isVCT = text.includes('vct') || text.includes('valorant champions tour');
      const isTier1Region =
        text.includes('emea') ||
        text.includes('americas') ||
        text.includes('pacific') ||
        text.includes('china') ||
        text.includes(' cn ');
      const isVCTOfficialStage =
        text.includes('kickoff') ||
        text.includes('stage 1') ||
        text.includes('stage 2') ||
        text.includes('season finals');

      if (isVCT && (isTier1Region || isVCTOfficialStage) && !isChallengers && !isAscension && !isGameChangers) {
        return 'S';
      }

      // 4. Si la competición oficial es del circuito VCT y PandaScore la cataloga como Tier 's'
      if (isVCT && raw === 's' && !isChallengers && !isAscension && !isGameChangers) {
        return 'S';
      }

      // Tier A: Torneos Riot Tier 2 de Élite (Ascension, Challengers principales, Game Changers Championship, Red Bull)
      if (
        isAscension ||
        isChallengers ||
        isGameChangers ||
        text.includes('red bull') ||
        text.includes('home ground') ||
        text.includes('premier')
      ) {
        return 'A';
      }

      // Tier B: Copas regionales oficiales secundarias (Crossfire Cup, Rising, Beacon, etc.)
      if (text.includes('crossfire') || text.includes('rising') || text.includes('beacon') || raw === 'b' || raw === 'a') {
        return 'B';
      }

      return 'C';
    }

    case 'LOL': {
      // Tier S: Worlds, MSI, First Stand y grandes ligas Tier 1 (LCK, LPL, LEC, LCS/LTA, LCP)
      if (
        text.includes('world') ||
        text.includes('worlds') ||
        text.includes('mid-season') ||
        text.includes('msi') ||
        text.includes('first stand') ||
        text.includes('lck') ||
        text.includes('lpl') ||
        text.includes('lec') ||
        text.includes('lcs') ||
        text.includes('lta') ||
        text.includes('lcp')
      ) {
        return 'S';
      }

      // Tier A: ERLs principales (Superliga, LFL, Prime League, TCL, CBLOL), EMEA Masters, KeSPA Cup, Demacia Cup
      if (
        text.includes('superliga') ||
        text.includes('lfl') ||
        text.includes('prime league') ||
        text.includes('emea masters') ||
        text.includes('cblol') ||
        text.includes('tcl') ||
        text.includes('pcs') ||
        text.includes('vcs') ||
        text.includes('kespa') ||
        text.includes('demacia') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      if (text.includes('segunda') || text.includes('division 2') || raw === 'b') {
        return 'B';
      }

      return 'C';
    }

    case 'CS2': {
      // Tier S: Majors oficiales, IEM Katowice, IEM Cologne, BLAST Premier Finals, ESL Pro League
      if (
        text.includes('major') ||
        text.includes('iem katowice') ||
        text.includes('iem cologne') ||
        text.includes('esl pro league') ||
        text.includes('world final') ||
        (text.includes('blast') && (text.includes('final') || text.includes('premier')))
      ) {
        return 'S';
      }

      // Tier A: Otros IEM (Dallas, Chengdu, Rio), BLAST Showdown/Groups, ESL Challenger, Roobet, Thunderpick
      if (
        text.includes('iem') ||
        text.includes('blast') ||
        text.includes('challenger') ||
        text.includes('thunderpick') ||
        text.includes('roobet') ||
        text.includes('skyesports') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      if (text.includes('cct') || text.includes('elisa') || text.includes('res') || raw === 'b') {
        return 'B';
      }

      return 'C';
    }

    case 'R6': {
      // Tier S: Six Invitational, Six Major / BLAST R6 Major
      if (text.includes('six invitational') || (text.includes('major') && !text.includes('qualifier'))) {
        return 'S';
      }

      // Tier A: Ligas Tier 1 de Ubisoft (Europe League, North America League, Brazil League, Asia League)
      if (
        text.includes('league') ||
        text.includes('pro league') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      return raw === 'b' ? 'B' : 'C';
    }

    case 'DOTA2': {
      // Tier S: The International, Riyadh Masters / Esports World Cup, ESL One, DreamLeague
      if (
        text.includes('the international') ||
        text.includes('riyadh masters') ||
        text.includes('esports world cup') ||
        text.includes('esl one') ||
        text.includes('dreamleague')
      ) {
        return 'S';
      }

      // Tier A: PGL Wallachia, BetBoom Dacha, FISSURE Universe
      if (
        text.includes('wallachia') ||
        text.includes('dacha') ||
        text.includes('fissure') ||
        text.includes('pgl') ||
        raw === 'a' ||
        raw === 's'
      ) {
        return 'A';
      }

      return raw === 'b' ? 'B' : 'C';
    }

    case 'FÚTBOL': {
      const c = (rawTier || '').toUpperCase();
      // Tier S: Champions League, World Cup, Eurocopa, Copa América y las grandes ligas europeas
      if (
        c === 'CL' ||
        c === 'WC' ||
        c === 'EC' ||
        c === 'PD' || // LaLiga EA Sports
        c === 'PL' || // Premier League
        c === 'SA' || // Serie A
        c === 'BL1' || // Bundesliga
        text.includes('champions league') ||
        text.includes('world cup') ||
        text.includes('copa mundial') ||
        text.includes('european championship') ||
        text.includes('euro') ||
        text.includes('copa américa') ||
        text.includes('laliga') ||
        text.includes('premier league') ||
        text.includes('serie a') ||
        text.includes('bundesliga')
      ) {
        return 'S';
      }

      // Tier A: Europa League, Conference League, Ligue 1, Copas nacionales principales
      if (
        c === 'EL' ||
        c === 'ECL' ||
        c === 'FL1' ||
        c === 'DED' ||
        c === 'PPL' ||
        c === 'CLI' ||
        text.includes('europa league') ||
        text.includes('conference') ||
        text.includes('ligue 1') ||
        text.includes('copa del rey') ||
        text.includes('fa cup') ||
        text.includes('coppa italia') ||
        text.includes('dfb-pokal') ||
        text.includes('brasileir')
      ) {
        return 'A';
      }

      // Tier B: Segundas divisiones y Supercopas
      if (
        c === 'ELC' ||
        text.includes('segunda') ||
        text.includes('championship') ||
        text.includes('supercopa') ||
        text.includes('super cup')
      ) {
        return 'B';
      }

      return 'B';
    }

    default:
      return 'C';
  }
}

/**
 * Resuelve el ID del torneo maestro (de MASTER_TOURNAMENTS) al que pertenece un
 * partido, a partir de su juego y de los textos de liga / serie / torneo.
 *
 * Se usa para que el favorito de un torneo (guardado por ID) coincida de forma
 * fiable con todos sus partidos, incluidos los Élite Tier S, aunque el nombre de
 * la liga que devuelve la API no sea idéntico al del catálogo.
 */
export function resolveMasterTournamentId(
  game: SportCategory | string,
  leagueName?: string,
  tournamentName?: string,
  serieName?: string,
  competitionCode?: string
): string | null {
  const text = `${leagueName || ''} ${serieName || ''} ${tournamentName || ''}`.toLowerCase();

  const specific = ((): string | null => {
    switch (game) {
      case 'VALORANT': {
        const isChallengers = text.includes('challenger');
        const isAscension = text.includes('ascension');
        const isGameChangers = text.includes('game changer') || text.includes('gamechanger');
        if (isChallengers || isAscension || isGameChangers) return null;

        const isVCT = text.includes('vct') || text.includes('valorant champions tour');
        // El Mundial "Valorant Champions <año>" no incluye "Tour": se detecta aparte
        // para que los partidos del scraper VLR (sin token) resuelvan a su torneo
        // maestro y casen de forma autoritativa con los favoritos.
        if (!isVCT && text.includes('valorant') && text.includes('champions')) {
          return 'vlr-champions';
        }
        if (isVCT) {
          if (text.includes('emea')) return 'vlr-emea';
          if (text.includes('americas')) return 'vlr-americas';
          if (text.includes('pacific')) return 'vlr-pacific';
          if (text.includes('china') || text.includes(' cn ')) return 'vlr-china';
          if (text.includes('masters')) return 'vlr-masters';
          // "Champions" como torneo (Mundial). El circuito base "Valorant Champions Tour"
          // sin región ni split concreto se resuelve también al Mundial.
          if (text.includes('champions')) return 'vlr-champions';
        }
        return null;
      }
      case 'LOL': {
        if (text.includes('world')) return 'lol-worlds';
        if (text.includes('mid-season') || text.includes('msi')) return 'lol-msi';
        if (text.includes('lec')) return 'lol-lec';
        if (text.includes('lck')) return 'lol-lck';
        if (text.includes('lpl')) return 'lol-lpl';
        if (text.includes('lcs') || text.includes('lta')) return 'lol-lcs';
        return null;
      }
      case 'CS2': {
        if (text.includes('major')) return 'cs2-major';
        if (text.includes('iem')) return 'cs2-iem';
        if (text.includes('esl pro league')) return 'cs2-esl-pro';
        if (text.includes('blast')) return 'cs2-blast';
        return null;
      }
      case 'R6': {
        if (text.includes('invitational')) return 'r6-six-invitational';
        if (text.includes('major')) return 'r6-six-major';
        // Ligas regionales Tier 1 del circuito BLAST R6. La región decide el torneo
        // maestro correcto: sin esto, cualquier liga abría la de Europe MENA.
        if (text.includes('china') || text.includes(' cn ') || text.includes('cn league')) {
          return 'r6-china-league';
        }
        if (
          text.includes('asia') ||
          text.includes('apac') ||
          text.includes('pacific') ||
          text.includes('japan') ||
          text.includes('korea') ||
          text.includes('oceania')
        ) {
          return 'r6-apac-league';
        }
        if (text.includes('north america') || text.includes('na league')) {
          return 'r6-na-league';
        }
        if (
          text.includes('south america') ||
          text.includes('brazil') ||
          text.includes('brasil') ||
          text.includes('latam')
        ) {
          return 'r6-south-america-league';
        }
        if (text.includes('europe') || text.includes('mena') || text.includes('emea')) {
          return 'r6-europe-league';
        }
        return null;
      }
      case 'DOTA2': {
        if (text.includes('the international')) return 'dota-ti';
        if (text.includes('riyadh') || text.includes('esports world cup')) return 'dota-riyadh';
        return null;
      }
      case 'FÚTBOL': {
        const c = (competitionCode || '').toUpperCase();
        // La Segunda División se comprueba antes que LaLiga: "LaLiga
        // Hypermotion" contiene "laliga" y no debe abrir la primera división.
        if (c === 'SD' || text.includes('hypermotion') || text.includes('segunda division')) return 'foot-SD';
        if (c === 'CL' || text.includes('champions league')) return 'foot-CL';
        if (c === 'PD' || text.includes('laliga') || text.includes('primera division')) return 'foot-PD';
        if (c === 'PL' || text.includes('premier league')) return 'foot-PL';
        if (c === 'BL1' || text.includes('bundesliga')) return 'foot-BL1';
        if (c === 'SA' || text.includes('serie a')) return 'foot-SA';
        return null;
      }
      default:
        return null;
    }
  })();

  if (specific) return specific;

  // Fallback genérico: busca el torneo maestro del mismo juego cuyo nombre, nombre
  // corto o slug aparezca en los textos del partido. Gana la coincidencia más
  // específica (la más larga). Esto cubre torneos que no tienen patrón propio
  // (p. ej. "EMEA Masters", "Superliga LVP", etc.) para que el favorito por ID
  // sea fiable y quitar un torneo lo oculte de verdad.
  // La comparación es por palabra completa: sin esto, "Championship" (Segunda
  // inglesa) casaba con "Champions" (UCL) y sus partidos se colaban en la UCL.
  const includesWord = (haystack: string, needle: string) => {
    if (!needle || needle.length < 3) return false;
    let idx = haystack.indexOf(needle);
    while (idx >= 0) {
      const before = idx === 0 ? ' ' : haystack[idx - 1];
      const after = idx + needle.length >= haystack.length ? ' ' : haystack[idx + needle.length];
      if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
      idx = haystack.indexOf(needle, idx + 1);
    }
    return false;
  };

  let best: { id: string; len: number } | null = null;
  for (const mt of MASTER_TOURNAMENTS) {
    if (mt.game !== game) continue;
    const variants = [mt.name, mt.shortName, mt.slug]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.toLowerCase().trim())
      .filter((v) => v.length >= 3);
    for (const v of variants) {
      if (includesWord(text, v) && (!best || v.length > best.len)) {
        best = { id: mt.id, len: v.length };
      }
    }
  }

  return best ? best.id : null;
}

/**
 * Torneos Élite (Tier S) que se marcan como favoritos por defecto.
 * Devuelve tanto el ID como el nombre de cada uno, para que coincidan de forma
 * fiable con el feed de partidos, el catálogo de torneos y el reloj GTR 3.
 * El usuario puede quitarlos de favoritos y dejarán de aparecer.
 */
export function getDefaultFavoriteTournaments(): string[] {
  const result: string[] = [];
  for (const t of MASTER_TOURNAMENTS) {
    if (t.tier !== 'S') continue;
    if (!result.includes(t.id)) result.push(t.id);
    if (!result.includes(t.name)) result.push(t.name);
  }
  return result;
}

/**
 * Determina la región competitiva de un partido o torneo.
 */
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

  // 1. España (competiciones nacionales o territoriales españolas)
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

  // 2. Torneos Globales / Internacionales (Mundiales, Masters, Invitationals)
  if (game !== 'FÚTBOL') {
    const isChallengers = text.includes('challenger');
    const isAscension = text.includes('ascension');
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
    // Fútbol mundial
    if (text.includes('world cup') || text.includes('copa mundial') || text.includes('club world cup')) {
      return 'GLOBAL';
    }
  }

  // 3. EMEA / Europa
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

  // 4. Américas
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

  // 5. Asia-Pacífico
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

  // Fallbacks razonables
  if (game === 'FÚTBOL') return 'EMEA';
  if (reg === 'WEU' || reg === 'EEU') return 'EMEA';
  if (reg === 'NA' || reg === 'SA') return 'AMERICAS';
  if (reg === 'ASIA') return 'ASIA';

  return 'GLOBAL';
}

/**
 * Temporada visible de un torneo para las tarjetas del catálogo/explorador.
 * - Si el nombre ya incluye un año ("Worlds 2026", "Demacia Cup 2026"), se usa ese.
 * - En fútbol se calcula la temporada europea en curso (p. ej. "2026/2027").
 * - En esports se usa el año natural en curso.
 */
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
    // Temporada europea: agosto-mayo. De julio en adelante empieza la del año en curso.
    const start = now.getMonth() >= 6 ? y : y - 1;
    return `${start}/${start + 1}`;
  }
  return String(now.getFullYear());
}

/** Clave normalizada (minúsculas, sin signos) para comparar nombres de torneos. */
function normalizeTournamentKey(value?: string): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Quita años ("2026", "2025/2026") y etiquetas de temporada de un nombre. */
function stripTournamentYears(value: string): string {
  return (value || '')
    .replace(/\b20\d{2}(?:\s*\/\s*\d{2,4})?\b/g, ' ')
    .replace(/\b(?:spring|summer|winter|autumn|fall|split|season|temporada|regular)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clave canónica sin edición de un nombre de torneo/favorito: permite que un
 * favorito guardado como "Demacia Cup 2026" case con el torneo maestro "Demacia
 * Cup" (los torneos del catálogo no están atados a una edición concreta).
 */
export function tournamentFavoriteKey(value?: string): string {
  return normalizeTournamentKey(stripTournamentYears(value || ''));
}

/** ¿El favorito (posiblemente con año/split) corresponde al nombre candidato? */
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
 * Torneo maestro al que pertenece un favorito guardado como texto libre.
 * Cubre tanto coincidencia exacta (id/nombre/slug) como variantes con edición
 * ("Demacia Cup 2026" -> "Demacia Cup").
 */
export function findMasterTournamentForFavorite(favorite: string): TournamentItem | null {
  const f = (favorite || '').trim().toLowerCase();
  if (!f) return null;
  const exact = MASTER_TOURNAMENTS.find(
    (mt) =>
      mt.id.toLowerCase() === f ||
      (mt.slug && mt.slug.toLowerCase() === f) ||
      mt.name.toLowerCase() === f
  );
  if (exact) return exact;
  return (
    MASTER_TOURNAMENTS.find((mt) => {
      const values = [mt.name, mt.shortName].filter((v): v is string => Boolean(v));
      return values.some((v) => favoriteMatchesTournamentName(favorite, v));
    }) || null
  );
}

/**
 * Busca el torneo maestro del catálogo al que corresponde una liga online de
 * PandaScore (por leagueId, nombre o slug). Se usa para que favoritar una liga
 * desde la búsqueda online guarde el ID maestro y no un ID `panda-` que nunca
 * casaría con los partidos ni con las estrellas del catálogo.
 */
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

  let best: { mt: TournamentItem; len: number } | null = null;
  for (const mt of MASTER_TOURNAMENTS) {
    if (mt.game !== game) continue;
    const candidates = [
      normalizeTournamentKey(mt.name),
      normalizeTournamentKey(mt.shortName),
      normalizeTournamentKey(mt.slug),
    ].filter((v) => v.length >= 3);
    for (const c of candidates) {
      const equal = n === c || s === c || nBase === c || sBase === c;
      // Nombre de liga con sufijo de edición/año: "Demacia Cup 2026" -> "Demacia Cup".
      const yearSuffixed =
        c.length >= 4 &&
        n.length > c.length &&
        n.startsWith(c) &&
        /^(20\d{2}|\d{2})/.test(n.slice(c.length));
      // Variante con palabra de edición: la liga real de PandaScore puede
      // llamarse distinto al maestro ("Demacia Cup Global Invitational 2026").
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

const ROSTER_CACHE = new Map<string | number, PlayerInfo[]>();

/**
 * Retorna las plantillas y jugadores titulares oficiales de los clubes/equipos más reconocidos.
 */
export function getKnownTeamRoster(teamName: string, game: SportCategory): PlayerInfo[] {
  const tn = (teamName || '').toLowerCase().trim();

  // REAL MADRID (Fútbol)
  if (tn.includes('real madrid')) {
    return [
      { id: 'rma-1', name: 'Thibaut Courtois', nickname: 'Courtois', role: 'Portero', nationality: 'BE', number: 1 },
      { id: 'rma-2', name: 'Dani Carvajal', nickname: 'Carvajal', role: 'Lateral Derecho', nationality: 'ES', number: 2 },
      { id: 'rma-3', name: 'Éder Militão', nickname: 'Militão', role: 'Defensa Central', nationality: 'BR', number: 3 },
      { id: 'rma-4', name: 'Antonio Rüdiger', nickname: 'Rüdiger', role: 'Defensa Central', nationality: 'DE', number: 22 },
      { id: 'rma-5', name: 'Ferland Mendy', nickname: 'Mendy', role: 'Lateral Izquierdo', nationality: 'FR', number: 23 },
      { id: 'rma-6', name: 'Federico Valverde', nickname: 'Valverde', role: 'Centrocampista', nationality: 'UY', number: 8 },
      { id: 'rma-7', name: 'Aurélien Tchouaméni', nickname: 'Tchouaméni', role: 'Pivote', nationality: 'FR', number: 14 },
      { id: 'rma-8', name: 'Jude Bellingham', nickname: 'Bellingham', role: 'Mediapunta', nationality: 'GB', number: 5 },
      { id: 'rma-9', name: 'Rodrygo Goes', nickname: 'Rodrygo', role: 'Extremo Derecho', nationality: 'BR', number: 11 },
      { id: 'rma-10', name: 'Kylian Mbappé', nickname: 'Mbappé', role: 'Delantero Centro', nationality: 'FR', number: 9 },
      { id: 'rma-11', name: 'Vinícius Júnior', nickname: 'Vini Jr.', role: 'Extremo Izquierdo', nationality: 'BR', number: 7 },
    ];
  }

  // BARCELONA (Fútbol)
  if (tn.includes('barcelona') || tn.includes('barça')) {
    return [
      { id: 'fcb-1', name: 'Marc-André ter Stegen', nickname: 'Ter Stegen', role: 'Portero', nationality: 'DE', number: 1 },
      { id: 'fcb-2', name: 'Jules Koundé', nickname: 'Koundé', role: 'Lateral Derecho', nationality: 'FR', number: 23 },
      { id: 'fcb-3', name: 'Pau Cubarsí', nickname: 'Cubarsí', role: 'Defensa Central', nationality: 'ES', number: 2 },
      { id: 'fcb-4', name: 'Iñigo Martínez', nickname: 'Iñigo Martínez', role: 'Defensa Central', nationality: 'ES', number: 5 },
      { id: 'fcb-5', name: 'Alejandro Balde', nickname: 'Balde', role: 'Lateral Izquierdo', nationality: 'ES', number: 3 },
      { id: 'fcb-6', name: 'Marc Casadó', nickname: 'Casadó', role: 'Pivote', nationality: 'ES', number: 17 },
      { id: 'fcb-7', name: 'Pedri González', nickname: 'Pedri', role: 'Interior', nationality: 'ES', number: 8 },
      { id: 'fcb-8', name: 'Dani Olmo', nickname: 'Dani Olmo', role: 'Mediapunta', nationality: 'ES', number: 20 },
      { id: 'fcb-9', name: 'Lamine Yamal', nickname: 'Lamine Yamal', role: 'Extremo Derecho', nationality: 'ES', number: 19 },
      { id: 'fcb-10', name: 'Robert Lewandowski', nickname: 'Lewandowski', role: 'Delantero Centro', nationality: 'PL', number: 9 },
      { id: 'fcb-11', name: 'Raphinha Dias', nickname: 'Raphinha', role: 'Extremo Izquierdo', nationality: 'BR', number: 11 },
    ];
  }

  // REAL SOCIEDAD (Fútbol)
  if (tn.includes('sociedad')) {
    return [
      { id: 'rso-1', name: 'Álex Remiro', nickname: 'Remiro', role: 'Portero', nationality: 'ES', number: 1 },
      { id: 'rso-2', name: 'Jon Aramburu', nickname: 'Aramburu', role: 'Lateral Derecho', nationality: 'VE', number: 27 },
      { id: 'rso-3', name: 'Igor Zubeldia', nickname: 'Zubeldia', role: 'Defensa Central', nationality: 'ES', number: 5 },
      { id: 'rso-4', name: 'Nayef Aguerd', nickname: 'Aguerd', role: 'Defensa Central', nationality: 'MA', number: 21 },
      { id: 'rso-5', name: 'Javi López', nickname: 'Javi López', role: 'Lateral Izquierdo', nationality: 'ES', number: 12 },
      { id: 'rso-6', name: 'Martín Zubimendi', nickname: 'Zubimendi', role: 'Pivote', nationality: 'ES', number: 4 },
      { id: 'rso-7', name: 'Luka Sučić', nickname: 'Sučić', role: 'Interior', nationality: 'HR', number: 24 },
      { id: 'rso-8', name: 'Brais Méndez', nickname: 'Brais Méndez', role: 'Interior', nationality: 'ES', number: 23 },
      { id: 'rso-9', name: 'Takefusa Kubo', nickname: 'Take Kubo', role: 'Extremo Derecho', nationality: 'JP', number: 14 },
      { id: 'rso-10', name: 'Mikel Oyarzabal', nickname: 'Oyarzabal', role: 'Delantero / Capitán', nationality: 'ES', number: 10 },
      { id: 'rso-11', name: 'Sergio Gómez', nickname: 'Sergio Gómez', role: 'Extremo Izquierdo', nationality: 'ES', number: 17 },
    ];
  }

  // BAYERN MUNICH (Fútbol)
  if (tn.includes('bayern')) {
    return [
      { id: 'bay-1', name: 'Manuel Neuer', nickname: 'Neuer', role: 'Portero', nationality: 'DE', number: 1 },
      { id: 'bay-2', name: 'Joshua Kimmich', nickname: 'Kimmich', role: 'Lateral / Pivote', nationality: 'DE', number: 6 },
      { id: 'bay-3', name: 'Dayot Upamecano', nickname: 'Upamecano', role: 'Defensa Central', nationality: 'FR', number: 2 },
      { id: 'bay-4', name: 'Kim Min-jae', nickname: 'Min-jae', role: 'Defensa Central', nationality: 'KR', number: 3 },
      { id: 'bay-5', name: 'Alphonso Davies', nickname: 'Davies', role: 'Lateral Izquierdo', nationality: 'CA', number: 19 },
      { id: 'bay-6', name: 'Aleksandar Pavlović', nickname: 'Pavlović', role: 'Pivote', nationality: 'DE', number: 45 },
      { id: 'bay-7', name: 'Jamal Musiala', nickname: 'Musiala', role: 'Mediapunta', nationality: 'DE', number: 42 },
      { id: 'bay-8', name: 'Michael Olise', nickname: 'Olise', role: 'Extremo Derecho', nationality: 'FR', number: 17 },
      { id: 'bay-9', name: 'Leroy Sané', nickname: 'Sané', role: 'Extremo Izquierdo', nationality: 'DE', number: 10 },
      { id: 'bay-10', name: 'Harry Kane', nickname: 'Kane', role: 'Delantero Centro', nationality: 'GB', number: 9 },
      { id: 'bay-11', name: 'Thomas Müller', nickname: 'Müller', role: 'Segundo Delantero', nationality: 'DE', number: 25 },
    ];
  }

  // G2 ESPORTS
  if (tn.includes('g2')) {
    if (game === 'VALORANT') {
      return [
        { id: 'g2-v1', name: 'Jacob Batchelor', nickname: 'valyn', role: 'In-Game Leader (Controlador)', nationality: 'US' },
        { id: 'g2-v2', name: 'Nathan Orf', nickname: 'leaf', role: 'Duelista / Centinela', nationality: 'US' },
        { id: 'g2-v3', name: 'Trent Cairns', nickname: 'trent', role: 'Iniciador', nationality: 'US' },
        { id: 'g2-v4', name: 'Jonah Pulice', nickname: 'JonahP', role: 'Flex / Iniciador', nationality: 'CA' },
        { id: 'g2-v5', name: 'Alexander Mor', nickname: 'jawgemo', role: 'Duelista', nationality: 'KH' },
      ];
    }
    return [
      { id: 'g2-l1', name: 'Sergen Çelik', nickname: 'BrokenBlade', role: 'Toplaner', nationality: 'DE' },
      { id: 'g2-l2', name: 'Martin Sundelin', nickname: 'Yike', role: 'Jungler', nationality: 'SE' },
      { id: 'g2-l3', name: 'Rasmus Winther', nickname: 'Caps', role: 'Midlaner', nationality: 'DK' },
      { id: 'g2-l4', name: 'Steven Liv', nickname: 'Hans Sama', role: 'ADC (Tirador)', nationality: 'FR' },
      { id: 'g2-l5', name: 'Mihael Mehle', nickname: 'Mikyx', role: 'Support', nationality: 'SI' },
    ];
  }

  // TEAM LIQUID
  if (tn.includes('liquid') || tn === 'tl') {
    if (game === 'VALORANT') {
      return [
        { id: 'tl-v1', name: 'Ayaz Akhmetshin', nickname: 'nAts', role: 'Centinela / Flex', nationality: 'RU' },
        { id: 'tl-v2', name: 'Seymon Borchev', nickname: 'purp0', role: 'Duelista', nationality: 'RU' },
        { id: 'tl-v3', name: 'Nikita Cherednichenko', nickname: 'trexx', role: 'Iniciador', nationality: 'RU' },
        { id: 'tl-v4', name: 'Dominykas Lukaševičius', nickname: 'MiniBoo', role: 'Duelista', nationality: 'LT' },
        { id: 'tl-v5', name: 'Kamil Frąckowiak', nickname: 'kamo', role: 'In-Game Leader', nationality: 'PL' },
      ];
    }
  }

  // MOVISTAR KOI
  if (tn.includes('koi')) {
    if (game === 'VALORANT') {
      return [
        { id: 'koi-v1', name: 'Grzegorz Grzegorzewski', nickname: 'grubinho', role: 'In-Game Leader', nationality: 'PL' },
        { id: 'koi-v2', name: 'Kamil Frąckowiak', nickname: 'kamo', role: 'Duelista', nationality: 'PL' },
        { id: 'koi-v3', name: 'Dom Sulcas', nickname: 'soulcas', role: 'Iniciador', nationality: 'GB' },
        { id: 'koi-v4', name: 'Bogdan Naumov', nickname: 'sheydos', role: 'Centinela', nationality: 'RU' },
        { id: 'koi-v5', name: 'Patryk Kopczyński', nickname: 'starxo', role: 'Iniciador', nationality: 'PL' },
      ];
    }
    return [
      { id: 'koi-l1', name: 'Mathias Jensen', nickname: 'Szygenda', role: 'Toplaner', nationality: 'DK' },
      { id: 'koi-l2', name: 'Mark van Woensel', nickname: 'Markoon', role: 'Jungler', nationality: 'NL' },
      { id: 'koi-l3', name: 'Emil Larsson', nickname: 'Larssen', role: 'Midlaner', nationality: 'SE' },
      { id: 'koi-l4', name: 'David Martínez', nickname: 'Supa', role: 'ADC (Tirador)', nationality: 'ES' },
      { id: 'koi-l5', name: 'Álvaro Fernández', nickname: 'Alvaro', role: 'Support', nationality: 'ES' },
    ];
  }

  // FNATIC
  if (tn.includes('fnatic') || tn === 'fnc') {
    if (game === 'VALORANT') {
      return [
        { id: 'fnc-v1', name: 'Jake Howlett', nickname: 'Boaster', role: 'In-Game Leader (Capitán)', nationality: 'GB' },
        { id: 'fnc-v2', name: 'Nikita Sirmitev', nickname: 'Derke', role: 'Duelista', nationality: 'FI' },
        { id: 'fnc-v3', name: 'Emir Ali Beder', nickname: 'Alfajer', role: 'Centinela', nationality: 'TR' },
        { id: 'fnc-v4', name: 'Timofey Khromov', nickname: 'Chronicle', role: 'Flex / Iniciador', nationality: 'RU' },
        { id: 'fnc-v5', name: 'Kajetan Fabiański', nickname: 'hiro', role: 'Iniciador', nationality: 'PL' },
      ];
    }
    return [
      { id: 'fnc-l1', name: 'Óscar Muñoz', nickname: 'Oscarinin', role: 'Toplaner', nationality: 'ES' },
      { id: 'fnc-l2', name: 'Iván Martín', nickname: 'Razork', role: 'Jungler', nationality: 'ES' },
      { id: 'fnc-l3', name: 'Marek Brázda', nickname: 'Humanoid', role: 'Midlaner', nationality: 'CZ' },
      { id: 'fnc-l4', name: 'Oh Hyeon-taek', nickname: 'Noah', role: 'ADC', nationality: 'KR' },
      { id: 'fnc-l5', name: 'Yoon Se-jun', nickname: 'Jun', role: 'Support', nationality: 'KR' },
    ];
  }

  // TEAM HERETICS
  if (tn.includes('heretics') || tn === 'th') {
    if (game === 'VALORANT') {
      return [
        { id: 'th-v1', name: 'Ričardas Lukaševičius', nickname: 'Boo', role: 'In-Game Leader', nationality: 'LT' },
        { id: 'th-v2', name: 'Benjy Fish', nickname: 'benjyfishy', role: 'Centinela', nationality: 'GB' },
        { id: 'th-v3', name: 'Enes Ecirli', nickname: 'RieNs', role: 'Iniciador', nationality: 'TR' },
        { id: 'th-v4', name: 'Mert Alkan', nickname: 'Wo0t', role: 'Flex / Duelista', nationality: 'TR' },
        { id: 'th-v5', name: 'Patryk Fabiański', nickname: 'paTiTek', role: 'Controlador', nationality: 'PL' },
      ];
    }
  }

  // KARMINE CORP
  if (tn.includes('karmine') || tn === 'kc') {
    if (game === 'VALORANT') {
      return [
        { id: 'kc-v1', name: 'Martin Peňkov', nickname: 'Magnum', role: 'In-Game Leader', nationality: 'CZ' },
        { id: 'kc-v2', name: 'Martin Pátek', nickname: 'marteen', role: 'Duelista', nationality: 'CZ' },
        { id: 'kc-v3', name: 'Marshall Massey', nickname: 'N4RRATE', role: 'Iniciador', nationality: 'US' },
        { id: 'kc-v4', name: 'Tomás Oliveira', nickname: 'tomaszy', role: 'Controlador', nationality: 'PT' },
        { id: 'kc-v5', name: 'Ryad Ensaad', nickname: 'Shin', role: 'Iniciador', nationality: 'FR' },
      ];
    }
  }

  // NAVI (CS2)
  if (tn.includes('navi') || tn.includes('natus vincere')) {
    return [
      { id: 'navi-1', name: 'Aleksi Virolainen', nickname: 'Aleksib', role: 'In-Game Leader', nationality: 'FI' },
      { id: 'navi-2', name: 'Valeriy Vakhovskiy', nickname: 'b1t', role: 'Rifler', nationality: 'UA' },
      { id: 'navi-3', name: 'Mihai Ivan', nickname: 'iM', role: 'Rifler / Entry', nationality: 'RO' },
      { id: 'navi-4', name: 'Justinas Lekavicius', nickname: 'jL', role: 'Rifler / Support', nationality: 'LT' },
      { id: 'navi-5', name: 'Ihor Zhdanov', nickname: 'w0nderful', role: 'AWPer (Francotirador)', nationality: 'UA' },
    ];
  }

  // FAZE CLAN (CS2)
  if (tn.includes('faze')) {
    return [
      { id: 'faze-1', name: 'Finn Andersen', nickname: 'karrigan', role: 'In-Game Leader', nationality: 'DK' },
      { id: 'faze-2', name: 'Håvard Nygaard', nickname: 'rain', role: 'Entry Fragger', nationality: 'NO' },
      { id: 'faze-3', name: 'David Čerňanský', nickname: 'frozen', role: 'Rifler', nationality: 'SK' },
      { id: 'faze-4', name: 'Robin Kool', nickname: 'ropz', role: 'Lurker', nationality: 'EE' },
      { id: 'faze-5', name: 'Helvijs Saukants', nickname: 'broky', role: 'AWPer', nationality: 'LV' },
    ];
  }

  return [];
}

/**
 * Retorna las emisiones oficiales y canales en directo del torneo.
 */
export function getDefaultStreams(game: SportCategory, leagueName?: string): MatchStream[] {
  switch (game) {
    case 'VALORANT':
      return [
        {
          name: 'VALORANT España Oficial (Twitch)',
          language: 'es',
          rawUrl: 'https://www.twitch.tv/valorant_es',
          embedUrl: 'https://player.twitch.tv/?channel=valorant_es',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'VALORANT Champions Tour (English Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/valorant',
          embedUrl: 'https://player.twitch.tv/?channel=valorant',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'VCT Official Broadcast (YouTube)',
          language: 'en',
          rawUrl: 'https://www.youtube.com/@valorantesports',
          official: true,
          platform: 'youtube',
        },
      ];
    case 'LOL':
      return [
        {
          name: 'LVPes LoL (Twitch Castellano)',
          language: 'es',
          rawUrl: 'https://www.twitch.tv/lvpes',
          embedUrl: 'https://player.twitch.tv/?channel=lvpes',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'Riot Games LEC (Twitch English)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/lec',
          embedUrl: 'https://player.twitch.tv/?channel=lec',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'CS2':
      return [
        {
          name: 'ESL CS (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/eslcs',
          embedUrl: 'https://player.twitch.tv/?channel=eslcs',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'BLAST Premier (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/blastpremier',
          embedUrl: 'https://player.twitch.tv/?channel=blastpremier',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'R6':
      return [
        {
          name: 'Rainbow6 Oficial (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/rainbow6',
          embedUrl: 'https://player.twitch.tv/?channel=rainbow6',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'DOTA2':
      return [
        {
          name: 'ESL Dota 2 Oficial (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/esl_dota2',
          embedUrl: 'https://player.twitch.tv/?channel=esl_dota2',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'FÚTBOL':
      return [
        {
          name: 'DAZN LaLiga',
          language: 'es',
          rawUrl: 'https://www.dazn.com/es-ES/home',
          official: true,
          platform: 'tv',
        },
        {
          name: 'Movistar Plus+ LaLiga',
          language: 'es',
          rawUrl: 'https://ver.movistarplus.es',
          official: true,
          platform: 'tv',
        },
      ];
    default:
      return [];
  }
}

/**
 * Genera el desglose mapa por mapa o juego por juego para esports.
 */
export function generateMatchGames(
  game: SportCategory,
  bestOf: number = 3,
  rawGames?: any[],
  oppA?: any,
  oppB?: any
): MatchMapGame[] {
  const mapPools: Record<string, string[]> = {
    VALORANT: ['Ascent', 'Bind', 'Haven', 'Sunset', 'Abyss'],
    CS2: ['Mirage', 'Inferno', 'Nuke', 'Dust II', 'Ancient'],
    LOL: ['Juego 1', 'Juego 2', 'Juego 3', 'Juego 4', 'Juego 5'],
    R6: ['Clubhouse', 'Oregon', 'Border', 'Bank', 'Chalet'],
    DOTA2: ['Partida 1', 'Partida 2', 'Partida 3', 'Partida 4', 'Partida 5'],
  };

  // Juegos cuyos marcadores por mapa son rondas (no kills): solo esos muestran
  // "13-10" en la ficha y en las notificaciones.
  const roundScoreGames: SportCategory[] = ['VALORANT', 'CS2', 'R6'];

  const pool = mapPools[game] || ['Mapa 1', 'Mapa 2', 'Mapa 3'];
  const total = bestOf || 3;
  const result: MatchMapGame[] = [];

  for (let i = 0; i < total; i++) {
    const rawG = rawGames && rawGames[i];
    let status: 'finished' | 'running' | 'not_started' = 'not_started';
    let winnerTeam: 'A' | 'B' | undefined;
    let duration: string | undefined;
    let scoreA: number | undefined;
    let scoreB: number | undefined;

    if (rawG) {
      if (rawG.status === 'finished') status = 'finished';
      else if (rawG.status === 'running') status = 'running';

      if (rawG.winner && rawG.winner.id) {
        if (oppA && rawG.winner.id === oppA.id) winnerTeam = 'A';
        else if (oppB && rawG.winner.id === oppB.id) winnerTeam = 'B';
      }
      if (rawG.length) {
        duration = `${Math.round(rawG.length / 60)} min`;
      }

      // Marcador del mapa (PandaScore: results[] con team_id + score).
      if (roundScoreGames.includes(game) && Array.isArray(rawG.results)) {
        const resA =
          rawG.results.find((r: any) => oppA && r?.team_id === oppA.id) || rawG.results[0];
        const resB =
          rawG.results.find((r: any) => oppB && r?.team_id === oppB.id) || rawG.results[1];
        if (resA && typeof resA.score === 'number') scoreA = resA.score;
        if (resB && typeof resB.score === 'number') scoreB = resB.score;
      }
    }

    result.push({
      position: i + 1,
      // Nombre real del mapa si la fuente lo trae (p. ej. "Haven"); si no, pool.
      mapName: rawG?.map?.name || pool[i % pool.length],
      status,
      winnerTeam,
      duration,
      scoreA,
      scoreB,
    });
  }

  return result;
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
    // Sin leagueId: la liga se resuelve por nombre en PandaScore.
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
    // Sin leagueId fijo: la liga se resuelve por nombre en PandaScore. Formato
    // variable por edición (fase suiza, liguillas de clasificación y playoffs).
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

// Mock realista enriquecido para cuando no haya token o conexión
const FALLBACK_MATCHES: Match[] = [
  {
    id: 'fb-1',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'LIVE',
    timeInfo: "78'",
    startTimeIso: new Date().toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'Real Madrid',
      shortName: 'RMA',
      score: 2,
      logo: 'https://crests.football-data.org/86.png',
      players: getKnownTeamRoster('Real Madrid', 'FÚTBOL'),
    },
    teamB: {
      name: 'Real Sociedad',
      shortName: 'RSO',
      score: 1,
      logo: 'https://crests.football-data.org/92.png',
      players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadio Santiago Bernabéu, Madrid',
      tournamentStage: 'Jornada 28',
      broadcastTv: ['DAZN LaLiga', 'Movistar Plus+', 'LaLiga TV Bar'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 18, type: 'goal', team: 'A', player: 'Vinícius Júnior', detail: 'Asistencia en profundidad de Bellingham (1-0)' },
        { minute: 34, type: 'card_yellow', team: 'B', player: 'Igor Zubeldia', detail: 'Falta táctica en la frontal' },
        { minute: 52, type: 'goal', team: 'B', player: 'Takefusa Kubo', detail: 'Gran disparo con rosca al segundo palo (1-1)' },
        { minute: 71, type: 'goal', team: 'A', player: 'Kylian Mbappé', detail: 'Definición ajustada al poste tras regate (2-1)' },
      ],
      rosterA: { teamName: 'Real Madrid', players: getKnownTeamRoster('Real Madrid', 'FÚTBOL') },
      rosterB: { teamName: 'Real Sociedad', players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-2',
    game: 'VALORANT',
    league: 'VCT EMEA Masters',
    status: 'LIVE',
    timeInfo: 'Mapa 2 [11-9]',
    startTimeIso: new Date().toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'Movistar KOI',
      shortName: 'KOI',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/43/1/koi-logo-png_seeklogo-434032.png',
      players: getKnownTeamRoster('Movistar KOI', 'VALORANT'),
    },
    teamB: {
      name: 'Fnatic',
      shortName: 'FNC',
      score: 0,
      logo: 'https://images.seeklogo.com/logo-png/38/1/fnatic-logo-png_seeklogo-385012.png',
      players: getKnownTeamRoster('Fnatic', 'VALORANT'),
    },
    details: {
      tournamentStage: 'Semifinal Lower Bracket',
      bestOf: 3,
      roundOrMap: 'Mapa 1: KOI 13-11 • Mapa 2: KOI 11-9',
      streams: getDefaultStreams('VALORANT', 'VCT EMEA Masters'),
      gamesBreakdown: [
        { position: 1, mapName: 'Bind', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 11, duration: '44m' },
        { position: 2, mapName: 'Ascent', status: 'running', scoreA: 11, scoreB: 9, duration: '38m' },
        { position: 3, mapName: 'Haven', status: 'not_started' },
      ],
      rosterA: { teamName: 'Movistar KOI', players: getKnownTeamRoster('Movistar KOI', 'VALORANT') },
      rosterB: { teamName: 'Fnatic', players: getKnownTeamRoster('Fnatic', 'VALORANT') },
    },
  },
  {
    id: 'fb-3',
    game: 'LOL',
    league: 'LEC Season Finals',
    status: 'LIVE',
    timeInfo: 'Juego 3 (24m)',
    startTimeIso: new Date().toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'G2 Esports',
      shortName: 'G2',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/38/1/g2-esports-logo-png_seeklogo-385013.png',
      players: getKnownTeamRoster('G2 Esports', 'LOL'),
    },
    teamB: {
      name: 'Team Heretics',
      shortName: 'TH',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/43/1/team-heretics-logo-png_seeklogo-434101.png',
      players: getKnownTeamRoster('Team Heretics', 'LOL'),
    },
    details: {
      tournamentStage: 'Gran Final',
      bestOf: 5,
      roundOrMap: 'Juego 1: G2 (32m) | Juego 2: TH (28m)',
      streams: getDefaultStreams('LOL', 'LEC Season Finals'),
      gamesBreakdown: [
        { position: 1, mapName: 'Grieta del Invocador 1', status: 'finished', winnerTeam: 'A', scoreA: 1, scoreB: 0, duration: '32m' },
        { position: 2, mapName: 'Grieta del Invocador 2', status: 'finished', winnerTeam: 'B', scoreA: 0, scoreB: 1, duration: '28m' },
        { position: 3, mapName: 'Grieta del Invocador 3', status: 'running', duration: '24m' },
        { position: 4, mapName: 'Grieta del Invocador 4', status: 'not_started' },
        { position: 5, mapName: 'Grieta del Invocador 5', status: 'not_started' },
      ],
      rosterA: { teamName: 'G2 Esports', players: getKnownTeamRoster('G2 Esports', 'LOL') },
      rosterB: { teamName: 'Team Heretics', players: getKnownTeamRoster('Team Heretics', 'LOL') },
    },
  },
  {
    id: 'fb-4',
    game: 'R6',
    league: 'Six Invitational',
    status: 'FINISHED',
    timeInfo: '7 - 5',
    startTimeIso: new Date(Date.now() - 3600000 * 5).toISOString(),
    tier: 'S',
    region: 'GLOBAL',
    teamA: {
      name: 'BDS Esport',
      shortName: 'BDS',
      score: 7,
      logo: 'https://cdn-api.pandascore.co/images/team/image/125863/600px_team_bds_2022_allmode.png',
    },
    teamB: {
      name: 'Team Secret',
      shortName: 'SEC',
      score: 5,
      logo: 'https://cdn-api.pandascore.co/images/team/image/3248/team_secret_2020_infobox.png',
    },
    details: {
      tournamentStage: 'Gran Final',
      bestOf: 1,
      roundOrMap: 'Clubhouse (7-5)',
      streams: getDefaultStreams('R6', 'Six Invitational'),
      gamesBreakdown: [
        { position: 1, mapName: 'Clubhouse', status: 'finished', winnerTeam: 'A', scoreA: 7, scoreB: 5, duration: '48m' },
      ],
    },
  },
  {
    id: 'fb-fin-foot-1',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 24).toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'Real Madrid',
      shortName: 'RMA',
      score: 2,
      logo: 'https://crests.football-data.org/86.png',
      players: getKnownTeamRoster('Real Madrid', 'FÚTBOL'),
    },
    teamB: {
      name: 'FC Barcelona',
      shortName: 'BAR',
      score: 1,
      logo: 'https://crests.football-data.org/81.png',
      players: getKnownTeamRoster('Barcelona', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadio Santiago Bernabéu, Madrid',
      tournamentStage: 'Jornada 27 - El Clásico',
      broadcastTv: ['DAZN LaLiga', 'Movistar Plus+'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 22, type: 'goal', team: 'A', player: 'Vinícius Júnior', detail: 'Remate cruzado tras pase de Bellingham (1-0)' },
        { minute: 49, type: 'goal', team: 'B', player: 'Lamine Yamal', detail: 'Disparo al ángulo desde fuera del área (1-1)' },
        { minute: 84, type: 'goal', team: 'A', player: 'Kylian Mbappé', detail: 'Gol de la victoria al contraataque (2-1)' },
      ],
      rosterA: { teamName: 'Real Madrid', players: getKnownTeamRoster('Real Madrid', 'FÚTBOL') },
      rosterB: { teamName: 'FC Barcelona', players: getKnownTeamRoster('Barcelona', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-fin-foot-2',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'FINISHED',
    timeInfo: '2 - 0',
    startTimeIso: new Date(Date.now() - 3600000 * 48).toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'Real Sociedad',
      shortName: 'RSO',
      score: 2,
      logo: 'https://crests.football-data.org/92.png',
      players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL'),
    },
    teamB: {
      name: 'Athletic Club',
      shortName: 'ATH',
      score: 0,
      logo: 'https://crests.football-data.org/77.png',
      players: getKnownTeamRoster('Athletic Club', 'FÚTBOL'),
    },
    details: {
      venue: 'Reale Arena, San Sebastián',
      tournamentStage: 'Jornada 26 - Derbi Vasco',
      broadcastTv: ['Movistar Plus+ LaLiga'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 31, type: 'goal', team: 'A', player: 'Take Kubo', detail: 'Definición precisa con el pie izquierdo (1-0)' },
        { minute: 76, type: 'goal', team: 'A', player: 'Mikel Oyarzabal', detail: 'Cabezazo tras saque de esquina (2-0)' },
      ],
      rosterA: { teamName: 'Real Sociedad', players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL') },
      rosterB: { teamName: 'Athletic Club', players: getKnownTeamRoster('Athletic Club', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-fin-foot-3',
    game: 'FÚTBOL',
    league: 'UEFA Champions League',
    status: 'FINISHED',
    timeInfo: '4 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 72).toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'FC Barcelona',
      shortName: 'BAR',
      score: 4,
      logo: 'https://crests.football-data.org/81.png',
      players: getKnownTeamRoster('Barcelona', 'FÚTBOL'),
    },
    teamB: {
      name: 'Bayern Munich',
      shortName: 'BAY',
      score: 1,
      logo: 'https://crests.football-data.org/5.png',
      players: getKnownTeamRoster('Bayern Munich', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadi Olímpic Lluís Companys, Barcelona',
      tournamentStage: 'Fase de Liga - Jornada 3',
      broadcastTv: ['Movistar Liga de Campeones'],
      streams: getDefaultStreams('FÚTBOL', 'Champions League'),
      footballEvents: [
        { minute: 1, type: 'goal', team: 'A', player: 'Raphinha', detail: 'Gol tempranero a la contra (1-0)' },
        { minute: 18, type: 'goal', team: 'B', player: 'Harry Kane', detail: 'Remate dentro del área pequeña (1-1)' },
        { minute: 36, type: 'goal', team: 'A', player: 'Robert Lewandowski', detail: 'Definición a puerta vacía (2-1)' },
        { minute: 45, type: 'goal', team: 'A', player: 'Raphinha', detail: 'Gran disparo cruzado con rosca (3-1)' },
        { minute: 56, type: 'goal', team: 'A', player: 'Raphinha', detail: 'Hat-trick estelar al contragolpe (4-1)' },
      ],
      rosterA: { teamName: 'FC Barcelona', players: getKnownTeamRoster('Barcelona', 'FÚTBOL') },
      rosterB: { teamName: 'Bayern Munich', players: getKnownTeamRoster('Bayern Munich', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-fin-vlr-1',
    game: 'VALORANT',
    league: 'VCT EMEA',
    status: 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 20).toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'Movistar KOI',
      shortName: 'KOI',
      score: 2,
      logo: 'https://images.seeklogo.com/logo-png/43/1/koi-logo-png_seeklogo-434032.png',
      players: getKnownTeamRoster('Movistar KOI', 'VALORANT'),
    },
    teamB: {
      name: 'Fnatic',
      shortName: 'FNC',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/38/1/fnatic-logo-png_seeklogo-385012.png',
      players: getKnownTeamRoster('Fnatic', 'VALORANT'),
    },
    details: {
      tournamentStage: 'Fase Regular - Semana 4',
      bestOf: 3,
      roundOrMap: 'Bind: 13-9 | Haven: 10-13 | Sunset: 13-11',
      streams: getDefaultStreams('VALORANT', 'VCT EMEA'),
      gamesBreakdown: [
        { position: 1, mapName: 'Bind', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 9, duration: '41m' },
        { position: 2, mapName: 'Haven', status: 'finished', winnerTeam: 'B', scoreA: 10, scoreB: 13, duration: '46m' },
        { position: 3, mapName: 'Sunset', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 11, duration: '52m' },
      ],
      rosterA: { teamName: 'Movistar KOI', players: getKnownTeamRoster('Movistar KOI', 'VALORANT') },
      rosterB: { teamName: 'Fnatic', players: getKnownTeamRoster('Fnatic', 'VALORANT') },
    },
  },
  {
    id: 'fb-fin-vlr-2',
    game: 'VALORANT',
    league: 'VCT EMEA',
    status: 'FINISHED',
    timeInfo: '2 - 0',
    startTimeIso: new Date(Date.now() - 3600000 * 44).toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'Team Heretics',
      shortName: 'TH',
      score: 2,
      logo: 'https://images.seeklogo.com/logo-png/43/1/team-heretics-logo-png_seeklogo-434101.png',
      players: getKnownTeamRoster('Team Heretics', 'VALORANT'),
    },
    teamB: {
      name: 'GiantX',
      shortName: 'GX',
      score: 0,
      logo: 'https://cdn-api.pandascore.co/images/team/image/132517/600px_giantx_allmode.png',
      players: getKnownTeamRoster('Giantx', 'VALORANT'),
    },
    details: {
      tournamentStage: 'Fase Regular - Semana 3',
      bestOf: 3,
      roundOrMap: 'Abyss: 13-7 | Lotus: 13-8',
      streams: getDefaultStreams('VALORANT', 'VCT EMEA'),
      gamesBreakdown: [
        { position: 1, mapName: 'Abyss', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 7, duration: '36m' },
        { position: 2, mapName: 'Lotus', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 8, duration: '39m' },
      ],
      rosterA: { teamName: 'Team Heretics', players: getKnownTeamRoster('Team Heretics', 'VALORANT') },
      rosterB: { teamName: 'GiantX', players: getKnownTeamRoster('Giantx', 'VALORANT') },
    },
  },
  {
    id: 'fb-fin-vlr-3',
    game: 'VALORANT',
    league: 'Valorant Champions',
    status: 'FINISHED',
    timeInfo: '3 - 2',
    startTimeIso: new Date(Date.now() - 3600000 * 80).toISOString(),
    tier: 'S',
    region: 'GLOBAL',
    teamA: {
      name: 'Sentinels',
      shortName: 'SEN',
      score: 3,
      logo: 'https://cdn-api.pandascore.co/images/team/image/127114/600px_sentinels_2020_allmode.png',
      players: getKnownTeamRoster('Sentinels', 'VALORANT'),
    },
    teamB: {
      name: 'Team Heretics',
      shortName: 'TH',
      score: 2,
      logo: 'https://images.seeklogo.com/logo-png/43/1/team-heretics-logo-png_seeklogo-434101.png',
      players: getKnownTeamRoster('Team Heretics', 'VALORANT'),
    },
    details: {
      tournamentStage: 'Gran Final de Campeones',
      bestOf: 5,
      roundOrMap: 'Lotus 13-11 | Sunset 9-13 | Abyss 13-8 | Bind 11-13 | Haven 13-9',
      streams: getDefaultStreams('VALORANT', 'Valorant Champions'),
      gamesBreakdown: [
        { position: 1, mapName: 'Lotus', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 11 },
        { position: 2, mapName: 'Sunset', status: 'finished', winnerTeam: 'B', scoreA: 9, scoreB: 13 },
        { position: 3, mapName: 'Abyss', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 8 },
        { position: 4, mapName: 'Bind', status: 'finished', winnerTeam: 'B', scoreA: 11, scoreB: 13 },
        { position: 5, mapName: 'Haven', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 9 },
      ],
      rosterA: { teamName: 'Sentinels', players: getKnownTeamRoster('Sentinels', 'VALORANT') },
      rosterB: { teamName: 'Team Heretics', players: getKnownTeamRoster('Team Heretics', 'VALORANT') },
    },
  },
  {
    id: 'fb-fin-lol-1',
    game: 'LOL',
    league: 'LEC (League of Legends EMEA Championship)',
    status: 'FINISHED',
    timeInfo: '3 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 30).toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'G2 Esports',
      shortName: 'G2',
      score: 3,
      logo: 'https://images.seeklogo.com/logo-png/38/1/g2-esports-logo-png_seeklogo-385013.png',
      players: getKnownTeamRoster('G2 Esports', 'LOL'),
    },
    teamB: {
      name: 'Fnatic',
      shortName: 'FNC',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/38/1/fnatic-logo-png_seeklogo-385012.png',
      players: getKnownTeamRoster('Fnatic', 'LOL'),
    },
    details: {
      tournamentStage: 'Final de Temporada LEC',
      bestOf: 5,
      roundOrMap: 'J1: G2 (28m) | J2: FNC (33m) | J3: G2 (25m) | J4: G2 (31m)',
      streams: getDefaultStreams('LOL', 'LEC (League of Legends EMEA Championship)'),
      gamesBreakdown: [
        { position: 1, mapName: 'Grieta del Invocador 1', status: 'finished', winnerTeam: 'A', scoreA: 1, scoreB: 0, duration: '28m' },
        { position: 2, mapName: 'Grieta del Invocador 2', status: 'finished', winnerTeam: 'B', scoreA: 0, scoreB: 1, duration: '33m' },
        { position: 3, mapName: 'Grieta del Invocador 3', status: 'finished', winnerTeam: 'A', scoreA: 1, scoreB: 0, duration: '25m' },
        { position: 4, mapName: 'Grieta del Invocador 4', status: 'finished', winnerTeam: 'A', scoreA: 1, scoreB: 0, duration: '31m' },
      ],
      rosterA: { teamName: 'G2 Esports', players: getKnownTeamRoster('G2 Esports', 'LOL') },
      rosterB: { teamName: 'Fnatic', players: getKnownTeamRoster('Fnatic', 'LOL') },
    },
  },
  {
    id: 'fb-fin-cs-1',
    game: 'CS2',
    league: 'ESL Pro League',
    status: 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 18).toISOString(),
    tier: 'S',
    region: 'GLOBAL',
    teamA: {
      name: 'NAVI',
      shortName: 'NAVI',
      score: 2,
      logo: 'https://images.seeklogo.com/logo-png/43/1/natus-vincere-navi-logo-png_seeklogo-434031.png',
      players: getKnownTeamRoster('NAVI', 'CS2'),
    },
    teamB: {
      name: 'FaZe Clan',
      shortName: 'FAZE',
      score: 1,
      logo: 'https://images.seeklogo.com/logo-png/36/1/faze-clan-logo-png_seeklogo-360699.png',
      players: getKnownTeamRoster('FaZe Clan', 'CS2'),
    },
    details: {
      tournamentStage: 'Cuartos de Final',
      bestOf: 3,
      roundOrMap: 'Mirage: 13-10 | Nuke: 8-13 | Ancient: 13-9',
      streams: getDefaultStreams('CS2', 'ESL Pro League'),
      gamesBreakdown: [
        { position: 1, mapName: 'Mirage', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 10, duration: '47m' },
        { position: 2, mapName: 'Nuke', status: 'finished', winnerTeam: 'B', scoreA: 8, scoreB: 13, duration: '41m' },
        { position: 3, mapName: 'Ancient', status: 'finished', winnerTeam: 'A', scoreA: 13, scoreB: 9, duration: '44m' },
      ],
      rosterA: { teamName: 'NAVI', players: getKnownTeamRoster('NAVI', 'CS2') },
      rosterB: { teamName: 'FaZe Clan', players: getKnownTeamRoster('FaZe Clan', 'CS2') },
    },
  },
  {
    id: 'fb-fin-fut-1',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'FINISHED',
    timeInfo: '3 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 22).toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'Real Madrid',
      shortName: 'RMA',
      score: 3,
      logo: 'https://crests.football-data.org/86.png',
      players: getKnownTeamRoster('Real Madrid', 'FÚTBOL'),
    },
    teamB: {
      name: 'Atlético de Madrid',
      shortName: 'ATM',
      score: 1,
      logo: 'https://crests.football-data.org/78.png',
      players: getKnownTeamRoster('Atlético de Madrid', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadio Santiago Bernabéu, Madrid',
      tournamentStage: 'Jornada 27',
      broadcastTv: ['DAZN LaLiga', 'Movistar Plus+'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 14, type: 'goal', team: 'A', player: 'Vinícius Júnior', detail: 'Remate cruzado (1-0)' },
        { minute: 39, type: 'goal', team: 'B', player: 'Antoine Griezmann', detail: 'Golpeo colocado desde la frontal (1-1)' },
        { minute: 67, type: 'goal', team: 'A', player: 'Jude Bellingham', detail: 'Cabezazo tras saque de esquina (2-1)' },
        { minute: 89, type: 'goal', team: 'A', player: 'Kylian Mbappé', detail: 'Contragolpe rápido (3-1)' },
      ],
      rosterA: { teamName: 'Real Madrid', players: getKnownTeamRoster('Real Madrid', 'FÚTBOL') },
      rosterB: { teamName: 'Atlético de Madrid', players: getKnownTeamRoster('Atlético de Madrid', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-fin-fut-2',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: new Date(Date.now() - 3600000 * 26).toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'FC Barcelona',
      shortName: 'BAR',
      score: 2,
      logo: 'https://crests.football-data.org/81.png',
      players: getKnownTeamRoster('Barcelona', 'FÚTBOL'),
    },
    teamB: {
      name: 'Athletic Club',
      shortName: 'ATH',
      score: 1,
      logo: 'https://crests.football-data.org/77.png',
      players: getKnownTeamRoster('Athletic Club', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadi Olímpic Lluís Companys, Barcelona',
      tournamentStage: 'Jornada 27',
      broadcastTv: ['Movistar Plus+ LaLiga'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 24, type: 'goal', team: 'A', player: 'Lamine Yamal', detail: 'Disparo con rosca a la escuadra (1-0)' },
        { minute: 42, type: 'goal', team: 'B', player: 'Oihan Sancet', detail: 'Penalti convertido (1-1)' },
        { minute: 75, type: 'goal', team: 'A', player: 'Robert Lewandowski', detail: 'Remate de primeras en el área pequeña (2-1)' },
      ],
      rosterA: { teamName: 'FC Barcelona', players: getKnownTeamRoster('Barcelona', 'FÚTBOL') },
      rosterB: { teamName: 'Athletic Club', players: getKnownTeamRoster('Athletic Club', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-fin-fut-3',
    game: 'FÚTBOL',
    league: 'LaLiga EA Sports',
    status: 'FINISHED',
    timeInfo: '2 - 0',
    startTimeIso: new Date(Date.now() - 3600000 * 28).toISOString(),
    tier: 'S',
    region: 'ESPAÑA',
    teamA: {
      name: 'Real Sociedad',
      shortName: 'RSO',
      score: 2,
      logo: 'https://crests.football-data.org/92.png',
      players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL'),
    },
    teamB: {
      name: 'Athletic Club',
      shortName: 'ATH',
      score: 0,
      logo: 'https://crests.football-data.org/77.png',
      players: getKnownTeamRoster('Athletic Club', 'FÚTBOL'),
    },
    details: {
      venue: 'Reale Arena, San Sebastián',
      tournamentStage: 'Jornada 27',
      broadcastTv: ['DAZN LaLiga'],
      streams: getDefaultStreams('FÚTBOL', 'LaLiga EA Sports'),
      footballEvents: [
        { minute: 31, type: 'goal', team: 'A', player: 'Mikel Oyarzabal', detail: 'Zurdazo cruzado (1-0)' },
        { minute: 82, type: 'goal', team: 'A', player: 'Takefusa Kubo', detail: 'Jugada individual y definición rasa (2-0)' },
      ],
      rosterA: { teamName: 'Real Sociedad', players: getKnownTeamRoster('Real Sociedad', 'FÚTBOL') },
      rosterB: { teamName: 'Athletic Club', players: getKnownTeamRoster('Athletic Club', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-5',
    game: 'FÚTBOL',
    league: 'UEFA Champions League',
    status: 'UPCOMING',
    timeInfo: '21:00h',
    startTimeIso: new Date(Date.now() + 3600000 * 3).toISOString(),
    tier: 'S',
    region: 'EMEA',
    teamA: {
      name: 'FC Barcelona',
      shortName: 'BAR',
      score: '-',
      logo: 'https://crests.football-data.org/81.png',
      players: getKnownTeamRoster('Barcelona', 'FÚTBOL'),
    },
    teamB: {
      name: 'Bayern Munich',
      shortName: 'BAY',
      score: '-',
      logo: 'https://crests.football-data.org/5.png',
      players: getKnownTeamRoster('Bayern Munich', 'FÚTBOL'),
    },
    details: {
      venue: 'Estadi Olímpic Lluís Companys, Barcelona',
      tournamentStage: 'Fase de Liga - Jornada 4',
      broadcastTv: ['Movistar Liga de Campeones', 'UEFA TV'],
      streams: getDefaultStreams('FÚTBOL', 'UEFA Champions League'),
      rosterA: { teamName: 'FC Barcelona', players: getKnownTeamRoster('Barcelona', 'FÚTBOL') },
      rosterB: { teamName: 'Bayern Munich', players: getKnownTeamRoster('Bayern Munich', 'FÚTBOL') },
    },
  },
  {
    id: 'fb-6',
    game: 'CS2',
    league: 'ESL Pro League',
    status: 'UPCOMING',
    timeInfo: '19:30h',
    startTimeIso: new Date(Date.now() + 3600000 * 2).toISOString(),
    tier: 'S',
    region: 'GLOBAL',
    teamA: {
      name: 'NAVI',
      shortName: 'NAVI',
      score: '-',
      logo: 'https://images.seeklogo.com/logo-png/43/1/natus-vincere-navi-logo-png_seeklogo-434031.png',
      players: getKnownTeamRoster('NAVI', 'CS2'),
    },
    teamB: {
      name: 'FaZe Clan',
      shortName: 'FAZE',
      score: '-',
      logo: 'https://images.seeklogo.com/logo-png/36/1/faze-clan-logo-png_seeklogo-360699.png',
      players: getKnownTeamRoster('FaZe Clan', 'CS2'),
    },
    details: {
      tournamentStage: 'Semifinales',
      bestOf: 3,
      streams: getDefaultStreams('CS2', 'ESL Pro League'),
      gamesBreakdown: [
        { position: 1, mapName: 'Mirage', status: 'not_started' },
        { position: 2, mapName: 'Nuke', status: 'not_started' },
        { position: 3, mapName: 'Inferno', status: 'not_started' },
      ],
      rosterA: { teamName: 'NAVI', players: getKnownTeamRoster('NAVI', 'CS2') },
      rosterB: { teamName: 'FaZe Clan', players: getKnownTeamRoster('FaZe Clan', 'CS2') },
    },
  },
];

/**
 * Convierte un partido crudo de Football-Data.org en el modelo interno Match.
 * Se usa tanto para la ventana global de partidos como para el detalle de competición.
 */
export function mapFootballDataMatch(m: any): Match {
  let status: MatchStatus = 'UPCOMING';
  if (m.status === 'IN_PLAY' || m.status === 'PAUSED') status = 'LIVE';
  else if (m.status === 'FINISHED') status = 'FINISHED';

  const matchDateIso = m.utcDate || null;
  const homeName = m.homeTeam?.name || 'Local';
  const awayName = m.awayTeam?.name || 'Visitante';

  const liveHomeScore = m.score?.regularTime?.home ?? m.score?.fullTime?.home ?? m.score?.halfTime?.home;
  const liveAwayScore = m.score?.regularTime?.away ?? m.score?.fullTime?.away ?? m.score?.halfTime?.away;
  const scoreH = typeof liveHomeScore === 'number' ? liveHomeScore : status === 'UPCOMING' ? '-' : 0;
  const scoreA = typeof liveAwayScore === 'number' ? liveAwayScore : status === 'UPCOMING' ? '-' : 0;

  let liveDetail: string | undefined;
  if (status === 'LIVE') {
    liveDetail = m.status === 'PAUSED' ? `Descanso (${scoreH}-${scoreA})` : `${m.minute || 'En Juego'}' (${scoreH}-${scoreA})`;
  }
  const schedule = formatMatchSchedule(matchDateIso, status, liveDetail);

  // Resolver Tier en Fútbol
  const code = (m.competition?.code || '').toUpperCase();
  const tier = resolveTournamentTier('FÚTBOL', m.competition?.name, m.stage, code);

  // Resolver Región en Fútbol
  const region = resolveMatchRegion(
    'FÚTBOL',
    m.competition?.name,
    m.stage,
    '',
    m.competition?.area?.code,
    m.competition?.area?.code
  );

  const playersHome = getKnownTeamRoster(homeName, 'FÚTBOL');
  const playersAway = getKnownTeamRoster(awayName, 'FÚTBOL');
  const streams = getDefaultStreams('FÚTBOL', m.competition?.name);

  // Los goles reales se consultan aparte (ScoreService.fetchFootballMatchGoals)
  // solo cuando hacen falta para las alertas: nada de inventar cronologías.
  const footballEvents: FootballEvent[] = [];

  const timeInfo = status === 'FINISHED' ? `${scoreH} - ${scoreA}` : schedule.badgeText;

  const liveRoundScore: LiveRoundScore | undefined =
    status === 'LIVE'
      ? {
          scoreA: typeof scoreH === 'number' ? scoreH : 0,
          scoreB: typeof scoreA === 'number' ? scoreA : 0,
          roundOrTime: m.status === 'PAUSED' ? 'Descanso' : m.minute ? `${m.minute}'` : 'En Juego',
        }
      : undefined;

  return {
    id: `foot-${m.id}`,
    game: 'FÚTBOL' as SportCategory,
    league: m.competition?.name || 'Fútbol',
    status,
    timeInfo,
    startTimeIso: matchDateIso || new Date().toISOString(),
    tier,
    region,
    masterTournamentId:
      resolveMasterTournamentId('FÚTBOL', m.competition?.name, m.stage, undefined, m.competition?.code) ||
      undefined,
    teamA: {
      id: m.homeTeam?.id,
      name: homeName,
      shortName: m.homeTeam?.tla || m.homeTeam?.shortName || 'LOC',
      score: scoreH,
      logo: m.homeTeam?.crest,
      players: playersHome,
    },
    teamB: {
      id: m.awayTeam?.id,
      name: awayName,
      shortName: m.awayTeam?.tla || m.awayTeam?.shortName || 'VIS',
      score: scoreA,
      logo: m.awayTeam?.crest,
      players: playersAway,
    },
    liveRoundScore,
    details: {
      venue: m.venue || 'Estadio Principal',
      tournamentStage: m.matchday ? `Jornada ${m.matchday}` : m.stage ? m.stage.replace(/_/g, ' ') : undefined,
      streams,
      broadcastTv: ['DAZN LaLiga', 'Movistar Plus+', 'LaLiga TV Bar'],
      footballEvents,
      rosterA: playersHome.length > 0 ? { teamName: homeName, players: playersHome } : undefined,
      rosterB: playersAway.length > 0 ? { teamName: awayName, players: playersAway } : undefined,
    },
  };
}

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

/** Lado (A/B) al que pertenece un equipo del detalle comparando por id. */
function footballDetailSide(
  teamId: number | string | undefined | null,
  homeId: number | string | undefined | null,
  awayId: number | string | undefined | null
): 'A' | 'B' | undefined {
  if (teamId === undefined || teamId === null) return undefined;
  if (homeId !== undefined && homeId !== null && String(teamId) === String(homeId)) return 'A';
  if (awayId !== undefined && awayId !== null && String(teamId) === String(awayId)) return 'B';
  return undefined;
}

/** Goles reales del payload de detalle (`goals[]`). */
function mapFootballGoals(data: any): MatchGoal[] {
  const homeId = data?.homeTeam?.id;
  const awayId = data?.awayTeam?.id;
  const goals: MatchGoal[] = [];
  for (const g of Array.isArray(data?.goals) ? data.goals : []) {
    if (typeof g?.minute !== 'number') continue;
    goals.push({
      minute: g.minute,
      injuryTime: typeof g.injuryTime === 'number' ? g.injuryTime : null,
      scorer: g.scorer?.name,
      assist: g.assist?.name,
      type: g.type,
      team: footballDetailSide(g.team?.id, homeId, awayId),
      scoreA: typeof g.score?.home === 'number' ? g.score.home : undefined,
      scoreB: typeof g.score?.away === 'number' ? g.score.away : undefined,
    });
  }
  return goals;
}

/** Amonestaciones y expulsiones del payload de detalle (`bookings[]`). */
function mapFootballBookings(data: any): FootballBooking[] {
  const homeId = data?.homeTeam?.id;
  const awayId = data?.awayTeam?.id;
  const bookings: FootballBooking[] = [];
  for (const b of Array.isArray(data?.bookings) ? data.bookings : []) {
    if (typeof b?.minute !== 'number') continue;
    const card = String(b.card || 'YELLOW').toUpperCase();
    bookings.push({
      minute: b.minute,
      injuryTime: typeof b.injuryTime === 'number' ? b.injuryTime : null,
      card: card === 'RED' ? 'RED' : card === 'YELLOW_RED' ? 'YELLOW_RED' : 'YELLOW',
      player: b.player?.name,
      team: footballDetailSide(b.team?.id, homeId, awayId),
    });
  }
  return bookings;
}

/** Cambios del payload de detalle (`substitutions[]`). */
function mapFootballSubstitutions(data: any): FootballSubstitution[] {
  const homeId = data?.homeTeam?.id;
  const awayId = data?.awayTeam?.id;
  const subs: FootballSubstitution[] = [];
  for (const s of Array.isArray(data?.substitutions) ? data.substitutions : []) {
    if (typeof s?.minute !== 'number') continue;
    subs.push({
      minute: s.minute,
      injuryTime: typeof s.injuryTime === 'number' ? s.injuryTime : null,
      playerIn: s.playerIn?.name,
      playerOut: s.playerOut?.name,
      team: footballDetailSide(s.team?.id, homeId, awayId),
    });
  }
  return subs;
}

/** Alineación + banquillo + entrenador + dibujo de un equipo. */
function mapFootballLineup(team: any): FootballTeamLineup | undefined {
  const mapPlayer = (p: any): FootballLineupPlayer | null => {
    if (!p || typeof p.name !== 'string' || !p.name.trim()) return null;
    return {
      id: p.id,
      name: p.name,
      position: typeof p.position === 'string' ? p.position : undefined,
      shirtNumber: typeof p.shirtNumber === 'number' ? p.shirtNumber : null,
    };
  };

  const starters = (Array.isArray(team?.lineup) ? team.lineup : [])
    .map(mapPlayer)
    .filter((p: FootballLineupPlayer | null): p is FootballLineupPlayer => p !== null);
  const bench = (Array.isArray(team?.bench) ? team.bench : [])
    .map(mapPlayer)
    .filter((p: FootballLineupPlayer | null): p is FootballLineupPlayer => p !== null);
  const formation = typeof team?.formation === 'string' && team.formation ? team.formation : undefined;
  const coach = typeof team?.coach?.name === 'string' ? team.coach.name : undefined;

  if (starters.length === 0 && bench.length === 0 && !formation && !coach) return undefined;
  return { formation, coach, starters, bench };
}

/** Estadísticas de equipo (posesión, tiros, faltas...) de un lado. */
function mapFootballTeamStats(stats: any): FootballTeamStats | undefined {
  if (!stats || typeof stats !== 'object') return undefined;
  const num = (key: string): number | undefined =>
    typeof stats[key] === 'number' ? stats[key] : undefined;
  const mapped: FootballTeamStats = {
    ballPossession: num('ball_possession'),
    shots: num('shots'),
    shotsOnGoal: num('shots_on_goal'),
    shotsOffGoal: num('shots_off_goal'),
    fouls: num('fouls'),
    cornerKicks: num('corner_kicks'),
    offsides: num('offsides'),
    saves: num('saves'),
    yellowCards: num('yellow_cards'),
    redCards: num('red_cards'),
  };
  return Object.values(mapped).some((v) => v !== undefined) ? mapped : undefined;
}

/** Convierte el payload de `/v4/matches/{id}` en el modelo interno de detalle. */
export function mapFootballMatchDetail(data: any): FootballMatchDetail {
  const referee = (Array.isArray(data?.referees) ? data.referees : []).find(
    (r: any) => String(r?.type || '').toUpperCase() === 'REFEREE'
  );

  return {
    status: data?.status,
    minute: typeof data?.minute === 'number' ? data.minute : null,
    injuryTime: typeof data?.injuryTime === 'number' ? data.injuryTime : null,
    halfTimeA: typeof data?.score?.halfTime?.home === 'number' ? data.score.halfTime.home : null,
    halfTimeB: typeof data?.score?.halfTime?.away === 'number' ? data.score.halfTime.away : null,
    duration: data?.score?.duration,
    venue: data?.venue || undefined,
    referee: referee?.name,
    goals: mapFootballGoals(data),
    bookings: mapFootballBookings(data),
    substitutions: mapFootballSubstitutions(data),
    lineupA: mapFootballLineup(data?.homeTeam),
    lineupB: mapFootballLineup(data?.awayTeam),
    statsA: mapFootballTeamStats(data?.homeTeam?.statistics),
    statsB: mapFootballTeamStats(data?.awayTeam?.statistics),
  };
}

/** Caché en memoria de las previas (forma + H2H) para no repetir consultas. */
const MATCH_PREVIEW_CACHE = new Map<string, { ts: number; data: MatchPreviewData }>();
const MATCH_PREVIEW_TTL_MS = 10 * 60 * 1000;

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

/** Convierte un partido crudo de Football-Data en una entrada de forma reciente. */
function toFootballFormEntry(raw: any, teamId: number | string): TeamFormEntry | null {
  const home = raw?.homeTeam || {};
  const away = raw?.awayTeam || {};
  const isHome = String(home.id) === String(teamId);
  const theirs = isHome ? away : home;
  const h = raw?.score?.fullTime?.home;
  const a = raw?.score?.fullTime?.away;
  if (typeof h !== 'number' || typeof a !== 'number') return null;
  const winner = raw?.score?.winner; // 'HOME_TEAM' | 'AWAY_TEAM' | 'DRAW'
  const result: TeamFormEntry['result'] =
    winner === 'DRAW' ? 'D' : (winner === 'HOME_TEAM') === isHome ? 'W' : 'L';
  return {
    dateIso: raw.utcDate || '',
    league: raw.competition?.name || undefined,
    opponentName: theirs.name || 'Rival',
    scoreFor: isHome ? h : a,
    scoreAgainst: isHome ? a : h,
    result,
  };
}

/** Convierte un enfrentamiento crudo de Football-Data en una entrada de cara a cara. */
function toFootballH2HEntry(raw: any): HeadToHeadEntry | null {
  const h = raw?.score?.fullTime?.home;
  const a = raw?.score?.fullTime?.away;
  if (typeof h !== 'number' || typeof a !== 'number') return null;
  return {
    dateIso: raw.utcDate || '',
    league: raw.competition?.name || undefined,
    teamA: raw.homeTeam?.name || 'Local',
    teamB: raw.awayTeam?.name || 'Visitante',
    scoreA: h,
    scoreB: a,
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
      const matchedVlrHrefs = new Set<string>();
      for (const pm of pandaMatches) {
        if (pm.game === 'VALORANT') {
          const vlrMatch = vlrLiveMatches.find((vm) =>
            areTeamsMatching(pm.teamA.name, pm.teamB.name, vm.teamA.name, vm.teamB.name)
          );

          if (vlrMatch) {
            matchedVlrHrefs.add(vlrMatch.id);
            pm.status = 'LIVE';
            pm.timeInfo = 'EN DIRECTO';
            // VLR es la fuente autoritativa del estado en directo: su desglose de
            // mapas sustituye al de PandaScore aunque ahora no haya un mapa en curso.
            if (pm.details) {
              pm.details.roundOrMap = undefined;
              if (vlrMatch.details?.gamesBreakdown && vlrMatch.details.gamesBreakdown.length > 0) {
                pm.details.gamesBreakdown = vlrMatch.details.gamesBreakdown;
              }
            }
            // Entre mapas (el anterior terminó y el siguiente no empezó) no se arrastra
            // el tanteo de rondas del mapa terminado (evita "1-0" junto a "13-8").
            pm.liveRoundScore = vlrMatch.liveRoundScore;
            if (typeof vlrMatch.teamA.score === 'number' && typeof vlrMatch.teamB.score === 'number') {
              pm.teamA.score = Math.max(typeof pm.teamA.score === 'number' ? pm.teamA.score : 0, vlrMatch.teamA.score);
              pm.teamB.score = Math.max(typeof pm.teamB.score === 'number' ? pm.teamB.score : 0, vlrMatch.teamB.score);
            }
            if (pm.details?.gamesBreakdown) {
              const finishedA = pm.details.gamesBreakdown.filter((g) => g.winnerTeam === 'A').length;
              const finishedB = pm.details.gamesBreakdown.filter((g) => g.winnerTeam === 'B').length;
              if (typeof pm.teamA.score === 'number' && pm.teamA.score < finishedA) pm.teamA.score = finishedA;
              if (typeof pm.teamB.score === 'number' && pm.teamB.score < finishedB) pm.teamB.score = finishedB;
            }
          }
        }
      }

      // Partidos en directo de VLR que no estuvieran en PandaScore
      const unmergedVlr = vlrLiveMatches.filter((vm) => !matchedVlrHrefs.has(vm.id));

      let combined: Match[] = [];

      if (footballEnabled && footballMatches.length > 0) {
        combined = [...combined, ...footballMatches];
      }

      if (esportsEnabled && pandaMatches.length > 0) {
        combined = [...combined, ...pandaMatches];
      }

      if (unmergedVlr.length > 0) {
        combined = [...combined, ...unmergedVlr];
      }

      // Para cualquier otro partido en directo de esports con mapas en juego,
      // asegurar liveRoundScore — pero solo con el tanteo REAL del mapa: antes se
      // rellenaba con el marcador de la serie cuando la fuente no traía rondas
      // (R6 y CS2 en directo) y la insignia mostraba "1-0".
      for (const m of combined) {
        if (m.status === 'LIVE' && !m.liveRoundScore && m.details?.gamesBreakdown) {
          const runningMap = m.details.gamesBreakdown.find((g) => g.status === 'running');
          if (
            runningMap &&
            typeof runningMap.scoreA === 'number' &&
            typeof runningMap.scoreB === 'number'
          ) {
            m.liveRoundScore = {
              scoreA: runningMap.scoreA,
              scoreB: runningMap.scoreB,
              mapName: runningMap.mapName,
              mapNumber: runningMap.position,
              roundOrTime: `${runningMap.mapName || 'Mapa'}: ${runningMap.scoreA}-${runningMap.scoreB}`,
            };
          }
        }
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
          m.masterTournamentId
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
    // Gezzly. Fútbol: FotMob completa minuto y marcador real en vivo. Se
    // ejecutan en paralelo; la UI ya está pintada con las fuentes principales.
    try {
      const combinedForEnrich = buildCombined();
      await Promise.allSettled([
        combinedForEnrich.some((m) => m.game === 'R6')
          ? R6StatsService.enrichR6Matches(combinedForEnrich)
          : Promise.resolve(),
        combinedForEnrich.some((m) => m.game === 'FÚTBOL' && m.status === 'LIVE')
          ? FootballStatsService.enrichFootballMatches(combinedForEnrich)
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
            tier: 'S',
            region: resolveMatchRegion('VALORANT', item.league),
            masterTournamentId: resolveMasterTournamentId('VALORANT', item.league) || undefined,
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
              results.push({
                id: master ? master.id : `panda-league-${item.id}`,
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

          // Evitar duplicar competiciones que ya existen en el catálogo maestro.
          if (
            MASTER_TOURNAMENTS.some(
              (t) => t.game === 'FÚTBOL' && t.name.toLowerCase() === name.toLowerCase()
            )
          ) {
            continue;
          }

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
            id: `football-comp-${comp.id}`,
            name,
            shortName: typeof comp.code === 'string' && comp.code.length <= 8 ? comp.code : undefined,
            logo: comp.emblem || undefined,
            game: 'FÚTBOL',
            tier: resolveTournamentTier('FÚTBOL', name),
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

    const tn = tournament.name.toLowerCase();
    const tShort = (tournament.shortName || '').toLowerCase();
    const tSlug = (tournament.slug || '').toLowerCase();

    // Año objetivo del torneo abierto (de su temporada o de su nombre): un partido
    // que declare otro año (p. ej. "Demacia Cup 2025" al abrir la edición 2026) no
    // debe colarse en la pestaña de partidos.
    const targetYearMatch = `${tournament.season || ''} ${tournament.name || ''}`.match(/\b(20\d{2})\b/);
    const targetYear = targetYearMatch ? parseInt(targetYearMatch[1], 10) : undefined;

    // Coincidencia por palabra completa (evita que "VCT" incluya partidos de
    // cualquier evento VCT, como cuando se abría Masters con el texto genérico).
    const containsWord = (haystack: string, needle: string) => {
      if (!needle || needle.length < 3) return false;
      const idx = haystack.indexOf(needle);
      if (idx < 0) return false;
      const before = idx === 0 ? ' ' : haystack[idx - 1];
      const after = idx + needle.length >= haystack.length ? ' ' : haystack[idx + needle.length];
      return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
    };

    return allMatches.filter((m) => {
      if (m.game !== tournament.game) return false;
      if (targetYear !== undefined) {
        const years = `${m.league} ${m.details?.tournamentStage || ''}`.match(/\b20\d{2}\b/g);
        if (years && years.every((y) => parseInt(y, 10) !== targetYear)) return false;
      }
      // Vía fiable: el partido conoce su torneo maestro
      if (m.masterTournamentId && m.masterTournamentId === tournament.id) return true;

      const ml = m.league.toLowerCase();
      const ms = (m.details?.tournamentStage || '').toLowerCase();
      if (
        containsWord(ml, tn) ||
        containsWord(tn, ml) ||
        containsWord(ml, tShort) ||
        containsWord(ms, tn)
      ) {
        return true;
      }
      if (tSlug && containsWord(ml, tSlug)) return true;
      // Alias con coincidencia estricta: "championship" (Segunda inglesa) no
      // debe colarse como UCL por contener "champions".
      if (
        (tournament.id === 'foot-PD' || tShort === 'laliga') &&
        ((ml.includes('laliga') && !ml.includes('hypermotion')) || ml.includes('primera division'))
      ) {
        return true;
      }
      if (
        (tournament.id === 'foot-CL' || tShort === 'champions') &&
        (ml.includes('champions league') || ml.includes('uefa champions'))
      ) {
        return true;
      }
      if (tShort === 'lec' && ml.includes('lec')) return true;
      if (tn.includes('vct') && ml.includes('vct') && tShort && ml.includes(tShort)) return true;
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

