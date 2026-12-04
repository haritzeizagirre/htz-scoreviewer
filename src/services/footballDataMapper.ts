import type {
  Match,
  SportCategory,
  MatchStatus,
  FootballEvent,
  MatchGoal,
  FootballBooking,
  FootballSubstitution,
  FootballLineupPlayer,
  FootballTeamLineup,
  FootballTeamStats,
  FootballMatchDetail,
  LiveRoundScore,
  TeamFormEntry,
  HeadToHeadEntry,
} from './types';
import { formatMatchSchedule } from './dateUtils';
import {
  resolveTournamentTier,
  resolveMasterTournamentId,
  resolveMatchRegion,
} from './tournamentMatcher';
import { getKnownTeamRoster, getDefaultStreams } from './teamDefaults';

/**
 * Mapea un objeto de partido crudo de Football-Data.org (`/v4/matches`) al
 * modelo unificado `Match`.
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

  // Los goles reales se consultan aparte (ESPN / Football-Data) bajo demanda.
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
export function mapFootballGoals(data: any): MatchGoal[] {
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

/** Convierte un partido crudo de Football-Data en una entrada de forma reciente. */
export function toFootballFormEntry(raw: any, teamId: number | string): TeamFormEntry | null {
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
export function toFootballH2HEntry(raw: any): HeadToHeadEntry | null {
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
