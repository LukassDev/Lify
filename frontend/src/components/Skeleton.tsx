import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { colors, layout, radius, spacing } from '@/theme/tokens';

const SharedOpacity = createContext<Animated.Value | null>(null);

function SkeletonPulse({ children }: { children: ReactNode }) {
  const opacity = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.9, duration: 800, useNativeDriver: true, isInteraction: false }),
      Animated.timing(opacity, { toValue: 0.45, duration: 800, useNativeDriver: true, isInteraction: false }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <SharedOpacity.Provider value={opacity}>{children}</SharedOpacity.Provider>;
}

/** Bloco que pulsa enquanto o conteúdo carrega. */
export function Skeleton({ width, height, rounded = radius.sm }: { width: DimensionValue; height: number; rounded?: number }) {
  const shared = useContext(SharedOpacity);
  if (!shared) {
    return <SkeletonPulse><Skeleton width={width} height={height} rounded={rounded} /></SkeletonPulse>;
  }
  return <Animated.View style={{ width, height, borderRadius: rounded, backgroundColor: colors.elevated, opacity: shared }} />;
}

export function TrackRowSkeleton({ count = 6 }: { count?: number }) {
  return (
    <SkeletonPulse><View>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={s.row}>
          <Skeleton width={layout.artwork} height={layout.artwork} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width="70%" height={14} />
            <Skeleton width="40%" height={12} />
          </View>
        </View>
      ))}
    </View></SkeletonPulse>
  );
}

export function ShelfSkeleton() {
  return (
    <SkeletonPulse><View style={s.shelf}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: 8 }}>
          <Skeleton width={layout.shelfCard} height={layout.shelfCard} rounded={radius.md} />
          <Skeleton width={110} height={12} />
        </View>
      ))}
    </View></SkeletonPulse>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  shelf: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.md },
});
