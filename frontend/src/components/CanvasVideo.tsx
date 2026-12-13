import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

/** A visual-only stream; the normal audio player remains the source of sound. */
export function CanvasVideo({ uri, playing, onReady, onError }: { uri: string; playing: boolean; onReady: () => void; onError: () => void }) {
  const ref = useRef<WebView>(null);
  const initialPlaying = useRef(playing).current;
  useEffect(() => {
    ref.current?.injectJavaScript(`window.setCanvasPlaying && window.setCanvasPlaying(${playing}); true;`);
  }, [playing]);
  const url = JSON.stringify(uri).replace(/</g, '\\u003c');
  const html = useMemo(() => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"/><style>*{margin:0;padding:0}html,body{width:100%;height:100%;overflow:hidden;background:transparent}video{width:100%;height:100%;object-fit:cover;visibility:hidden}</style></head><body><video id="canvas" muted playsinline preload="auto"></video><script>
    var v = document.getElementById('canvas'); var wanted = ${initialPlaying};
    v.muted = true; v.loop = true; v.src = ${url};
    window.setCanvasPlaying = function(play) { wanted = play; if (play) { var p = v.play(); if(p) p.catch(function(){}); } else v.pause(); };
    v.addEventListener('seeked', function(){ v.style.visibility = 'visible'; window.ReactNativeWebView.postMessage('ready'); });
    v.addEventListener('loadeddata', function(){ v.style.visibility = 'visible'; window.ReactNativeWebView.postMessage('ready'); });
    v.addEventListener('playing', function(){ v.style.visibility = 'visible'; window.ReactNativeWebView.postMessage('ready'); });
    v.addEventListener('error', function(){ window.ReactNativeWebView.postMessage('error'); });
    if(wanted) v.play().catch(function(){});
  </script></body></html>`, [url, initialPlaying]);
  const source = useMemo(() => ({ html, baseUrl: uri }), [html, uri]);
  return <WebView ref={ref} source={source} style={[StyleSheet.absoluteFill, { backgroundColor: 'transparent' }]} originWhitelist={['*']}
    allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false} scrollEnabled={false} mixedContentMode="always"
    onMessage={({ nativeEvent }) => { if (nativeEvent.data === 'ready') onReady(); else if (nativeEvent.data === 'error') onError(); }}
    onLoadEnd={() => ref.current?.injectJavaScript(`window.setCanvasPlaying && window.setCanvasPlaying(${playing}); true;`)} onError={onError} />;
}
