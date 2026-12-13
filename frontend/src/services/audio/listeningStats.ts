import { getDb, settingsRepo, tracksRepo } from '@/database';
import type { Track } from '@/types';

let writes: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

export function subscribeListeningStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyListeningStatsChanged(): void {
  listeners.forEach((listener) => listener());
}

export function queueListeningWrite(action: () => Promise<void>): Promise<void> {
  const pending = writes.then(action);
  writes = pending.catch((error: unknown) => { console.warn('[stats] Could not save listening data', error); });
  return pending;
}

export function recordListeningTime(track: Track, seconds: number, at: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  void queueListeningWrite(async () => {
    const db = await getDb();
    if (!(await settingsRepo.loadSettings(db)).historyEnabled) return;
    await db.runAsync(
      'INSERT INTO tracks(id, source, source_id, title, artist, album, duration_sec, artwork_url, genre) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET genre = COALESCE(NULLIF(trim(excluded.genre), \'\'), tracks.genre)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl, track.genre ?? null,
    );
    if (track.artistChannels?.length) {
      const row = await db.getFirstAsync<{ artist: string }>('SELECT artist FROM tracks WHERE id = ?', track.id);
      if (row) await tracksRepo.saveTrackChannelCredits(db, track, row.artist);
    }
    // Divide o intervalo pelas fronteiras de minuto, incluindo mudanças de dia e de hora.
    let remaining = seconds * 1000;
    let end = at;
    while (remaining > 0) {
      const bucket = Math.floor((end - 0.001) / 60000) * 60000;
      const portion = Math.min(remaining, end - bucket);
      if (portion <= 0) break;
      await db.runAsync(`INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, 0)
        ON CONFLICT(track_id, occurred_at) DO UPDATE SET seconds = seconds + excluded.seconds`,
      track.id, bucket, portion / 1000);
      remaining -= portion;
      end -= portion;
    }
    notifyListeningStatsChanged();
  }).catch(() => {});
}

export function waitForListeningWrites(): Promise<void> {
  return writes;
}
