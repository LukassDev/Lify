'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createItunesArtist, selectItunesArtist, selectItunesMetadata } = require('../itunesArtist');
const song = (name, time = 200000, title = 'Song') => ({ kind: 'song', trackName: title, trackTimeMillis: time, artistName: name });

test('requires a unique performer with matching title and duration', () => {
  assert.equal(selectItunesArtist('Song', 200, [song('Artist'), song('Artist', 201000)]), 'Artist');
  assert.equal(selectItunesArtist('Song', 200, [song('Artist'), song('Other')]), null);
  assert.equal(selectItunesArtist('Song', 200, [song('Artist', 210000)]), null);
  assert.equal(selectItunesArtist('Song', 200, [song('Artist', 200000, 'Other')]), null);
});
test('queries the Japanese catalogue for Japanese titles', async () => {
  let requested;
  const lookup = createItunesArtist(async (url) => { requested = url; return { ok: true, json: async () => ({ results: [song('Artist', 200000, '曲名')] }) }; });
  assert.equal(await lookup('曲名', 200), 'Artist');
  assert.equal(new URL(requested).searchParams.get('country'), 'JP');
});
test('recording metadata requires exact artist, title, duration and a unique recording ID', () => {
  const original = { ...song('Artist'), trackId: 123, primaryGenreName: 'Pop' };
  assert.deepEqual(selectItunesMetadata('Song', 'Artist', 200, [original]), { recordingId: '123', genre: 'Pop' });
  assert.equal(selectItunesMetadata('Song', 'Artist', 200, [{ ...original, artistName: 'Cover Artist' }]), null);
  assert.equal(selectItunesMetadata('Song', 'Artist', 200, [original, { ...original, trackId: 456 }]), null);
  assert.equal(selectItunesMetadata('Song', 'Artist', 200, [{ ...original, trackTimeMillis: 210000 }]), null);
});
