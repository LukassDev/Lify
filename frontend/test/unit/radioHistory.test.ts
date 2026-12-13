import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { recordPlay, listHistory } from '../../src/database/repositories/history';
import type { Db, SqlValue } from '../../src/database/types';
import type { Track } from '../../src/types';

test('history records consecutive listens for repeat-based mixes', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE tracks (id TEXT PRIMARY KEY, source TEXT, source_id TEXT, title TEXT,
    artist TEXT, album TEXT, duration_sec INTEGER, artwork_url TEXT, genre TEXT);
    CREATE TABLE track_artists (track_id TEXT, name TEXT, position INTEGER, PRIMARY KEY(track_id, name));
    CREATE TABLE history (id INTEGER PRIMARY KEY, track_id TEXT, played_at INTEGER);
    CREATE TABLE listening_events (id INTEGER PRIMARY KEY, track_id TEXT, occurred_at INTEGER, seconds REAL, plays INTEGER, UNIQUE(track_id, occurred_at));`);
  const db = {
    async runAsync(sql: string, ...params: SqlValue[]) {
      const result = raw.prepare(sql).run(...params);
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    async getFirstAsync<T>(sql: string, ...params: SqlValue[]) { return (raw.prepare(sql).get(...params) as T | undefined) ?? null; },
    async getAllAsync<T>(sql: string, ...params: SqlValue[]) { return raw.prepare(sql).all(...params) as T[]; },
    async withTransactionAsync(task: () => Promise<void>) {
      raw.exec('BEGIN');
      try { await task(); raw.exec('COMMIT'); } catch (error) { raw.exec('ROLLBACK'); throw error; }
    },
  } as Db;
  const track: Track = { id: 'a', source: 'youtube', sourceId: 'a', title: 'A', artist: 'Artist', album: null, durationSec: 120, artworkUrl: '' };
  await recordPlay(db, track, 10);
  await recordPlay(db, track, 20);
  assert.deepEqual((await listHistory(db)).map((item) => item.playedAt), [20, 10]);
  raw.close();
});
