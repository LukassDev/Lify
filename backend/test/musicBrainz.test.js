'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { selectArtist, createMusicBrainzArtist } = require('../musicBrainz');

const record = (name, length = 200000, title = 'Song') => ({ title, length, score: 100, 'artist-credit': [{ name }] });

test('requires a unique artist, an exact title and a similar duration', () => {
  assert.equal(selectArtist('Song', 200, [record('Artist'), record('Artist', 201000)]), 'Artist');
  assert.equal(selectArtist('Song', 200, [record('Artist'), record('Other')]), null);
  assert.equal(selectArtist('Song', 200, [record('Artist', 220000)]), null);
  assert.equal(selectArtist('Song', 200, [record('Artist', 200000, 'Other')]), null);
});

test('uses the MusicBrainz recording endpoint with an identifiable user agent', async () => {
  let requested;
  const lookup = createMusicBrainzArtist(async (url, options) => {
    requested = { url, options };
    return { ok: true, json: async () => ({ recordings: [record('Artist')] }) };
  });
  assert.equal(await lookup('Song', 200), 'Artist');
  assert.match(requested.url, /^https:\/\/musicbrainz\.org\/ws\/2\/recording\//);
  assert.match(requested.options.headers['User-Agent'], /Lify\/1\.2\.2/);
});
