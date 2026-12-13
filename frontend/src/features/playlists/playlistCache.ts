import type { PlaylistSummary, Track } from '@/types';

export interface PlaylistSnapshot {
  playlist: PlaylistSummary | null;
  tracks: Track[];
  tracksLoaded: boolean;
}

const snapshots = new Map<number, PlaylistSnapshot>();
const requests = new Map<number, number>();
const maxEntries = 30;

export function getPlaylistSnapshot(id: number): PlaylistSnapshot | undefined {
  const snapshot = snapshots.get(id);
  if (!snapshot) return undefined;
  snapshots.delete(id);
  snapshots.set(id, snapshot);
  return snapshot;
}

export function cachePlaylistSnapshot(id: number, snapshot: PlaylistSnapshot): void {
  snapshots.delete(id);
  snapshots.set(id, snapshot);
  if (snapshots.size > maxEntries) snapshots.delete(snapshots.keys().next().value!);
}

export function beginPlaylistLoad(id: number): number {
  const request = (requests.get(id) ?? 0) + 1;
  requests.set(id, request);
  return request;
}

export function isLatestPlaylistLoad(id: number, request: number): boolean {
  return requests.get(id) === request;
}

export function cachePlaylistSummaries(playlists: PlaylistSummary[]): void {
  for (const playlist of playlists.slice(0, maxEntries).reverse()) {
    const existing = snapshots.get(playlist.id);
    if (existing?.playlist && existing.playlist.updatedAt > playlist.updatedAt) continue;
    const sameVersion = existing?.playlist?.updatedAt === playlist.updatedAt;
    cachePlaylistSnapshot(playlist.id, {
      playlist,
      tracks: sameVersion ? existing?.tracks ?? [] : [],
      tracksLoaded: sameVersion ? existing?.tracksLoaded ?? false : false,
    });
  }
}

export function removePlaylistSnapshot(id: number): void {
  snapshots.delete(id);
  beginPlaylistLoad(id);
}
