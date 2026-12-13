import type { Track } from '@/types';
import { getDb, settingsRepo, tracksRepo } from '@/database';
import { getStreamServerUrl } from '@/services/catalog/server';
import { catalog } from '@/services/catalog';
import { usePlayerStore } from '@/services/audio/store';
import { notifyLibraryRestored } from '@/utils/libraryEvents';
import { getDeviceState, setDeviceState } from '@/database/device';
import { exactVideoArtist, matchArtist } from './trackArtistMatch';
import { usePersonalMixStore } from '@/features/playlists/personalMixStore';
import { isMissingArtist } from '@/utils/artist';
import { AppState } from 'react-native';

type LookupResult = 'checked' | 'unavailable' | 'offline' | 'budget';
const SCAN_LIMIT = 12;
const NEGATIVE_TTL = 7 * 24 * 60 * 60 * 1000;
let scanAttempts = 0;
let nextBatchTimer: ReturnType<typeof setTimeout> | null = null;
let resumeSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
const pending = new Map<string, Promise<LookupResult>>();
const retryAfter = new Map<string, number>();
const pendingDurations = new Set<string>();
let searchQueue: Promise<void> = Promise.resolve();
let libraryScan: Promise<void> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function refreshLibrarySoon(): void {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    notifyLibraryRestored();
  }, 1000);
}

function scheduleNextArtistBatch(delayMs = 60000): void {
  if (nextBatchTimer || resumeSubscription) return;
  nextBatchTimer = setTimeout(() => {
    nextBatchTimer = null;
    scanAttempts = 0;
    const run = () => { void enrichSavedTrackArtists().catch((error: unknown) => console.warn('[metadata] Could not continue artist scan', error)); };
    if (AppState.currentState === 'background' || AppState.currentState === 'inactive') {
      resumeSubscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return;
        resumeSubscription?.remove();
        resumeSubscription = null;
        run();
      });
    } else run();
  }, delayMs);
}

export function enrichSavedTrackArtists(): Promise<void> {
  if (libraryScan) return libraryScan;
  libraryScan = (async () => {
    const tracks = await tracksRepo.listTracksWithoutArtist(await getDb());
    let needsRetry = false;
    for (const track of tracks) {
      const result = await enrichTrackArtist(track, true);
      if (result === 'budget') { scheduleNextArtistBatch(); break; }
      if (result === 'offline') { needsRetry = true; break; }
      if (result === 'unavailable') needsRetry = true;
    }
    if (needsRetry) scheduleNextArtistBatch(10 * 60 * 1000);
  })().finally(() => { libraryScan = null; });
  return libraryScan;
}

/** Include tracks restored while another library scan was already running. */
export async function scanRestoredTrackArtists(): Promise<void> {
  if (libraryScan) await libraryScan;
  await enrichSavedTrackArtists();
}

function syncQueueArtist(track: Track, artist: string): void {
  const state = usePlayerStore.getState();
  let changed = false;
  const replacements = new Map<Track, Track>();
  const items = state.queue.items.map((item) => {
    if (item.id !== track.id || item.title !== track.title || !isMissingArtist(item.artist)) return item;
    changed = true;
    const updated = { ...item, artist };
    replacements.set(item, updated);
    return updated;
  });
  if (changed) state.set({ queue: {
    ...state.queue, items,
    shuffleSource: state.queue.shuffleSource?.map((item) => replacements.get(item) ?? item),
  } });
}

/** Metadata from the local player provides a reliable duration without uploading audio. */
export function rememberTrackDuration(track: Track, duration: number): void {
  if ((track.durationSec != null && track.durationSec > 0) || !Number.isFinite(duration) || duration <= 0 || pendingDurations.has(track.id)) return;
  pendingDurations.add(track.id);
  const durationSec = Math.round(duration);
  void (async () => {
    const db = await getDb();
    const update = await db.runAsync('UPDATE tracks SET duration_sec = ? WHERE id = ? AND (duration_sec IS NULL OR duration_sec <= 0)', durationSec, track.id);
    const state = usePlayerStore.getState();
    const patch = (item: Track) => item.id === track.id && !(item.durationSec && item.durationSec > 0) ? { ...item, durationSec } : item;
    if (state.queue.items.some((item) => item.id === track.id && !(item.durationSec && item.durationSec > 0))) {
      state.set({ queue: { ...state.queue, items: state.queue.items.map(patch), shuffleSource: state.queue.shuffleSource?.map(patch) } });
    }
    if (update.changes > 0) refreshLibrarySoon();
    const ongoing = pending.get(track.id);
    if (ongoing) await ongoing;
    retryAfter.delete(track.id);
    const current = usePlayerStore.getState().queue.items.find((item) => item.id === track.id);
    if (current && isMissingArtist(current.artist)) void enrichTrackArtist({ ...current, durationSec });
  })().catch((error: unknown) => console.warn('[metadata] Could not store duration', error))
    .finally(() => { pendingDurations.delete(track.id); });
}

/** User corrections are persisted, update active queues and participate in normal backups/sync. */
export async function setTrackArtist(track: Track, value: string): Promise<void> {
  const artist = value.trim();
  if (isMissingArtist(artist)) throw new Error('Artist must not be empty');
  const db = await getDb();
  const result = await db.runAsync('UPDATE tracks SET artist = ? WHERE id = ?', artist, track.id);
  if (!result.changes) await tracksRepo.upsertTrack(db, { ...track, artist });
  const state = usePlayerStore.getState();
  const update = (item: Track) => item.id === track.id ? { ...item, artist } : item;
  state.set({ queue: { ...state.queue, items: state.queue.items.map(update),
    shuffleSource: state.queue.shuffleSource?.map(update) } });
  const mix = usePersonalMixStore.getState();
  if (mix.tracks.some((item) => item.id === track.id)) usePersonalMixStore.setState({ tracks: mix.tracks.map(update) });
  retryAfter.delete(track.id);
  refreshLibrarySoon();
}

async function lookupExactYoutubeArtist(track: Track): Promise<string | null> {
  if (track.source !== 'youtube' || !/^[\w-]{11}$/.test(track.sourceId)) return null;
  const base = getStreamServerUrl(await settingsRepo.loadSettings(await getDb()));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${base}/catalog/related/${encodeURIComponent(track.sourceId)}?seed=1`, { signal: controller.signal });
    if (!response.ok) throw new Error('YouTube metadata unavailable');
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid YouTube metadata');
    return exactVideoArtist(track.sourceId, rows);
  } finally { clearTimeout(timer); }
}

async function searchMusicBrainz(track: Track): Promise<string | null> {
  if (track.durationSec == null || track.durationSec <= 0) return null;
  const base = getStreamServerUrl(await settingsRepo.loadSettings(await getDb()));
  const params = new URLSearchParams({ title: track.title, duration: String(track.durationSec) });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${base}/metadata/artist?${params}`, { signal: controller.signal });
    if (!response.ok) throw new Error('Artist metadata unavailable');
    const data = await response.json() as { artist?: unknown };
    return typeof data.artist === 'string' && data.artist.trim() ? data.artist.trim() : null;
  } finally { clearTimeout(timeout); }
}

export function enrichTrackArtist(track: Track, background = false): Promise<LookupResult> {
  if (!isMissingArtist(track.artist) || !track.title.trim()) return Promise.resolve('checked');
  const existing = pending.get(track.id);
  if (existing) return existing;
  if ((retryAfter.get(track.id) ?? 0) > Date.now()) return Promise.resolve('unavailable');
  const task = searchQueue.then(async () => {
    let catalogUnavailable = false;
    let attemptSignature: string | null = null;
    try {
      const db = await getDb();
      const saved = await db.getFirstAsync<{ artist: string; title: string }>(
        'SELECT artist, title FROM tracks WHERE id = ?', track.id,
      );
      if (saved && !isMissingArtist(saved.artist)) { if (saved.title === track.title) syncQueueArtist(track, saved.artist.trim()); return 'checked' as const; }
      if (saved && saved.title !== track.title) return 'checked' as const;
      const key = 'artistLookup:v3:' + track.id;
      const signature = JSON.stringify([track.title, track.durationSec, track.source, track.sourceId]);
      attemptSignature = signature;
      const previous = await getDeviceState<{ signature: string; checkedAt: number; retryAfter?: number } | null>(key, null);
      if (previous?.signature === signature && previous.retryAfter && previous.retryAfter > Date.now()) return 'unavailable' as const;
      if (previous?.signature === signature && Date.now() - previous.checkedAt < NEGATIVE_TTL) return 'checked' as const;
      if (background && scanAttempts >= SCAN_LIMIT) return 'budget' as const;
      if (background) scanAttempts += 1;
      let artist: string | null = null;
      try { artist = await lookupExactYoutubeArtist(track); } catch { /* Continue with title search. */ }
      if (!artist) {
        try { artist = matchArtist(track, await catalog.search(track.title)); }
        catch { catalogUnavailable = true; }
      }
      if (!artist) artist = await searchMusicBrainz(track);
      if (!artist && catalogUnavailable) throw new Error('Artist search unavailable');
      if (!artist) {
        await setDeviceState(key, { signature, checkedAt: Date.now() });
        return 'checked' as const;
      }
      const update = await db.runAsync(
        "UPDATE tracks SET artist = ? WHERE id = ? AND title = ? AND lower(trim(coalesce(artist, ''))) IN ('', 'unknown artist', 'artista desconhecido')",
        artist, track.id, track.title,
      );
      if (!saved) syncQueueArtist(track, artist);
      if (update.changes > 0) {
        syncQueueArtist(track, artist);
        refreshLibrarySoon();
      } else {
        const current = await db.getFirstAsync<{ artist: string; title: string }>('SELECT artist, title FROM tracks WHERE id = ?', track.id);
        if (current && !isMissingArtist(current.artist) && current.title === track.title) syncQueueArtist(track, current.artist.trim());
      }
      await setDeviceState(key, { signature, checkedAt: Date.now() });
      return 'checked' as const;
    } catch {
      // Keep the original metadata when the catalog is unavailable.
      retryAfter.set(track.id, Date.now() + 10 * 60 * 1000);
      if (!catalogUnavailable && attemptSignature) {
        await setDeviceState('artistLookup:v3:' + track.id, { signature: attemptSignature, checkedAt: 0, retryAfter: Date.now() + 10 * 60 * 1000 }).catch(() => {});
      }
      return catalogUnavailable ? 'offline' as const : 'unavailable' as const;
    } finally {
      pending.delete(track.id);
    }
  });
  searchQueue = task.then(() => {});
  pending.set(track.id, task);
  return task;
}
