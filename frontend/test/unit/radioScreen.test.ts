import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usePersonalMixStore } from '../../src/features/playlists/personalMixStore';
import type { Track } from '../../src/types';

const track = (id: string): Track => ({ id, source: 'youtube', sourceId: id, title: id, artist: 'Artist', album: null, artworkUrl: '', durationSec: null });

test('radio opens immediately and an outdated result cannot replace a newer mix', () => {
  const seed = track('seed');
  const request = usePersonalMixStore.getState().startRadio('Rádio', seed);
  assert.equal(usePersonalMixStore.getState().loading, true);
  assert.deepEqual(usePersonalMixStore.getState().tracks, [seed]);
  usePersonalMixStore.getState().open('Mix', [track('other')]);
  usePersonalMixStore.getState().finishRadio(request, [seed, track('related')]);
  assert.equal(usePersonalMixStore.getState().title, 'Mix');
  assert.equal(usePersonalMixStore.getState().tracks[0].id, 'other');
});
