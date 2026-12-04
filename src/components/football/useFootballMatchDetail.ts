import { useEffect, useState } from 'react';
import { FootballMatchDetail, Match } from '../../services/types';
import { EspnFootballService } from '../../services/espnFootballService';
import { ScoreService } from '../../services/scoreService';

export interface FootballMatchDetailState {
  /** Detalle real (ESPN o Football-Data); null si no está disponible. */
  detail: FootballMatchDetail | null;
  /** Primera consulta del partido en curso (aún no hay nada que pintar). */
  loading: boolean;
  /** La última consulta falló y no hay detalle previo. */
  error: boolean;
  /** El partido admite consulta a ESPN o Football-Data. */
  canFetch: boolean;
  /** Fuerza una recarga saltándose la caché. */
  onReload: () => void;
}

/**
 * Detalle ampliado de un partido de fútbol compartido por todas las páginas del
 * modal (Resumen, Alineaciones y Estadísticas): una sola consulta por partido.
 * Fuente principal ESPN (minuto, eventos, alineaciones, stats); respaldo el
 * detalle de Football-Data si hay token y el ID es numérico.
 */
export function useFootballMatchDetail(
  match: Match | null,
  footballToken?: string
): FootballMatchDetailState {
  const isFootball = match?.game === 'FÚTBOL';
  const matchId = match?.id || '';
  const isEspnId = /^espn-\d+$/.test(matchId);
  const rawId = matchId.replace(/^foot-/, '');
  const isFootballDataId = /^\d+$/.test(rawId);
  const canFetch = isFootball && (isFootballDataId || isEspnId);

  const [loaded, setLoaded] = useState<{
    matchId?: string;
    nonce: number;
    detail: FootballMatchDetail | null;
    error: boolean;
  } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadedForMatch = loaded && loaded.matchId === matchId ? loaded : null;

  useEffect(() => {
    if (!canFetch || !match) return;
    let cancelled = false;
    (async () => {
      const force = reloadNonce > 0;
      // 1) ESPN: minuto, goles, tarjetas, cambios, alineaciones y stats sin token.
      let detail = await EspnFootballService.getMatchDetail(match, force);
      // 2) Respaldo: detalle de Football-Data (planes de pago traen eventos).
      if (!detail && isFootballDataId && footballToken && footballToken.trim().length > 5) {
        detail = await ScoreService.fetchFootballMatchDetail(rawId, footballToken, force);
      }
      if (cancelled) return;
      setLoaded({
        matchId: match.id,
        nonce: reloadNonce,
        detail,
        error: detail === null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [canFetch, isFootballDataId, rawId, match, footballToken, reloadNonce]);

  const loading = canFetch && !loadedForMatch;
  const error =
    canFetch && loadedForMatch?.error === true && loadedForMatch?.nonce === reloadNonce;

  return {
    detail: loadedForMatch?.detail ?? null,
    loading,
    error,
    canFetch,
    onReload: () => setReloadNonce((n) => n + 1),
  };
}
