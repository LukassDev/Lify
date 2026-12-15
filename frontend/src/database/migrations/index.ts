/**
 * Migrations versionadas via PRAGMA user_version.
 * NUNCA edite uma migration já publicada: crie a próxima (versão N+1).
 */
import { SHARED_REVISION_SQL } from './sharedRevision';
import { MEANINGFUL_REVISION_SQL } from './meaningfulRevision';
import { REALTIME_SYNC_SQL, playlistQuery, put } from './realtimeSync';
import { CANVAS_SYNC_SQL } from './canvasSync';
import { LISTENING_SYNC_SQL } from './listeningSync';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY NOT NULL,
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT,
        duration_sec INTEGER,
        artwork_url TEXT NOT NULL
      );

      CREATE TABLE playlists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE playlist_tracks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        added_at INTEGER NOT NULL
      );
      CREATE INDEX idx_playlist_tracks_playlist ON playlist_tracks(playlist_id, position);

      CREATE TABLE favorites (
        track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        added_at INTEGER NOT NULL
      );

      CREATE TABLE history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        played_at INTEGER NOT NULL
      );
      CREATE INDEX idx_history_played_at ON history(played_at DESC);

      CREATE TABLE settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'playlist-covers',
    sql: `ALTER TABLE playlists ADD COLUMN cover_url TEXT;`,
  },
  {
    version: 3,
    name: 'catalog-cache',
    sql: `
      CREATE TABLE catalog_cache (
        cache_key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_catalog_cache_updated_at ON catalog_cache(updated_at DESC);
    `,
  },
  {
    version: 4,
    name: 'blank-unknown-artist',
    // Limpa o placeholder antigo ("Artista desconhecido"/"Unknown artist") gravado
    // em faixas sem artista; agora a UI mostra o campo vazio.
    sql: `UPDATE tracks SET artist = '' WHERE artist IN ('Artista desconhecido', 'Unknown artist');`,
  },
  {
    version: 5,
    name: 'playlist-pins',
    sql: `ALTER TABLE playlists ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 6,
    name: 'track-downloads',
    sql: `
      CREATE TABLE downloads (
        track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        local_path TEXT NOT NULL,
        downloaded_at INTEGER NOT NULL
      );
    `,
  },
  { version: 7, name: 'shared-library-revision', sql: SHARED_REVISION_SQL },
  { version: 8, name: 'ignore-unchanged-library-updates', sql: MEANINGFUL_REVISION_SQL },
  { version: 9, name: 'realtime-library-outbox', sql: REALTIME_SYNC_SQL },
  {
    version: 10,
    name: 'listening-statistics',
    sql: `
      CREATE TABLE listening_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        occurred_at INTEGER NOT NULL,
        seconds REAL NOT NULL DEFAULT 0,
        plays INTEGER NOT NULL DEFAULT 0,
        UNIQUE(track_id, occurred_at)
      );
      CREATE INDEX idx_listening_events_time ON listening_events(occurred_at);
      INSERT INTO listening_events(track_id, occurred_at, seconds, plays)
      SELECT track_id, (played_at / 60000) * 60000, 0, COUNT(*) FROM history GROUP BY track_id, (played_at / 60000);
      CREATE TRIGGER sync_listening_events_insert AFTER INSERT ON listening_events
      BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER sync_listening_events_update AFTER UPDATE ON listening_events
      BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER sync_listening_events_delete AFTER DELETE ON listening_events
      BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
    `,
  },
  {
    version: 11,
    name: 'track-artist-credits',
    sql: `
      CREATE TABLE track_artists (
        track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        artist_id TEXT,
        image_url TEXT,
        PRIMARY KEY (track_id, name)
      );
      CREATE INDEX idx_track_artists_name ON track_artists(name COLLATE NOCASE);
      WITH RECURSIVE artist_split(track_id, rest, name, position) AS (
        SELECT id,
          substr(artist || ',', instr(artist || ',', ',') + 1),
          trim(substr(artist || ',', 1, instr(artist || ',', ',') - 1)),
          0
        FROM tracks WHERE trim(artist) <> ''
        UNION ALL
        SELECT track_id,
          substr(rest, instr(rest, ',') + 1),
          trim(substr(rest, 1, instr(rest, ',') - 1)),
          position + 1
        FROM artist_split WHERE rest <> ''
      )
      INSERT OR IGNORE INTO track_artists(track_id, name, position)
      SELECT track_id, name, position FROM artist_split WHERE trim(name) <> '';
    `,
  },
  {
    version: 12,
    name: 'track-genres',
    sql: `ALTER TABLE tracks ADD COLUMN genre TEXT;`,
  },
  {
    version: 13,
    name: 'manual-track-lyrics',
    sql: `
      CREATE TABLE track_lyrics (track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, lyrics TEXT NOT NULL);
      CREATE TRIGGER sync_track_lyrics_insert AFTER INSERT ON track_lyrics BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER sync_track_lyrics_update AFTER UPDATE ON track_lyrics BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER sync_track_lyrics_delete AFTER DELETE ON track_lyrics BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
    `,
  },
  {
    version: 14,
    name: 'recording-identities',
    sql: `CREATE TABLE recording_identities (
      track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      recording_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      duration_sec REAL NOT NULL
    );
    CREATE TRIGGER sync_recording_identity_insert AFTER INSERT ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
    CREATE TRIGGER sync_recording_identity_update AFTER UPDATE ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
    CREATE TRIGGER sync_recording_identity_delete AFTER DELETE ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;`,
  },
  {
    version: 15,
    name: 'repair-recording-identities',
    sql: `
      CREATE TRIGGER IF NOT EXISTS sync_recording_identity_insert AFTER INSERT ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER IF NOT EXISTS sync_recording_identity_update AFTER UPDATE ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
      CREATE TRIGGER IF NOT EXISTS sync_recording_identity_delete AFTER DELETE ON recording_identities BEGIN UPDATE sync_metadata SET revision = revision + 1, modified_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = 1; END;
    `,
  },
  {
    version: 16,
    name: 'repair-unique-constraints',
    sql: `
      UPDATE listening_events AS event SET
        seconds = (SELECT MAX(seconds) FROM listening_events WHERE track_id = event.track_id AND occurred_at = event.occurred_at),
        plays = (SELECT MAX(plays) FROM listening_events WHERE track_id = event.track_id AND occurred_at = event.occurred_at)
      WHERE id IN (SELECT MIN(id) FROM listening_events GROUP BY track_id, occurred_at);
      DELETE FROM listening_events WHERE id NOT IN (SELECT MIN(id) FROM listening_events GROUP BY track_id, occurred_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_listening_events_track_time_unique ON listening_events(track_id, occurred_at);
      DELETE FROM track_artists WHERE rowid NOT IN (SELECT MIN(rowid) FROM track_artists GROUP BY track_id, name);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_track_artists_track_name_unique ON track_artists(track_id, name);
    `,
  },
  {
    version: 17,
    name: 'reset-listening-statistics',
    sql: `DELETE FROM listening_events;`,
  },
  { version: 18, name: 'sync-listening-statistics', sql: LISTENING_SYNC_SQL },
  { version: 19, name: 'share-playlist-covers', sql: `
    DROP TRIGGER realtime_playlist_insert;
    DROP TRIGGER realtime_playlist_update;
    DROP TRIGGER realtime_membership_insert;
    DROP TRIGGER realtime_membership_update;
    DROP TRIGGER realtime_membership_delete;
    DROP TRIGGER realtime_track_update;
    CREATE TRIGGER realtime_playlist_insert AFTER INSERT ON playlists BEGIN
      UPDATE playlists SET sync_id=coalesce(NEW.sync_id,lower(hex(randomblob(16)))) WHERE id=NEW.id;
      ${put(playlistQuery + ' WHERE p.id=NEW.id')}
    END;
    CREATE TRIGGER realtime_playlist_update AFTER UPDATE ON playlists WHEN NEW.sync_id IS NOT NULL BEGIN ${put(playlistQuery + ' WHERE p.id=NEW.id')} END;
    ${['INSERT','UPDATE','DELETE'].map((event) => `CREATE TRIGGER realtime_membership_${event.toLowerCase()} AFTER ${event} ON playlist_tracks BEGIN ${put(playlistQuery + ` WHERE p.id=${event === 'DELETE' ? 'OLD' : 'NEW'}.playlist_id`)} END;`).join('')}
    CREATE TRIGGER realtime_track_update AFTER UPDATE ON tracks BEGIN
      ${put("SELECT 'favorite',f.track_id,json_object('track',json_object('id',t.id,'source',t.source,'source_id',CASE WHEN t.source='local' THEN 'local-unavailable:'||t.id ELSE t.source_id END,'title',t.title,'artist',t.artist,'album',t.album,'duration_sec',t.duration_sec,'artwork_url',CASE WHEN t.artwork_url LIKE 'http://%' OR t.artwork_url LIKE 'https://%' THEN t.artwork_url ELSE '' END,'genre',t.genre),'added_at',f.added_at) FROM favorites f JOIN tracks t ON t.id=f.track_id WHERE f.track_id=NEW.id")}
      ${put(playlistQuery + ' WHERE EXISTS(SELECT 1 FROM playlist_tracks pt WHERE pt.playlist_id=p.id AND pt.track_id=NEW.id)')}
    END;
    ${put(playlistQuery)}
  ` },
  { version: 20, name: 'sync-canvas-videos', sql: CANVAS_SYNC_SQL },
];

export const LATEST_VERSION = migrations[migrations.length - 1].version;
