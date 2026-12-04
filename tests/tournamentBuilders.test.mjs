import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBracketFromMatches,
  buildStandingsFromMatches,
  inferTournamentFormat,
} from '../src/services/tournamentBuilders.ts';

function makeMatch(overrides) {
  return {
    id: overrides.id,
    game: overrides.game || 'FÚTBOL',
    league: overrides.league || 'Liga Test',
    status: overrides.status || 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: overrides.startTimeIso || '2026-12-01T18:00:00Z',
    teamA: { name: overrides.a, shortName: overrides.a.slice(0, 3), score: overrides.scoreA },
    teamB: { name: overrides.b, shortName: overrides.b.slice(0, 3), score: overrides.scoreB },
    details: overrides.details || {},
  };
}

test('buildStandingsFromMatches computes W/L, map/round difference, points, and table sorting', () => {
  const matches = [
    makeMatch({ id: '1', game: 'VALORANT', a: 'Fnatic', b: 'KOI', scoreA: 2, scoreB: 0, details: { tournamentStage: 'Liga Regular' } }),
    makeMatch({ id: '2', game: 'VALORANT', a: 'KOI', b: 'G2', scoreA: 1, scoreB: 1, details: { tournamentStage: 'Liga Regular' } }),
    makeMatch({ id: '3', game: 'VALORANT', a: 'Fnatic', b: 'G2', scoreA: 2, scoreB: 1, details: { tournamentStage: 'Liga Regular' } }),
  ];

  const standings = buildStandingsFromMatches(matches);
  assert.equal(standings.length, 1);
  assert.equal(standings[0].table.length, 3);

  const [first, second, third] = standings[0].table;
  assert.equal(first.teamName, 'Fnatic');
  assert.equal(first.position, 1);
  assert.equal(first.points, 4);
  assert.equal(first.won, 2);
  assert.equal(first.lost, 0);
  assert.equal(first.roundDifference, 3);

  assert.equal(second.teamName, 'G2');
  assert.equal(second.position, 2);
  assert.equal(second.points, 1);
  assert.equal(second.roundDifference, -1);

  assert.equal(third.teamName, 'KOI');
  assert.equal(third.position, 3);
  assert.equal(third.points, 1);
  assert.equal(third.roundDifference, -2);
});

test('buildBracketFromMatches builds upper rounds and detects grand final', () => {
  const matches = [
    makeMatch({
      id: 'sf1',
      game: 'VALORANT',
      a: 'Fnatic',
      b: 'G2',
      scoreA: 2,
      scoreB: 0,
      details: { tournamentStage: 'Playoffs • Semifinals' },
    }),
    makeMatch({
      id: 'sf2',
      game: 'VALORANT',
      a: 'KOI',
      b: 'Heretics',
      scoreA: 1,
      scoreB: 2,
      details: { tournamentStage: 'Playoffs • Semifinals' },
    }),
    makeMatch({
      id: 'gf',
      game: 'VALORANT',
      status: 'UPCOMING',
      a: 'Fnatic',
      b: 'Heretics',
      scoreA: '-',
      scoreB: '-',
      startTimeIso: '2026-12-05T18:00:00Z',
      details: { tournamentStage: 'Playoffs • Grand Final' },
    }),
  ];

  const bracket = buildBracketFromMatches(matches);
  assert.ok(bracket);
  assert.equal(bracket.upperRounds.length, 1);
  assert.equal(bracket.upperRounds[0].matches.length, 2);
  assert.ok(bracket.grandFinal);
  assert.equal(bracket.grandFinal.teamA.name, 'Fnatic');
  assert.equal(bracket.grandFinal.teamB.name, 'Heretics');
});

test('inferTournamentFormat distinguishes league, playoffs, hybrid, and swiss', () => {
  const base = {
    id: 't1',
    name: 'Test Cup',
    shortName: 'Test',
    game: 'VALORANT',
    tier: 'S',
    region: 'GLOBAL',
    format: 'LEAGUE',
    season: '2026',
    description: '',
    standings: [],
    participants: [],
    matches: [],
  };

  assert.equal(
    inferTournamentFormat({ ...base, stages: [{ id: 's1', name: 'Swiss', format: 'SWISS', matches: [] }] }),
    'SWISS'
  );
  assert.equal(
    inferTournamentFormat({
      ...base,
      standings: [{ groupName: 'G1', table: [] }],
      bracket: { isDoubleElim: false, upperRounds: [{ name: 'QF', matches: [] }] },
    }),
    'HYBRID_GROUPS_PLAYOFFS'
  );
  assert.equal(
    inferTournamentFormat({
      ...base,
      bracket: { isDoubleElim: false, upperRounds: [{ name: 'Finals', matches: [] }] },
    }),
    'PLAYOFFS'
  );
});
