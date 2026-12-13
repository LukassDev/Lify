import type { Db } from '../types';
import { lyricsQueryKey, type Lyrics, type LyricsQuery } from '../../services/lyrics';

export interface SavedLyrics {
  signature: string;
  lyrics: Lyrics | null;
  manualSignature?: string;
}

/** Device state persists across restarts and stays out of cloud library backups. */
export async function saveLyrics(db: Db, trackId: string, value: SavedLyrics): Promise<void> {
  await db.runAsync(
    'INSERT INTO device_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    `lyrics:${trackId}`, JSON.stringify(value),
  );
}

export async function getLyrics(db: Db, trackId: string, query: LyricsQuery): Promise<SavedLyrics | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM device_state WHERE key = ?', `lyrics:${trackId}`);
  if (!row) return null;
  try {
    const value = JSON.parse(row.value) as SavedLyrics;
    if (value.signature !== lyricsQueryKey(query)
      && value.manualSignature !== lyricsQueryKey({ ...query, duration: 0 })) return null;
    if (value.lyrics === null || isValidLyrics(value.lyrics)) return value;
  } catch { /* Ignore corrupt stored data and allow a fresh lookup. */ }
  return null;
}

export async function removeLyrics(db: Db, trackId: string): Promise<void> {
  await db.runAsync('DELETE FROM device_state WHERE key = ?', `lyrics:${trackId}`);
}

export function isValidLyrics(lyrics: Lyrics | null | undefined): lyrics is Lyrics {
  if (lyrics?.kind === 'plain') return typeof lyrics.text === 'string' && !!lyrics.text.trim();
  return lyrics?.kind === 'synced' && Array.isArray(lyrics.lines) && lyrics.lines.length > 0
    && lyrics.lines.every((line) => Number.isFinite(line.time) && line.time >= 0 && typeof line.text === 'string')
    && lyrics.lines.every((line, index) => index === 0 || line.time >= lyrics.lines[index - 1].time);
}

/** Read a prior user-selected association even if its old metadata signature changed. */
export async function getLegacyManualLyrics(db: Db, trackId: string): Promise<Lyrics | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM device_state WHERE key = ?', `lyrics:${trackId}`);
  if (!row) return null;
  try {
    const value = JSON.parse(row.value) as SavedLyrics;
    return typeof value?.manualSignature === 'string' && isValidLyrics(value.lyrics) ? value.lyrics : null;
  } catch { return null; }
}
