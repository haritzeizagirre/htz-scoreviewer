import React from 'react';
import { Text, StyleSheet, TouchableOpacity } from 'react-native';
import Trophy from 'lucide-react-native/icons/trophy';
import { htzTokens } from './tokens';
import { GameLogo } from '../GameLogo';

export interface HtzSportChipProps {
  /** 'TODOS' o el nombre del deporte/juego (FÚTBOL, VALORANT, LOL, CS2, R6, DOTA2...). */
  id: string;
  label: string;
  selected: boolean;
  onPress: () => void;
}

/**
 * Chip de selección de deporte o juego con el estilo unificado de la app
 * (el mismo que en Torneos): fondo neutro con borde fino y, al seleccionar,
 * verde sage con texto blanco. Incluye el icono del deporte a la izquierda.
 */
export const HtzSportChip: React.FC<HtzSportChipProps> = ({
  id,
  label,
  selected,
  onPress,
}) => {
  return (
    <TouchableOpacity
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onPress}
      activeOpacity={0.7}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
    >
      {id === 'TODOS' ? (
        <Trophy
          size={13}
          color={selected ? htzTokens.colors.onPrimary : htzTokens.colors.onSurfaceVariant}
        />
      ) : (
        <GameLogo game={id} size={14} />
      )}
      <Text style={[styles.text, selected && styles.textSelected]}>{label}</Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingVertical: 5,
    backgroundColor: htzTokens.colors.surfaceContainerHigh,
    paddingHorizontal: 12,
    borderRadius: htzTokens.radius.full,
    borderWidth: 1,
    borderColor: htzTokens.colors.outlineVariant,
  },
  chipSelected: {
    backgroundColor: htzTokens.colors.primary,
    borderColor: htzTokens.colors.primary,
  },
  text: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '700',
  },
  textSelected: {
    color: htzTokens.colors.onPrimary,
  },
});
