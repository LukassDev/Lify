import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setPlaylistDescription } from '../../src/database/repositories/playlists';
import type { Db, SqlValue } from '../../src/database/types';

test('playlist subtitles can be updated and cleared without changing the name', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec("CREATE TABLE playlists (id INTEGER PRIMARY KEY, name TEXT, description TEXT, updated_at INTEGER)");
  raw.exec("INSERT INTO playlists VALUES (1, 'Playlist', NULL, 0)");
  const db = {
    async runAsync(sql: string, ...params: SqlValue[]) {
      const result = raw.prepare(sql).run(...params);
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
  } as Db;
  await setPlaylistDescription(db, 1, '  A subtitle  ');
  assert.deepEqual({ ...raw.prepare('SELECT name, description FROM playlists WHERE id = 1').get() }, {
    name: 'Playlist', description: 'A subtitle',
  });
  await setPlaylistDescription(db, 1, '  ');
  assert.equal(raw.prepare('SELECT description FROM playlists WHERE id = 1').get()?.description, null);
  raw.close();
});
