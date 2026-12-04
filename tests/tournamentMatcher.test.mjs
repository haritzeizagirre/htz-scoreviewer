import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MASTER_TOURNAMENTS,
  areTeamsMatching,
  findMasterTournamentForFavorite,
  getDefaultFavoriteTournaments,
  isTournamentFavorite,
  isTournamentItemFavorite,
  normalizeFavoriteLists,
  normalizeFavoriteTournaments,
  resolveMasterTournamentId,
  resolveTournamentTier,
  toggleTournamentFavorite,
} from '../src/services/tournamentMatcher.ts';

test('EFL Championship does NOT match UEFA Champions League or Valorant Champions', () => {
  const defaultFavs = getDefaultFavoriteTournaments();
  assert.equal(resolveMasterTournamentId('FÚTBOL', 'Championship', undefined, undefined, 'ELC'), null);
  assert.equal(resolveMasterTournamentId('FÚTBOL', 'EFL Championship'), null);
  assert.equal(resolveTournamentTier('FÚTBOL', 'Championship', undefined, 'ELC'), 'B');
  assert.equal(resolveTournamentTier('FÚTBOL', 'EFL Championship'), 'B');

  assert.equal(isTournamentFavorite('Championship', 'Regular Season', defaultFavs, undefined, 'FÚTBOL'), false);
  assert.equal(isTournamentFavorite('EFL Championship', undefined, defaultFavs, undefined, 'FÚTBOL'), false);
  assert.equal(isTournamentFavorite('Championship', undefined, ['foot-CL', 'UEFA Champions League', 'Champions']), false);
});

test('UEFA Champions League resolves to foot-CL Tier S and matches favorites', () => {
  const defaultFavs = getDefaultFavoriteTournaments();
  assert.equal(resolveMasterTournamentId('FÚTBOL', 'UEFA Champions League', 'League Stage', undefined, 'CL'), 'foot-CL');
  assert.equal(resolveTournamentTier('FÚTBOL', 'UEFA Champions League', 'League Stage', 'CL'), 'S');
  assert.equal(isTournamentFavorite('UEFA Champions League', 'Jornada 1', defaultFavs, 'foot-CL', 'FÚTBOL'), true);
});

test('UEFA Europa League and Conference League are Tier A (not Tier S from "euro" substring)', () => {
  assert.equal(resolveTournamentTier('FÚTBOL', 'UEFA Europa League', 'League Stage', 'EL'), 'A');
  assert.equal(resolveTournamentTier('FÚTBOL', 'UEFA Europa League'), 'A');
  assert.equal(resolveTournamentTier('FÚTBOL', 'UEFA Conference League', undefined, 'ECL'), 'A');
  assert.equal(resolveTournamentTier('FÚTBOL', 'UEFA Euro 2028', undefined, 'EC'), 'S');
  assert.equal(resolveMasterTournamentId('FÚTBOL', 'UEFA Europa League', undefined, undefined, 'EL'), 'foot-EL');
});

test('Non-English Premier / Serie A / 2. Bundesliga / Hypermotion isolation', () => {
  const defaultFavs = getDefaultFavoriteTournaments();

  assert.equal(resolveMasterTournamentId('FÚTBOL', 'Scottish Premiership'), null);
  assert.equal(resolveMasterTournamentId('FÚTBOL', 'Russian Premier League'), null);
  assert.equal(isTournamentFavorite('Scottish Premiership', undefined, defaultFavs, undefined, 'FÚTBOL'), false);
  assert.equal(isTournamentFavorite('Russian Premier League', undefined, defaultFavs, undefined, 'FÚTBOL'), false);
  assert.equal(isTournamentFavorite('BLAST Premier', undefined, ['foot-PL'], undefined, 'CS2'), false);
  assert.equal(resolveTournamentTier('FÚTBOL', 'Russian Premier League'), 'B');

  assert.equal(resolveMasterTournamentId('FÚTBOL', 'Campeonato Brasileiro Série A'), null);
  assert.equal(resolveTournamentTier('FÚTBOL', 'Campeonato Brasileiro Série A'), 'A');
  assert.equal(isTournamentFavorite('Campeonato Brasileiro Série A', undefined, defaultFavs, undefined, 'FÚTBOL'), false);

  assert.equal(resolveMasterTournamentId('FÚTBOL', '2. Bundesliga'), null);
  assert.equal(resolveTournamentTier('FÚTBOL', '2. Bundesliga'), 'B');
  assert.equal(isTournamentFavorite('2. Bundesliga', undefined, defaultFavs, undefined, 'FÚTBOL'), false);

  assert.equal(resolveMasterTournamentId('FÚTBOL', 'LaLiga Hypermotion', undefined, undefined, 'SD'), 'foot-SD');
  assert.equal(resolveTournamentTier('FÚTBOL', 'LaLiga Hypermotion', undefined, 'SD'), 'B');
  assert.equal(isTournamentFavorite('LaLiga Hypermotion', undefined, ['foot-PD'], 'foot-SD', 'FÚTBOL'), false);
});

test('Cross-sport isolation and Valorant qualifiers tier', () => {
  assert.equal(isTournamentFavorite('UEFA Champions League', undefined, ['vlr-champions'], undefined, 'FÚTBOL'), false);
  assert.equal(isTournamentFavorite('EMEA Masters', undefined, ['vlr-masters'], undefined, 'LOL'), false);
  assert.equal(isTournamentFavorite('Riyadh Masters', undefined, ['vlr-masters'], undefined, 'DOTA2'), false);

  assert.equal(
    resolveTournamentTier('VALORANT', 'VCT 2027: EMEA Kickoff - Europe Qualifier', 'Playoffs'),
    'A'
  );
  assert.equal(
    resolveMasterTournamentId('VALORANT', 'VCT 2027: EMEA Kickoff - Europe Qualifier', 'Playoffs'),
    null
  );
  assert.equal(resolveTournamentTier('VALORANT', 'VCT EMEA', 'Stage 1'), 'S');
  assert.equal(resolveMasterTournamentId('VALORANT', 'VCT EMEA', 'Stage 1'), 'vlr-emea');
});

test('LoL whole-word boundaries avoid false Tier S / LEC matches', () => {
  assert.equal(resolveMasterTournamentId('LOL', 'Select Cup'), null);
  assert.equal(resolveTournamentTier('LOL', 'Select Cup'), 'C');
  assert.equal(resolveMasterTournamentId('LOL', 'LEC 2026 Spring'), 'lol-lec');
  assert.equal(resolveTournamentTier('LOL', 'LEC 2026 Spring'), 'S');
});

test('Canonical favorite storage avoids duplicate ID+name pairs', () => {
  const defaults = getDefaultFavoriteTournaments();
  const tierSCount = MASTER_TOURNAMENTS.filter((t) => t.tier === 'S').length;
  assert.equal(defaults.length, tierSCount);
  assert.equal(defaults.includes('foot-CL'), true);
  assert.equal(defaults.includes('UEFA Champions League'), false);

  const collapsed = normalizeFavoriteTournaments([
    'foot-CL',
    'UEFA Champions League',
    'foot-PD',
    'LaLiga EA Sports',
    'vlr-emea',
    'VCT EMEA',
  ]);
  assert.deepEqual(collapsed, ['foot-CL', 'foot-PD', 'vlr-emea']);

  assert.deepEqual(toggleTournamentFavorite(['foot-CL', 'UEFA Champions League'], 'foot-CL'), []);
  assert.deepEqual(toggleTournamentFavorite(['foot-CL', 'UEFA Champions League'], 'UEFA Champions League'), []);

  const footCLItem = MASTER_TOURNAMENTS.find((t) => t.id === 'foot-CL');
  assert.ok(footCLItem);
  assert.deepEqual(toggleTournamentFavorite([], footCLItem), ['foot-CL']);
  assert.equal(isTournamentItemFavorite(footCLItem, ['foot-CL']), true);
  assert.deepEqual(toggleTournamentFavorite(['foot-CL', 'UEFA Champions League'], footCLItem), []);

  assert.equal(findMasterTournamentForFavorite('Champions'), null);
  assert.equal(findMasterTournamentForFavorite('UEFA Champions League')?.id, 'foot-CL');

  const migrated = normalizeFavoriteLists(['foot-CL', 'UEFA Champions League', 'Real Madrid'], ['LaLiga EA Sports']);
  assert.deepEqual(migrated.tournaments, ['foot-CL', 'foot-PD']);
  assert.deepEqual(migrated.teams, ['Real Madrid']);
});

test('Team matching handles esports aliases and prevents academy/main squad collisions', () => {
  assert.equal(areTeamsMatching('Natus Vincere Junior', 'F9 EICAR', 'NAVI Junior', 'F9 EICAR'), true);
  assert.equal(areTeamsMatching('NAVI', 'Team Liquid', 'Natus Vincere', 'TL'), true);
  assert.equal(areTeamsMatching('NAVI', 'Fnatic', 'NAVI Junior', 'Fnatic'), false);
});
