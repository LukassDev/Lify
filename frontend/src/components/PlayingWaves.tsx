import { useEffect, useMemo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { colors } from '@/theme/tokens';

/** Small animated equalizer for the currently playing track. */
export function PlayingWaves() {
  const bars = useMemo(() => [new Animated.Value(0.35), new Animated.Value(0.75), new Animated.Value(0.5)], []);
  useEffect(() => {
    const loops = bars.map((bar, index) => Animated.loop(Animated.sequence([
      Animated.timing(bar, { toValue: 1, duration: 230 + index * 75, useNativeDriver: false }),
      Animated.timing(bar, { toValue: 0.25, duration: 260 + index * 65, useNativeDriver: false }),
    ])));
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [bars]);

  return <View style={s.waves} pointerEvents="none">
    {bars.map((bar, index) => <Animated.View key={index} style={[s.bar, { transform: [{ scaleY: bar }] }]} />)}
  </View>;
}

const s = StyleSheet.create({
  waves: { height: 20, width: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  bar: { width: 4, height: 15, borderRadius: 2, backgroundColor: colors.accent },
});
