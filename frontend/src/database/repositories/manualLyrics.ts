import type { Db } from '../types';
import type { Track } from '@/types';
import type { Lyrics } from '@/services/lyrics';
import { isValidLyrics } from './lyrics';
import { upsertTrack } from './tracks';

export async function getManualLyrics(db: Db, trackId: string): Promise<Lyrics | null> {
  const row = await db.getFirstAsync<{ lyrics: string }>('SELECT lyrics FROM track_lyrics WHERE track_id = ?', trackId);
  if (!row) return null;
  try { const lyrics = JSON.parse(row.lyrics) as Lyrics; return isValidLyrics(lyrics) ? lyrics : null; }
  catch { return null; }
}

export async function saveManualLyrics(db: Db, track: Track, lyrics: Lyrics, onlyIfMissing = false): Promise<void> {
  if (!isValidLyrics(lyrics)) throw new Error('Invalid lyrics');
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ id: string }>('SELECT id FROM tracks WHERE id = ?', track.id);
    if (!existing) await upsertTrack(db, track);
    await db.runAsync(`INSERT INTO track_lyrics (track_id, lyrics) VALUES (?, ?) ON CONFLICT(track_id) DO ${onlyIfMissing ? 'NOTHING' : 'UPDATE SET lyrics = excluded.lyrics'}`,
      track.id, JSON.stringify(lyrics));
  });
}
