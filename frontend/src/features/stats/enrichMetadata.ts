import { getDb, settingsRepo } from '@/database';
import { getDeviceState, setDeviceState } from '@/database/device';
import { getStreamServerUrl } from '@/services/catalog/server';
import { notifyListeningStatsChanged } from '@/services/audio/listeningStats';
import { isMissingArtist } from '@/utils/artist';

const RETRY_AFTER = 7 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 3;
let running: Promise<void> | null = null;
let nextScanAt = 0;
let scanOffset = 0;

/** Resolve apenas correspondências inequívocas, com limite por visita e cache negativa. */
export function enrichStatsMetadata(): Promise<void> {
  if (running) return running;
  if (Date.now() < nextScanAt) return Promise.resolve();
  nextScanAt = Date.now() + 60000;
  running = (async () => {
    const db = await getDb();
    const base = getStreamServerUrl(await settingsRepo.loadSettings(db));
    const tracks = await db.getAllAsync<{ id: string; title: string; artist: string; duration_sec: number }>(`
      SELECT t.id, t.title, t.artist, t.duration_sec FROM tracks t
      WHERE t.duration_sec > 0 AND EXISTS (SELECT 1 FROM listening_events e WHERE e.track_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM recording_identities r WHERE r.track_id = t.id
          AND r.title = t.title AND r.artist = t.artist AND r.duration_sec = t.duration_sec)
      ORDER BY (SELECT MAX(occurred_at) FROM listening_events WHERE track_id = t.id) DESC LIMIT 100 OFFSET ?`, scanOffset);
    if (!tracks.length && scanOffset) { scanOffset = 0; return; }
    let attempted = 0;
    let processed = 0;
    for (const track of tracks) {
      processed += 1;
      if (!track.title.trim() || isMissingArtist(track.artist)) continue;
      const cacheKey = `statsMetadata:v1:${track.id}`;
      const signature = JSON.stringify([track.title, track.artist, track.duration_sec]);
      const previous = await getDeviceState<{ signature: string; checkedAt: number } | null>(cacheKey, null);
      if (previous?.signature === signature && Date.now() - previous.checkedAt < RETRY_AFTER) continue;
      if (attempted++ >= BATCH_SIZE) { processed -= 1; break; }
      const params = new URLSearchParams({ title: track.title, artist: track.artist, duration: String(track.duration_sec) });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(`${base}/metadata/recording?${params}`, { signal: controller.signal });
        if (!response.ok) break;
        const data = await response.json() as { recording?: { recordingId?: unknown; genre?: unknown } | null };
        const record = data.recording;
        if (typeof record?.recordingId === 'string' && /^\d+$/.test(record.recordingId)) {
          await db.runAsync(`INSERT INTO recording_identities(track_id, provider, recording_id, title, artist, duration_sec)
            SELECT id, 'itunes', ?, title, artist, duration_sec FROM tracks
            WHERE id = ? AND title = ? AND artist = ? AND duration_sec = ?
            ON CONFLICT(track_id) DO UPDATE SET provider = excluded.provider, recording_id = excluded.recording_id,
              title = excluded.title, artist = excluded.artist, duration_sec = excluded.duration_sec`,
          record.recordingId, track.id, track.title, track.artist, track.duration_sec);
          if (typeof record.genre === 'string' && record.genre.trim()) {
            await db.runAsync(`UPDATE tracks SET genre = ? WHERE id = ? AND title = ? AND artist = ? AND duration_sec = ?
              AND (genre IS NULL OR trim(genre) = '')`, record.genre.trim(), track.id, track.title, track.artist, track.duration_sec);
          }
          notifyListeningStatsChanged();
        }
        await setDeviceState(cacheKey, { signature, checkedAt: Date.now() });
      } catch { break; } finally { clearTimeout(timer); }
    }
    // Os metadados encontrados deixam de aparecer na consulta, por isso só
    // avançamos para a próxima página quando esta não contém trabalho pendente.
    if (attempted === 0) scanOffset = tracks.length < 100 ? 0 : scanOffset + processed;
    else scanOffset = 0;
  })().finally(() => { running = null; });
  return running;
}
