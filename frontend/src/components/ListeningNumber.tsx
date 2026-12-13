import { useEffect, useRef, useState } from 'react';
import { Animated, Text, type TextProps } from 'react-native';
import { listeningDuration } from '@/features/stats/stats';
import { t } from '@/i18n';

export function durationLabel(seconds: number) {
  const { value, unit } = listeningDuration(seconds);
  return t(unit, { count: value });
}

export function ListeningNumber({ seconds, style }: { seconds: number; style: TextProps['style'] }) {
  const { value, unit } = listeningDuration(seconds);
  const progress = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const listener = progress.addListener(({ value }) => setShown(Math.round(value)));
    const animation = Animated.timing(progress, { toValue: value, duration: 480, useNativeDriver: false });
    animation.start();
    return () => { animation.stop(); progress.removeListener(listener); };
  }, [value, progress]);
  return <Text numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={durationLabel(seconds)} style={style}>{t(unit, { count: shown.toLocaleString() })}</Text>;
}
