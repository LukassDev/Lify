import type { HistoryEntry, Track } from '@/types';

export type PersonalMix = { kind: 'daily' | 'repeat' | 'discover' | 'forgotten' | 'monthly'; tracks: Track[] };

export function buildPersonalMixes(history: HistoryEntry[], favorites: Track[], discoveries: Track[], now = Date.now()): PersonalMix[] {
  const counts = new Map<string, { track: Track; count: number; last: number }>();
  for (const { track, playedAt } of history) {
    const previous = counts.get(track.id);
    counts.set(track.id, { track, count: (previous?.count ?? 0) + 1, last: Math.max(previous?.last ?? 0, playedAt) });
  }
  const unique = (tracks: Track[]) => [...new Map(tracks.map((track) => [track.id, track])).values()].slice(0, 40);
  const cutoff = new Date(now);
  cutoff.setDate(1); cutoff.setHours(0, 0, 0, 0);
  const mixes: PersonalMix[] = [
    { kind: 'daily', tracks: unique([
      ...history.slice(0, 15).map((entry) => entry.track),
      ...favorites.slice(0, 15),
      ...discoveries.slice(0, 10),
    ]) },
    { kind: 'repeat', tracks: [...counts.values()].filter((item) => item.count > 1).sort((a, b) => b.count - a.count).map((item) => item.track).slice(0, 40) },
    { kind: 'discover', tracks: unique(discoveries.filter((track) => !counts.has(track.id) && !favorites.some((item) => item.id === track.id))) },
    { kind: 'forgotten', tracks: unique(favorites.filter((track) => !counts.has(track.id) || now - counts.get(track.id)!.last >= 30 * 86400000)) },
    { kind: 'monthly', tracks: unique(history.filter((entry) => entry.playedAt >= cutoff.getTime()).map((entry) => entry.track)) },
  ];
  return mixes.filter((mix) => mix.tracks.length > 0);
}
