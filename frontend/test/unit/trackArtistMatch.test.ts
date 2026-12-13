import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactVideoArtist, matchArtist } from '../../src/services/trackArtistMatch';
import type { Track } from '../../src/types';
const track: Track = { id: 'youtube:abcdefghijk', source: 'youtube', sourceId: 'abcdefghijk', title: 'Song', artist: '', album: null, artworkUrl: '', durationSec: 200 };
const candidate = (artist: string, title = 'Song', durationSec = 200): Track => ({ ...track, id: artist, sourceId: 'lmnopqrstuv', artist, title, durationSec });

test('reads structured artist credits only for the exact video ID', () => {
  assert.equal(exactVideoArtist('abcdefghijk', [{ video_id: 'other', artists: [{ name: 'Other' }] }, { video_id: 'abcdefghijk', artists: [{ name: 'Artist' }, { name: 'Guest' }] }]), 'Artist, Guest');
  assert.equal(exactVideoArtist('abcdefghijk', [{ video_id: 'other', artists: [{ name: 'Wrong' }] }]), null);
});
test('rejects ambiguous performers and matches a local file with explicit artist and title', () => {
  assert.equal(matchArtist(track, [candidate('Artist'), candidate('Other')]), null);
  assert.equal(matchArtist({ ...track, source: 'local', title: 'Artist - Song', durationSec: null }, [candidate('Artist'), candidate('Other')]), 'Artist');
  assert.equal(matchArtist({ ...track, source: 'local', title: 'Song', durationSec: null }, [candidate('Artist')]), null);
});
