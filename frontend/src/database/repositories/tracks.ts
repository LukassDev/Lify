import type { Track } from '@/types';
import type { Db } from '../types';
import { matchesArtistName, officialArtistChannel } from '@/services/catalog/artistNames';
import { splitArtistCredits } from '@/utils/artist';

export interface TrackRow {
  id: string;
  source: Track['source'];
  source_id: string;
  title: string;
  artist: string;
  album: string | null;
  genre?: string | null;
  duration_sec: number | null;
  artwork_url: string;
}

export const rowToTrack = (r: TrackRow): Track => ({
  id: r.id,
  source: r.source,
  sourceId: r.source_id,
  title: r.title,
  artist: r.artist,
  album: r.album,
  genre: r.genre ?? null,
  durationSec: r.duration_sec,
  artworkUrl: r.artwork_url,
});

export async function listTracksWithoutArtist(db: Db): Promise<Track[]> {
  const rows = await db.getAllAsync<TrackRow>(
    "SELECT * FROM tracks WHERE lower(trim(coalesce(artist, ''))) IN ('', 'unknown artist', 'artista desconhecido') AND trim(title) <> '' ORDER BY id",
  );
  return rows.map(rowToTrack);
}

/** Insere ou atualiza os metadados da faixa (as demais tabelas referenciam tracks.id). */
export async function upsertTrack(db: Db, t: Track): Promise<void> {
  await db.runAsync(
    `INSERT INTO tracks (id, source, source_id, title, artist, album, duration_sec, artwork_url, genre)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       artist = CASE WHEN lower(trim(coalesce(tracks.artist, ''))) NOT IN ('', 'unknown artist', 'artista desconhecido') THEN tracks.artist WHEN lower(trim(coalesce(excluded.artist, ''))) NOT IN ('', 'unknown artist', 'artista desconhecido') THEN excluded.artist ELSE '' END,
       album = COALESCE(excluded.album, tracks.album),
       genre = COALESCE(NULLIF(trim(excluded.genre), ''), tracks.genre),
       duration_sec = COALESCE(excluded.duration_sec, tracks.duration_sec),
       artwork_url = CASE WHEN trim(excluded.artwork_url) = '' THEN tracks.artwork_url ELSE excluded.artwork_url END`,
    t.id, t.source, t.sourceId, t.title, t.artist, t.album, t.durationSec, t.artworkUrl, t.genre ?? null,
  );
  const saved = await db.getFirstAsync<{ artist: string }>('SELECT artist FROM tracks WHERE id = ?', t.id);
  await syncArtistCredits(db, t.id, saved?.artist ?? t.artist);
  await saveTrackChannelCredits(db, t, saved?.artist ?? t.artist);
}

export async function saveTrackChannelCredits(db: Db, track: Track, artistText = track.artist): Promise<void> {
  const channels = track.artistChannels;
  if (!channels?.length) return;
  for (const [position, name] of splitArtistCredits(artistText).entries()) {
    const id = officialArtistChannel(name)?.id ?? channels.find(channel => matchesArtistName(channel.name, name))?.id;
    if (!id) continue;
    await db.runAsync(`INSERT INTO track_artists(track_id, name, position, artist_id) VALUES (?, ?, ?, ?)
      ON CONFLICT(track_id, name) DO UPDATE SET artist_id = excluded.artist_id,
        image_url = CASE WHEN track_artists.artist_id = excluded.artist_id THEN track_artists.image_url ELSE NULL END
      WHERE track_artists.artist_id IS NOT excluded.artist_id`, track.id, name, position, id);
  }
}

export async function syncArtistCredits(db: Db, trackId: string, artistText: string): Promise<void> {
  const names = splitArtistCredits(artistText);
  if (!names.length) {
    await db.runAsync('DELETE FROM track_artists WHERE track_id = ?', trackId);
    return;
  }
  const keep = new Set(names.map((name) => name.normalize('NFKC').toLocaleLowerCase()));
  const current = await db.getAllAsync<{ name: string }>('SELECT name FROM track_artists WHERE track_id = ?', trackId);
  for (const row of current) {
    if (!keep.has(row.name.normalize('NFKC').toLocaleLowerCase())) {
      await db.runAsync('DELETE FROM track_artists WHERE track_id = ? AND name = ?', trackId, row.name);
    }
  }
  for (const [position, name] of names.entries()) {
    await db.runAsync(`INSERT INTO track_artists(track_id, name, position) VALUES (?, ?, ?)
      ON CONFLICT(track_id, name) DO UPDATE SET position = excluded.position`, trackId, name, position);
  }
}

export async function saveArtistProfileForTrack(db: Db, trackId: string, artist: {
  name: string;
  artistId: string | null;
  imageUrl: string | null;
}): Promise<void> {
  const result = await db.runAsync(`UPDATE track_artists SET artist_id = ?, image_url = ?
    WHERE track_id = ? AND name = ? COLLATE NOCASE`, artist.artistId, artist.imageUrl, trackId, artist.name);
  if (result.changes) return;
  const row = await db.getFirstAsync<{ position: number | null }>(
    'SELECT MAX(position) AS position FROM track_artists WHERE track_id = ?', trackId,
  );
  await db.runAsync(`INSERT INTO track_artists(track_id, name, position, artist_id, image_url)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(track_id, name) DO UPDATE SET
      artist_id = excluded.artist_id, image_url = excluded.image_url`,
  trackId, artist.name, (row?.position ?? -1) + 1, artist.artistId, artist.imageUrl);
}
