import { createElement, useEffect, useRef } from 'react';

export function CanvasVideo({ uri, playing, onReady, onError }: { uri: string; playing: boolean; onReady: () => void; onError: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (playing) void video.play().catch(() => {}); else video.pause();
  }, [playing, uri]);
  return createElement('video', {
    ref, src: uri, muted: true, loop: true, playsInline: true, autoPlay: playing, preload: 'auto',
    onPlaying: onReady, onError,
    style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' },
  });
}
