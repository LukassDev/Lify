import { createElement } from 'react';

export function MusicVideo({ videoId }: { videoId: string }) {
  return createElement('iframe', {
    title: 'YouTube',
    src: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`,
    allow: 'autoplay; encrypted-media; picture-in-picture',
    allowFullScreen: true,
    style: { width: '100%', aspectRatio: '16 / 9', border: 0, background: '#000' },
  });
}
