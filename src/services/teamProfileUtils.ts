import type {
  FootballMatchDetail,
  Match,
  PlayerInfo,
} from './types';

function normalizePlayerKey(player: PlayerInfo): string {
  return (player.nickname || player.name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Fusiona listas de jugadores priorizando el orden recibido y evitando duplicados.
 */
export function mergePlayers(...sources: Array<PlayerInfo[] | undefined>): PlayerInfo[] {
  const firstNonEmpty = sources.find((list) => Array.isArray(list) && list.length > 0);
  if (!firstNonEmpty) return [];

  const seen = new Set<string>();
  const result: PlayerInfo[] = [];
  for (const player of firstNonEmpty) {
    if (!player || !(player.name || player.nickname)) continue;
    const key = normalizePlayerKey(player);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(player);
  }
  return result;
}

/**
 * Traduce posiciones estándar de Football-Data.org al español para la ficha de equipo.
 */
export function translateFootballPosition(pos?: string | null): string | undefined {
  if (!pos) return undefined;
  const p = pos.toLowerCase().trim();
  if (!p) return undefined;
  if (p.includes('goalkeeper') || p === 'gk') return 'Portero';
  if (p.includes('centre-back') || p.includes('center-back') || p === 'cb') return 'Defensa Central';
  if (p.includes('left-back') || p === 'lb') return 'Lateral Izquierdo';
  if (p.includes('right-back') || p === 'rb') return 'Lateral Derecho';
  if (p.includes('defence') || p.includes('defender') || p.includes('back')) return 'Defensa';
  if (p.includes('defensive midfield') || p === 'cdm' || p === 'dm') return 'Pivote';
  if (p.includes('attacking midfield') || p === 'cam' || p === 'am') return 'Mediapunta';
  if (p.includes('midfield')) return 'Centrocampista';
  if (p.includes('left winger') || p === 'lw') return 'Extremo Izquierdo';
  if (p.includes('right winger') || p === 'rw') return 'Extremo Derecho';
  if (p.includes('winger')) return 'Extremo';
  if (p.includes('centre-forward') || p.includes('center-forward') || p === 'cf' || p === 'st') return 'Delantero Centro';
  if (p.includes('offence') || p.includes('forward') || p.includes('striker') || p.includes('attacker')) {
    return 'Delantero';
  }
  return pos;
}

/**
 * Extrae la lista inicial de jugadores ya disponible dentro del detalle del partido
 * (alineación de fútbol si ya se cargó, o jugadores/roster adjuntos en esports).
 */
export function extractMatchPlayers(
  match: Match,
  side: 'A' | 'B',
  footballDetail?: FootballMatchDetail | null
): PlayerInfo[] {
  const mt = side === 'A' ? match.teamA : match.teamB;
  const detailRoster = side === 'A' ? match.details?.rosterA?.players : match.details?.rosterB?.players;

  if (match.game === 'FÚTBOL' && footballDetail) {
    const lineup = side === 'A' ? footballDetail.lineupA : footballDetail.lineupB;
    const starters = lineup?.starters || [];
    const bench = lineup?.bench || [];
    if (starters.length > 0 || bench.length > 0) {
      const combined = [...starters, ...bench].map((p, idx) => ({
        id: p.id != null ? String(p.id) : `lineup-${side}-${idx}-${p.name}`,
        name: p.name,
        role: translateFootballPosition(p.position) || p.position || undefined,
        number: p.shirtNumber ?? undefined,
      }));
      const mergedLineup = mergePlayers(combined);
      if (mergedLineup.length > 0) return mergedLineup;
    }
  }

  return mergePlayers(mt.players, detailRoster);
}
