import { fetchLyricsFind } from './lyricsFind';
import { getDeviceDb } from '@/database/device';
import { getDb } from '@/database';
import { getManualLyrics, saveManualLyrics } from '@/database/repositories/manualLyrics';
import { getLegacyManualLyrics, getLyrics, saveLyrics, type SavedLyrics } from '@/database/repositories/lyrics';
import type { Track } from '@/types';
import { fetchLyrics, lyricsQueryKey, type LyricsQuery } from './lyrics';

export function trackLyricsQuery(track: Track, duration = track.durationSec ?? 0): LyricsQuery {
  return { title: track.title, artist: track.artist, duration };
}

async function selectedLyrics(track: Track) {
  const db = await getDb();
  const selected = await getManualLyrics(db, track.id);
  if (selected) return selected;
  const legacy = await getLegacyManualLyrics(await getDeviceDb(), track.id);
  if (!legacy) return null;
  await saveManualLyrics(db, track, legacy, true);
  return getManualLyrics(db, track.id);
}

export async function loadTrackLyrics(track: Track, duration: number, signal?: AbortSignal) {
  const selected = await selectedLyrics(track);
  if (selected) return selected;
  const query = trackLyricsQuery(track, duration);
  const db = await getDeviceDb();
  const saved = await getLyrics(db, track.id, query);
  if (saved?.lyrics) return saved.lyrics;
  const lyrics = await fetchLyrics(query, signal, fetchLyricsFind);
  const latestSelection = await getManualLyrics(await getDb(), track.id);
  if (latestSelection) return latestSelection;
  if (!signal?.aborted && lyrics) {
    await saveLyrics(db, track.id, { signature: lyricsQueryKey(query), lyrics });
  }
  return lyrics;
}

/** A lyrics outage must not discard a successfully downloaded audio file. */
export async function prepareDownloadedLyrics(track: Track, signal?: AbortSignal): Promise<SavedLyrics | undefined> {
  try {
    const query = trackLyricsQuery(track);
    const selected = await selectedLyrics(track);
    if (selected) return { signature: lyricsQueryKey(query), lyrics: selected };
    const saved = await getLyrics(await getDeviceDb(), track.id, query);
    if (saved?.lyrics) return saved;
    const lyrics = await fetchLyrics(query, signal, fetchLyricsFind);
    if (signal?.aborted) return undefined;
    return { signature: lyricsQueryKey(query), lyrics };
  } catch (error) {
    if (!signal?.aborted) console.warn('[lyrics] Could not download lyrics', error);
    return undefined;
  }
}
