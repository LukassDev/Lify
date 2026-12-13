import { WebView } from 'react-native-webview';

export function MusicVideo({ videoId }: { videoId: string }) {
  const uri = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?playsinline=1&autoplay=1&rel=0`;
  return <WebView source={{ uri }} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }}
    allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false} />;
}
