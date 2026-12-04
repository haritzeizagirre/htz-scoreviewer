import React from 'react';
import { Modal, View, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Match, PlayerInfo, TeamCatalogItem } from '../services/types';
import { TeamDetailView } from './TeamDetailView';
import { htzTokens } from './htz/tokens';

interface TeamDetailModalProps {
  team: TeamCatalogItem | null;
  visible: boolean;
  onClose: () => void;
  isFavorite: boolean;
  onToggleFavorite: (team: TeamCatalogItem) => void;
  /** Partidos ya cargados por la vista padre (feed principal) usados como semilla. */
  matches?: Match[];
  pandaToken?: string;
  footballToken?: string;
  initialPlayers?: PlayerInfo[];
  onSelectMatch?: (match: Match) => void;
}

/**
 * Modal de ficha de equipo del catálogo: delega todo el contenido (favorito,
 * siguiente partido, últimos resultados, plantilla y carga asíncrona) en `TeamDetailView`.
 */
export const TeamDetailModal: React.FC<TeamDetailModalProps> = ({
  team,
  visible,
  onClose,
  isFavorite,
  onToggleFavorite,
  matches = [],
  pandaToken,
  footballToken,
  initialPlayers = [],
  onSelectMatch,
}) => {
  if (!team) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {/* El modal vive en su propia ventana nativa: se necesita un SafeAreaProvider
          propio para que los insets sean los de esa ventana y la cabecera no quede
          bajo la barra de estado en Android. */}
      <SafeAreaProvider>
        <SafeAreaView style={styles.safeArea}>
          <View style={styles.container}>
            <TeamDetailView
              team={team}
              onBack={onClose}
              backLabel="Volver"
              isFavorite={isFavorite}
              onToggleFavorite={onToggleFavorite}
              pandaToken={pandaToken}
              footballToken={footballToken}
              seedMatches={matches}
              initialPlayers={initialPlayers}
              onSelectMatch={onSelectMatch}
            />
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: htzTokens.colors.background,
  },
  container: {
    flex: 1,
    backgroundColor: htzTokens.colors.background,
  },
});
