import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  beginPlaylistLoad, cachePlaylistSnapshot, cachePlaylistSummaries, getPlaylistSnapshot,
  isLatestPlaylistLoad, removePlaylistSnapshot,
} from '../../src/features/playlists/playlistCache';
import type { PlaylistSummary } from '../../src/types';

const playlist = (id: number, name: string): PlaylistSummary => ({
  id, name, description: null, createdAt: 1, updatedAt: 1,
  trackCount: 0, coverUrl: null, customCoverUrl: null, pinned: false,
});

test('cached summary appears before tracks and a later detail load is retained', () => {
  cachePlaylistSummaries([playlist(123, 'First')]);
  assert.deepEqual(getPlaylistSnapshot(123), { playlist: playlist(123, 'First'), tracks: [], tracksLoaded: false });
  cachePlaylistSnapshot(123, { playlist: playlist(123, 'First'), tracks: [], tracksLoaded: true });
  cachePlaylistSummaries([playlist(123, 'Renamed')]);
  assert.deepEqual(getPlaylistSnapshot(123), { playlist: playlist(123, 'Renamed'), tracks: [], tracksLoaded: true });
  removePlaylistSnapshot(123);
});

test('a later load or deletion invalidates older in-flight loads', () => {
  const first = beginPlaylistLoad(456);
  const second = beginPlaylistLoad(456);
  assert.equal(isLatestPlaylistLoad(456, first), false);
  assert.equal(isLatestPlaylistLoad(456, second), true);
  removePlaylistSnapshot(456);
  assert.equal(isLatestPlaylistLoad(456, second), false);
});
