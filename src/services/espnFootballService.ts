import type {
  FootballBooking,
  FootballGoalCancel,
  FootballLineupPlayer,
  FootballMatchDetail,
  FootballSubstitution,
  FootballTeamLineup,
  FootballTeamStats,
  Match,
  MatchGoal,
  StandingGroup,
  StandingRow,
  TournamentItem,
} from './types';

const ESPN_SITE_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_V2_BASE = 'https://site.api.espn.com/apis/v2/sports/soccer';
const REQUEST_TIMEOUT_MS = 8000;

const LEAGUE_DATA_TTL_MS = 5 * 60 * 1000;
const DETAIL_LIVE_TTL_MS = 45 * 1000;
const DETAIL_STATIC_TTL_MS = 5 * 60 * 1000;
const EVENT_ID_TTL_MS = 5 * 60 * 1000;

export interface EspnLeagueData {
  slug: string;
  season?: string;
  standings: StandingGroup[];
  matches: Match[];
}

const LEAGUE_CACHE = new Map<string, { ts: number; data: EspnLeagueData }>();
const DETAIL_CACHE = new Map<string, { ts: number; live: boolean; detail: FootballMatchDetail }>();
const EVENT_ID_CACHE = new Map<string, { ts: number; found: { id: string; slug: string } | null }>();

const ID_TO_ESPN_SLUG: Record<string, string> = {
  'foot-pd': 'esp.1',
  'foot-cl': 'uefa.champions',
  'foot-pl': 'eng.1',
  'foot-bl1': 'ger.1',
  'foot-sa': 'ita.1',
  'foot-el': 'uefa.europa',
  'foot-sd': 'esp.2',
  'foot-cdr': 'esp.copa_del_rey',
};

const CODE_TO_ESPN_SLUG: Record<string, string> = {
  PD: 'esp.1',
  CL: 'uefa.champions',
  PL: 'eng.1',
  BL1: 'ger.1',
  SA: 'ita.1',
  EL: 'uefa.europa',
  ECL: 'uefa.europa.conf',
  SD: 'esp.2',
  ELC: 'eng.2',
  FL1: 'fra.1',
  DED: 'ned.1',
  PPL: 'por.1',
  BSA: 'bra.1',
  CLI: 'conmebol.libertadores',
  WC: 'fifa.world',
  EC: 'uefa.euro',
};

function normalizeAscii(value?: string): string {
  return (value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function includesWord(haystack: string, needle: string): boolean {
  const h = normalizeAscii(haystack);
  const n = normalizeAscii(needle);
  if (!h || !n) return false;
  return ` ${h} `.includes(` ${n} `);
}

const TEAM_STOPWORDS = new Set([
  'fc',
  'cf',
  'cd',
  'ud',
  'sd',
  'sc',
  'ac',
  'rcd',
  'rc',
  'club',
  'de',
  'del',
  'y',
  'the',
  'futbol',
  'football',
  'afc',
]);

function teamKey(name: string): string {
  return normalizeAscii(name)
    .split(' ')
    .filter((w) => w && !TEAM_STOPWORDS.has(w))
    .join('');
}

function sameTeam(a: string, b: string): boolean {
  const ka = teamKey(a);
  const kb = teamKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.length >= 4 && kb.length >= 4 && (ka.includes(kb) || kb.includes(ka))) return true;
  return false;
}

/**
 * Resuelve el slug oficial de ESPN para una competición de fútbol por ID maestro,
 * código oficial (`externalId`) o nombre (respetando límites de palabra).
 */
export function resolveEspnLeagueSlug(tournament: {
  id?: string;
  name?: string;
  externalId?: string | number;
}): string | null {
  const idLower = (tournament.id || '').toLowerCase().trim();
  if (idLower && ID_TO_ESPN_SLUG[idLower]) return ID_TO_ESPN_SLUG[idLower];

  const codeUpper =
    tournament.externalId !== undefined && tournament.externalId !== null
      ? String(tournament.externalId).toUpperCase().trim()
      : '';
  if (codeUpper && CODE_TO_ESPN_SLUG[codeUpper]) return CODE_TO_ESPN_SLUG[codeUpper];

  const text = normalizeAscii(tournament.name);
  if (!text) return null;

  if (
    includesWord(text, 'championship') &&
    !includesWord(text, 'european championship') &&
    !includesWord(text, 'world championship')
  ) {
    return 'eng.2';
  }
  if (
    includesWord(text, 'hypermotion') ||
    includesWord(text, 'segunda division') ||
    includesWord(text, 'laliga 2') ||
    includesWord(text, 'la liga 2') ||
    includesWord(text, 'laliga2')
  ) {
    return 'esp.2';
  }
  if (includesWord(text, 'conference league') || includesWord(text, 'conference')) {
    return 'uefa.europa.conf';
  }
  if (includesWord(text, 'europa league')) {
    return 'uefa.europa';
  }
  if (includesWord(text, 'champions league')) {
    return 'uefa.champions';
  }
  if (includesWord(text, 'copa del rey')) {
    return 'esp.copa_del_rey';
  }
  if (
    includesWord(text, 'laliga') ||
    includesWord(text, 'la liga') ||
    includesWord(text, 'primera division')
  ) {
    return 'esp.1';
  }
  if (
    includesWord(text, 'premier league') &&
    !['russian', 'scottish', 'ukrainian', 'egyptian', 'irish', 'welsh', 'canadian'].some((x) =>
      includesWord(text, x)
    )
  ) {
    return 'eng.1';
  }
  if (includesWord(text, 'bundesliga') && !includesWord(text, '2 bundesliga')) {
    return 'ger.1';
  }
  if (
    includesWord(text, 'brasileiro') ||
    includesWord(text, 'brasileirao') ||
    includesWord(text, 'brazil') ||
    includesWord(text, 'brasil')
  ) {
    return 'bra.1';
  }
  if (includesWord(text, 'serie a')) {
    return 'ita.1';
  }
  if (includesWord(text, 'ligue 1')) {
    return 'fra.1';
  }
  if (includesWord(text, 'eredivisie')) {
    return 'ned.1';
  }
  if (includesWord(text, 'primeira liga')) {
    return 'por.1';
  }
  if (includesWord(text, 'fa cup')) {
    return 'eng.fa';
  }
  if (includesWord(text, 'coppa italia')) {
    return 'ita.coppa_italia';
  }
  if (includesWord(text, 'dfb pokal')) {
    return 'ger.dfb_pokal';
  }
  if (includesWord(text, 'copa libertadores')) {
    return 'conmebol.libertadores';
  }
  if (includesWord(text, 'world cup') || includesWord(text, 'copa mundial')) {
    return 'fifa.world';
  }
  if (
    includesWord(text, 'uefa euro') ||
    includesWord(text, 'european championship') ||
    includesWord(text, 'eurocopa')
  ) {
    return 'uefa.euro';
  }

  return null;
}

/** Convierte `"2026-27 UEFA Champions League"` o `"2026-27"` en `"2026/2027"`. */
export function normalizeEspnSeason(raw?: string | number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;

  const rangeMatch = s.match(/\b(20\d{2})\s*[-/]\s*(\d{2,4})\b/);
  if (rangeMatch) {
    const start = rangeMatch[1];
    const endRaw = rangeMatch[2];
    const end = endRaw.length === 2 ? `${start.slice(0, 2)}${endRaw}` : endRaw;
    return `${start}/${end}`;
  }

  const singleYear = s.match(/\b(20\d{2})\b/);
  if (singleYear) return singleYear[1];

  return undefined;
}

/** Traduce la nota de clasificación de ESPN (`entry.note.description`) a zona visual. */
export function mapEspnZone(noteDesc?: string): StandingRow['zone'] {
  const d = (noteDesc || '').toLowerCase();
  if (!d) return undefined;
  if (d.includes('relegat') || d.includes('descenso')) return 'relegation';
  if (d.includes('eliminat')) return 'eliminated';
  if (
    d.includes('champions league') ||
    d.includes('round of 16') ||
    d.includes('qualifies for round of 16')
  ) {
    return 'champions';
  }
  if (d.includes('europa conference') || d.includes('conference league')) return 'conference';
  if (d.includes('europa league')) return 'europa';
  if (d.includes('playoff') || d.includes('knockout') || d.includes('promotion')) {
    return 'playoff_upper';
  }
  return undefined;
}

function translateGroupName(raw?: string): string {
  const name = (raw || '').trim();
  if (!name) return 'Clasificación General';
  const lower = name.toLowerCase();
  if (lower === 'league phase') return 'Fase de Liga Única';
  if (lower === 'overall' || lower === 'standings') return 'Clasificación General';
  return name;
}

function statNumber(entry: any, name: string): number {
  const found = Array.isArray(entry?.stats)
    ? entry.stats.find((s: any) => s?.name === name)
    : undefined;
  const v = typeof found?.value === 'number' ? found.value : Number(found?.value);
  return Number.isFinite(v) ? v : 0;
}

/** Parsea la clasificación oficial de ESPN (`/apis/v2/sports/soccer/{slug}/standings`). */
export function parseEspnStandings(json: any): {
  standings: StandingGroup[];
  season?: string;
} {
  if (!json || typeof json !== 'object') return { standings: [] };

  const rawGroups: any[] = [];
  if (Array.isArray(json.children) && json.children.length > 0) {
    for (const ch of json.children) {
      if (Array.isArray(ch?.standings?.entries) && ch.standings.entries.length > 0) {
        rawGroups.push({
          name: ch.name,
          seasonDisplayName: ch.standings?.seasonDisplayName,
          entries: ch.standings.entries,
        });
      }
    }
  } else if (Array.isArray(json?.standings?.entries) && json.standings.entries.length > 0) {
    rawGroups.push({
      name: json.name,
      seasonDisplayName: json.standings?.seasonDisplayName,
      entries: json.standings.entries,
    });
  }

  let season = normalizeEspnSeason(json?.season?.displayName || json?.season?.year);
  const standings: StandingGroup[] = [];

  for (const g of rawGroups) {
    if (!season && g.seasonDisplayName) {
      season = normalizeEspnSeason(g.seasonDisplayName);
    }

    const sortedEntries = (g.entries as any[])
      .map((entry, idx) => ({
        entry,
        rank: statNumber(entry, 'rank') || entry?.note?.rank || idx + 1,
      }))
      .sort((a, b) => a.rank - b.rank);

    const table: StandingRow[] = sortedEntries.map(({ entry, rank }, idx) => {
      const team = entry?.team || {};
      const teamIdNum = Number(team.id);
      return {
        position: rank || idx + 1,
        teamId: Number.isFinite(teamIdNum) && teamIdNum > 0 ? teamIdNum : undefined,
        teamName: String(team.displayName || team.name || 'Equipo'),
        shortName: team.abbreviation ? String(team.abbreviation) : undefined,
        teamLogo: team.logos?.[0]?.href ? String(team.logos[0].href) : undefined,
        playedGames: statNumber(entry, 'gamesPlayed'),
        won: statNumber(entry, 'wins'),
        draw: statNumber(entry, 'ties'),
        lost: statNumber(entry, 'losses'),
        points: statNumber(entry, 'points'),
        goalsFor: statNumber(entry, 'pointsFor'),
        goalsAgainst: statNumber(entry, 'pointsAgainst'),
        goalDifference: statNumber(entry, 'pointDifferential'),
        zone: mapEspnZone(entry?.note?.description),
      };
    });

    if (table.length > 0) {
      standings.push({
        groupName: translateGroupName(g.name),
        table,
      });
    }
  }

  return { standings, season };
}

function formatEspnUpcomingBadge(isoDate: string): string {
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return 'Por jugar';

  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');

  if (sameDay(d, now)) return `Hoy ${hh}:${mm}`;
  if (sameDay(d, tomorrow)) return `Mañana ${hh}:${mm}`;

  const months = [
    'ene',
    'feb',
    'mar',
    'abr',
    'may',
    'jun',
    'jul',
    'ago',
    'sep',
    'oct',
    'nov',
    'dic',
  ];
  return `${d.getDate()} ${months[d.getMonth()]} ${hh}:${mm}`;
}

/** Parsea los partidos del scoreboard oficial de ESPN al modelo interno `Match`. */
export function parseEspnScoreboardMatches(
  json: any,
  tournament: TournamentItem
): { matches: Match[]; season?: string } {
  const season = normalizeEspnSeason(
    json?.leagues?.[0]?.season?.displayName || json?.leagues?.[0]?.season?.year
  );
  const events: any[] = Array.isArray(json?.events) ? json.events : [];
  const matches: Match[] = [];

  for (const ev of events) {
    const comp = ev?.competitions?.[0];
    const competitors: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const home = competitors.find((c) => c?.homeAway === 'home');
    const away = competitors.find((c) => c?.homeAway === 'away');
    if (!home || !away) continue;

    const state = String(ev?.status?.type?.state || '').toLowerCase();
    const statusName = String(ev?.status?.type?.name || '').toUpperCase();
    const status: Match['status'] =
      state === 'in' ? 'LIVE' : state === 'post' ? 'FINISHED' : 'UPCOMING';

    const parsedH = parseInt(String(home.score ?? ''), 10);
    const parsedA = parseInt(String(away.score ?? ''), 10);
    const scoreA: number | string =
      status === 'UPCOMING' ? '-' : Number.isFinite(parsedH) ? parsedH : 0;
    const scoreB: number | string =
      status === 'UPCOMING' ? '-' : Number.isFinite(parsedA) ? parsedA : 0;

    const startTimeIso =
      typeof ev?.date === 'string' && ev.date ? ev.date : new Date().toISOString();

    const clockLabel =
      statusName === 'STATUS_HALFTIME'
        ? 'Descanso'
        : typeof ev?.status?.displayClock === 'string' && ev.status.displayClock
        ? ev.status.displayClock
        : 'En Juego';

    const timeInfo =
      status === 'FINISHED'
        ? `${scoreA} - ${scoreB}`
        : status === 'LIVE'
        ? clockLabel
        : formatEspnUpcomingBadge(startTimeIso);

    const homeTeam = home.team || {};
    const awayTeam = away.team || {};
    const homeIdNum = Number(homeTeam.id);
    const awayIdNum = Number(awayTeam.id);
    const homeName = String(homeTeam.displayName || homeTeam.name || 'Local');
    const awayName = String(awayTeam.displayName || awayTeam.name || 'Visitante');

    matches.push({
      id: `espn-${ev.id}`,
      game: 'FÚTBOL',
      league: tournament.name,
      status,
      timeInfo,
      startTimeIso,
      tier: tournament.tier,
      region: tournament.region,
      masterTournamentId: tournament.id,
      teamA: {
        id: Number.isFinite(homeIdNum) && homeIdNum > 0 ? homeIdNum : undefined,
        name: homeName,
        shortName: homeTeam.abbreviation
          ? String(homeTeam.abbreviation)
          : homeName.slice(0, 3).toUpperCase(),
        score: scoreA,
        logo: homeTeam.logo ? String(homeTeam.logo) : undefined,
      },
      teamB: {
        id: Number.isFinite(awayIdNum) && awayIdNum > 0 ? awayIdNum : undefined,
        name: awayName,
        shortName: awayTeam.abbreviation
          ? String(awayTeam.abbreviation)
          : awayName.slice(0, 3).toUpperCase(),
        score: scoreB,
        logo: awayTeam.logo ? String(awayTeam.logo) : undefined,
      },
      liveRoundScore:
        status === 'LIVE'
          ? {
              scoreA: typeof scoreA === 'number' ? scoreA : 0,
              scoreB: typeof scoreB === 'number' ? scoreB : 0,
              roundOrTime: clockLabel,
            }
          : undefined,
      details: {
        venue: comp?.venue?.fullName ? String(comp.venue.fullName) : undefined,
        tournamentStage: comp?.notes?.[0]?.headline
          ? String(comp.notes[0].headline)
          : undefined,
        streams: [],
      },
    });
  }

  return { matches, season };
}

function parseClock(clock: any): { minute: number; injuryTime: number | null } | null {
  const display = typeof clock?.displayValue === 'string' ? clock.displayValue : '';
  const m = display.match(/^(\d+)(?:\s*'\s*\+\s*(\d+))?/);
  if (m) {
    const minute = parseInt(m[1], 10);
    const injuryTime = m[2] ? parseInt(m[2], 10) : null;
    return { minute, injuryTime };
  }
  const value = typeof clock?.value === 'number' ? clock.value : null;
  if (value !== null && value > 0) {
    return { minute: Math.floor(value / 60), injuryTime: null };
  }
  return null;
}

function mapPositionAbbrev(pos?: string): string | undefined {
  if (!pos) return undefined;
  const p = pos.toUpperCase().trim();
  if (p === 'G' || p === 'GK') return 'Portero';
  if (p === 'D' || p === 'DF' || p === 'CB' || p === 'LB' || p === 'RB' || p === 'WB') {
    return 'Defensa';
  }
  if (p === 'M' || p === 'MF' || p === 'CM' || p === 'CDM' || p === 'CAM' || p === 'LM' || p === 'RM') {
    return 'Centrocampista';
  }
  if (p === 'F' || p === 'FW' || p === 'ST' || p === 'CF' || p === 'LW' || p === 'RW') {
    return 'Delantero';
  }
  return pos;
}

function parseEspnRoster(rawRoster: any): FootballTeamLineup | undefined {
  if (!rawRoster || !Array.isArray(rawRoster.roster) || rawRoster.roster.length === 0) {
    return undefined;
  }
  const starters: FootballLineupPlayer[] = [];
  const bench: FootballLineupPlayer[] = [];

  for (const p of rawRoster.roster) {
    const name = p?.athlete?.displayName || p?.athlete?.fullName;
    if (!name) continue;
    const jerseyNum = parseInt(String(p.jersey ?? ''), 10);
    const idNum = Number(p?.athlete?.id);
    const player: FootballLineupPlayer = {
      id: Number.isFinite(idNum) && idNum > 0 ? idNum : undefined,
      name: String(name),
      position: mapPositionAbbrev(
        p?.position?.abbreviation || p?.position?.displayName
      ),
      shirtNumber: Number.isFinite(jerseyNum) ? jerseyNum : null,
    };
    if (p.starter) starters.push(player);
    else bench.push(player);
  }

  if (starters.length === 0 && bench.length === 0) return undefined;

  return {
    formation: rawRoster.formation ? String(rawRoster.formation) : undefined,
    starters,
    bench,
  };
}

function parseEspnTeamStats(rawTeam: any): FootballTeamStats | undefined {
  const list: any[] = Array.isArray(rawTeam?.statistics) ? rawTeam.statistics : [];
  if (list.length === 0) return undefined;

  const byName = new Map<string, number>();
  for (const s of list) {
    if (!s?.name) continue;
    const val = parseFloat(String(s.displayValue ?? s.value ?? ''));
    if (Number.isFinite(val)) byName.set(String(s.name), val);
  }

  const totalShots = byName.get('totalShots');
  const shotsOnGoal = byName.get('shotsOnTarget');
  const shotsOffGoal =
    totalShots !== undefined && shotsOnGoal !== undefined
      ? Math.max(0, totalShots - shotsOnGoal)
      : undefined;

  const stats: FootballTeamStats = {
    ballPossession: byName.get('possessionPct'),
    shots: totalShots,
    shotsOnGoal,
    shotsOffGoal,
    fouls: byName.get('foulsCommitted'),
    cornerKicks: byName.get('wonCorners'),
    offsides: byName.get('offsides'),
    saves: byName.get('saves'),
    yellowCards: byName.get('yellowCards'),
    redCards: byName.get('redCards'),
  };

  return Object.values(stats).some((v) => v !== undefined) ? stats : undefined;
}

/**
 * Parsea el resumen completo de un partido de ESPN (`/summary?event={id}`) al
 * modelo interno `FootballMatchDetail`.
 */
export function parseEspnMatchSummary(json: any, match: Match): FootballMatchDetail | null {
  if (!json || typeof json !== 'object') return null;

  const comp = json?.header?.competitions?.[0];
  const competitors: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeComp = competitors.find((c) => c?.homeAway === 'home');
  const awayComp = competitors.find((c) => c?.homeAway === 'away');
  const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || '');
  const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || '');

  const reversed =
    Boolean(homeName && awayName) &&
    sameTeam(homeName, match.teamB.name) &&
    sameTeam(awayName, match.teamA.name);

  const sideOfTeam = (teamName?: string): 'A' | 'B' | undefined => {
    if (!teamName) return undefined;
    if (sameTeam(teamName, match.teamA.name)) return 'A';
    if (sameTeam(teamName, match.teamB.name)) return 'B';
    if (homeName && sameTeam(teamName, homeName)) return reversed ? 'B' : 'A';
    if (awayName && sameTeam(teamName, awayName)) return reversed ? 'A' : 'B';
    return undefined;
  };

  const state = String(comp?.status?.type?.state || '').toLowerCase();
  const statusName = String(comp?.status?.type?.name || '').toUpperCase();
  let detailStatus = 'SCHEDULED';
  if (statusName === 'STATUS_HALFTIME') detailStatus = 'PAUSED';
  else if (state === 'in') detailStatus = 'IN_PLAY';
  else if (state === 'post') detailStatus = 'FINISHED';

  const clockParts = parseClock({ displayValue: comp?.status?.displayClock });

  const goals: MatchGoal[] = [];
  const bookings: FootballBooking[] = [];
  const substitutions: FootballSubstitution[] = [];
  const keyEvents: any[] = Array.isArray(json?.keyEvents) ? json.keyEvents : [];

  let scoreA = 0;
  let scoreB = 0;

  for (const k of keyEvents) {
    const typeText = String(k?.type?.text || '');
    const clock = parseClock(k?.clock);
    if (!clock) continue;

    if (k?.scoringPlay === true || /^(goal|own goal|penalty - scored)/i.test(typeText)) {
      const scorer = k?.participants?.[0]?.athlete?.displayName;
      const assist = k?.participants?.[1]?.athlete?.displayName;
      const isOwn = /own goal/i.test(typeText);
      const isPenalty = /penalty/i.test(typeText);
      const listedSide = sideOfTeam(k?.team?.displayName);
      const scoringSide = isOwn
        ? listedSide === 'A'
          ? 'B'
          : listedSide === 'B'
          ? 'A'
          : undefined
        : listedSide;
      if (scoringSide === 'A') scoreA++;
      else if (scoringSide === 'B') scoreB++;
      goals.push({
        minute: clock.minute,
        injuryTime: clock.injuryTime,
        scorer: scorer ? String(scorer) : undefined,
        assist: assist ? String(assist) : undefined,
        type: isOwn ? 'OWN_GOAL' : isPenalty ? 'PENALTY' : 'REGULAR',
        team: scoringSide,
        scoreA,
        scoreB,
      });
      continue;
    }

    if (/yellow card|red card/i.test(typeText)) {
      const player = k?.participants?.[0]?.athlete?.displayName;
      const isRed = /red card/i.test(typeText);
      const secondYellow = /second yellow/i.test(String(k?.text || ''));
      bookings.push({
        minute: clock.minute,
        injuryTime: clock.injuryTime,
        card: !isRed ? 'YELLOW' : secondYellow ? 'YELLOW_RED' : 'RED',
        player: player ? String(player) : undefined,
        team: sideOfTeam(k?.team?.displayName),
      });
      continue;
    }

    if (/substitution/i.test(typeText)) {
      const playerIn = k?.participants?.[0]?.athlete?.displayName;
      const playerOut = k?.participants?.[1]?.athlete?.displayName;
      substitutions.push({
        minute: clock.minute,
        injuryTime: clock.injuryTime,
        playerIn: playerIn ? String(playerIn) : undefined,
        playerOut: playerOut ? String(playerOut) : undefined,
        team: sideOfTeam(k?.team?.displayName),
      });
    }
  }

  // VAR: goles anulados en commentary
  const commentary: any[] = Array.isArray(json?.commentary) ? json.commentary : [];
  const rawCancels: FootballGoalCancel[] = [];
  for (const c of commentary) {
    const playType = String(c?.play?.type?.text || '');
    const text = String(c?.text || '');
    const isCancel =
      /deleted after review/i.test(playType) ||
      /\bno goal\b/i.test(text) ||
      /goal overturned/i.test(text) ||
      /ruled out/i.test(text) ||
      /disallowed/i.test(text);
    if (!isCancel) continue;

    const clock = parseClock(c?.play?.clock || c?.time);
    if (!clock) continue;
    const player =
      c?.play?.participants?.[0]?.athlete?.displayName ||
      c?.participants?.[0]?.athlete?.displayName;
    rawCancels.push({
      minute: clock.minute,
      injuryTime: clock.injuryTime,
      player: player ? String(player) : undefined,
      team: sideOfTeam(c?.play?.team?.displayName),
      key: `cancel:${clock.minute}+${clock.injuryTime || 0}:${player || '?'}`,
    });
  }

  const posKey = (i: FootballGoalCancel) => i.minute * 100 + (i.injuryTime || 0);
  rawCancels.sort((a, b) => posKey(a) - posKey(b));
  const goalCancels: FootballGoalCancel[] = [];
  for (const cancel of rawCancels) {
    const duplicate = goalCancels.some(
      (kept) =>
        (kept.player || '') === (cancel.player || '') &&
        (kept.team || '') === (cancel.team || '') &&
        Math.abs(posKey(kept) - posKey(cancel)) <= 10 * 100
    );
    if (!duplicate) goalCancels.push(cancel);
  }

  // Alineaciones (`rosters`)
  const rosters: any[] = Array.isArray(json?.rosters) ? json.rosters : [];
  let lineupA: FootballTeamLineup | undefined;
  let lineupB: FootballTeamLineup | undefined;
  for (let i = 0; i < rosters.length; i++) {
    const r = rosters[i];
    const side =
      sideOfTeam(r?.team?.displayName || r?.team?.name) ||
      (r?.homeAway === 'home'
        ? reversed
          ? 'B'
          : 'A'
        : r?.homeAway === 'away'
        ? reversed
          ? 'A'
          : 'B'
        : i === 0
        ? reversed
          ? 'B'
          : 'A'
        : reversed
        ? 'A'
        : 'B');
    const parsed = parseEspnRoster(r);
    if (!parsed) continue;
    if (side === 'A' && !lineupA) lineupA = parsed;
    else if (side === 'B' && !lineupB) lineupB = parsed;
  }

  // Estadísticas (`boxscore.teams`)
  const boxTeams: any[] = Array.isArray(json?.boxscore?.teams) ? json.boxscore.teams : [];
  let statsA: FootballTeamStats | undefined;
  let statsB: FootballTeamStats | undefined;
  for (let i = 0; i < boxTeams.length; i++) {
    const bt = boxTeams[i];
    const side =
      sideOfTeam(bt?.team?.displayName || bt?.team?.name) ||
      (i === 0 ? (reversed ? 'B' : 'A') : reversed ? 'A' : 'B');
    const parsed = parseEspnTeamStats(bt);
    if (!parsed) continue;
    if (side === 'A' && !statsA) statsA = parsed;
    else if (side === 'B' && !statsB) statsB = parsed;
  }

  const hasContent =
    Boolean(comp?.status) ||
    goals.length > 0 ||
    bookings.length > 0 ||
    substitutions.length > 0 ||
    Boolean(lineupA || lineupB) ||
    Boolean(statsA || statsB);
  if (!hasContent) return null;

  const venue = json?.gameInfo?.venue?.fullName
    ? String(json.gameInfo.venue.fullName)
    : undefined;
  const referee = json?.gameInfo?.officials?.[0]?.fullName
    ? String(json.gameInfo.officials[0].fullName)
    : undefined;

  return {
    status: detailStatus,
    minute: detailStatus === 'IN_PLAY' ? clockParts?.minute ?? null : null,
    injuryTime: detailStatus === 'IN_PLAY' ? clockParts?.injuryTime ?? null : null,
    duration: 'REGULAR',
    venue,
    referee,
    goals,
    bookings,
    substitutions,
    goalCancels,
    lineupA,
    lineupB,
    statsA,
    statsB,
  };
}

async function espnFetch(url: string): Promise<any | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function findEspnEventId(
  match: Match,
  slug: string,
  force = false
): Promise<{ id: string; slug: string } | null> {
  if (/^espn-\d+$/.test(match.id)) {
    return { id: match.id.slice(5), slug };
  }

  const base = new Date(match.startTimeIso);
  if (isNaN(base.getTime())) return null;

  const cacheKey = `${slug}|${base.toISOString().slice(0, 10)}|${teamKey(match.teamA.name)}|${teamKey(
    match.teamB.name
  )}`;
  const cached = EVENT_ID_CACHE.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < EVENT_ID_TTL_MS) {
    return cached.found;
  }

  const dayMs = 24 * 60 * 60 * 1000;
  for (const offset of [0, -1, 1]) {
    const dateParam = new Date(base.getTime() + offset * dayMs)
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, '');
    const sb = await espnFetch(`${ESPN_SITE_BASE}/${slug}/scoreboard?dates=${dateParam}`);
    const events: any[] = Array.isArray(sb?.events) ? sb.events : [];
    for (const ev of events) {
      const comps: any[] = Array.isArray(ev?.competitions?.[0]?.competitors)
        ? ev.competitions[0].competitors
        : [];
      const home = comps.find((c) => c?.homeAway === 'home')?.team?.displayName;
      const away = comps.find((c) => c?.homeAway === 'away')?.team?.displayName;
      if (!home || !away) continue;
      const direct = sameTeam(home, match.teamA.name) && sameTeam(away, match.teamB.name);
      const flipped = sameTeam(home, match.teamB.name) && sameTeam(away, match.teamA.name);
      if (direct || flipped) {
        const found = { id: String(ev.id), slug };
        EVENT_ID_CACHE.set(cacheKey, { ts: Date.now(), found });
        return found;
      }
    }
  }

  EVENT_ID_CACHE.set(cacheKey, { ts: Date.now(), found: null });
  return null;
}

export const EspnFootballService = {
  /**
   * Obtiene clasificación y partidos actuales de una competición de fútbol desde
   * la API pública de ESPN (sin token y con CORS habilitado).
   */
  async getLeagueData(
    tournament: TournamentItem,
    force = false
  ): Promise<EspnLeagueData | null> {
    const slug = resolveEspnLeagueSlug(tournament);
    if (!slug) return null;

    const cached = LEAGUE_CACHE.get(slug);
    if (!force && cached && Date.now() - cached.ts < LEAGUE_DATA_TTL_MS) {
      return cached.data;
    }

    const [standingsJson, scoreboardJson] = await Promise.all([
      espnFetch(`${ESPN_V2_BASE}/${slug}/standings`),
      espnFetch(`${ESPN_SITE_BASE}/${slug}/scoreboard`),
    ]);

    if (!standingsJson && !scoreboardJson) {
      return cached ? cached.data : null;
    }

    const parsedStandings = parseEspnStandings(standingsJson);
    const parsedScoreboard = parseEspnScoreboardMatches(scoreboardJson, tournament);

    if (parsedStandings.standings.length === 0 && parsedScoreboard.matches.length === 0) {
      return cached ? cached.data : null;
    }

    const data: EspnLeagueData = {
      slug,
      season: parsedStandings.season || parsedScoreboard.season,
      standings: parsedStandings.standings,
      matches: parsedScoreboard.matches,
    };

    LEAGUE_CACHE.set(slug, { ts: Date.now(), data });
    if (LEAGUE_CACHE.size > 40) {
      const oldest = LEAGUE_CACHE.keys().next().value;
      if (oldest) LEAGUE_CACHE.delete(oldest);
    }
    return data;
  },

  /**
   * Obtiene minuto, goles, tarjetas, cambios, alineaciones y estadísticas de un
   * partido de fútbol desde ESPN (`/summary?event={id}`).
   */
  async getMatchDetail(match: Match, force = false): Promise<FootballMatchDetail | null> {
    const slug = resolveEspnLeagueSlug({
      id: match.masterTournamentId,
      name: match.league,
    });
    if (!slug) return null;

    const found = await findEspnEventId(match, slug, force);
    if (!found) return null;

    const cacheKey = `${found.slug}:${found.id}`;
    const cached = DETAIL_CACHE.get(cacheKey);
    if (!force && cached) {
      const ttl = cached.live ? DETAIL_LIVE_TTL_MS : DETAIL_STATIC_TTL_MS;
      if (Date.now() - cached.ts < ttl) return cached.detail;
    }

    const summary = await espnFetch(`${ESPN_SITE_BASE}/${found.slug}/summary?event=${found.id}`);
    if (!summary) return cached ? cached.detail : null;

    const detail = parseEspnMatchSummary(summary, match);
    if (!detail) return cached ? cached.detail : null;

    const live = detail.status === 'IN_PLAY' || detail.status === 'PAUSED';
    DETAIL_CACHE.set(cacheKey, { ts: Date.now(), live, detail });
    if (DETAIL_CACHE.size > 120) {
      const oldest = DETAIL_CACHE.keys().next().value;
      if (oldest) DETAIL_CACHE.delete(oldest);
    }
    return detail;
  },

  /**
   * Enriquece partidos de fútbol en directo (minuto y marcador real en vivo)
   * usando el scoreboard público de ESPN agrupado por liga.
   */
  async enrichFootballMatches(matches: Match[]): Promise<void> {
    const liveMatches = (matches || []).filter(
      (m) => m.game === 'FÚTBOL' && m.status === 'LIVE'
    );
    if (liveMatches.length === 0) return;

    const bySlug = new Map<string, Match[]>();
    for (const m of liveMatches) {
      const slug = resolveEspnLeagueSlug({
        id: m.masterTournamentId,
        name: m.league,
      });
      if (!slug) continue;
      const list = bySlug.get(slug) || [];
      list.push(m);
      bySlug.set(slug, list);
    }

    await Promise.allSettled(
      Array.from(bySlug.entries()).map(async ([slug, groupMatches]) => {
        const json = await espnFetch(`${ESPN_SITE_BASE}/${slug}/scoreboard`);
        if (json) {
          applyEspnScoreboardToLiveMatches(groupMatches, json);
        }
      })
    );
  },
};

/**
 * Aplica marcador y minuto en directo desde un payload `/scoreboard` de ESPN
 * sobre partidos de fútbol en curso (tolerante a orden invertido local/visitante).
 */
export function applyEspnScoreboardToLiveMatches(
  matches: Match[],
  scoreboardJson: any
): number {
  const events: any[] = Array.isArray(scoreboardJson?.events) ? scoreboardJson.events : [];
  if (events.length === 0 || !Array.isArray(matches) || matches.length === 0) return 0;

  let updated = 0;
  for (const ev of events) {
    const comp = ev?.competitions?.[0];
    const competitors: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const home = competitors.find((c) => c?.homeAway === 'home');
    const away = competitors.find((c) => c?.homeAway === 'away');
    if (!home || !away) continue;

    const homeName = String(home.team?.displayName || home.team?.name || '');
    const awayName = String(away.team?.displayName || away.team?.name || '');
    if (!homeName || !awayName) continue;

    const state = String(ev?.status?.type?.state || '').toLowerCase();
    if (state !== 'in' && state !== 'post') continue;

    const parsedH = parseInt(String(home.score ?? ''), 10);
    const parsedA = parseInt(String(away.score ?? ''), 10);
    if (!Number.isFinite(parsedH) || !Number.isFinite(parsedA)) continue;

    const statusName = String(ev?.status?.type?.name || '').toUpperCase();
    const clockLabel =
      statusName === 'STATUS_HALFTIME'
        ? 'Descanso'
        : typeof ev?.status?.displayClock === 'string' && ev.status.displayClock
        ? ev.status.displayClock
        : 'En Juego';

    for (const match of matches) {
      if (match.game !== 'FÚTBOL' || match.status !== 'LIVE') continue;
      const direct = sameTeam(homeName, match.teamA.name) && sameTeam(awayName, match.teamB.name);
      const flipped =
        !direct && sameTeam(homeName, match.teamB.name) && sameTeam(awayName, match.teamA.name);
      if (!direct && !flipped) continue;

      const scoreA = direct ? parsedH : parsedA;
      const scoreB = direct ? parsedA : parsedH;
      match.teamA.score = scoreA;
      match.teamB.score = scoreB;

      if (state === 'post') {
        match.status = 'FINISHED';
        match.timeInfo = `${scoreA} - ${scoreB}`;
        match.liveRoundScore = undefined;
      } else {
        match.timeInfo = `${clockLabel} (${scoreA}-${scoreB})`;
        match.liveRoundScore = {
          scoreA,
          scoreB,
          roundOrTime: clockLabel,
        };
      }
      updated += 1;
    }
  }

  return updated;
}
