import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@/theme/tokens';
import { View } from 'react-native';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 22, color = colors.text, outlined = false }: { name: IconName; size?: number; color?: string; outlined?: boolean }) {
  if (!outlined) return <Ionicons name={name} size={size} color={color} />;
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignItems: 'center', justifyContent: 'center' }}>
    {[[-1.2, 0], [1.2, 0], [0, -1.2], [0, 1.2], [-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], index) => (
      <Ionicons key={index} name={name} size={size} color="#000" style={{ position: 'absolute', transform: [{ translateX: x }, { translateY: y }] }} />
    ))}
    <Ionicons name={name} size={size} color={color} />
  </View>;
}
