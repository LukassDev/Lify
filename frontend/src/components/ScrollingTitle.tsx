import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

export function ScrollingTitle({ text, style, containerStyle }: { text: string; style?: StyleProp<TextStyle>; containerStyle?: StyleProp<ViewStyle> }) {
  const [width, setWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const offset = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (mounted) setReduceMotion(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { mounted = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    offset.setValue(0);
    const distance = textWidth - width;
    if (reduceMotion || width <= 0 || distance <= 1) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(1400),
      Animated.timing(offset, { toValue: -distance, duration: Math.max(1000, distance * 35), easing: Easing.linear, useNativeDriver: true }),
      Animated.delay(1400),
      Animated.timing(offset, { toValue: 0, duration: Math.max(1000, distance * 35), easing: Easing.linear, useNativeDriver: true }),
    ]));
    animation.start();
    return () => { animation.stop(); offset.setValue(0); };
  }, [text, textWidth, width, reduceMotion, offset]);
  return <View style={[styles.container, containerStyle]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} accessible accessibilityLabel={text}>
    <Animated.View accessible={false} style={[styles.measure, { transform: [{ translateX: offset }] }]}>
      <Text accessible={false} numberOfLines={1} onLayout={(event) => setTextWidth(event.nativeEvent.layout.width)} style={style}>{text}</Text>
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  container: { overflow: 'hidden', minWidth: 0 },
  measure: { flexDirection: 'row', alignSelf: 'flex-start' },
});
