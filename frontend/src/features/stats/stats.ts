import type { TrackRow } from '@/database/repositories/tracks';
import type { Db } from '@/database/types';
import { isMissingArtist, splitArtistCredits } from '@/utils/artist';

import { normalizeCatalogName, officialArtistChannel } from '@/services/catalog/artistNames';

function artistName(name: string) {
  return officialArtistChannel(name)?.name ?? name.trim().normalize('NFKC');
}

export function artistCredits(credit: string) {
  return [...new Set(splitArtistCredits(credit).filter((name) => !isMissingArtist(name)).map(artistName))];
}

export function statsArtistKey(name: string, artistId?: string | null) {
  const id = officialArtistChannel(name)?.id ?? artistId;
  return id ? `id:${id}` : `name:${normalizeCatalogName(name)}`;
}

export function listeningDuration(seconds: number) {
  return seconds > 0 && seconds < 60
    ? { value: Math.max(1, Math.round(seconds)), unit: 'stats.secondsShort' as const }
    : { value: Math.round(seconds / 60), unit: 'stats.minutesShort' as const };
}

export type StatsPeriod = 'today' | 'week' | 'month' | 'year' | 'all';
export interface StatsTrack extends TrackRow {
  seconds: number; plays: number; artistKeys?: string[];
  recording_provider?: string | null; recording_id?: string | null;
}
export interface ListeningStats {
  seconds: number; plays: number; tracks: StatsTrack[];
  artists: { imageUrl?: string; artistId?: string; handle?: string; videoId?: string; name: string; seconds: number; plays: number }[];
  albums: { trackId: string; artworkUrl: string; name: string; artist: string; seconds: number }[];
  genres: { name: string; seconds: number; plays: number; tracks: number }[];
  days: { date: string; seconds: number; plays: number }[];
  hours: { hour: number; seconds: number }[];
}

export function periodBounds(period: StatsPeriod, now = new Date()): { start: number; end: number } {
  const end = now.getTime() + 1;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (period === 'month') start.setDate(1);
  if (period === 'year') { start.setDate(1); start.setMonth(0); }
  if (period === 'all') return { start: 0, end };
  return { start: start.getTime(), end };
}

export async function loadListeningStats(db: Db, start: number, end: number): Promise<ListeningStats> {
  const loadTracks = async (): Promise<StatsTrack[]> => {
    try {
      return await db.getAllAsync<StatsTrack>(`SELECT t.id, t.source, t.source_id, t.title, t.artist, t.album, t.genre, t.artwork_url, t.duration_sec,
        r.provider AS recording_provider, r.recording_id,
        SUM(e.seconds) AS seconds, SUM(e.plays) AS plays FROM listening_events e
        JOIN tracks t ON t.id = e.track_id LEFT JOIN recording_identities r ON r.track_id = t.id
          AND r.title = t.title AND r.artist = t.artist AND r.duration_sec = t.duration_sec
        WHERE e.occurred_at >= ? AND e.occurred_at < ?
        GROUP BY t.id ORDER BY seconds DESC, plays DESC, t.title ASC`, start, end);
    } catch (error) {
      // Durante uma atualização de desenvolvimento a ligação aberta pode ainda
      // ter o esquema anterior. Os eventos continuam disponíveis sem esta tabela.
      const message = error instanceof Error ? error.message : String(error);
      if (!/no such table:\s*(?:main\.)?recording_identities\b|no such column:\s*r\.(?:title|artist|duration_sec)\b/i.test(message)) throw error;
      return db.getAllAsync<StatsTrack>(`SELECT t.id, t.source, t.source_id, t.title, t.artist, t.album, t.genre, t.artwork_url, t.duration_sec,
        SUM(e.seconds) AS seconds, SUM(e.plays) AS plays FROM listening_events e
        JOIN tracks t ON t.id = e.track_id WHERE e.occurred_at >= ? AND e.occurred_at < ?
        GROUP BY t.id ORDER BY seconds DESC, plays DESC, t.title ASC`, start, end);
    }
  };
  const [rawTracks, days, hours, portraits] = await Promise.all([
    loadTracks(),
    db.getAllAsync<{ date: string; seconds: number; plays: number }>(`SELECT
      strftime('%Y-%m-%d', e.occurred_at / 1000, 'unixepoch', 'localtime') AS date,
      SUM(e.seconds) AS seconds, SUM(e.plays) AS plays FROM listening_events e
      WHERE e.occurred_at >= ? AND e.occurred_at < ? GROUP BY date ORDER BY date`, start, end),
    db.getAllAsync<{ hour: number; seconds: number }>(`SELECT
      CAST(strftime('%H', e.occurred_at / 1000, 'unixepoch', 'localtime') AS INTEGER) AS hour,
      SUM(e.seconds) AS seconds FROM listening_events e WHERE e.occurred_at >= ? AND e.occurred_at < ?
      GROUP BY hour ORDER BY hour`, start, end),
    db.getAllAsync<{ track_id: string; name: string; image_url: string | null; artist_id: string | null }>(`SELECT a.track_id, a.name, a.image_url, a.artist_id
      FROM track_artists a
      WHERE NULLIF(a.image_url, '') IS NOT NULL OR NULLIF(a.artist_id, '') IS NOT NULL`),
  ]);
  const saved = new Map(portraits.map(row => [JSON.stringify([row.track_id, normalizeCatalogName(row.name)]), row]));
  const idsByName = new Map<string, Set<string>>();
  for (const row of portraits) {
    if (!row.artist_id?.trim()) continue;
    const name = normalizeCatalogName(row.name);
    const ids = idsByName.get(name) ?? new Set<string>();
    ids.add(row.artist_id.trim());
    idsByName.set(name, ids);
  }
  const artistIdFor = (trackId: string, credit: string) => {
    const direct = saved.get(JSON.stringify([trackId, normalizeCatalogName(credit)]))?.artist_id?.trim();
    if (direct) return direct;
    const candidates = idsByName.get(normalizeCatalogName(credit));
    return candidates?.size === 1 ? candidates.values().next().value : undefined;
  };
  // IDs diferentes podem referir-se à mesma fonte; não juntar versões apenas pelo título.
  const bySource = new Map<string, StatsTrack>();
  const identityBySource = new Map<string, string>();
  for (const track of rawTracks) {
    if (track.source && track.source_id && track.recording_provider && track.recording_id) {
      const sourceKey = `${track.source}\n${track.source_id}`;
      const identity = `recording:${track.recording_provider}:${track.recording_id}`;
      const previous = identityBySource.get(sourceKey);
      identityBySource.set(sourceKey, previous && previous !== identity ? '' : identity);
    }
  }
  for (const track of rawTracks) {
    const sourceKey = track.source && track.source_id ? `${track.source}\n${track.source_id}` : track.id;
    const key = track.recording_provider && track.recording_id ? `recording:${track.recording_provider}:${track.recording_id}`
      : identityBySource.get(sourceKey) || sourceKey;
    const existing = bySource.get(key);
    if (existing) { existing.seconds += track.seconds; existing.plays += track.plays; }
    else bySource.set(key, { ...track });
  }
  const tracks = [...bySource.values()].sort((a, b) => b.seconds - a.seconds || b.plays - a.plays);
  const artists = new Map<string, ListeningStats['artists'][number]>();
  const albums = new Map<string, ListeningStats['albums'][number]>();
  const genres = new Map<string, { name: string; seconds: number; plays: number; tracks: number }>();
  for (const track of tracks) {
    const credits = splitArtistCredits(track.artist).filter(name => !isMissingArtist(name));
    const counted = new Set<string>();
    for (const credit of credits) {
      const row = saved.get(JSON.stringify([track.id, normalizeCatalogName(credit)]));
      const official = officialArtistChannel(credit);
      const artistId = official?.id ?? artistIdFor(track.id, credit);
      const name = official?.name ?? credit;
      const key = statsArtistKey(name, artistId);
      if (counted.has(key)) continue;
      counted.add(key);
      const artist = artists.get(key) ?? { name, seconds: 0, plays: 0, ...(artistId && { artistId }),
        ...(official?.handle && { handle: official.handle }) };
      if (!artist.imageUrl && !artistId && row?.image_url) artist.imageUrl = row.image_url;
      if (!artist.videoId && track.source === 'youtube' && /^[\w-]{11}$/.test(track.source_id)) {
        artist.videoId = track.source_id;
      }
      artist.seconds += track.seconds;
      artist.plays += track.plays;
      artists.set(key, artist);
    }
    track.artistKeys = [...counted];
    if (track.album?.trim()) {
      const firstCredit = credits[0] ?? '';
      const firstId = artistIdFor(track.id, firstCredit);
      const key = JSON.stringify([statsArtistKey(firstCredit, firstId), normalizeCatalogName(track.album)]);
      const album = albums.get(key) ?? { trackId: track.id, name: track.album, artist: track.artist, artworkUrl: track.artwork_url, seconds: 0 };
      album.artworkUrl ||= track.artwork_url;
      album.seconds += track.seconds; albums.set(key, album);
    }
    if (track.genre?.trim()) {
      for (const name of track.genre.split(/[,;|]/).map((item) => item.trim()).filter(Boolean)) {
        const key = name.toLocaleLowerCase();
        const genre = genres.get(key) ?? { name, seconds: 0, plays: 0, tracks: 0 };
        genre.seconds += track.seconds;
        genre.plays += track.plays;
        genre.tracks += 1;
        genres.set(key, genre);
      }
    }
  }
  return {
    seconds: tracks.reduce((sum, item) => sum + item.seconds, 0),
    plays: tracks.reduce((sum, item) => sum + item.plays, 0),
    tracks, days, hours,
    artists: [...artists.values()].sort((a, b) => b.seconds - a.seconds || b.plays - a.plays),
    albums: [...albums.values()].sort((a, b) => b.seconds - a.seconds),
    genres: [...genres.values()].sort((a, b) => b.seconds - a.seconds || b.plays - a.plays),
  };
}
