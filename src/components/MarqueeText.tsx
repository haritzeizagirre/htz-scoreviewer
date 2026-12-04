import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  LayoutChangeEvent,
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';

interface MarqueeTextProps {
  text: string;
  textStyle?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  /** Pausa inicial antes de empezar a desplazar (ms). */
  delayMs?: number;
  /** Pausa al llegar a cada extremo (ms). */
  gapMs?: number;
  /** Velocidad de desplazamiento en píxeles por segundo. */
  speed?: number;
  /** Alineación del texto cuando cabe en el contenedor (p. ej. títulos). */
  align?: 'left' | 'center' | 'right';
}

// En web react-native no soporta el driver nativo de animaciones.
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Texto de una sola línea que se desplaza (ida y vuelta) únicamente cuando no
 * cabe en el ancho disponible. Si cabe, se muestra estático en su sitio.
 *
 * Rendimiento (esto se instancia varias veces por cada fila de partido):
 *  - No usa un ScrollView por texto: recorta con un View (overflow hidden), que
 *    es mucho más barato de montar y medir en Android.
 *  - Las medidas viven en refs y solo se provoca un render cuando el resultado
 *    cambia (antes cada onLayout hacía setState, incluso sin cambio real).
 *  - Está memoizado: si el texto y los estilos no cambian, no se vuelve a pintar.
 */
export const MarqueeText: React.FC<MarqueeTextProps> = React.memo(
  ({
    text,
    textStyle,
    containerStyle,
    delayMs = 1200,
    gapMs = 800,
    speed = 35,
    align = 'left',
  }) => {
    const viewportWidthRef = useRef(0);
    const contentWidthRef = useRef(0);
    // Solo guardamos en estado el resultado (distancia y si hay desbordamiento),
    // no cada medida intermedia: evita renders en cascada por cada onLayout.
    const [scroll, setScroll] = useState<{ distance: number; shouldScroll: boolean }>({
      distance: 0,
      shouldScroll: false,
    });
    // Animated.Value estable durante toda la vida del componente.
    const [translateX] = useState(() => new Animated.Value(0));
    const [reduceMotion, setReduceMotion] = useState(false);

    useEffect(() => {
      let mounted = true;
      AccessibilityInfo.isReduceMotionEnabled?.()
        .then((enabled) => {
          if (mounted) setReduceMotion(Boolean(enabled));
        })
        .catch(() => {});
      const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
        setReduceMotion(Boolean(enabled));
      });
      return () => {
        mounted = false;
        sub?.remove?.();
      };
    }, []);

    const updateMeasurements = useCallback(() => {
      const viewportWidth = viewportWidthRef.current;
      const contentWidth = contentWidthRef.current;
      const distance = Math.max(0, contentWidth - viewportWidth);
      const shouldScroll = viewportWidth > 0 && contentWidth > viewportWidth + 1;
      setScroll((prev) =>
        prev.distance === distance && prev.shouldScroll === shouldScroll
          ? prev
          : { distance, shouldScroll }
      );
    }, []);

    useEffect(() => {
      translateX.stopAnimation();
      translateX.setValue(0);
      if (!scroll.shouldScroll || reduceMotion) return;

      const duration = Math.max(2000, (scroll.distance / speed) * 1000);
      const animation = Animated.loop(
        Animated.sequence([
          Animated.delay(delayMs),
          Animated.timing(translateX, {
            toValue: -scroll.distance,
            duration,
            easing: Easing.linear,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.delay(gapMs),
          Animated.timing(translateX, {
            toValue: 0,
            duration,
            easing: Easing.linear,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.delay(gapMs),
        ])
      );
      animation.start();
      return () => animation.stop();
    }, [scroll.shouldScroll, scroll.distance, reduceMotion, delayMs, gapMs, speed, text, translateX]);

    const handleViewportLayout = useCallback(
      (e: LayoutChangeEvent) => {
        viewportWidthRef.current = e.nativeEvent.layout.width;
        updateMeasurements();
      },
      [updateMeasurements]
    );

    const handleContentLayout = useCallback(
      (e: LayoutChangeEvent) => {
        contentWidthRef.current = e.nativeEvent.layout.width;
        updateMeasurements();
      },
      [updateMeasurements]
    );

    return (
      <View style={[styles.container, containerStyle]} onLayout={handleViewportLayout}>
        <View
          style={[
            styles.clip,
            !scroll.shouldScroll && align === 'center' && styles.clipCenter,
            !scroll.shouldScroll && align === 'right' && styles.clipRight,
            styles.noPointerEvents,
          ]}
        >
          <Animated.View
            style={[!reduceMotion && styles.content, reduceMotion && styles.staticContent, { transform: [{ translateX }] }]}
            onLayout={handleContentLayout}
          >
            <Text style={textStyle} numberOfLines={1} ellipsizeMode="tail">
              {text}
            </Text>
          </Animated.View>
        </View>
      </View>
    );
  }
);

MarqueeText.displayName = 'MarqueeText';

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  clip: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  clipCenter: {
    justifyContent: 'center',
  },
  clipRight: {
    justifyContent: 'flex-end',
  },
  content: {
    flexShrink: 0,
  },
  staticContent: {
    flexShrink: 1,
    minWidth: 0,
  },
  noPointerEvents: {
    pointerEvents: 'none',
  },
});
