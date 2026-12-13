import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { listTracksWithoutArtist } from '../../src/database/repositories/tracks';
import type { Db } from '../../src/database/types';

test('finds saved tracks with missing artists without changing complete metadata', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE tracks (
    id TEXT PRIMARY KEY, source TEXT, source_id TEXT, title TEXT,
    artist TEXT, album TEXT, duration_sec INTEGER, artwork_url TEXT
  )`);
  raw.exec(`INSERT INTO tracks VALUES
    ('a', 'youtube', 'a', 'Song', '', NULL, 120, ''),
    ('b', 'local', 'file', 'Other', '  ', NULL, NULL, ''),
    ('c', 'youtube', 'c', 'Known', 'Artist', NULL, NULL, ''),
    ('d', 'youtube', 'd', 'Missing', 'Unknown artist', NULL, NULL, '')`);
  const db = {
    getAllAsync: async (sql: string) => raw.prepare(sql).all(),
  } as unknown as Db;
  const tracks = await listTracksWithoutArtist(db);
  assert.deepEqual(tracks.map((track) => track.id), ['a', 'b', 'd']);
  assert.equal(tracks[0].durationSec, 120);
  raw.close();
});

test('new catalog data fills missing artists but cannot overwrite an existing correction', async () => {
  const { upsertTrack } = await import('../../src/database/repositories/tracks');
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE tracks (id TEXT PRIMARY KEY, source TEXT, source_id TEXT, title TEXT, artist TEXT, album TEXT, duration_sec INTEGER, artwork_url TEXT, genre TEXT); CREATE TABLE track_artists (track_id TEXT, name TEXT, position INTEGER, PRIMARY KEY(track_id, name))`);
  const db = { runAsync: async (sql: string, ...args: unknown[]) => raw.prepare(sql).run(...args as any[]), getFirstAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).get(...args) ?? null, getAllAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).all(...args) } as unknown as Db;
  const track = { id: 'song', source: 'youtube' as const, sourceId: 'abcdefghijk', title: 'Song', artist: '', album: null, durationSec: 123, artworkUrl: '' };
  await upsertTrack(db, track);
  await upsertTrack(db, { ...track, artist: 'Correct artist' });
  await upsertTrack(db, { ...track, artist: 'Old catalog artist' });
  assert.equal((raw.prepare('SELECT artist FROM tracks WHERE id=?').get('song') as { artist: string }).artist, 'Correct artist');
  raw.close();
});

