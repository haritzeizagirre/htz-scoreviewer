import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import Star from 'lucide-react-native/icons/star';
import Shield from 'lucide-react-native/icons/shield';
import MapPin from 'lucide-react-native/icons/map-pin';
import Users from 'lucide-react-native/icons/users';
import AlertCircle from 'lucide-react-native/icons/circle-alert';
import Calendar from 'lucide-react-native/icons/calendar';
import Clock from 'lucide-react-native/icons/clock';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import {
  Match,
  PlayerInfo,
  TeamCatalogItem,
  TeamProfileData,
} from '../services/types';
import {
  ScoreService,
  TeamMatchResultCode,
  dedupeTeamMatches,
  doesMatchIncludeTeam,
  getKnownTeamRoster,
  partitionTeamMatches,
} from '../services/scoreService';
import { formatMatchSchedule } from '../services/dateUtils';
import { mergePlayers } from '../services/teamProfileUtils';
import { HtzBadge, HtzCard } from './htz';
import { htzTokens } from './htz/tokens';
import { GameLogo } from './GameLogo';

export interface TeamDetailViewProps {
  team: TeamCatalogItem;
  onBack: () => void;
  backLabel?: string;
  topInset?: number;
  isFavorite: boolean;
  onToggleFavorite: (team: TeamCatalogItem) => void;
  pandaToken?: string;
  footballToken?: string;
  seedMatches?: Match[];
  initialPlayers?: PlayerInfo[];
  onSelectMatch?: (match: Match) => void;
}

function formLetter(code: TeamMatchResultCode): string {
  if (code === 'W') return 'V';
  if (code === 'D') return 'E';
  return 'D';
}

function formText(code: TeamMatchResultCode): string {
  if (code === 'W') return 'Victoria';
  if (code === 'D') return 'Empate';
  return 'Derrota';
}

function getOpponentSide(match: Match, team: TeamCatalogItem): Match['teamA'] {
  const side = doesMatchIncludeTeam(match, team);
  return side === 'B' ? match.teamA : match.teamB;
}

function getOwnScore(match: Match, team: TeamCatalogItem): number | string {
  const side = doesMatchIncludeTeam(match, team);
  return side === 'B' ? match.teamB.score : match.teamA.score;
}

function getOppScore(match: Match, team: TeamCatalogItem): number | string {
  const side = doesMatchIncludeTeam(match, team);
  return side === 'B' ? match.teamA.score : match.teamB.score;
}

function playerInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Página completa de equipo: seguimiento como favorito, racha reciente,
 * partido en directo, siguiente partido, últimos resultados y plantilla.
 */
export const TeamDetailView: React.FC<TeamDetailViewProps> = ({
  team,
  onBack,
  backLabel = 'Volver',
  topInset = 0,
  isFavorite,
  onToggleFavorite,
  pandaToken,
  footballToken,
  seedMatches = [],
  initialPlayers = [],
  onSelectMatch,
}) => {
  const teamKey = `${team.game}::${team.id}::${team.name}`;
  const [asyncState, setAsyncState] = useState<{
    key: string;
    data: TeamProfileData | null;
    loading: boolean;
  }>({ key: teamKey, data: null, loading: true });

  const requestSeqRef = useRef(0);
  const seedMatchesRef = useRef(seedMatches);
  seedMatchesRef.current = seedMatches;
  const initialPlayersRef = useRef(initialPlayers);
  initialPlayersRef.current = initialPlayers;

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;

    ScoreService.fetchTeamProfile(team, {
      pandaToken,
      footballToken,
      seedMatches: seedMatchesRef.current,
      initialPlayers: initialPlayersRef.current,
    })
      .then((data) => {
        if (!cancelled && seq === requestSeqRef.current) {
          setAsyncState({ key: teamKey, data, loading: false });
        }
      })
      .catch((err) => {
        console.warn('Error cargando ficha de equipo:', err);
        if (!cancelled && seq === requestSeqRef.current) {
          setAsyncState({ key: teamKey, data: null, loading: false });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [teamKey, team, pandaToken, footballToken]);

  const fetched = asyncState.key === teamKey ? asyncState.data : null;
  const loading = asyncState.key === teamKey ? asyncState.loading : true;

  const effectiveMatches = useMemo(() => {
    const seedFiltered = (seedMatches || []).filter(
      (m) => doesMatchIncludeTeam(m, team) !== null
    );
    return dedupeTeamMatches([...(fetched?.matches || []), ...seedFiltered]);
  }, [fetched?.matches, seedMatches, team]);

  const effectivePlayers = useMemo(() => {
    if (fetched?.rosterSource === 'api' && fetched.players.length > 0) {
      return fetched.players;
    }
    const catalog = getKnownTeamRoster(team.name, team.game);
    return mergePlayers(fetched?.players, initialPlayers, catalog);
  }, [fetched, initialPlayers, team.name, team.game]);

  const { liveMatch, nextMatch, moreUpcoming, recentMatches, recentForm } = useMemo(
    () => partitionTeamMatches(effectiveMatches, team),
    [effectiveMatches, team]
  );

  const hasFootball = Boolean((footballToken || '').trim());
  const hasPanda = Boolean((pandaToken || '').trim());
  const needsFootball = team.game === 'FÚTBOL' && !hasFootball;
  const needsPanda = team.game !== 'FÚTBOL' && !hasPanda;
  const missingTokenHint = needsFootball
    ? 'Configura tu token de Football-Data (pestaña APIs) para ampliar el calendario y la plantilla.'
    : needsPanda
    ? 'Configura tu token de PandaScore (pestaña APIs) para ampliar el calendario y la plantilla.'
    : null;

  const clubMetaItems = [
    fetched?.venue ? `Estadio: ${fetched.venue}` : null,
    fetched?.coach ? `Entrenador: ${fetched.coach}` : null,
    fetched?.founded ? `Fundación: ${fetched.founded}` : null,
  ].filter((v): v is string => Boolean(v));

  const locationDisplay = team.location || fetched?.country;

  const renderFormPill = (code: TeamMatchResultCode, key: string) => {
    const pillStyle =
      code === 'W'
        ? styles.formPillWin
        : code === 'D'
        ? styles.formPillDraw
        : styles.formPillLoss;
    const textStyle =
      code === 'W'
        ? styles.formTextWin
        : code === 'D'
        ? styles.formTextDraw
        : styles.formTextLoss;
    return (
      <View
        key={key}
        style={[styles.formPill, pillStyle]}
        accessibilityLabel={formText(code)}
      >
        <Text style={[styles.formPillText, textStyle]}>{formLetter(code)}</Text>
      </View>
    );
  };

  const nextSchedule = nextMatch
    ? formatMatchSchedule(nextMatch.startTimeIso, 'UPCOMING', nextMatch.timeInfo)
    : null;
  const nextOpp = nextMatch ? getOpponentSide(nextMatch, team) : null;

  const liveOpp = liveMatch ? getOpponentSide(liveMatch, team) : null;

  return (
    <View style={styles.container}>
      {/* Cabecera superior */}
      <View style={[styles.topHeader, topInset > 0 && { paddingTop: topInset + 8 }]}>
        <Pressable
          android_ripple={{ color: htzTokens.colors.ripple }}
          style={({ pressed }) => [
            styles.backBtn,
            Platform.OS !== 'android' && pressed && styles.pressedSoft,
          ]}
          onPress={onBack}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <ArrowLeft size={18} color={htzTokens.colors.onSurface} />
          <Text style={styles.backBtnText}>{backLabel}</Text>
        </Pressable>

        <Pressable
          android_ripple={{ color: htzTokens.colors.ripple }}
          style={({ pressed }) => [
            styles.favPill,
            isFavorite && styles.favPillActive,
            Platform.OS !== 'android' && pressed && styles.pressedSoft,
          ]}
          onPress={() => onToggleFavorite(team)}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityState={{ selected: isFavorite }}
          accessibilityLabel={
            isFavorite
              ? `Quitar ${team.name} de favoritos`
              : `Añadir ${team.name} a favoritos`
          }
        >
          <Star
            size={16}
            color={isFavorite ? htzTokens.colors.favorite : htzTokens.colors.outline}
            fill={isFavorite ? htzTokens.colors.favorite : 'transparent'}
          />
          <Text style={[styles.favPillText, isFavorite && styles.favPillTextActive]}>
            {isFavorite ? 'Favorito' : 'Seguir'}
          </Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.scrollBody}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Identidad del equipo + Racha reciente */}
        <HtzCard style={styles.heroCard}>
          <View style={styles.heroRow}>
            <View style={styles.heroLogoBox}>
              {team.logo ? (
                <Image source={{ uri: team.logo }} style={styles.heroLogo} />
              ) : (
                <Shield size={30} color={htzTokens.colors.primary} />
              )}
            </View>

            <View style={styles.heroInfo}>
              <Text style={styles.teamName}>{team.name}</Text>
              <View style={styles.badgesRow}>
                <View style={styles.gameBadge}>
                  <GameLogo game={team.game} size={12} />
                  <Text style={styles.gameBadgeText}>{team.game}</Text>
                </View>
                {team.shortName ? (
                  <HtzBadge variant="secondary" label={team.shortName} />
                ) : null}
                {team.region ? (
                  <View style={styles.regionBadge}>
                    <Text style={styles.regionBadgeText}>{team.region}</Text>
                  </View>
                ) : null}
              </View>
              {locationDisplay ? (
                <View style={styles.locationRow}>
                  <MapPin size={12} color={htzTokens.colors.outline} />
                  <Text style={styles.locationText}>{locationDisplay}</Text>
                </View>
              ) : null}
            </View>
          </View>

          {clubMetaItems.length > 0 && (
            <View style={styles.clubMetaRow}>
              {clubMetaItems.map((meta) => (
                <Text key={meta} style={styles.clubMetaText}>
                  {meta}
                </Text>
              ))}
            </View>
          )}

          {recentForm.length > 0 && (
            <View style={styles.formStripRow}>
              <Text style={styles.formStripLabel}>Racha reciente</Text>
              <View style={styles.formPillsWrap}>
                {recentForm.map((code, idx) => renderFormPill(code, `form-${idx}`))}
              </View>
            </View>
          )}
        </HtzCard>

        {/* Partido EN DIRECTO */}
        {liveMatch && liveOpp && (
          <HtzCard style={styles.liveCard}>
            <Pressable
              android_ripple={{ color: htzTokens.colors.ripple }}
              disabled={!onSelectMatch}
              onPress={() => onSelectMatch?.(liveMatch)}
              accessibilityRole={onSelectMatch ? 'button' : undefined}
              accessibilityLabel={`Partido en directo contra ${liveOpp.name}`}
              style={({ pressed }) => [
                styles.livePressInner,
                Platform.OS !== 'android' && onSelectMatch && pressed && styles.pressedSoft,
              ]}
            >
              <View style={styles.liveHeaderRow}>
                <View style={styles.liveDot} />
                <Text style={styles.liveTitle}>EN DIRECTO</Text>
                <Text style={styles.liveLeague} numberOfLines={1}>
                  • {liveMatch.league}
                </Text>
                {onSelectMatch && (
                  <ChevronRight size={15} color={htzTokens.colors.outline} />
                )}
              </View>

              <View style={styles.featuredMatchRow}>
                <View style={styles.featuredOppWrap}>
                  <View style={styles.oppLogoSmall}>
                    {liveOpp.logo ? (
                      <Image source={{ uri: liveOpp.logo }} style={styles.oppLogoImg} />
                    ) : (
                      <Shield size={16} color={htzTokens.colors.outline} />
                    )}
                  </View>
                  <View style={styles.featuredOppTextCol}>
                    <Text style={styles.featuredVsLabel}>vs {liveOpp.name}</Text>
                    <Text style={styles.featuredSubText}>
                      {liveMatch.liveRoundScore?.roundOrTime || liveMatch.timeInfo}
                    </Text>
                  </View>
                </View>
                <Text style={styles.liveScoreText}>
                  {getOwnScore(liveMatch, team)} - {getOppScore(liveMatch, team)}
                </Text>
              </View>
            </Pressable>
          </HtzCard>
        )}

        {/* Siguiente partido */}
        <HtzCard style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Calendar size={15} color={htzTokens.colors.primary} />
            <Text style={styles.sectionTitle}>Siguiente partido</Text>
            {loading && !nextMatch && (
              <ActivityIndicator size="small" color={htzTokens.colors.primary} />
            )}
          </View>

          {nextMatch && nextOpp ? (
            <View style={styles.upcomingContainer}>
              <Pressable
                android_ripple={{ color: htzTokens.colors.ripple }}
                disabled={!onSelectMatch}
                onPress={() => onSelectMatch?.(nextMatch)}
                accessibilityRole={onSelectMatch ? 'button' : undefined}
                accessibilityLabel={`Siguiente partido contra ${nextOpp.name}`}
                style={({ pressed }) => [
                  styles.nextMatchHighlight,
                  Platform.OS !== 'android' && onSelectMatch && pressed && styles.pressedSoft,
                ]}
              >
                <View style={styles.nextMatchMetaRow}>
                  <Text style={styles.nextMatchLeague} numberOfLines={1}>
                    {nextMatch.league}
                  </Text>
                  {onSelectMatch && (
                    <ChevronRight size={15} color={htzTokens.colors.outline} />
                  )}
                </View>

                <View style={styles.featuredMatchRow}>
                  <View style={styles.featuredOppWrap}>
                    <View style={styles.oppLogoBox}>
                      {nextOpp.logo ? (
                        <Image source={{ uri: nextOpp.logo }} style={styles.oppLogoImgLg} />
                      ) : (
                        <Shield size={20} color={htzTokens.colors.outline} />
                      )}
                    </View>
                    <View style={styles.featuredOppTextCol}>
                      <Text style={styles.featuredVsLabel} numberOfLines={1}>
                        vs {nextOpp.name}
                      </Text>
                      <View style={styles.nextTimeRow}>
                        <Clock size={12} color={htzTokens.colors.inversePrimary} />
                        <Text style={styles.nextTimeText}>
                          {nextSchedule?.fullText || nextMatch.timeInfo}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              </Pressable>

              {moreUpcoming.length > 0 && (
                <View style={styles.moreUpcomingWrap}>
                  <Text style={styles.subGroupLabel}>Próximos compromisos</Text>
                  {moreUpcoming.map((m) => {
                    const opp = getOpponentSide(m, team);
                    const sched = formatMatchSchedule(m.startTimeIso, 'UPCOMING', m.timeInfo);
                    return (
                      <Pressable
                        key={m.id}
                        android_ripple={{ color: htzTokens.colors.ripple }}
                        disabled={!onSelectMatch}
                        onPress={() => onSelectMatch?.(m)}
                        accessibilityRole={onSelectMatch ? 'button' : undefined}
                        accessibilityLabel={`Partido próximo contra ${opp.name}`}
                        style={({ pressed }) => [
                          styles.compactMatchRow,
                          Platform.OS !== 'android' && onSelectMatch && pressed && styles.pressedSoft,
                        ]}
                      >
                        <View style={styles.oppLogoSmall}>
                          {opp.logo ? (
                            <Image source={{ uri: opp.logo }} style={styles.oppLogoImg} />
                          ) : (
                            <Shield size={14} color={htzTokens.colors.outline} />
                          )}
                        </View>
                        <View style={styles.matchInfo}>
                          <Text style={styles.matchTeams} numberOfLines={1}>
                            vs {opp.name}
                          </Text>
                          <Text style={styles.matchLeague} numberOfLines={1}>
                            {m.league}
                          </Text>
                        </View>
                        <Text style={styles.upcomingWhen}>{sched.badgeText}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          ) : loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={htzTokens.colors.primary} />
              <Text style={styles.loadingText}>Buscando próximo partido…</Text>
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <AlertCircle size={17} color={htzTokens.colors.outline} />
              <Text style={styles.emptyText}>
                {missingTokenHint || 'No hay próximo partido programado en las próximas semanas.'}
              </Text>
            </View>
          )}
        </HtzCard>

        {/* Últimos partidos */}
        <HtzCard style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Últimos partidos</Text>
            <Text style={styles.sectionCount}>
              {loading && recentMatches.length === 0 ? '' : `(${recentMatches.length})`}
            </Text>
          </View>

          {loading && recentMatches.length === 0 ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={htzTokens.colors.primary} />
              <Text style={styles.loadingText}>Cargando resultados recientes…</Text>
            </View>
          ) : recentMatches.length === 0 ? (
            <View style={styles.emptyBox}>
              <AlertCircle size={17} color={htzTokens.colors.outline} />
              <Text style={styles.emptyText}>
                {missingTokenHint || 'No hay resultados recientes disponibles para este equipo.'}
              </Text>
            </View>
          ) : (
            recentMatches.map((entry) => {
              const sched = formatMatchSchedule(
                entry.match.startTimeIso,
                'FINISHED',
                entry.match.timeInfo
              );
              return (
                <Pressable
                  key={entry.match.id}
                  android_ripple={{ color: htzTokens.colors.ripple }}
                  disabled={!onSelectMatch}
                  onPress={() => onSelectMatch?.(entry.match)}
                  accessibilityRole={onSelectMatch ? 'button' : undefined}
                  accessibilityLabel={`Resultado contra ${entry.opponentName}: ${entry.scoreFor} a ${entry.scoreAgainst}`}
                  style={({ pressed }) => [
                    styles.compactMatchRow,
                    Platform.OS !== 'android' && onSelectMatch && pressed && styles.pressedSoft,
                  ]}
                >
                  {entry.result ? (
                    renderFormPill(entry.result, `res-${entry.match.id}`)
                  ) : (
                    <View style={styles.neutralDot} />
                  )}

                  <View style={styles.oppLogoSmall}>
                    {entry.opponentLogo ? (
                      <Image
                        source={{ uri: entry.opponentLogo }}
                        style={styles.oppLogoImg}
                      />
                    ) : (
                      <Shield size={14} color={htzTokens.colors.outline} />
                    )}
                  </View>

                  <View style={styles.matchInfo}>
                    <Text style={styles.matchTeams} numberOfLines={1}>
                      vs {entry.opponentName}
                    </Text>
                    <Text style={styles.matchLeague} numberOfLines={1}>
                      {sched.dateText} • {entry.match.league}
                    </Text>
                  </View>

                  <Text style={styles.recentScoreText}>
                    {entry.scoreFor} - {entry.scoreAgainst}
                  </Text>
                </Pressable>
              );
            })
          )}
        </HtzCard>

        {/* Jugadores / Plantilla */}
        <HtzCard style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Users size={15} color={htzTokens.colors.primary} />
            <Text style={styles.sectionTitle}>Jugadores</Text>
            {effectivePlayers.length > 0 && (
              <Text style={styles.sectionCount}>({effectivePlayers.length})</Text>
            )}
          </View>

          {loading && effectivePlayers.length === 0 ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={htzTokens.colors.primary} />
              <Text style={styles.loadingText}>Cargando plantilla…</Text>
            </View>
          ) : effectivePlayers.length === 0 ? (
            <View style={styles.emptyBox}>
              <AlertCircle size={17} color={htzTokens.colors.outline} />
              <Text style={styles.emptyText}>
                {missingTokenHint || 'No hay plantilla disponible para este equipo en este momento.'}
              </Text>
            </View>
          ) : (
            effectivePlayers.map((player, idx) => {
              const primaryLabel =
                team.game === 'FÚTBOL'
                  ? player.name
                  : player.nickname || player.name;
              const secondaryName =
                player.nickname && player.name && player.nickname !== player.name
                  ? player.name
                  : null;

              return (
                <View
                  key={`${player.id ?? primaryLabel}-${idx}`}
                  style={styles.playerRow}
                >
                  <View style={styles.playerAvatar}>
                    {player.photoUrl ? (
                      <Image
                        source={{ uri: player.photoUrl }}
                        style={styles.playerPhoto}
                      />
                    ) : (
                      <Text style={styles.playerAvatarText}>
                        {typeof player.number === 'number'
                          ? `#${player.number}`
                          : playerInitials(primaryLabel)}
                      </Text>
                    )}
                  </View>

                  <View style={styles.playerMainCol}>
                    <Text style={styles.playerName} numberOfLines={1}>
                      {primaryLabel}
                    </Text>
                    {secondaryName ? (
                      <Text style={styles.playerRealName} numberOfLines={1}>
                        {secondaryName}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.playerRightCol}>
                    {player.role ? (
                      <Text style={styles.playerRole} numberOfLines={1}>
                        {player.role}
                      </Text>
                    ) : null}
                    {player.nationality ? (
                      <View style={styles.natBadge}>
                        <Text style={styles.natBadgeText}>{player.nationality}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </HtzCard>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: htzTokens.colors.background,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: htzTokens.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: htzTokens.colors.outlineVariant,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 8,
  },
  backBtnText: {
    color: htzTokens.colors.onSurface,
    fontSize: 14,
    fontWeight: '700',
  },
  favPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: htzTokens.colors.outlineVariant,
    backgroundColor: htzTokens.colors.surfaceContainer,
  },
  favPillActive: {
    borderColor: htzTokens.colors.favoriteBorder,
    backgroundColor: htzTokens.colors.favoriteContainer,
  },
  favPillText: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '700',
  },
  favPillTextActive: {
    color: htzTokens.colors.favorite,
  },
  pressedSoft: {
    opacity: 0.72,
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 12,
    paddingBottom: 40,
  },
  heroCard: {
    padding: 14,
    gap: 10,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroLogoBox: {
    width: 58,
    height: 58,
    borderRadius: 14,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroLogo: {
    width: 46,
    height: 46,
    resizeMode: 'contain',
  },
  heroInfo: {
    flex: 1,
    gap: 6,
  },
  teamName: {
    color: htzTokens.colors.onSurface,
    fontSize: 18,
    fontWeight: '800',
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  gameBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: htzTokens.colors.surfaceContainer,
  },
  gameBadgeText: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 10,
    fontWeight: '700',
  },
  regionBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: htzTokens.colors.outlineVariant,
  },
  regionBadgeText: {
    color: htzTokens.colors.outline,
    fontSize: 10,
    fontWeight: '600',
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  locationText: {
    color: htzTokens.colors.outline,
    fontSize: 11,
  },
  clubMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: htzTokens.colors.outlineVariant,
  },
  clubMetaText: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  formStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: htzTokens.colors.outlineVariant,
  },
  formStripLabel: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '700',
  },
  formPillsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  formPill: {
    minWidth: 22,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  formPillWin: {
    backgroundColor: htzTokens.colors.primaryContainer,
    borderColor: htzTokens.colors.primary,
  },
  formPillDraw: {
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    borderColor: htzTokens.colors.draw,
  },
  formPillLoss: {
    backgroundColor: htzTokens.colors.liveContainer,
    borderColor: htzTokens.colors.liveBorder,
  },
  formPillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  formTextWin: {
    color: htzTokens.colors.positive,
  },
  formTextDraw: {
    color: htzTokens.colors.onSurfaceVariant,
  },
  formTextLoss: {
    color: htzTokens.colors.live,
  },
  liveCard: {
    padding: 0,
    backgroundColor: htzTokens.colors.liveContainer,
    borderColor: htzTokens.colors.liveBorder,
    overflow: 'hidden',
  },
  livePressInner: {
    padding: 14,
    gap: 10,
  },
  liveHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: htzTokens.colors.live,
  },
  liveTitle: {
    color: htzTokens.colors.live,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  liveLeague: {
    flex: 1,
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  liveScoreText: {
    color: htzTokens.colors.onSurface,
    fontSize: 18,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  sectionCard: {
    padding: 14,
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  sectionTitle: {
    color: htzTokens.colors.onSurface,
    fontSize: 13,
    fontWeight: '800',
  },
  sectionCount: {
    color: htzTokens.colors.outline,
    fontSize: 11,
    fontWeight: '600',
  },
  upcomingContainer: {
    gap: 10,
  },
  nextMatchHighlight: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: htzTokens.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: htzTokens.colors.outlineVariant,
    gap: 8,
  },
  nextMatchMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  nextMatchLeague: {
    flex: 1,
    color: htzTokens.colors.inversePrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  featuredMatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  featuredOppWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  oppLogoBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  oppLogoSmall: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  oppLogoImgLg: {
    width: 28,
    height: 28,
    resizeMode: 'contain',
  },
  oppLogoImg: {
    width: 20,
    height: 20,
    resizeMode: 'contain',
  },
  featuredOppTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  featuredVsLabel: {
    color: htzTokens.colors.onSurface,
    fontSize: 14,
    fontWeight: '800',
  },
  featuredSubText: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  nextTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  nextTimeText: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  moreUpcomingWrap: {
    gap: 4,
  },
  subGroupLabel: {
    color: htzTokens.colors.outline,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  compactMatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderBottomWidth: 1,
    borderBottomColor: htzTokens.colors.outlineVariant,
  },
  neutralDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: htzTokens.colors.outline,
  },
  matchInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  matchTeams: {
    color: htzTokens.colors.onSurface,
    fontSize: 12,
    fontWeight: '700',
  },
  matchLeague: {
    color: htzTokens.colors.outline,
    fontSize: 10,
    fontWeight: '600',
  },
  upcomingWhen: {
    color: htzTokens.colors.inversePrimary,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  recentScoreText: {
    color: htzTokens.colors.onSurface,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: htzTokens.colors.outlineVariant,
  },
  playerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  playerPhoto: {
    width: 34,
    height: 34,
    resizeMode: 'cover',
  },
  playerAvatarText: {
    color: htzTokens.colors.inversePrimary,
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  playerMainCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  playerName: {
    color: htzTokens.colors.onSurface,
    fontSize: 13,
    fontWeight: '700',
  },
  playerRealName: {
    color: htzTokens.colors.outline,
    fontSize: 11,
  },
  playerRightCol: {
    alignItems: 'flex-end',
    gap: 3,
    maxWidth: '42%',
  },
  playerRole: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  natBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: htzTokens.colors.surfaceContainer,
  },
  natBadgeText: {
    color: htzTokens.colors.outline,
    fontSize: 9,
    fontWeight: '700',
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  loadingText: {
    color: htzTokens.colors.outline,
    fontSize: 12,
  },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  emptyText: {
    flex: 1,
    color: htzTokens.colors.outline,
    fontSize: 12,
    lineHeight: 17,
  },
});
