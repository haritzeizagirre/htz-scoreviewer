import React from 'react';
import { View, Text, StyleSheet, Pressable, Platform } from 'react-native';
import Star from 'lucide-react-native/icons/star';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { Match, MatchRegion, SportCategory } from '../services/types';
import { MatchRow } from './MatchRow';
import { GameLogo } from './GameLogo';
import { MarqueeText } from './MarqueeText';
import { HtzCard, htzTokens } from './htz';

function getRegionLabel(region?: MatchRegion): string | null {
  switch (region) {
    case 'GLOBAL':
      return 'Global';
    case 'EMEA':
      return 'EMEA';
    case 'ESPAÑA':
      return 'España';
    case 'AMERICAS':
      return 'Américas';
    case 'ASIA':
      return 'Asia';
    default:
      return null;
  }
}

interface MatchGroupProps {
  /** Partidos del mismo torneo (o de la sección de favoritos), en orden de visualización. */
  matches: Match[];
  onSelectMatch: (match: Match) => void;
  onSelectTournament?: (
    leagueName: string,
    game?: SportCategory,
    masterTournamentId?: string,
    seriesId?: number | string
  ) => void;
  /**
   * 'tournament' (por defecto): cabecera con los datos de la competición.
   * 'favorites': sección especial de partidos de equipos favoritos.
   */
  variant?: 'tournament' | 'favorites';
}

/**
 * Tarjeta única de un grupo: una cabecera limpia (sin saturación de badges con bordes)
 * y debajo sus partidos como filas compactas separadas por divisores sutiles.
 */
export const MatchGroup: React.FC<MatchGroupProps> = ({
  matches,
  onSelectMatch,
  onSelectTournament,
  variant = 'tournament',
}) => {
  const orderedMatches = React.useMemo(() => {
    const statusRank = (status: Match['status']): number =>
      status === 'LIVE' ? 0 : status === 'UPCOMING' ? 1 : 2;

    return matches.slice().sort((a, b) => {
      const rankDiff = statusRank(a.status) - statusRank(b.status);
      if (rankDiff !== 0) return rankDiff;

      const timeA = new Date(a.startTimeIso).getTime();
      const timeB = new Date(b.startTimeIso).getTime();
      const validA = !isNaN(timeA);
      const validB = !isNaN(timeB);

      if (!validA && !validB) return 0;
      if (!validA) return 1;
      if (!validB) return -1;

      return a.status === 'FINISHED' ? timeB - timeA : timeA - timeB;
    });
  }, [matches]);

  if (matches.length === 0) return null;

  const sample = matches[0];
  const isFavorites = variant === 'favorites';
  const regionLabel = getRegionLabel(sample.region);
  const canOpenTournament = Boolean(onSelectTournament) && !isFavorites;

  const handleSelectTournament = () => {
    if (!onSelectTournament) return;
    const fullLeagueStr = sample.details?.tournamentStage
      ? `${sample.league} • ${sample.details.tournamentStage}`
      : sample.league;
    onSelectTournament(fullLeagueStr, sample.game, sample.masterTournamentId, sample.seriesId);
  };

  return (
    <HtzCard elevated style={styles.group}>
      {isFavorites ? (
        <View style={[styles.header, styles.favHeader]}>
          <Star
            size={15}
            color={htzTokens.colors.favorite}
            fill={htzTokens.colors.favorite}
            style={styles.headerStar}
          />
          <Text style={styles.favTitle} numberOfLines={1}>
            Equipos favoritos
          </Text>
          <Text style={styles.favCountText}>{matches.length}</Text>
        </View>
      ) : (
        <Pressable
          android_ripple={
            canOpenTournament ? { color: htzTokens.colors.ripple } : undefined
          }
          style={({ pressed }) => [
            styles.header,
            Platform.OS !== 'android' && pressed && canOpenTournament && styles.headerPressed,
          ]}
          disabled={!canOpenTournament}
          onPress={handleSelectTournament}
          accessibilityRole={canOpenTournament ? 'button' : undefined}
          accessibilityLabel={`Abrir torneo ${sample.league}`}
        >
          <View style={styles.gameLogoWrap}>
            <GameLogo game={sample.game} size={17} />
          </View>

          <View style={styles.headerTextCol}>
            <MarqueeText
              text={sample.league}
              textStyle={styles.leagueName}
              containerStyle={styles.leagueNameWrapper}
            />
            {(sample.tier || regionLabel) && (
              <View style={styles.metaRow}>
                {sample.tier && (
                  <Text
                    style={[
                      styles.metaText,
                      sample.tier === 'S' && styles.metaTextTierS,
                      sample.tier === 'A' && styles.metaTextTierA,
                    ]}
                    numberOfLines={1}
                  >
                    Tier {sample.tier}
                  </Text>
                )}
                {sample.tier && regionLabel && <Text style={styles.metaDot}>·</Text>}
                {regionLabel && (
                  <Text style={styles.metaText} numberOfLines={1}>
                    {regionLabel}
                  </Text>
                )}
              </View>
            )}
          </View>

          {sample.isFavTournament && (
            <Star
              size={13}
              color={htzTokens.colors.favorite}
              fill={htzTokens.colors.favorite}
              style={styles.favStar}
            />
          )}

          {canOpenTournament && (
            <ChevronRight size={15} color={htzTokens.colors.outline} style={styles.chevron} />
          )}
        </Pressable>
      )}

      {/* Partidos del grupo como filas compactas */}
      <View>
        {orderedMatches.map((m, i) => (
          <MatchRow
            key={m.id}
            match={m}
            isLast={i === orderedMatches.length - 1}
            showGame={isFavorites}
            leagueLabel={isFavorites ? m.league : undefined}
            onPress={() => onSelectMatch(m)}
          />
        ))}
      </View>
    </HtzCard>
  );
};

const styles = StyleSheet.create({
  group: {
    marginBottom: 14,
    padding: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: htzTokens.colors.outlineVariant,
    gap: 10,
  },
  headerPressed: {
    opacity: 0.72,
  },
  favHeader: {
    minHeight: 44,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
  },
  headerStar: {
    flexShrink: 0,
  },
  favTitle: {
    flex: 1,
    minWidth: 0,
    color: htzTokens.colors.onSurface,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.1,
  },
  favCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: htzTokens.colors.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  gameLogoWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  leagueNameWrapper: {
    width: '100%',
  },
  leagueName: {
    color: htzTokens.colors.onSurface,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontSize: 11,
    fontWeight: '600',
    color: htzTokens.colors.outline,
  },
  metaTextTierS: {
    color: htzTokens.colors.favorite,
  },
  metaTextTierA: {
    color: htzTokens.colors.inversePrimary,
  },
  metaDot: {
    fontSize: 11,
    color: htzTokens.colors.outline,
  },
  favStar: {
    flexShrink: 0,
  },
  chevron: {
    flexShrink: 0,
  },
});
