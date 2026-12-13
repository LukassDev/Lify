import type { HistoryEntry, Track } from '@/types';
import type { Db } from '../types';
import { rowToTrack, upsertTrack, type TrackRow } from './tracks';

const MAX_HISTORY = 500;

export async function recordPlay(db: Db, track: Track, at = Date.now()): Promise<void> {
  await db.withTransactionAsync(async () => {
    await upsertTrack(db, track);
    await db.runAsync('INSERT INTO history (track_id, played_at) VALUES (?, ?)', track.id, at);
    await db.runAsync(`INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, 0, 1)
      ON CONFLICT(track_id, occurred_at) DO UPDATE SET plays = plays + 1`, track.id, Math.floor(at / 60000) * 60000);
    await db.runAsync(
      `DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY played_at DESC, id DESC LIMIT ${MAX_HISTORY})`);
  });
}

export async function listHistory(db: Db, limit = 100): Promise<HistoryEntry[]> {
  const rows = await db.getAllAsync<TrackRow & { played_at: number }>(
    `SELECT t.*, h.played_at FROM history h JOIN tracks t ON t.id = h.track_id
     ORDER BY h.played_at DESC, h.id DESC LIMIT ?`, limit);
  return rows.map((r) => ({ track: rowToTrack(r), playedAt: r.played_at }));
}

export async function clearHistory(db: Db): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM history');
  });
}
