import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankSearchResults, trackVersionScore } from '../../src/services/catalog/relevance';
import { buildPersonalMixes } from '../../src/features/playlists/personalMixes';
import type { Track } from '../../src/types';

const track = (id: string): Track => ({
  id, source: 'youtube', sourceId: id, title: id, artist: 'Artist',
  album: null, durationSec: null, artworkUrl: '',
});

test('search prefers matching prefixes and tolerates accents and spelling mistakes', () => {
  const results = ['Another artist', 'Beyoncé', 'Beyonce tribute'];
  assert.equal(rankSearchResults(results, 'beyonce', (item) => item)[0], 'Beyoncé');
  assert.equal(rankSearchResults(results, 'beyonxe', (item) => item)[0], 'Beyoncé');
});

test('personal mixes use real listens and exclude known tracks from discovery', () => {
  const now = new Date(2026, 11, 11).getTime();
  const a = track('a'), b = track('b'), c = track('c');
  const mixes = buildPersonalMixes([
    { track: a, playedAt: now - 1000 },
    { track: b, playedAt: now - 2000 },
    { track: a, playedAt: now - 3000 },
  ], [c], [a, b, track('d')], now);
  assert.deepEqual(mixes.find((mix) => mix.kind === 'repeat')?.tracks.map((item) => item.id), ['a']);
  assert.deepEqual(mixes.find((mix) => mix.kind === 'discover')?.tracks.map((item) => item.id), ['d']);
  assert.deepEqual(mixes.find((mix) => mix.kind === 'monthly')?.tracks.map((item) => item.id), ['a', 'b']);
});


test('original recordings outrank covers and remixes unless requested', () => {
  const songs = [track('Song (Cover)'), track('Song (Remix)'), track('Song (Official Audio)')];
  const rank = (query: string) => rankSearchResults(songs, query, (item) => item.title, (item, q) => trackVersionScore(item.title, q));
  assert.equal(rank('Song')[0].title, 'Song (Official Audio)');
  assert.equal(rank('Song remix')[0].title, 'Song (Remix)');
  assert.equal(rank('Song cover')[0].title, 'Song (Cover)');
});

test('covers are not penalized when searching for their performer', () => {
  assert.equal(trackVersionScore('Song (cover)', 'akala kai', 'アカラ カイ/Akala kai'), 0);
  assert.ok(trackVersionScore('Song (cover)', 'song', 'アカラ カイ/Akala kai') < 0);
});
