import type { Track } from '@/types';
import { t } from '@/i18n';

export const makeTrackId = (sourceId: string) => `youtube:${sourceId}`;

export const thumbnailFor = (videoId: string) =>
  `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

export function highResolutionImageUrl(url: string): string {
  if (!/^https?:\/\/(?:[\w-]+\.)*(?:googleusercontent\.com|ggpht\.com)\//i.test(url)) return url;
  return url.replace(/=w\d+(?:-h\d+)?/i, '=w1024-h1024')
    .replace(/=s\d+/i, '=s1024');
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function makeTrack(input: {
  sourceId: string;
  title: string;
  artist?: string | null;
  artistChannels?: Track['artistChannels'];
  album?: string | null;
  genre?: string | null;
  durationSec?: number | null;
  artworkUrl?: string | null;
}): Track {
  return {
    id: makeTrackId(input.sourceId),
    source: 'youtube',
    sourceId: input.sourceId,
    title: input.title || t('track.untitled'),
    artist: input.artist ?? '',
    ...(input.artistChannels?.length && { artistChannels: input.artistChannels }),
    album: input.album ?? null,
    genre: input.genre ?? null,
    durationSec: input.durationSec ?? null,
    artworkUrl: input.artworkUrl?.trim() || thumbnailFor(input.sourceId),
  };
}

/** Duração total legível (ex.: "1 h 12 min"). Ignora faixas sem duração. */
export function formatTotalDuration(tracks: readonly Track[]): string {
  const total = tracks.reduce((acc, tr) => acc + (tr.durationSec ?? 0), 0);
  const min = Math.round(total / 60);
  if (min <= 0) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}
