import { PixelRatio, Platform, type View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

export function capturePoster(view: View): Promise<string> {
  const scale = Platform.OS === 'ios' ? PixelRatio.get() : 1;
  return captureRef(view, { width: 1080 / scale, height: 1920 / scale, format: 'png', result: 'tmpfile' });
}
