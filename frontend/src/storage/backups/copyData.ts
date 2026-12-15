import type { Db } from '@/database/types';

/** Ordem respeita as FKs. Colunas fixas: não confiamos no schema do arquivo importado. */
const TABLES: { name: string; cols: string[] }[] = [
  { name: 'tracks', cols: ['id', 'source', 'source_id', 'title', 'artist', 'album', 'duration_sec', 'artwork_url', 'genre'] },
  { name: 'recording_identities', cols: ['track_id', 'provider', 'recording_id', 'title', 'artist', 'duration_sec'] },
  { name: 'track_lyrics', cols: ['track_id', 'lyrics'] },
  { name: 'track_canvas', cols: ['track_id', 'video_id'] },
  { name: 'downloads', cols: ['track_id', 'local_path', 'downloaded_at'] },
  { name: 'playlists', cols: ['id', 'name', 'description', 'created_at', 'updated_at', 'cover_url', 'pinned', 'sync_id'] },
  { name: 'playlist_tracks', cols: ['id', 'playlist_id', 'track_id', 'position', 'added_at'] },
  { name: 'favorites', cols: ['track_id', 'added_at'] },
  { name: 'history', cols: ['id', 'track_id', 'played_at'] },
  { name: 'listening_events', cols: ['id', 'track_id', 'occurred_at', 'seconds', 'plays'] },
  { name: 'settings', cols: ['key', 'value'] },
];

/** Restaura a biblioteca e preserva as audições locais numa única transação. */
export async function copyAllData(source: Db, target: Db, beforeReplace?: () => Promise<void>): Promise<void> {
  // lê tudo antes de abrir a transação no destino
  const data = new Map<string, Record<string, string | number | null>[]>();
  for (const t of TABLES) {
    data.set(t.name, await source.getAllAsync(`SELECT ${t.cols.join(', ')} FROM ${t.name}`));
  }

  await target.withTransactionAsync(async () => {
    await beforeReplace?.();
    // Os eventos históricos são agregados por faixa e minuto. Em caso de sobreposição
    // entre snapshots antigos, o máximo evita voltar a somar o mesmo evento.
    const localEvents = await target.getAllAsync<{ track_id: string; occurred_at: number; seconds: number; plays: number }>(
      'SELECT track_id, occurred_at, seconds, plays FROM listening_events');
    const localTracks = await target.getAllAsync<Record<string, string | number | null>>(
      `SELECT id, source, source_id, title, artist, album, duration_sec, artwork_url, genre
       FROM tracks WHERE id IN (SELECT DISTINCT track_id FROM listening_events)`);
    const localIdentities = await target.getAllAsync<{ track_id: string; provider: string; recording_id: string; title: string; artist: string; duration_sec: number }>(
      'SELECT track_id, provider, recording_id, title, artist, duration_sec FROM recording_identities');
    for (const t of [...TABLES].reverse()) await target.runAsync(`DELETE FROM ${t.name}`);
    for (const t of TABLES) {
      const sql = `INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES (${t.cols.map(() => '?').join(', ')})`;
      for (const row of data.get(t.name)!) {
        await target.runAsync(sql, ...t.cols.map((c) => row[c] ?? null));
      }
    }
    const columns = TABLES[0].cols;
    for (const row of localTracks) {
      await target.runAsync(`INSERT OR IGNORE INTO tracks (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        ...columns.map((column) => row[column] ?? null));
      if (typeof row.genre === 'string' && row.genre.trim()) {
        await target.runAsync("UPDATE tracks SET genre = ? WHERE id = ? AND (genre IS NULL OR trim(genre) = '')", row.genre, row.id);
      }
    }
    for (const identity of localIdentities) {
      await target.runAsync(`INSERT OR IGNORE INTO recording_identities(track_id, provider, recording_id, title, artist, duration_sec)
        SELECT id, ?, ?, ?, ?, ? FROM tracks WHERE id = ?`, identity.provider, identity.recording_id, identity.title, identity.artist, identity.duration_sec, identity.track_id);
    }
    for (const event of localEvents) {
      await target.runAsync(`INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)
        ON CONFLICT(track_id, occurred_at) DO UPDATE SET
          seconds = MAX(listening_events.seconds, excluded.seconds), plays = MAX(listening_events.plays, excluded.plays)`,
      event.track_id, event.occurred_at, event.seconds, event.plays);
    }
  });
}
