import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEspnScoreboardToLiveMatches,
  mapEspnZone,
  normalizeEspnSeason,
  parseEspnMatchSummary,
  parseEspnScoreboardMatches,
  parseEspnStandings,
  resolveEspnLeagueSlug,
} from '../src/services/espnFootballService.ts';

test('resolveEspnLeagueSlug maps master IDs, codes, and names safely', () => {
  assert.equal(resolveEspnLeagueSlug({ id: 'foot-CL', name: 'UEFA Champions League', externalId: 'CL' }), 'uefa.champions');
  assert.equal(resolveEspnLeagueSlug({ id: 'foot-PD', name: 'LaLiga EA Sports', externalId: 'PD' }), 'esp.1');
  assert.equal(resolveEspnLeagueSlug({ id: 'foot-EL', name: 'UEFA Europa League', externalId: 'EL' }), 'uefa.europa');
  assert.equal(resolveEspnLeagueSlug({ id: 'foot-SD', name: 'LaLiga Hypermotion', externalId: 'SD' }), 'esp.2');
  assert.equal(resolveEspnLeagueSlug({ id: 'foot-CDR', name: 'Copa del Rey' }), 'esp.copa_del_rey');

  assert.equal(resolveEspnLeagueSlug({ name: 'Championship', externalId: 'ELC' }), 'eng.2');
  assert.equal(resolveEspnLeagueSlug({ name: 'EFL Championship' }), 'eng.2');
  assert.equal(resolveEspnLeagueSlug({ name: 'Campeonato Brasileiro Série A' }), 'bra.1');
  assert.equal(resolveEspnLeagueSlug({ name: 'LaLiga Hypermotion' }), 'esp.2');
});

test('normalizeEspnSeason and mapEspnZone convert ESPN metadata cleanly', () => {
  assert.equal(normalizeEspnSeason('2026-27 UEFA Champions League'), '2026/2027');
  assert.equal(normalizeEspnSeason('2025-26'), '2025/2026');
  assert.equal(normalizeEspnSeason('2026'), '2026');

  assert.equal(mapEspnZone('Qualifies for round of 16'), 'champions');
  assert.equal(mapEspnZone('Knockout phase playoffs - seeded'), 'playoff_upper');
  assert.equal(mapEspnZone('Eliminated'), 'eliminated');
  assert.equal(mapEspnZone('Relegated'), 'relegation');
  assert.equal(mapEspnZone('Europa League'), 'europa');
  assert.equal(mapEspnZone('Europa Conference League'), 'conference');
});

test('parseEspnStandings parses groups, sorts by rank, and extracts stats/zones', () => {
  const payload = {
    children: [
      {
        name: 'League Phase',
        standings: {
          seasonDisplayName: '2026-27 UEFA Champions League',
          entries: [
            {
              team: {
                id: '81',
                displayName: 'Barcelona',
                abbreviation: 'BAR',
                logos: [{ href: 'https://a.espncdn.com/bar.png' }],
              },
              note: { description: 'Knockout phase playoffs - seeded', rank: 9 },
              stats: [
                { name: 'rank', value: 9 },
                { name: 'gamesPlayed', value: 5 },
                { name: 'wins', value: 3 },
                { name: 'ties', value: 1 },
                { name: 'losses', value: 1 },
                { name: 'points', value: 10 },
                { name: 'pointsFor', value: 12 },
                { name: 'pointsAgainst', value: 6 },
                { name: 'pointDifferential', value: 6 },
              ],
            },
            {
              team: {
                id: '86',
                displayName: 'Real Madrid',
                abbreviation: 'RMA',
                logos: [{ href: 'https://a.espncdn.com/rma.png' }],
              },
              note: { description: 'Qualifies for round of 16', rank: 1 },
              stats: [
                { name: 'rank', value: 1 },
                { name: 'gamesPlayed', value: 5 },
                { name: 'wins', value: 5 },
                { name: 'ties', value: 0 },
                { name: 'losses', value: 0 },
                { name: 'points', value: 15 },
                { name: 'pointsFor', value: 18 },
                { name: 'pointsAgainst', value: 8 },
                { name: 'pointDifferential', value: 10 },
              ],
            },
          ],
        },
      },
    ],
  };

  const parsed = parseEspnStandings(payload);
  assert.equal(parsed.season, '2026/2027');
  assert.equal(parsed.standings.length, 1);
  assert.equal(parsed.standings[0].groupName, 'Fase de Liga Única');
  assert.equal(parsed.standings[0].table.length, 2);
  assert.equal(parsed.standings[0].table[0].teamName, 'Real Madrid');
  assert.equal(parsed.standings[0].table[0].position, 1);
  assert.equal(parsed.standings[0].table[0].points, 15);
  assert.equal(parsed.standings[0].table[0].zone, 'champions');
  assert.equal(parsed.standings[0].table[1].teamName, 'Barcelona');
  assert.equal(parsed.standings[0].table[1].zone, 'playoff_upper');
});

test('parseEspnScoreboardMatches maps pre, in, and post states with espn- IDs', () => {
  const tournament = {
    id: 'foot-CL',
    name: 'UEFA Champions League',
    game: 'FÚTBOL',
    tier: 'S',
    region: 'EMEA',
  };

  const payload = {
    leagues: [{ season: { displayName: '2026-27 UEFA Champions League' } }],
    events: [
      {
        id: '401915290',
        date: '2026-12-08T17:45Z',
        status: { displayClock: "0'", type: { state: 'pre', name: 'STATUS_SCHEDULED' } },
        competitions: [
          {
            venue: { fullName: 'SR-Bank Arena' },
            competitors: [
              { homeAway: 'home', score: '0', team: { id: '510', displayName: 'Viking FK', abbreviation: 'VFK' } },
              { homeAway: 'away', score: '0', team: { id: '142', displayName: 'Feyenoord', abbreviation: 'FEY' } },
            ],
          },
        ],
      },
      {
        id: '401915291',
        date: '2026-12-03T20:00Z',
        status: { displayClock: "67'", type: { state: 'in', name: 'STATUS_IN_PROGRESS' } },
        competitions: [
          {
            competitors: [
              { homeAway: 'home', score: '2', team: { id: '86', displayName: 'Real Madrid', abbreviation: 'RMA' } },
              { homeAway: 'away', score: '1', team: { id: '81', displayName: 'FC Barcelona', abbreviation: 'BAR' } },
            ],
          },
        ],
      },
      {
        id: '401915292',
        date: '2026-12-01T20:00Z',
        status: { displayClock: 'FT', type: { state: 'post', name: 'STATUS_FINAL' } },
        competitions: [
          {
            competitors: [
              { homeAway: 'home', score: '3', team: { id: '57', displayName: 'Arsenal', abbreviation: 'ARS' } },
              { homeAway: 'away', score: '0', team: { id: '524', displayName: 'PSG', abbreviation: 'PSG' } },
            ],
          },
        ],
      },
    ],
  };

  const { matches, season } = parseEspnScoreboardMatches(payload, tournament);
  assert.equal(season, '2026/2027');
  assert.equal(matches.length, 3);
  assert.equal(matches[0].id, 'espn-401915290');
  assert.equal(matches[0].status, 'UPCOMING');
  assert.equal(matches[0].teamA.score, '-');

  assert.equal(matches[1].status, 'LIVE');
  assert.equal(matches[1].teamA.score, 2);
  assert.equal(matches[1].teamB.score, 1);
  assert.equal(matches[1].liveRoundScore?.roundOrTime, "67'");

  assert.equal(matches[2].status, 'FINISHED');
  assert.equal(matches[2].timeInfo, '3 - 0');
});

test('parseEspnMatchSummary extracts goals (with own goal side flip), cards, subs, lineups, and stats', () => {
  const match = {
    id: 'espn-100',
    game: 'FÚTBOL',
    league: 'UEFA Champions League',
    status: 'FINISHED',
    timeInfo: '2 - 1',
    startTimeIso: '2026-12-01T20:00:00Z',
    teamA: { name: 'Real Madrid', shortName: 'RMA', score: 2 },
    teamB: { name: 'Arsenal', shortName: 'ARS', score: 1 },
  };

  const summary = {
    header: {
      competitions: [
        {
          status: { displayClock: 'FT', type: { state: 'post', name: 'STATUS_FINAL' } },
          competitors: [
            // Reversed relative to match.teamA/B to verify side alignment safety
            { homeAway: 'home', team: { displayName: 'Arsenal' } },
            { homeAway: 'away', team: { displayName: 'Real Madrid' } },
          ],
        },
      ],
    },
    gameInfo: {
      venue: { fullName: 'Emirates Stadium' },
      officials: [{ fullName: 'Anthony Taylor' }],
    },
    keyEvents: [
      {
        scoringPlay: true,
        type: { text: 'Goal' },
        clock: { displayValue: "15'" },
        team: { displayName: 'Real Madrid' },
        participants: [{ athlete: { displayName: 'Mbappé' } }, { athlete: { displayName: 'Bellingham' } }],
      },
      {
        scoringPlay: true,
        type: { text: 'Own Goal' },
        clock: { displayValue: "45'+2'" },
        team: { displayName: 'Real Madrid' },
        participants: [{ athlete: { displayName: 'Rüdiger' } }],
      },
      {
        type: { text: 'Yellow Card' },
        clock: { displayValue: "60'" },
        team: { displayName: 'Arsenal' },
        participants: [{ athlete: { displayName: 'Rice' } }],
      },
      {
        type: { text: 'Substitution' },
        clock: { displayValue: "70'" },
        team: { displayName: 'Real Madrid' },
        participants: [{ athlete: { displayName: 'Modrić' } }, { athlete: { displayName: 'Camavinga' } }],
      },
    ],
    rosters: [
      {
        homeAway: 'home',
        team: { displayName: 'Arsenal' },
        formation: '4-3-3',
        roster: [
          { starter: true, jersey: '22', position: { abbreviation: 'G' }, athlete: { id: '1', displayName: 'Raya' } },
          { starter: false, jersey: '19', position: { abbreviation: 'F' }, athlete: { id: '2', displayName: 'Trossard' } },
        ],
      },
      {
        homeAway: 'away',
        team: { displayName: 'Real Madrid' },
        formation: '4-4-2',
        roster: [
          { starter: true, jersey: '1', position: { abbreviation: 'G' }, athlete: { id: '3', displayName: 'Courtois' } },
        ],
      },
    ],
    boxscore: {
      teams: [
        {
          team: { displayName: 'Arsenal' },
          statistics: [
            { name: 'possessionPct', displayValue: '55.0' },
            { name: 'totalShots', displayValue: '12' },
            { name: 'shotsOnTarget', displayValue: '5' },
          ],
        },
        {
          team: { displayName: 'Real Madrid' },
          statistics: [
            { name: 'possessionPct', displayValue: '45.0' },
            { name: 'totalShots', displayValue: '10' },
            { name: 'shotsOnTarget', displayValue: '6' },
          ],
        },
      ],
    },
  };

  const detail = parseEspnMatchSummary(summary, match);
  assert.ok(detail);
  assert.equal(detail.status, 'FINISHED');
  assert.equal(detail.venue, 'Emirates Stadium');
  assert.equal(detail.referee, 'Anthony Taylor');

  assert.equal(detail.goals.length, 2);
  assert.equal(detail.goals[0].team, 'A');
  assert.equal(detail.goals[0].scorer, 'Mbappé');
  // Own goal by Real Madrid credits Arsenal (team B)
  assert.equal(detail.goals[1].team, 'B');
  assert.equal(detail.goals[1].type, 'OWN_GOAL');
  assert.equal(detail.goals[1].minute, 45);
  assert.equal(detail.goals[1].injuryTime, 2);

  assert.equal(detail.bookings.length, 1);
  assert.equal(detail.bookings[0].team, 'B');
  assert.equal(detail.bookings[0].card, 'YELLOW');

  assert.equal(detail.substitutions.length, 1);
  assert.equal(detail.substitutions[0].team, 'A');
  assert.equal(detail.substitutions[0].playerIn, 'Modrić');
  assert.equal(detail.substitutions[0].playerOut, 'Camavinga');

  assert.equal(detail.lineupA?.formation, '4-4-2');
  assert.equal(detail.lineupA?.starters[0].name, 'Courtois');
  assert.equal(detail.lineupB?.formation, '4-3-3');
  assert.equal(detail.lineupB?.bench[0].name, 'Trossard');

  assert.equal(detail.statsA?.ballPossession, 45);
  assert.equal(detail.statsA?.shotsOnGoal, 6);
  assert.equal(detail.statsB?.ballPossession, 55);
  assert.equal(detail.statsB?.shotsOffGoal, 7);
});

test('applyEspnScoreboardToLiveMatches updates scores, clock, flipped sides, and finished transitions', () => {
  const matches = [
    {
      id: 'foot-1',
      game: 'FÚTBOL',
      league: 'LaLiga EA Sports',
      status: 'LIVE',
      timeInfo: "45'",
      startTimeIso: '2026-12-03T20:00:00Z',
      teamA: { name: 'Real Madrid', shortName: 'RMA', score: 1 },
      teamB: { name: 'FC Barcelona', shortName: 'BAR', score: 0 },
    },
    {
      id: 'foot-2',
      game: 'FÚTBOL',
      league: 'LaLiga EA Sports',
      status: 'LIVE',
      timeInfo: "80'",
      startTimeIso: '2026-12-03T18:00:00Z',
      teamA: { name: 'Real Sociedad', shortName: 'RSO', score: 2 },
      teamB: { name: 'Athletic Club', shortName: 'ATH', score: 1 },
    },
    {
      id: 'foot-3',
      game: 'FÚTBOL',
      league: 'LaLiga EA Sports',
      status: 'UPCOMING',
      timeInfo: '21:00',
      startTimeIso: '2026-12-03T21:00:00Z',
      teamA: { name: 'Arsenal', shortName: 'ARS', score: '-' },
      teamB: { name: 'Chelsea', shortName: 'CHE', score: '-' },
    },
  ];

  const scoreboard = {
    events: [
      {
        status: { displayClock: "72'", type: { state: 'in', name: 'STATUS_IN_PROGRESS' } },
        competitions: [
          {
            competitors: [
              // Inverted relative to matches[0] to ensure teamA/teamB mapping stays accurate
              { homeAway: 'home', score: '1', team: { displayName: 'FC Barcelona' } },
              { homeAway: 'away', score: '3', team: { displayName: 'Real Madrid' } },
            ],
          },
        ],
      },
      {
        status: { displayClock: 'FT', type: { state: 'post', name: 'STATUS_FINAL' } },
        competitions: [
          {
            competitors: [
              { homeAway: 'home', score: '2', team: { displayName: 'Real Sociedad' } },
              { homeAway: 'away', score: '2', team: { displayName: 'Athletic Club' } },
            ],
          },
        ],
      },
    ],
  };

  const count = applyEspnScoreboardToLiveMatches(matches, scoreboard);
  assert.equal(count, 2);

  assert.equal(matches[0].status, 'LIVE');
  assert.equal(matches[0].teamA.score, 3);
  assert.equal(matches[0].teamB.score, 1);
  assert.equal(matches[0].liveRoundScore?.roundOrTime, "72'");

  assert.equal(matches[1].status, 'FINISHED');
  assert.equal(matches[1].teamA.score, 2);
  assert.equal(matches[1].teamB.score, 2);
  assert.equal(matches[1].timeInfo, '2 - 2');
  assert.equal(matches[1].liveRoundScore, undefined);

  assert.equal(matches[2].status, 'UPCOMING');
  assert.equal(matches[2].teamA.score, '-');
});
