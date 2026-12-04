/**
 * Htz Design Tokens — Verde Sage Dark Mode (React Native Edition)
 * Portado desde C:\VSCode\haritz-components\projects\htz\src\lib\styles\_tokens.scss
 */

export const htzTokens = {
  colors: {
    // Primary Verde Sage
    primary: '#4a7c59',
    onPrimary: '#ffffff',
    primaryContainer: '#2d5a3b',
    onPrimaryContainer: '#c2e5cc',
    inversePrimary: '#a2cfae',

    // Secondary
    secondary: '#4b6352',
    onSecondary: '#ffffff',
    secondaryContainer: '#cce8d3',
    onSecondaryContainer: '#072012',

    // Tertiary
    tertiary: '#3d6470',
    onTertiary: '#ffffff',
    tertiaryContainer: '#c0e9fa',
    onTertiaryContainer: '#001f28',

    // Error
    error: '#ffb4ab',
    onError: '#690005',
    errorContainer: '#93000a',
    onErrorContainer: '#ffdad6',

    // Surfaces & Background (sage-tinted dark neutral scale)
    background: '#111513',
    onBackground: '#eef2ef',
    surface: '#1f2622',
    onSurface: '#f3f6f4',
    surfaceVariant: '#27302b',
    onSurfaceVariant: '#a6b3aa',
    surfaceContainerLowest: '#0c0f0d',
    surfaceContainerLow: '#141916',
    surfaceContainer: '#1a201c',
    surfaceContainerHigh: '#262f2a',
    surfaceContainerHighest: '#2e3933',

    // Outline
    outline: '#7d8c82',
    outlineVariant: '#2f3a33',

    // Semantics
    success: '#4a7c59',
    onSuccess: '#ffffff',
    warning: '#e5a93d',
    onWarning: '#1a1a1a',
    info: '#3d6470',
    onInfo: '#ffffff',
    live: '#f05252',
    liveContainer: 'rgba(240, 82, 82, 0.14)',
    liveBorder: 'rgba(240, 82, 82, 0.42)',
    favorite: '#f5b731',
    favoriteContainer: 'rgba(245, 183, 49, 0.14)',
    favoriteBorder: 'rgba(245, 183, 49, 0.45)',
    positive: '#34d399',
    zoneChampions: '#10b981',
    zoneEuropa: '#3b82f6',
    zoneConference: '#f59e0b',
    zoneRelegation: '#f05252',
    draw: '#7d8c82',
    ripple: 'rgba(162, 207, 174, 0.14)',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 40,
    '2xl': 64,
  },
  radius: {
    sm: 4,
    default: 8,
    md: 12,
    lg: 16,
    xl: 24,
    full: 9999,
  },
  elevation: {
    card: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.35,
      shadowRadius: 8,
      elevation: 4,
    },
  },
} as const;

export type HtzTokens = typeof htzTokens;
