import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getManualLyrics, saveManualLyrics } from '../../src/database/repositories/manualLyrics';
import type { Db } from '../../src/database/types';
import type { Track } from '../../src/types';

const track: Track = { id: 'youtube:abcdefghijk', source: 'youtube', sourceId: 'abcdefghijk', title: 'Song', artist: 'Artist', album: null, artworkUrl: '', durationSec: 200 };
const chosen = { kind: 'plain' as const, text: 'Selected lyrics' };

test('manual lyrics persist by track ID and do not overwrite existing track metadata', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE tracks (id TEXT PRIMARY KEY, source TEXT, source_id TEXT, title TEXT, artist TEXT, album TEXT, duration_sec INTEGER, artwork_url TEXT, genre TEXT);
    CREATE TABLE track_lyrics (track_id TEXT PRIMARY KEY REFERENCES tracks(id), lyrics TEXT NOT NULL);
    CREATE TABLE track_artists (track_id TEXT, name TEXT, position INTEGER, PRIMARY KEY(track_id, name));`);
  const db = {
    getFirstAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).all(...args),
    runAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).run(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => { raw.exec('BEGIN'); try { await fn(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } },
  } as unknown as Db;
  try {
    await saveManualLyrics(db, track, chosen);
    assert.deepEqual(await getManualLyrics(db, track.id), chosen);
    await saveManualLyrics(db, { ...track, title: 'Old cached title' }, { kind: 'plain', text: 'Other' }, true);
    assert.deepEqual(await getManualLyrics(db, track.id), chosen);
    assert.equal((raw.prepare('SELECT title FROM tracks WHERE id = ?').get(track.id) as { title: string }).title, 'Song');
    await saveManualLyrics(db, track, { kind: 'plain', text: 'Replacement' });
    assert.deepEqual(await getManualLyrics(db, track.id), { kind: 'plain', text: 'Replacement' });
    assert.equal(await getManualLyrics(db, 'other'), null);
  } finally { raw.close(); }
});

test('chosen lyrics are included in library backup copies', async () => {
  const { runMigrations } = await import('../../src/database/migrate');
  const { copyAllData } = await import('../../src/storage/backups/copyData');
  function database() {
    const raw = new DatabaseSync(':memory:');
    const db = {
      getFirstAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).get(...args) ?? null,
      getAllAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).all(...args),
      runAsync: async (sql: string, ...args: any[]) => raw.prepare(sql).run(...args),
      execAsync: async (sql: string) => { raw.exec(sql); },
      withTransactionAsync: async (fn: () => Promise<void>) => { raw.exec('BEGIN'); try { await fn(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } },
    };
    return { raw, db };
  }
  const source = database(); const target = database();
  try {
    await runMigrations(source.db as any); await runMigrations(target.db as any);
    await saveManualLyrics(source.db as unknown as Db, track, chosen);
    await copyAllData(source.db as unknown as Db, target.db as unknown as Db);
    assert.deepEqual(await getManualLyrics(target.db as unknown as Db, track.id), chosen);
  } finally { source.raw.close(); target.raw.close(); }
});
