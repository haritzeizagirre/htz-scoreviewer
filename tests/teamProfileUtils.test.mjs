import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveTeamFromMatch,
  doesMatchIncludeTeam,
  dedupeTeamMatches,
  partitionTeamMatches,
} from '../src/services/tournamentMatcher.ts';
import {
  extractMatchPlayers,
  translateFootballPosition,
  mergePlayers,
} from '../src/services/teamProfileUtils.ts';

function makeMatch(overrides = {}) {
  return {
    id: overrides.id ?? 'm-1',
    game: overrides.game ?? 'FÚTBOL',
    league: overrides.league ?? 'LaLiga EA Sports',
    status: overrides.status ?? 'UPCOMING',
    timeInfo: overrides.timeInfo ?? '21:00h',
    startTimeIso: overrides.startTimeIso ?? '2026-12-10T20:00:00.000Z',
    tier: overrides.tier ?? 'S',
    region: overrides.region ?? 'ESPAÑA',
    teamA: {
      id: 86,
      name: 'Real Madrid CF',
      shortName: 'RMA',
      score: '-',
      logo: 'https://crests.football-data.org/86.png',
      ...(overrides.teamA || {}),
    },
    teamB: {
      id: 81,
      name: 'FC Barcelona',
      shortName: 'BAR',
      score: '-',
      logo: 'https://crests.football-data.org/81.png',
      ...(overrides.teamB || {}),
    },
    details: overrides.details,
    liveRoundScore: overrides.liveRoundScore,
  };
}

test('resolveTeamFromMatch matches MASTER_TEAMS and merges match externalId/logo', () => {
  const match = makeMatch({
    teamA: { id: 86, name: 'Real Madrid CF', shortName: 'RMA', logo: 'https://cdn.test/rma.png', score: '-' },
  });
  const resolved = resolveTeamFromMatch(match, 'A');
  assert.equal(resolved.id, 'rma');
  assert.equal(resolved.externalId, 86);
  assert.equal(resolved.logo, 'https://cdn.test/rma.png');
  assert.equal(resolved.game, 'FÚTBOL');
});

test('resolveTeamFromMatch synthesizes deterministic TeamCatalogItem for non-catalog team', () => {
  const match = makeMatch({
    game: 'VALORANT',
    league: 'VCT Americas',
    region: 'AMERICAS',
    tier: 'A',
    teamB: { id: 9911, name: 'Shopify Rebellion Black', shortName: 'SRB', score: 1 },
  });
  const resolved = resolveTeamFromMatch(match, 'B');
  assert.equal(resolved.id, 'match-team-valorant-9911');
  assert.equal(resolved.name, 'Shopify Rebellion Black');
  assert.equal(resolved.shortName, 'SRB');
  assert.equal(resolved.externalId, 9911);
  assert.equal(resolved.game, 'VALORANT');
  assert.equal(resolved.region, 'AMERICAS');
});

test('extractMatchPlayers prioritizes football lineups and falls back to esports roster', () => {
  const footballMatch = makeMatch({
    teamA: {
      id: 86,
      name: 'Real Madrid',
      shortName: 'RMA',
      score: 2,
      players: [{ id: 'cat-1', name: 'Catalog Only' }],
    },
  });
  const footballDetail = {
    goals: [],
    bookings: [],
    substitutions: [],
    lineupA: {
      teamName: 'Real Madrid',
      starters: [{ id: 1, name: 'Courtois', shirtNumber: 1, position: 'Goalkeeper' }],
      bench: [{ id: 10, name: 'Modric', shirtNumber: 10, position: 'Midfield' }],
    },
  };
  const extractedFootball = extractMatchPlayers(footballMatch, 'A', footballDetail);
  assert.equal(extractedFootball.length, 2);
  assert.equal(extractedFootball[0].role, 'Portero');
  assert.equal(extractedFootball[1].role, 'Centrocampista');

  const valMatch = makeMatch({
    game: 'VALORANT',
    teamB: {
      id: 55,
      name: 'Cloud9',
      shortName: 'C9',
      score: 0,
      players: [
        { id: 'c9-1', name: 'OXY', nickname: 'OXY', role: 'Duelist' },
        { id: 'c9-dup', name: 'OXY', nickname: 'OXY', role: 'Duelist' },
      ],
    },
  });
  const extractedVal = extractMatchPlayers(valMatch, 'B', null);
  assert.equal(extractedVal.length, 1);
  assert.equal(extractedVal[0].name, 'OXY');
});

test('doesMatchIncludeTeam detects side by externalId or team name', () => {
  const m = makeMatch({
    teamA: { id: 86, name: 'Real Madrid CF', shortName: 'RMA', score: 2 },
    teamB: { id: 81, name: 'FC Barcelona', shortName: 'BAR', score: 1 },
  });
  assert.equal(doesMatchIncludeTeam(m, { name: 'Real Madrid', shortName: 'RMA', externalId: 86 }), 'A');
  assert.equal(doesMatchIncludeTeam(m, { name: 'Barça', shortName: 'FCB', externalId: undefined }), 'B');
  assert.equal(doesMatchIncludeTeam(m, { name: 'Sevilla FC', shortName: 'SEV', externalId: 559 }), null);
});

test('dedupeTeamMatches merges same ID and nearby same-pair duplicates favoring LIVE', () => {
  const upcomingCopy = makeMatch({
    id: 'vlr-1',
    game: 'VALORANT',
    status: 'UPCOMING',
    startTimeIso: '2026-12-04T18:00:00.000Z',
    teamA: { name: 'G2 Esports', shortName: 'G2', score: '-' },
    teamB: { name: 'Sentinels', shortName: 'SEN', score: '-' },
  });
  const liveCopy = makeMatch({
    id: 'panda-999',
    game: 'VALORANT',
    status: 'LIVE',
    startTimeIso: '2026-12-04T18:10:00.000Z',
    teamA: { id: 1, name: 'G2 Esports', shortName: 'G2', score: 1, logo: 'g2.png' },
    teamB: { id: 2, name: 'Sentinels', shortName: 'SEN', score: 0, logo: 'sen.png' },
  });
  const deduped = dedupeTeamMatches([upcomingCopy, liveCopy]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'panda-999');
  assert.equal(deduped[0].status, 'LIVE');
});

test('partitionTeamMatches orders live/next/upcoming/recent and computes W/L/D from team perspective', () => {
  const team = { name: 'Real Madrid', shortName: 'RMA', externalId: 86 };
  const mLive = makeMatch({
    id: 'live-1',
    status: 'LIVE',
    startTimeIso: '2026-12-04T20:00:00.000Z',
    teamA: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: 1 },
    teamB: { id: 78, name: 'Atlético', shortName: 'ATM', score: 0 },
  });
  const mNextFar = makeMatch({
    id: 'up-2',
    status: 'UPCOMING',
    startTimeIso: '2026-12-18T20:00:00.000Z',
    teamA: { id: 92, name: 'Real Sociedad', shortName: 'RSO', score: '-' },
    teamB: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: '-' },
  });
  const mNextSoon = makeMatch({
    id: 'up-1',
    status: 'UPCOMING',
    startTimeIso: '2026-12-08T20:00:00.000Z',
    teamA: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: '-' },
    teamB: { id: 90, name: 'Real Betis', shortName: 'BET', score: '-' },
  });
  // Team B win (Real Madrid won away 1-3)
  const mFinWinAway = makeMatch({
    id: 'fin-1',
    status: 'FINISHED',
    startTimeIso: '2026-12-01T20:00:00.000Z',
    teamA: { id: 559, name: 'Sevilla FC', shortName: 'SEV', score: 1 },
    teamB: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: 3 },
  });
  // Draw
  const mFinDraw = makeMatch({
    id: 'fin-2',
    status: 'FINISHED',
    startTimeIso: '2026-11-24T20:00:00.000Z',
    teamA: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: 2 },
    teamB: { id: 81, name: 'FC Barcelona', shortName: 'BAR', score: 2 },
  });
  // Loss as Team B (0-2 for Home, Real Madrid scored 0 vs 2)
  const mFinLoss = makeMatch({
    id: 'fin-3',
    status: 'FINISHED',
    startTimeIso: '2026-11-18T20:00:00.000Z',
    teamA: { id: 64, name: 'Liverpool FC', shortName: 'LIV', score: 2 },
    teamB: { id: 86, name: 'Real Madrid', shortName: 'RMA', score: 0 },
  });

  const result = partitionTeamMatches(
    [mFinLoss, mNextFar, mFinDraw, mLive, mNextSoon, mFinWinAway],
    team
  );

  assert.equal(result.liveMatch?.id, 'live-1');
  assert.equal(result.nextMatch?.id, 'up-1');
  assert.deepEqual(result.moreUpcoming.map((m) => m.id), ['up-2']);
  assert.deepEqual(result.recentMatches.map((e) => e.match.id), ['fin-1', 'fin-2', 'fin-3']);
  assert.equal(result.recentMatches[0].opponentName, 'Sevilla FC');
  assert.equal(result.recentMatches[0].scoreFor, 3);
  assert.equal(result.recentMatches[0].scoreAgainst, 1);
  assert.deepEqual(result.recentForm, ['W', 'D', 'L']);
});

test('translateFootballPosition and mergePlayers work cleanly', () => {
  assert.equal(translateFootballPosition('Goalkeeper'), 'Portero');
  assert.equal(translateFootballPosition('Centre-Back'), 'Defensa Central');
  assert.equal(translateFootballPosition('Attacking Midfield'), 'Mediapunta');
  assert.equal(translateFootballPosition('Left Winger'), 'Extremo Izquierdo');

  const merged = mergePlayers(
    [],
    [
      { name: 'Bellingham', role: 'Mediapunta' },
      { name: 'bellingham', role: 'Duplicado' },
      { name: 'Vinícius Júnior', role: 'Extremo' },
    ],
    [{ name: 'Fallback' }]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, 'Bellingham');
  assert.equal(merged[1].name, 'Vinícius Júnior');
});
