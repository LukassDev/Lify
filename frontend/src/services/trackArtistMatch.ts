import type { Track } from '@/types';
import { isMissingArtist } from '@/utils/artist';

const normalized = (value: string): string => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** A matching YouTube Music queue entry carries structured artist credits for the exact video. */
export function exactVideoArtist(sourceId: string, rows: unknown): string | null {
  if (!Array.isArray(rows)) return null;
  const item = rows.find((row) => row && typeof row === 'object' && (row.video_id === sourceId || row.id === sourceId));
  if (!item || !Array.isArray(item.artists)) return null;
  const names = item.artists.map((artist: unknown) => artist && typeof artist === 'object' && 'name' in artist ? (artist as { name?: unknown }).name : null)
    .filter((name: unknown): name is string => typeof name === 'string' && !isMissingArtist(name)).map((name: string) => name.trim());
  return names.length ? [...new Set(names)].join(', ') : null;
}

export function matchArtist(track: Track, candidates: Track[]): string | null {
  const sameTrack = candidates.find((candidate) => track.source === 'youtube' && candidate.source === 'youtube'
    && candidate.sourceId === track.sourceId && !isMissingArtist(candidate.artist));
  if (sameTrack) return sameTrack.artist.trim();
  const title = normalized(track.title);
  if (!title || title.length < 3) return null;
  const fileParts = track.source === 'local' ? track.title.split(/\s+[-–—]\s+/) : [];
  const hint = fileParts.length === 2 ? normalized(fileParts[0]) : '';
  const songTitle = hint ? normalized(fileParts[1]) : title;
  const matches = candidates.filter((candidate) => {
    if (normalized(candidate.title) !== songTitle || isMissingArtist(candidate.artist)) return false;
    if (hint && normalized(candidate.artist) !== hint) return false;
    return hint || (track.durationSec != null && candidate.durationSec != null
      && Math.abs(track.durationSec - candidate.durationSec) <= 3);
  });
  const artists = new Map(matches.map((candidate) => [normalized(candidate.artist), candidate.artist.trim()]));
  return artists.size === 1 ? [...artists.values()][0] : null;
}
