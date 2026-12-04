import type {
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
} from './types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// ==========================================
// HELPERS PARA CONSTRUCCIÓN DINÁMICA REAL
// ==========================================

/**
 * Extrae el nombre de la fase (parte previa a "•") del stage de un partido.
 */
export function extractStagePrefix(stage?: string, explicitStageName?: string): string {
  if (explicitStageName && explicitStageName.trim()) return explicitStageName.trim();
  const raw = (stage || '').trim();
  if (!raw) return '';
  const sepIdx = raw.indexOf(' • ');
  return sepIdx >= 0 ? raw.slice(0, sepIdx).trim() : raw;
}

/**
 * Extrae el nombre concreto del partido dentro de su fase (parte posterior a "•").
 */
export function extractMatchName(stage?: string): string {
  const raw = (stage || '').trim();
  const sepIdx = raw.indexOf(' • ');
  return sepIdx >= 0 ? raw.slice(sepIdx + 3).trim() : '';
}

/**
 * ¿El texto corresponde a una eliminatoria (cuadro/playoffs)?
 */
function isKnockoutText(text: string): boolean {
  const s = (text || '').toLowerCase();
  return /playoff|play-off|knockout|eliminat|bracket|cuart|quarter|semi|\bfinal\b|octav|round of (8|16|32)|\bubqf\b|\bubsf\b|\bubf\b|\blr\d\b|\blbf\b|\bgf\b|ro8|ro16|winners|losers|upper|lower|perdedor|ganador/.test(
    s
  );
}

/**
 * ¿El nombre de la fase corresponde a una eliminatoria?
 */
function isKnockoutStageName(name: string): boolean {
  return /playoff|play-off|knockout|eliminat|bracket|cuadro|grand final|upper|lower|winners|losers/i.test(
    name || ''
  );
}

const PLAY_IN_RE = /play-?in|play in|repechaje/i;
const SWISS_RE = /swiss|suiza/i;
const GROUPS_RE = /group|grupo/i;

/**
 * Clave canónica de una fase para agrupar variantes ("Swiss Stage - Round 2"
 * -> "swiss stage") sin depender del idioma ni de numeraciones.
 */
function normalizeStageKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:round|ronda|matchday|jornada|fase)\s*\d+\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Nombre legible para la pestaña de una fase del torneo.
 */
export function stageDisplayName(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return 'Fase';
  if (SWISS_RE.test(text)) return 'Fase Suiza';
  if (PLAY_IN_RE.test(text)) return 'Play-In';
  if (/^playoffs?$/i.test(text) || /^play-offs?$/i.test(text)) return 'Playoffs';
  if (/group stage|^fase de grupos|^grupos?$/i.test(text)) return 'Fase de Grupos';
  const groupSuffix = text.match(/^(?:group|grupo)\s+([a-z0-9]+)$/i);
  if (groupSuffix) return `Grupo ${groupSuffix[1].toUpperCase()}`;
  if (/regular season|temporada regular/i.test(text)) return 'Temporada Regular';
  return text;
}

/**
 * Clasifica una fase según su nombre y sus partidos.
 */
function classifyStageFormat(name: string, matches: Match[]): TournamentStageFormat {
  const text = (name || '').trim();
  if (SWISS_RE.test(text)) return 'SWISS';
  if (PLAY_IN_RE.test(text)) return 'PLAY_IN';
  if (isKnockoutStageName(text)) return 'KNOCKOUT';
  if (GROUPS_RE.test(text)) return 'GROUPS';
  if (matches.length > 0 && matches.every((m) => isKnockoutText(matchDetailText(m)))) {
    return 'KNOCKOUT';
  }
  return 'LEAGUE';
}

/** Texto completo de fase de un partido (fase + serie concreta + ronda/mapa). */
function matchStageText(m: Match): string {
  return `${extractStagePrefix(m.details?.tournamentStage, m.details?.stageName)} ${extractMatchName(
    m.details?.tournamentStage
  )} ${m.details?.roundOrMap || ''}`;
}

/**
 * Texto del partido SIN el nombre de la fase, para saber si el propio cruce es
 * eliminatorio (evita que un Play-In de liguilla parezca un cuadro solo porque
 * su fase se llame "Play-In").
 */
function matchDetailText(m: Match): string {
  return `${extractMatchName(m.details?.tournamentStage)} ${m.details?.roundOrMap || ''}`;
}

interface ParsedKnockoutMatch {
  match: Match;
  bracket: 'upper' | 'lower' | 'grand';
  order: number;
  roundNumber?: number;
  matchNumber: number;
  time: number;
}

/**
 * Clasifica un partido eliminatorio por cuadro (ganadores/perdedores) y ronda.
 */
function parseKnockoutMatch(m: Match): ParsedKnockoutMatch {
  const stageName = extractStagePrefix(m.details?.tournamentStage, m.details?.stageName);
  const text = `${stageName} ${extractMatchName(m.details?.tournamentStage)} ${m.details?.roundOrMap || ''}`
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  const matchNumberMatch = text.match(/(?:match|partido|serie)\s*#?\s*(\d+)/);
  let matchNumber = matchNumberMatch ? parseInt(matchNumberMatch[1], 10) : Number.POSITIVE_INFINITY;
  if (!isFinite(matchNumber)) {
    const roundIndexMatch = text.match(
      /(?:quarterfinal|quarter-finals?|semifinal|semi-finals?|final|ronda|round)\s*#?\s*(\d+)/i
    );
    if (roundIndexMatch) matchNumber = parseInt(roundIndexMatch[1], 10);
  }

  const isGrand = /grand final|gran final/.test(text);
  const isLower = !isGrand && /lower|loser|perdedor|\blb\b|\blr\d\b/.test(text);
  const bracket: ParsedKnockoutMatch['bracket'] = isGrand ? 'grand' : isLower ? 'lower' : 'upper';

  let order = 30; // ronda genérica (round N)
  let roundNumber: number | undefined;
  const roundNumberMatch = text.match(/(?:round|ronda)\s*#?\s*(\d+)/);

  if (isGrand) {
    order = 90;
  } else if (/quarter|cuart|\bubqf\b|\bro8\b/.test(text)) {
    order = 40;
  } else if (/semi|\bubsf\b/.test(text)) {
    order = 50;
  } else if (/round of 32|\br32\b/.test(text)) {
    order = 10;
  } else if (/round of 16|\boctav|\br16\b|round of 12/.test(text)) {
    order = 20;
  } else if (/\bfinal\b/.test(text)) {
    order = 60;
  } else if (roundNumberMatch) {
    roundNumber = parseInt(roundNumberMatch[1], 10);
  }

  return {
    match: m,
    bracket,
    order,
    roundNumber,
    matchNumber,
    time: new Date(m.startTimeIso).getTime() || 0,
  };
}

function bracketRoundName(p: ParsedKnockoutMatch, isDoubleElim: boolean): string {
  if (p.order === 90) return 'Gran Final';
  if (p.order === 60)
    return p.bracket === 'lower' ? 'Final de Perdedores' : isDoubleElim ? 'Final de Ganadores' : 'Final';
  if (p.order === 50)
    return p.bracket === 'lower' ? 'Semifinales de Perdedores' : isDoubleElim ? 'Semifinales de Ganadores' : 'Semifinales';
  if (p.order === 40)
    return p.bracket === 'lower' ? 'Cuartos de Perdedores' : isDoubleElim ? 'Cuartos de Ganadores' : 'Cuartos de Final';
  if (p.order === 20)
    return p.bracket === 'lower' ? 'Octavos de Perdedores' : isDoubleElim ? 'Octavos de Ganadores' : 'Octavos de Final';
  if (p.order === 10) return p.bracket === 'lower' ? 'Ronda de 32 (Perdedores)' : 'Ronda de 32';
  if (p.roundNumber !== undefined)
    return p.bracket === 'lower' ? `Ronda ${p.roundNumber} de Perdedores` : `Ronda ${p.roundNumber}`;
  return p.bracket === 'lower' ? 'Cuadro de Perdedores' : 'Fase de Eliminatorias';
}

function toBracketMatch(m: Match): BracketMatch {
  const isFinished = m.status === 'FINISHED';
  const sA = typeof m.teamA.score === 'number' ? m.teamA.score : parseInt(String(m.teamA.score), 10);
  const sB = typeof m.teamB.score === 'number' ? m.teamB.score : parseInt(String(m.teamB.score), 10);
  const validA = !isNaN(sA);
  const validB = !isNaN(sB);

  return {
    id: m.id,
    name:
      extractMatchName(m.details?.tournamentStage) ||
      m.details?.tournamentStage ||
      `${m.teamA.shortName || m.teamA.name} vs ${m.teamB.shortName || m.teamB.name}`,
    stage: m.details?.tournamentStage,
    status: m.status,
    scheduledTime:
      m.timeInfo ||
      (m.startTimeIso
        ? new Date(m.startTimeIso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
        : undefined),
    teamA: {
      name: m.teamA.name,
      shortName: m.teamA.shortName,
      logo: m.teamA.logo,
      score: m.teamA.score,
      winner: isFinished && validA && validB ? sA > sB : undefined,
    },
    teamB: {
      name: m.teamB.name,
      shortName: m.teamB.shortName,
      logo: m.teamB.logo,
      score: m.teamB.score,
      winner: isFinished && validA && validB ? sB > sA : undefined,
    },
  };
}

/**
 * Construye el cuadro de eliminatorias exclusivamente a partir de partidos reales.
 * Respeta 'TBD' si los cruces no están determinados y nunca inventa equipos.
 * Separa la fase principal (Playoffs) de fases previas (Play-In), clasifica rondas
 * de cuadro ganadores/perdedores sin duplicar partidos y numera cada ronda.
 *
 * `assumeKnockout` se usa para fases que ya sabemos que son eliminatorias por su
 * nombre (Play-In, Playoffs) aunque los partidos no incluyan palabras clave.
 */
export function buildBracketFromMatches(
  matches: Match[],
  opts?: { assumeKnockout?: boolean }
): TournamentBracket | undefined {
  if (!matches || matches.length === 0) return undefined;

  // 1. Descartar fases de grupos/liga/suiza y quedarnos con partidos de eliminatorias
  const candidates = matches.filter((m) => {
    if (opts?.assumeKnockout) {
      const prefix = extractStagePrefix(m.details?.tournamentStage, m.details?.stageName);
      // Las fases de grupos embebidas ("Competición 2026 (Group A)") no son eliminatorias
      return !/\((?:group|grupo)\s+[^)]+\)/i.test(`${prefix} ${m.details?.tournamentStage || ''}`);
    }
    const prefix = extractStagePrefix(m.details?.tournamentStage, m.details?.stageName);
    if (/^(group|grupo|regular|swiss|suiza|temporada|liga|league|stage \d|fase \d)/i.test(prefix.trim())) {
      return false;
    }
    const text = matchStageText(m);
    // Fases tipo "Competición 2026 (Group A)" no son eliminatorias
    if (/\((?:group|grupo)\s+[^)]+\)/i.test(text)) return false;
    return isKnockoutText(text);
  });

  if (candidates.length === 0) return undefined;

  // 2. Si el torneo tiene varias fases eliminatorias (Play-In, Playoffs...),
  //    construir el cuadro con la fase principal y no mezclar fases distintas.
  const byPhase = new Map<string, Match[]>();
  for (const m of candidates) {
    const prefix = extractStagePrefix(m.details?.tournamentStage, m.details?.stageName) || 'Eliminatorias';
    if (!byPhase.has(prefix)) byPhase.set(prefix, []);
    byPhase.get(prefix)!.push(m);
  }

  const phaseNames = Array.from(byPhase.keys());
  const mainPhase =
    phaseNames.find((p) => /playoff|play-off|main event|final stage/i.test(p)) ||
    phaseNames.find((p) =>
      (byPhase.get(p) || []).some((m) =>
        /grand final|gran final/i.test(`${m.details?.tournamentStage} ${m.details?.stageName}`)
      )
    ) ||
    phaseNames.slice().sort((a, b) => (byPhase.get(b) || []).length - (byPhase.get(a) || []).length)[0];

  const phaseMatches = byPhase.get(mainPhase) || candidates;

  // 3. Clasificar cada partido por cuadro y ronda
  const parsed = phaseMatches.map(parseKnockoutMatch);
  const isDoubleElim = parsed.some((p) => p.bracket === 'lower');

  const groupsMap = new Map<string, ParsedKnockoutMatch[]>();
  for (const p of parsed) {
    const key = `${p.bracket}|${p.order}|${p.roundNumber ?? ''}`;
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key)!.push(p);
  }

  const bracketRank = (b: ParsedKnockoutMatch['bracket']) => (b === 'upper' ? 0 : b === 'lower' ? 1 : 2);
  const roundEntries = Array.from(groupsMap.values()).sort((a, b) => {
    const pa = a[0];
    const pb = b[0];
    if (pa.bracket !== pb.bracket) return bracketRank(pa.bracket) - bracketRank(pb.bracket);
    if (pa.order !== pb.order) return pa.order - pb.order;
    return (pa.roundNumber ?? 0) - (pb.roundNumber ?? 0);
  });

  const upperRounds: BracketRound[] = [];
  const lowerRounds: BracketRound[] = [];
  let grandFinalMatch: BracketMatch | undefined;
  let roundIdx = 1;

  for (const group of roundEntries) {
    const sample = group[0];
    const ordered = group.slice().sort((a, b) => {
      if (a.matchNumber !== b.matchNumber) return a.matchNumber - b.matchNumber;
      return a.time - b.time;
    });

    if (sample.bracket === 'grand') {
      if (!grandFinalMatch) grandFinalMatch = toBracketMatch(ordered[0].match);
      continue;
    }

    const round: BracketRound = {
      roundNumber: roundIdx++,
      roundName: bracketRoundName(sample, isDoubleElim),
      matches: ordered.map((p) => toBracketMatch(p.match)),
    };

    if (sample.bracket === 'lower') lowerRounds.push(round);
    else upperRounds.push(round);
  }

  // 4. En eliminación directa, la ronda final es también la Gran Final.
  if (!isDoubleElim && !grandFinalMatch && upperRounds.length > 0) {
    const lastRound = upperRounds[upperRounds.length - 1];
    if (/final/i.test(lastRound.roundName) && lastRound.matches.length === 1) {
      grandFinalMatch = lastRound.matches[0];
    }
  }

  return {
    format: isDoubleElim ? 'DOUBLE_ELIMINATION' : 'SINGLE_ELIMINATION',
    upperRounds,
    lowerRounds: isDoubleElim ? lowerRounds : undefined,
    grandFinal: grandFinalMatch,
  };
}

/**
 * Si aún no se han creado o publicado partidos individuales de eliminatorias en la API,
 * proyecta el cuadro eliminatorio oficial con los equipos clasificados en fase de grupos.
 */
export function projectBracketFromStandings(standings: StandingGroup[]): TournamentBracket | undefined {
  if (!standings || standings.length === 0) return undefined;

  // Solo proyectar cruces cuando existen tablas de grupos reales. En ligas
  // regulares (una única tabla general) no se inventan eliminatorias.
  const hasGroupTables = standings.some((g) => /grupo|group/i.test(g.groupName));
  if (!hasGroupTables) return undefined;

  const makeTeam = (row?: any) => ({
    name: row?.teamName || 'TBD',
    shortName: row?.shortName || row?.teamName || 'TBD',
    logo: row?.teamLogo,
    score: '-',
  });

  // Caso 1: 4 Grupos estándar (A, B, C, D)
  const groupA = standings.find((g) => g.groupName.match(/Grupo\s+A\b/i))?.table || [];
  const groupB = standings.find((g) => g.groupName.match(/Grupo\s+B\b/i))?.table || [];
  const groupC = standings.find((g) => g.groupName.match(/Grupo\s+C\b/i))?.table || [];
  const groupD = standings.find((g) => g.groupName.match(/Grupo\s+D\b/i))?.table || [];

  if (groupA.length >= 2 && groupB.length >= 2 && groupC.length >= 2 && groupD.length >= 2) {
    const tA1 = groupA[0];
    const tA2 = groupA[1];
    const tB1 = groupB[0];
    const tB2 = groupB[1];
    const tC1 = groupC[0];
    const tC2 = groupC[1];
    const tD1 = groupD[0];
    const tD2 = groupD[1];

    const qfMatches: BracketMatch[] = [
      {
        id: 'proj-qf-1',
        name: `${tA1.shortName || tA1.teamName} vs ${tB2.shortName || tB2.teamName}`,
        stage: 'Cuartos de Ganadores (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tA1),
        teamB: makeTeam(tB2),
      },
      {
        id: 'proj-qf-2',
        name: `${tC1.shortName || tC1.teamName} vs ${tD2.shortName || tD2.teamName}`,
        stage: 'Cuartos de Ganadores (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tC1),
        teamB: makeTeam(tD2),
      },
      {
        id: 'proj-qf-3',
        name: `${tB1.shortName || tB1.teamName} vs ${tA2.shortName || tA2.teamName}`,
        stage: 'Cuartos de Ganadores (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tB1),
        teamB: makeTeam(tA2),
      },
      {
        id: 'proj-qf-4',
        name: `${tD1.shortName || tD1.teamName} vs ${tC2.shortName || tC2.teamName}`,
        stage: 'Cuartos de Ganadores (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tD1),
        teamB: makeTeam(tC2),
      },
    ];

    const sfMatches: BracketMatch[] = [
      {
        id: 'proj-sf-1',
        name: 'Ganador QF 1 vs Ganador QF 2',
        stage: 'Semifinal de Ganadores 1 (Bo3)',
        status: 'UPCOMING',
        teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
        teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
      },
      {
        id: 'proj-sf-2',
        name: 'Ganador QF 3 vs Ganador QF 4',
        stage: 'Semifinal de Ganadores 2 (Bo3)',
        status: 'UPCOMING',
        teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
        teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
      },
    ];

    const uFinalMatch: BracketMatch = {
      id: 'proj-ubf',
      name: 'Final de Ganadores (Bo3)',
      stage: 'Final de Ganadores',
      status: 'UPCOMING',
      teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
      teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
    };

    const gfMatch: BracketMatch = {
      id: 'proj-gf',
      name: 'Gran Final (Bo5)',
      stage: 'Gran Final (Bo5)',
      status: 'UPCOMING',
      teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
      teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
    };

    return {
      format: 'DOUBLE_ELIMINATION',
      upperRounds: [
        { roundNumber: 1, roundName: 'Cuartos de Ganadores', matches: qfMatches },
        { roundNumber: 2, roundName: 'Semifinales de Ganadores', matches: sfMatches },
        { roundNumber: 3, roundName: 'Final de Ganadores', matches: [uFinalMatch] },
      ],
      lowerRounds: [
        {
          roundNumber: 1,
          roundName: 'Ronda 1 de Perdedores',
          matches: [
            { id: 'proj-lr1-1', name: 'Perdedor QF 1 vs Perdedor QF 2', stage: 'Ronda 1 de Perdedores', status: 'UPCOMING', teamA: { name: 'TBD', shortName: 'TBD' }, teamB: { name: 'TBD', shortName: 'TBD' } },
            { id: 'proj-lr1-2', name: 'Perdedor QF 3 vs Perdedor QF 4', stage: 'Ronda 1 de Perdedores', status: 'UPCOMING', teamA: { name: 'TBD', shortName: 'TBD' }, teamB: { name: 'TBD', shortName: 'TBD' } },
          ],
        },
      ],
      grandFinal: gfMatch,
    };
  }

  // Caso 2: 2 Grupos (A, B) -> Semifinales y Gran Final
  if (groupA.length >= 2 && groupB.length >= 2) {
    const tA1 = groupA[0];
    const tA2 = groupA[1];
    const tB1 = groupB[0];
    const tB2 = groupB[1];

    const sfMatches: BracketMatch[] = [
      {
        id: 'proj-2g-sf-1',
        name: `${tA1.shortName || tA1.teamName} vs ${tB2.shortName || tB2.teamName}`,
        stage: 'Semifinal 1 (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tA1),
        teamB: makeTeam(tB2),
      },
      {
        id: 'proj-2g-sf-2',
        name: `${tB1.shortName || tB1.teamName} vs ${tA2.shortName || tA2.teamName}`,
        stage: 'Semifinal 2 (Bo3)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(tB1),
        teamB: makeTeam(tA2),
      },
    ];

    const gfMatch: BracketMatch = {
      id: 'proj-2g-gf',
      name: 'Gran Final (Bo5)',
      stage: 'Gran Final',
      status: 'UPCOMING',
      teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
      teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
    };

    return {
      format: 'SINGLE_ELIMINATION',
      upperRounds: [
        { roundNumber: 1, roundName: 'Semifinales', matches: sfMatches },
        { roundNumber: 2, roundName: 'Gran Final', matches: [gfMatch] },
      ],
      grandFinal: gfMatch,
    };
  }

  // Caso 3: Tabla única con zona de playoff o top 4 clasificados (ej. fase regular esports o copas)
  const singleTable = standings[0]?.table || [];
  const playoffRows = singleTable.filter((r) => r.zone?.includes('playoff') || r.zone === 'champions');
  const candidateRows = playoffRows.length >= 4 ? playoffRows : singleTable.slice(0, 4);

  if (candidateRows.length >= 4) {
    const [t1, t2, t3, t4] = candidateRows;
    const sfMatches: BracketMatch[] = [
      {
        id: 'proj-st-sf-1',
        name: `${t1.shortName || t1.teamName} vs ${t4.shortName || t4.teamName}`,
        stage: 'Semifinal 1 (1º vs 4º)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(t1),
        teamB: makeTeam(t4),
      },
      {
        id: 'proj-st-sf-2',
        name: `${t2.shortName || t2.teamName} vs ${t3.shortName || t3.teamName}`,
        stage: 'Semifinal 2 (2º vs 3º)',
        status: 'UPCOMING',
        scheduledTime: 'Por disputar',
        teamA: makeTeam(t2),
        teamB: makeTeam(t3),
      },
    ];

    const gfMatch: BracketMatch = {
      id: 'proj-st-gf',
      name: 'Gran Final',
      stage: 'Gran Final',
      status: 'UPCOMING',
      teamA: { name: 'TBD', shortName: 'TBD', score: '-' },
      teamB: { name: 'TBD', shortName: 'TBD', score: '-' },
    };

    return {
      format: 'SINGLE_ELIMINATION',
      upperRounds: [
        { roundNumber: 1, roundName: 'Semifinales', matches: sfMatches },
        { roundNumber: 2, roundName: 'Gran Final', matches: [gfMatch] },
      ],
      grandFinal: gfMatch,
    };
  }

  return undefined;
}

/**
 * Nombre de tabla normalizado a partir de la fase oficial del torneo.
 * Devuelve null si la fase es de eliminatorias (no genera clasificación).
 * Para fases con nombre propio (Play-In, Tiebreakers, Round Robin...) se usa su
 * propio nombre: así las liguillas cortas de clasificación no desaparecen.
 */
export function resolveStageGroupName(stageName: string): string | null {
  const text = (stageName || '').trim();
  const lower = text.toLowerCase();
  if (!text) return null;
  if (/playoff|play-off|knockout|bracket|eliminatoria|elimination|grand final/i.test(lower)) return null;

  const gm = text.match(/^(?:group|grupo)\s+(.+)$/i);
  if (gm) {
    const suffix = gm[1].trim();
    if (/^(stage|phase|fase)$/i.test(suffix)) return 'Fase de Grupos';
    return `Grupo ${suffix}`;
  }

  // Fases embebidas tipo "Champions 2026 (Group A)" o "Serie • Grupo B"
  const embedded = text.match(/[(\u2022\-–]\s*(?:group|grupo)\s+([a-z0-9]+)\b/i);
  if (embedded && !/^(stage|phase|fase)$/i.test(embedded[1])) {
    return `Grupo ${embedded[1].charAt(0).toUpperCase()}${embedded[1].slice(1)}`;
  }

  if (/swiss/.test(lower)) return 'Fase Suiza';
  if (/play-?in|repechaje/.test(lower)) return stageDisplayName(text);
  if (/round\s*robin|ronda\s*robin/.test(lower)) return text;
  if (/regular|temporada regular|season/.test(lower)) return 'Temporada Regular';
  const stageNum = lower.match(/^(?:stage|fase)\s*(\d+)\b/);
  if (stageNum) return `Fase ${stageNum[1]}`;
  if (/survival|supervivencia/.test(lower)) return 'Fase de Supervivencia';
  // Rondas sueltas de eliminatoria ("Round 1", "Ronda 2"...) no generan tabla
  if (/^(round|ronda)\b/i.test(text)) return null;
  // Cualquier otra fase con nombre propio (Tiebreakers, Qualifier, Round Robin...)
  return text.length <= 60 ? text : text.slice(0, 60);
}

/**
 * Estadísticas de un equipo dentro de una fase concreta, calculadas a partir de sus partidos.
 */
function computeTeamStageStats(teamName: string, teamMatches: Match[]) {
  let played = 0;
  let won = 0;
  let lost = 0;
  let mapsWon = 0;
  let mapsLost = 0;
  const form: ('W' | 'D' | 'L')[] = [];

  const ordered = teamMatches
    .slice()
    .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());

  for (const m of ordered) {
    if (m.status !== 'FINISHED') continue;
    const isA = m.teamA.name === teamName;
    const isB = m.teamB.name === teamName;
    if (!isA && !isB) continue;

    const own = Number(isA ? m.teamA.score : m.teamB.score) || 0;
    const rival = Number(isA ? m.teamB.score : m.teamA.score) || 0;

    played += 1;
    mapsWon += own;
    mapsLost += rival;

    if (own > rival) {
      won += 1;
      form.push('W');
    } else if (own < rival) {
      lost += 1;
      form.push('L');
    } else {
      form.push('D');
    }
  }

  return { played, won, lost, mapsWon, mapsLost, form: form.slice(-5) };
}

/**
 * Convierte la clasificación oficial de PandaScore (/tournaments/{id}/standings)
 * en una StandingGroup lista para pintar. Algunos juegos solo devuelven rank+team,
 * por lo que las estadísticas se completan con los partidos reales de la fase.
 */
export function buildStandingGroupFromPanda(stageName: string, entries: any[], stageMatches: Match[]): StandingGroup {
  const rows: StandingRow[] = entries
    .slice()
    .sort((a: any, b: any) => (a.rank ?? 9999) - (b.rank ?? 9999))
    .map((e: any, idx: number) => {
      const teamName = e.team?.name || 'Equipo';
      const computed = computeTeamStageStats(teamName, stageMatches);

      const wins = typeof e.wins === 'number' ? e.wins : computed.won;
      const losses = typeof e.losses === 'number' ? e.losses : computed.lost;
      const gameWins = typeof e.game_wins === 'number' ? e.game_wins : computed.mapsWon;
      const gameLosses = typeof e.game_losses === 'number' ? e.game_losses : computed.mapsLost;

      return {
        position: idx + 1,
        teamId: e.team?.id,
        teamName,
        shortName: e.team?.acronym,
        teamLogo: e.team?.image_url,
        playedGames: typeof e.total === 'number' ? e.total : computed.played,
        won: wins,
        lost: losses,
        points: typeof e.points === 'number' ? e.points : wins * 2,
        roundDifference: gameWins - gameLosses,
        form: computed.form,
      } as StandingRow;
    });

  // En grupos cerrados de 4 equipos (formato GSL de VCT) los 2 primeros clasifican.
  if (rows.length === 4 && /^grupo/i.test(stageName)) {
    rows.forEach((row, idx) => {
      row.zone = idx < 2 ? 'playoff_upper' : 'eliminated';
    });
  }

  return { groupName: stageName, table: rows };
}

/**
 * Calcula dinámicamente las clasificaciones de grupos y fases regulares a partir de partidos reales.
 * Solo tiene en cuenta partidos de fases con tabla (grupos, liga regular, suiza, play-in...).
 */
export function buildStandingsFromMatches(matches: Match[]): StandingGroup[] {
  const groupMatchesMap = new Map<string, Match[]>();

  for (const m of matches) {
    const stagePrefix = extractStagePrefix(m.details?.tournamentStage, m.details?.stageName);
    const groupName = resolveStageGroupName(m.details?.stageName || stagePrefix || m.details?.tournamentStage || '');
    if (!groupName) continue;
    if (!groupMatchesMap.has(groupName)) groupMatchesMap.set(groupName, []);
    groupMatchesMap.get(groupName)!.push(m);
  }

  if (groupMatchesMap.size === 0) return [];

  const groups: StandingGroup[] = [];

  for (const [groupName, gMatches] of groupMatchesMap.entries()) {
    // Orden cronológico para que la "forma" se calcule en el orden correcto
    const orderedMatches = gMatches
      .slice()
      .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());

    const teamStats = new Map<string, {
      teamName: string;
      shortName?: string;
      teamLogo?: string;
      played: number;
      won: number;
      lost: number;
      points: number;
      mapsWon: number;
      mapsLost: number;
      form: ('W' | 'D' | 'L')[];
    }>();

    for (const m of orderedMatches) {
      if (m.teamA.name === 'TBD' || m.teamB.name === 'TBD') continue;

      if (!teamStats.has(m.teamA.name)) {
        teamStats.set(m.teamA.name, {
          teamName: m.teamA.name,
          shortName: m.teamA.shortName,
          teamLogo: m.teamA.logo,
          played: 0,
          won: 0,
          lost: 0,
          points: 0,
          mapsWon: 0,
          mapsLost: 0,
          form: [],
        });
      }
      if (!teamStats.has(m.teamB.name)) {
        teamStats.set(m.teamB.name, {
          teamName: m.teamB.name,
          shortName: m.teamB.shortName,
          teamLogo: m.teamB.logo,
          played: 0,
          won: 0,
          lost: 0,
          points: 0,
          mapsWon: 0,
          mapsLost: 0,
          form: [],
        });
      }

      if (m.status === 'FINISHED') {
        const sA = Number(m.teamA.score) || 0;
        const sB = Number(m.teamB.score) || 0;

        const statA = teamStats.get(m.teamA.name)!;
        const statB = teamStats.get(m.teamB.name)!;

        statA.played += 1;
        statB.played += 1;
        statA.mapsWon += sA;
        statA.mapsLost += sB;
        statB.mapsWon += sB;
        statB.mapsLost += sA;

        if (sA > sB) {
          statA.won += 1;
          statA.points += 2;
          statA.form.push('W');
          statB.lost += 1;
          statB.form.push('L');
        } else if (sB > sA) {
          statB.won += 1;
          statB.points += 2;
          statB.form.push('W');
          statA.lost += 1;
          statA.form.push('L');
        } else {
          statA.points += 1;
          statB.points += 1;
          statA.form.push('D');
          statB.form.push('D');
        }
      }
    }

    const sortedRows: StandingRow[] = Array.from(teamStats.values())
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        const diffB = b.mapsWon - b.mapsLost;
        const diffA = a.mapsWon - a.mapsLost;
        if (diffB !== diffA) return diffB - diffA;
        return b.won - a.won;
      })
      .map((t, idx, all) => {
        let zone: StandingRow['zone'] = undefined;
        if (/^grupo/i.test(groupName) && all.length === 4) {
          zone = idx < 2 ? 'playoff_upper' : 'eliminated';
        }

        return {
          position: idx + 1,
          teamName: t.teamName,
          shortName: t.shortName,
          teamLogo: t.teamLogo,
          playedGames: t.played,
          won: t.won,
          lost: t.lost,
          points: t.points,
          roundDifference: t.mapsWon - t.mapsLost,
          form: t.form.slice(-5),
          zone,
        };
      });

    if (sortedRows.length > 0) {
      groups.push({
        groupName,
        table: sortedRows,
      });
    }
  }

  groups.sort((a, b) => a.groupName.localeCompare(b.groupName, 'es'));
  return groups;
}

/**
 * Aplica zonas de color a las clasificaciones de esports usando el cuadro real:
 * equipos presentes en el cuadro de ganadores -> 'playoff_upper' (verde),
 * equipos que solo aparecen en el cuadro de perdedores -> 'playoff_lower' (ámbar),
 * el resto -> 'eliminated' (rojo). Solo se aplica a tablas de clasificación finales
 * (temporada regular / grupos), no a fases intermedias (suiza, supervivencia, play-in...).
 */
export function applyEsportsStandingZones(detail: TournamentFullDetail): void {
  if (detail.game === 'FÚTBOL') return;
  applyBracketZonesToStandings(detail.standings || [], detail.bracket);
}

/**
 * Aplica zonas de color a una lista de clasificaciones a partir de un cuadro real:
 * equipos presentes en el cuadro de ganadores -> 'playoff_upper' (verde),
 * equipos que solo aparecen en el cuadro de perdedores -> 'playoff_lower' (ámbar),
 * el resto -> 'eliminated' (rojo). Solo se aplica a tablas de clasificación finales
 * (temporada regular / grupos), no a fases intermedias (suiza, supervivencia, play-in...).
 * Es reutilizable por cada fase del torneo (Play-In, Suiza, Playoffs...).
 */
export function applyBracketZonesToStandings(
  standings: StandingGroup[],
  bracket?: TournamentBracket,
  opts?: { force?: boolean }
): void {
  if (!bracket || standings.length === 0) return;

  const norm = (s: string) => (s || '').toLowerCase().trim();
  const upperTeams = new Set<string>();
  const lowerTeams = new Set<string>();
  const seen = new Set<string>();

  // La zona se decide por la PRIMERA aparición del equipo en el cuadro:
  // si debuta en el cuadro de ganadores -> 'playoff_upper'; si lo hace en el de
  // perdedores -> 'playoff_lower'. Así el campeón de liga que luego cae a perdedores
  // sigue marcado como plaza de ganadores.
  const addTeams = (target: Set<string>, matches: BracketMatch[]) => {
    for (const m of matches) {
      for (const team of [m.teamA, m.teamB]) {
        const name = team?.name;
        if (!name || name === 'TBD') continue;
        const key = norm(name);
        if (seen.has(key)) continue;
        seen.add(key);
        target.add(key);
      }
    }
  };

  for (const round of bracket.upperRounds || []) addTeams(upperTeams, round.matches);
  for (const round of bracket.lowerRounds || []) addTeams(lowerTeams, round.matches);
  if (bracket.grandFinal) addTeams(upperTeams, [bracket.grandFinal]);

  if (upperTeams.size === 0 && lowerTeams.size === 0) return;

  // Si hay fases intermedias (suiza, supervivencia, play-in...), las tablas de grupos
  // no son la clasificación final y no se colorean con el cuadro.
  const hasIntermediateStage = standings.some((g) =>
    /supervivencia|survival|play-?in|fase\s*\d|swiss|suiza|round\s*\d|stage\s*\d/i.test(g.groupName)
  );

  for (const group of standings) {
    const name = group.groupName || '';
    const isQualificationTable =
      opts?.force ||
      /temporada regular|regular season|fase de grupos/i.test(name) ||
      (/grupo|group\b/i.test(name) && standings.length <= 4 && !hasIntermediateStage);

    if (!isQualificationTable) continue;

    for (const row of group.table) {
      const key = norm(row.teamName);
      if (upperTeams.has(key)) row.zone = 'playoff_upper';
      else if (lowerTeams.has(key)) row.zone = 'playoff_lower';
      else row.zone = 'eliminated';
    }

    // Desempate coherente con el cuadro real: entre equipos empatados en puntos,
    // diferencia y victorias, va primero quien se clasifica por el cuadro de
    // ganadores, luego el de perdedores y, por último, el eliminado.
    // El resto del orden (oficial / por estadísticas) se conserva.
    const zoneRank = (z?: StandingRow['zone']) =>
      z === 'playoff_upper' ? 0 : z === 'playoff_lower' ? 1 : 2;
    group.table.sort((a, b) => {
      const tied =
        (a.points ?? 0) === (b.points ?? 0) &&
        (a.roundDifference ?? 0) === (b.roundDifference ?? 0) &&
        (a.won ?? 0) === (b.won ?? 0);
      return tied ? zoneRank(a.zone) - zoneRank(b.zone) : 0;
    });
    group.table.forEach((row, idx) => {
      row.position = idx + 1;
    });
  }
}

/**
 * Extrae los participantes reales a partir de los partidos del torneo.
 */
export function extractParticipantsFromMatches(matches: Match[]): TournamentParticipant[] {
  const teamMap = new Map<string, TournamentParticipant>();

  for (const m of matches) {
    if (m.teamA?.name && m.teamA.name !== 'TBD') {
      if (!teamMap.has(m.teamA.name)) {
        teamMap.set(m.teamA.name, {
          id: m.teamA.id || m.teamA.name,
          name: m.teamA.name,
          shortName: m.teamA.shortName,
          logo: m.teamA.logo,
          region: m.teamA.location,
          roster: m.details?.rosterA?.players,
        });
      }
    }
    if (m.teamB?.name && m.teamB.name !== 'TBD') {
      if (!teamMap.has(m.teamB.name)) {
        teamMap.set(m.teamB.name, {
          id: m.teamB.id || m.teamB.name,
          name: m.teamB.name,
          shortName: m.teamB.shortName,
          logo: m.teamB.logo,
          region: m.teamB.location,
          roster: m.details?.rosterB?.players,
        });
      }
    }
  }

  return Array.from(teamMap.values());
}

/**
 * Construye la lista de participantes a partir de las clasificaciones reales.
 * En fútbol la tabla oficial es la fuente completa de clubes (la plantilla de
 * la semilla puede ser parcial, p. ej. LaLiga con 8 de 20 equipos).
 */
export function participantsFromStandings(groups?: StandingGroup[]): TournamentParticipant[] {
  const map = new Map<string, TournamentParticipant>();
  for (const group of groups || []) {
    for (const row of group.table || []) {
      if (!row.teamName || map.has(row.teamName)) continue;
      map.set(row.teamName, {
        id:
          row.teamId !== undefined && row.teamId !== null
            ? String(row.teamId)
            : row.teamName,
        name: row.teamName,
        shortName: row.shortName,
        logo: row.teamLogo,
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Devuelve los participantes definitivos de un detalle: los que ya tiene si son
 * más completos que los derivados de la clasificación, o estos últimos si la
 * tabla oficial cubre más equipos (caso habitual en ligas de fútbol).
 */
export function completeParticipantsWithStandings(
  detail: TournamentFullDetail
): TournamentParticipant[] {
  const current = detail.participants || [];
  const fromStandings = participantsFromStandings(detail.standings);
  return fromStandings.length > current.length ? fromStandings : current;
}

/**
 * Completa los participantes del torneo con los equipos oficiales de cada fase
 * (`/tournaments/{id}/teams`). Es necesario cuando los cruces futuros son
 * "TBD": los partidos no permiten deducir todos los equipos, pero la API sí
 * conoce los participantes confirmados de cada fase (p. ej. Worlds: los
 * equipos de la fase suiza y de playoffs antes de que se jueguen).
 */
export async function collectParticipantsWithStageTeams(
  stages: TournamentStage[],
  matches: Match[],
  fetchPandaArray: (path: string) => Promise<any[] | null>,
  officialStages?: { id?: number | string; name?: string }[]
): Promise<TournamentParticipant[]> {
  const map = new Map<string, TournamentParticipant>();
  for (const p of extractParticipantsFromMatches(matches)) {
    map.set(String(p.id ?? p.name), p);
  }

  const addStageTeams = async (
    stageId: number | string,
    targetStage?: TournamentStage
  ): Promise<void> => {
    const teams = await fetchPandaArray(`/tournaments/${stageId}/teams?per_page=100`);
    if (!teams || teams.length === 0) return;
    const stageKeys = new Set<string>();
    const stageParticipants: TournamentParticipant[] = [];
    for (const t of teams) {
      if (!t || !t.name) continue;
      const key = t.id !== undefined && t.id !== null ? String(t.id) : String(t.name);
      if (stageKeys.has(key)) continue;
      stageKeys.add(key);
      const participant: TournamentParticipant = {
        id: key,
        name: t.name,
        shortName: t.acronym || undefined,
        logo: t.image_url || undefined,
        region: t.location || undefined,
      };
      stageParticipants.push(participant);
      if (!map.has(key)) map.set(key, participant);
    }
    if (targetStage && stageParticipants.length > 0) {
      targetStage.participants = stageParticipants;
    }
    await sleep(120);
  };

  // Fases con cruces sin determinar (TBD): los partidos no bastan para saber
  // qué equipos participan, pero la API sí conoce los equipos de la fase.
  const stagesNeedingTeams = stages
    .filter((stage) => {
      const stageMatches = stage.matches || [];
      if (stageMatches.length === 0) return false;
      return stageMatches.some((m) => m.teamA.name === 'TBD' || m.teamB.name === 'TBD');
    })
    .slice(0, 6);

  const fetchedStageIds = new Set<string>();
  for (const stage of stagesNeedingTeams) {
    const rawId = stage.matches?.[0]?.details?.stageId;
    if (rawId === undefined || rawId === null) continue;
    fetchedStageIds.add(String(rawId));
    await addStageTeams(rawId, stage);
  }

  // Fases oficiales sin partidos listados (p. ej. una fase suiza cuya
  // programación aún no está publicada): sus equipos también cuentan.
  const officialWithoutMatches = (officialStages || [])
    .filter((s) => s && s.id !== undefined && s.id !== null && !fetchedStageIds.has(String(s.id)))
    .filter((s) => {
      const stageId = String(s.id);
      return !stages.some((stage) =>
        (stage.matches || []).some((m) => String(m.details?.stageId) === stageId)
      );
    })
    .slice(0, 4);

  for (const stage of officialWithoutMatches) {
    await addStageTeams(stage.id!);
  }

  return Array.from(map.values());
}

// ==========================================
// FASES DEL TORNEO (PLAY-IN, SUIZA, GRUPOS, PLAYOFFS...)
// ==========================================

/**
 * Marca en una tabla suiza qué equipos ya han asegurado el pase y cuáles están
 * eliminados según su récord (formato estándar: 3 victorias pasan, 3 derrotas fuera).
 */
export function applySwissZones(groups: StandingGroup[]): void {
  for (const group of groups) {
    const total = group.table.length;
    if (total < 3) continue;
    const winTarget = total >= 8 ? 3 : 2;
    const lossTarget = total >= 8 ? 3 : 2;
    for (const row of group.table) {
      if (row.won >= winTarget) row.zone = 'playoff_upper';
      else if (row.lost >= lossTarget) row.zone = 'eliminated';
    }
  }
}

/**
 * Construye los cruces ronda a ronda de una fase suiza. Como cada equipo juega
 * una serie por ronda, la ronda de un partido es la siguiente a la del equipo
 * que más series lleva jugadas; además se anota el récord ("3-1") de cada equipo
 * justo antes del cruce para poder pintarlo en el cuadro.
 */
export function buildSwissRounds(matches: Match[]): SwissRound[] {
  const ordered = matches
    .filter(
      (m) =>
        m.teamA?.name &&
        m.teamB?.name &&
        m.teamA.name !== 'TBD' &&
        m.teamB.name !== 'TBD'
    )
    .slice()
    .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());

  const played = new Map<string, number>();
  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  const rounds = new Map<number, BracketMatch[]>();

  for (const m of ordered) {
    const a = m.teamA.name;
    const b = m.teamB.name;
    const roundNumber = Math.max(played.get(a) || 0, played.get(b) || 0) + 1;

    const bm = toBracketMatch(m);
    bm.teamA.record = `${wins.get(a) || 0}-${losses.get(a) || 0}`;
    bm.teamB.record = `${wins.get(b) || 0}-${losses.get(b) || 0}`;

    if (!rounds.has(roundNumber)) rounds.set(roundNumber, []);
    rounds.get(roundNumber)!.push(bm);

    played.set(a, roundNumber);
    played.set(b, roundNumber);

    if (m.status === 'FINISHED') {
      const sA = Number(m.teamA.score) || 0;
      const sB = Number(m.teamB.score) || 0;
      if (sA > sB) {
        wins.set(a, (wins.get(a) || 0) + 1);
        losses.set(b, (losses.get(b) || 0) + 1);
      } else if (sB > sA) {
        wins.set(b, (wins.get(b) || 0) + 1);
        losses.set(a, (losses.get(a) || 0) + 1);
      }
    }
  }

  return Array.from(rounds.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([roundNumber, roundMatches]) => ({
      roundNumber,
      roundName: `Ronda ${roundNumber}`,
      matches: roundMatches,
    }));
}

/**
 * ¿Los partidos de una fase se comportan como una fase suiza?
 *
 * Algunas APIs etiquetan la fase suiza con nombres genéricos ("Group Stage",
 * "Stage 2"...) y la fase quedaba clasificada como grupos sin datos. La firma
 * estructural de una suiza es que los cruces se emparejan por récord: ambos
 * equipos llegan con el mismo balance victorias-derrotas. En una liguilla
 * round-robin eso solo pasa en la primera ronda; aquí se exige que se cumpla
 * en la mayoría de cruces y que ningún equipo juegue más de 5 series.
 */
function matchesLookLikeSwiss(matches: Match[]): boolean {
  const real = matches.filter(
    (m) =>
      m.teamA?.name &&
      m.teamB?.name &&
      m.teamA.name !== 'TBD' &&
      m.teamB.name !== 'TBD'
  );
  if (real.length < 6) return false;

  const ordered = real
    .slice()
    .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());

  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  const played = new Map<string, number>();
  let sameRecord = 0;

  for (const m of ordered) {
    const a = m.teamA.name;
    const b = m.teamB.name;
    const recordA = (wins.get(a) || 0) - (losses.get(a) || 0);
    const recordB = (wins.get(b) || 0) - (losses.get(b) || 0);
    if (recordA === recordB) sameRecord += 1;

    played.set(a, (played.get(a) || 0) + 1);
    played.set(b, (played.get(b) || 0) + 1);

    if (m.status === 'FINISHED') {
      const sA = Number(m.teamA.score) || 0;
      const sB = Number(m.teamB.score) || 0;
      if (sA > sB) {
        wins.set(a, (wins.get(a) || 0) + 1);
        losses.set(b, (losses.get(b) || 0) + 1);
      } else if (sB > sA) {
        wins.set(b, (wins.get(b) || 0) + 1);
        losses.set(a, (losses.get(a) || 0) + 1);
      }
    }
  }

  const ratio = sameRecord / ordered.length;
  const maxPlayed = Math.max(...played.values());
  const teamCount = new Set(played.keys()).size;
  return ratio >= 0.7 && maxPlayed <= 5 && teamCount >= 8;
}

/**
 * Construye una fase completa (tabla y/o cuadro) a partir de sus partidos reales.
 */
function buildStage(id: string, rawName: string, matches: Match[]): TournamentStage {
  let name = stageDisplayName(rawName || 'Fase');
  let format = classifyStageFormat(rawName, matches);

  // Fase suiza con nombre genérico ("Group Stage", "Stage 2"...): si los cruces
  // se emparejan por récord, se trata como suiza y se muestra con sus rondas.
  if ((format === 'GROUPS' || format === 'LEAGUE') && matchesLookLikeSwiss(matches)) {
    format = 'SWISS';
    if (/group|grupo|stage|fase/i.test(rawName || '')) name = 'Fase Suiza';
  }

  const stage: TournamentStage = { id, name, format, matches };

  if (format === 'SWISS') {
    const swissRounds = buildSwissRounds(matches);
    if (swissRounds.length > 0) stage.swissRounds = swissRounds;
    const standings = buildStandingsFromMatches(matches);
    if (standings.length > 0) {
      applySwissZones(standings);
      stage.standings = standings;
    }
    return stage;
  }

  if (format === 'PLAY_IN') {
    const standings = buildStandingsFromMatches(matches);
    if (standings.length > 0) stage.standings = standings;
    // Solo se pinta cuadro si dentro del Play-In hay cruces eliminatorios reales;
    // si es una liguilla de clasificación se queda como tabla.
    const knockoutInStage = matches.some((m) => isKnockoutText(matchDetailText(m)));
    if (knockoutInStage) {
      stage.bracket =
        buildBracketFromMatches(matches) ||
        buildBracketFromMatches(matches, { assumeKnockout: true });
    }
    if (stage.standings && stage.bracket) {
      applyBracketZonesToStandings(stage.standings, stage.bracket, { force: true });
    }
    return stage;
  }

  if (format === 'KNOCKOUT') {
    stage.bracket = buildBracketFromMatches(matches, { assumeKnockout: true });
    const standings = buildStandingsFromMatches(matches);
    if (standings.length > 0 && !stage.bracket) stage.standings = standings;
    return stage;
  }

  // GROUPS / LEAGUE: la fase se representa con su clasificación
  const standings = buildStandingsFromMatches(matches);
  if (standings.length > 0) stage.standings = standings;
  return stage;
}

export interface StageHint {
  id?: number | string;
  name?: string;
  beginAt?: string;
}

/**
 * Agrupa los partidos de un torneo en sus fases reales (Play-In, Fase Suiza,
 * Playoffs, Grupos...) y construye la tabla/cuadro de cada una sin mezclar
 * formatos. La clave de agrupación es el id de fase de la API y, si no existe,
 * el nombre normalizado (así "Swiss Stage - Round 2" cae en la fase suiza).
 */
export function buildStagesFromMatches(matches: Match[], stageHints?: StageHint[]): TournamentStage[] {
  if (!matches || matches.length === 0) return [];

  const hintById = new Map<string, StageHint>();
  const hintOrderById = new Map<string, number>();
  (stageHints || []).forEach((hint, idx) => {
    if (hint?.id === undefined || hint.id === null) return;
    hintById.set(String(hint.id), hint);
    hintOrderById.set(String(hint.id), idx);
  });

  interface StageGroup {
    key: string;
    rawName: string;
    stageId?: string;
    matches: Match[];
    firstTime: number;
    order: number;
  }

  const groups = new Map<string, StageGroup>();

  for (const m of matches) {
    const stageId =
      m.details?.stageId !== undefined && m.details?.stageId !== null
        ? String(m.details.stageId)
        : undefined;
    const rawName = (
      m.details?.stageName ||
      extractStagePrefix(m.details?.tournamentStage) ||
      ''
    ).trim();
    const canonical = normalizeStageKey(rawName) || 'general';
    const key = stageId ? `id:${stageId}` : `key:${canonical}`;
    const time = new Date(m.startTimeIso).getTime() || Number.MAX_SAFE_INTEGER;

    let group = groups.get(key);
    if (!group) {
      const hint = stageId ? hintById.get(stageId) : undefined;
      group = {
        key,
        rawName: (hint?.name || rawName || '').trim(),
        stageId,
        matches: [],
        firstTime: time,
        order:
          stageId && hintOrderById.has(stageId)
            ? hintOrderById.get(stageId)!
            : Number.MAX_SAFE_INTEGER,
      };
      groups.set(key, group);
    } else if (!group.rawName && rawName) {
      group.rawName = rawName;
    }

    group.matches.push(m);
    if (time < group.firstTime) group.firstTime = time;
  }

  const stageGroups = Array.from(groups.values()).sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.firstTime !== b.firstTime) return a.firstTime - b.firstTime;
    return a.rawName.localeCompare(b.rawName, 'es');
  });

  // Salvaguarda: cuando no hay ids de fase y cada partido ha quedado como una
  // "fase" distinta (porque el nombre del partido no es una fase real), se
  // agrupa todo en una única fase para no fragmentar el torneo.
  const hasStageIds = matches.some(
    (m) => m.details?.stageId !== undefined && m.details?.stageId !== null
  );
  if (!hasStageIds && stageGroups.length > 3 && stageGroups.length > matches.length / 2) {
    const sampleName = matches[0]?.details?.stageName || '';
    return [buildStage('all', sampleName, matches)];
  }

  return stageGroups.map((group) => buildStage(group.key, group.rawName || 'Fase', group.matches));
}

/**
 * Deduce el formato global del torneo a partir de sus fases y datos reales,
 * para que la ficha técnica y las pestañas describan lo que se juega de verdad.
 */
export function inferTournamentFormat(detail: TournamentFullDetail): TournamentFormat {
  const stages = detail.stages || [];
  if (stages.some((s) => s.format === 'SWISS')) return 'SWISS';

  const hasBracket = Boolean(
    detail.bracket && (detail.bracket.upperRounds?.length || detail.bracket.grandFinal)
  );
  const hasTable = Boolean(detail.standings && detail.standings.length > 0);

  if (hasBracket && hasTable) return 'HYBRID_GROUPS_PLAYOFFS';
  if (hasBracket) return 'PLAYOFFS';
  if (hasTable) return 'LEAGUE';
  return detail.format;
}

/**
 * ¿Las fases construidas aportan información real como para usarlas en la vista?
 * Si todo ha caído en una única fase genérica de liga (feed de partidos sin
 * nombres de fase), es mejor conservar la vista heredada de tabla + cuadro.
 */
export function stagesAreInformative(stages: TournamentStage[]): boolean {
  if (stages.length > 1) return true;
  if (stages.length === 0) return false;
  const only = stages[0];
  return only.format !== 'LEAGUE';
}

