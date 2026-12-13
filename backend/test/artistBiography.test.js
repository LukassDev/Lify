'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createArtistBiography } = require('../artistBiography');

test('uses the linked Wikipedia article and caches the result', async () => {
  const calls = [];
  const lookup = createArtistBiography(async (url) => {
    calls.push(url);
    let data;
    if (url.includes('/artist/?')) data = { artists: [{ id: '12345678-1234-1234-1234-123456789abc', name: 'Artist' }] };
    else if (url.includes('musicbrainz.org')) data = { relations: [{ type: 'wikipedia', url: { resource: 'https://pt.wikipedia.org/wiki/Artista' } }] };
    else data = { query: { pages: [{ title: 'Artista', extract: 'Uma biografia.' }] } };
    return { ok: true, json: async () => data };
  });
  const result = await lookup('Artist', 'pt', '');
  assert.deepEqual(result, { description: 'Uma biografia.', sourceUrl: 'https://pt.wikipedia.org/wiki/Artista' });
  assert.deepEqual(await lookup('Artist', 'pt', ''), result);
  assert.equal(calls.length, 3);
});

test('does not use a biography for an ambiguous artist name', async () => {
  const lookup = createArtistBiography(async () => ({ ok: true, json: async () => ({ artists: [
    { name: 'Artist', id: '12345678-1234-1234-1234-123456789abc' },
    { name: 'Artist', id: '22345678-1234-1234-1234-123456789abc' },
  ] }) }));
  assert.equal(await lookup('Artist', 'en', ''), null);
});
