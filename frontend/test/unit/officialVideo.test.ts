import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectOfficialVideo } from '../../src/services/officialVideoMatch';
import type { Track } from '../../src/types';

const seed: Track = { id: 'song', source: 'youtube', sourceId: 'abcdefghijk', title: 'The Song',
  artist: 'The Artist', album: null, durationSec: 200, artworkUrl: '' };
const video = (title: string, artist = 'The Artist'): Track => ({
  ...seed, sourceId: 'lmnopqrstuv', title, artist,
});

test('selects only videos identified as official with matching artist and title', () => {
  assert.equal(selectOfficialVideo(seed, [
    video('The Song (Live)'), video('The Song (Official Music Video)', 'Other'),
    video('The Song (Official Music Video)'),
  ]), 'lmnopqrstuv');
  assert.equal(selectOfficialVideo(seed, [video('The Song (Lyrics Video)')]), null);
  assert.equal(selectOfficialVideo({ ...seed, artist: '' }, [video('The Song (Official Video)')]), null);
});

test('recognizes MV and artist channels without demanding an English official label', () => {
  assert.equal(selectOfficialVideo(seed, [video('The Artist - The Song [MV]')]), 'lmnopqrstuv');
  assert.equal(selectOfficialVideo(seed, [video('The Song', 'The Artist VEVO')]), 'lmnopqrstuv');
  assert.equal(selectOfficialVideo({ ...seed, title: 'The Song (feat. Guest) [Official Audio]' }, [video('The Song (Official Music Video)')]), 'lmnopqrstuv');
  assert.equal(selectOfficialVideo({ ...seed, title: '愛の歌', artist: 'ピノキオピー' }, [video('愛の歌 / ピノキオピー【MV】', 'ピノキオピー')]), 'lmnopqrstuv');
});

test('rejects unrelated artists and unofficial covers, even when titles match', () => {
  assert.equal(selectOfficialVideo(seed, [video('The Song (Official Video)', 'Other Artist')]), null);
  assert.equal(selectOfficialVideo(seed, [video('The Song (Live)', 'Other Artist')]), null);
  assert.equal(selectOfficialVideo(seed, [video('The Song (Cover)', 'The Artist')]), null);
});

test('reads YouTube Music video authors and watch endpoint IDs', async () => {
  const { musicItemIdentity } = await import('../../src/services/catalog/musicItemIdentity');
  assert.deepEqual(musicItemIdentity({ id: null, endpoint: { payload: { videoId: 'lmnopqrstuv' } }, authors: [{ name: 'The Artist' }] }),
    { id: 'lmnopqrstuv', artist: 'The Artist' });
  assert.deepEqual(musicItemIdentity({ id: 'abcdefghijk', artists: [{ name: 'Artist' }] }), { id: 'abcdefghijk', artist: 'Artist' });
});

test('canvas searches the backend and selects the official video from its real response shape', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify([{ id: 'lmnopqrstuv', item_type: 'video', title: 'The Song', authors: [{ name: 'The Artist' }] }]), { status: 200 });
  };
  try {
    assert.equal(await findVideoForCanvas(seed, 'https://server.example'), 'lmnopqrstuv');
    assert.match(requests[0], /^https:\/\/server\.example\/catalog\/search\?/);
    assert.match(requests[0], /type=video/);
  } finally { globalThis.fetch = oldFetch; }
});

test('canvas does not use an unrelated search result', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return new Response(JSON.stringify([{ id: 'lmnopqrstuv', item_type: 'video', title: 'Unrelated song', authors: [{ name: 'Another Artist' }] }]), { status: 200 });
  };
  try {
    assert.equal(await findVideoForCanvas(seed, 'https://server.example'), null);
    assert.equal(requests, 6);
  } finally { globalThis.fetch = oldFetch; }
});


test('matches Japanese and translated titles and accepts live video from the artist channel', () => {
  const song = { ...seed, title: 'ブルーアンバー - Blue Amber', artist: 'back number' };
  assert.equal(selectOfficialVideo(song, [video('ブルーアンバー (Live at NISSAN STADIUM, 2026) - Blue Amber', 'back number')]), 'lmnopqrstuv');
  assert.equal(selectOfficialVideo(song, [video('ブルーアンバー (Live)', 'Other Artist')]), null);
  assert.equal(selectOfficialVideo(song, [video('ブルーアンバー cover', 'Other Artist')]), null);
});


test('matches bilingual titles in parentheses and channels with VEVO joined to the name', () => {
  const song = { ...seed, title: 'ブルーアンバー (Blue Amber)', artist: 'back number' };
  assert.equal(selectOfficialVideo(song, [video('ブルーアンバー【MV】', 'back numberVEVO')]), 'lmnopqrstuv');
});

test('accepts the same video id with incomplete artist metadata, but rejects unrelated candidates', () => {
  const song = { ...seed, artist: '' };
  assert.equal(selectOfficialVideo(song, [{ ...video('The Song (Official Music Video)', ''), sourceId: seed.sourceId }]), seed.sourceId);
  assert.equal(selectOfficialVideo(song, [video('The Song (Official Music Video)', '')]), null);
});

test('preserves artist names containing an ampersand', () => {
  const song = { ...seed, artist: 'Simon & Garfunkel' };
  assert.equal(selectOfficialVideo(song, [video('The Song (Official Video)', 'Simon & Garfunkel')]), 'lmnopqrstuv');
});

test('canvas uses the current YouTube video ID and skips invalid or local IDs', async () => {
  const { preferredCanvasVideoId } = await import('../../src/services/officialVideo');
  assert.equal(preferredCanvasVideoId(seed), 'abcdefghijk');
  assert.equal(preferredCanvasVideoId({ ...seed, source: 'local' }), null);
  assert.equal(preferredCanvasVideoId({ ...seed, sourceId: 'invalid' }), null);
});

test('fallback skips the video that could not be played', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([
    { id: seed.sourceId, title: 'The Song (Official Music Video)', authors: [{ name: 'The Artist' }] },
    { id: 'lmnopqrstuv', title: 'The Song (Official Music Video)', authors: [{ name: 'The Artist' }] },
  ]), { status: 200 });
  try { assert.equal(await findVideoForCanvas(seed, 'https://server.example', seed.sourceId), 'lmnopqrstuv'); }
  finally { globalThis.fetch = oldFetch; }
});

test('fallback also searches normal YouTube when Music has no matching result', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    if (String(input).includes('/catalog/search?')) return new Response('unavailable', { status: 503 });
    return new Response(JSON.stringify([{ video_id: 'lmnopqrstuv', title: 'The Artist - The Song (Official Music Video)', author: { name: 'The Artist' } }]), { status: 200 });
  };
  try {
    assert.equal(await findVideoForCanvas({ ...seed, title: 'The Artist - The Song Official Video' }, 'https://server.example', seed.sourceId), 'lmnopqrstuv');
    assert.ok(requests.some((url) => url.includes('/catalog/youtube-search?')));
    assert.ok(!decodeURIComponent(requests[0]).includes('The Artist The Artist'));
  } finally { globalThis.fetch = oldFetch; }
});

test('tries all YouTube Music queries before falling back to YouTube', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = decodeURIComponent(String(input));
    requests.push(url);
    const match = url.includes('/catalog/search?') && !url.includes('official music video');
    return new Response(JSON.stringify(match
      ? [{ id: 'lmnopqrstuv', title: 'The Song', authors: [{ name: 'The Artist' }] }]
      : []), { status: 200 });
  };
  try {
    assert.equal(await findVideoForCanvas(seed, 'https://server.example'), 'lmnopqrstuv');
    assert.ok(requests.length > 1);
    assert.ok(requests.every((url) => url.includes('/catalog/search?')));
  } finally { globalThis.fetch = oldFetch; }
});

test('fallback excludes all videos already tried', async () => {
  const { findVideoForCanvas } = await import('../../src/services/officialVideo');
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([
    { id: 'abcdefghijk', title: 'The Song (Official Music Video)', authors: [{ name: 'The Artist' }] },
    { id: 'lmnopqrstuv', title: 'The Song (Official Music Video)', authors: [{ name: 'The Artist' }] },
    { id: 'xyzABCDEFGH', title: 'The Song (Official Music Video)', authors: [{ name: 'The Artist' }] },
  ]), { status: 200 });
  try { assert.equal(await findVideoForCanvas(seed, 'https://server.example', ['abcdefghijk', 'lmnopqrstuv']), 'xyzABCDEFGH'); }
  finally { globalThis.fetch = oldFetch; }
});
