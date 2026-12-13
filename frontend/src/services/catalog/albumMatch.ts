import type { Track } from '@/types';
import type { CatalogCollection } from './types';
import { normalizeCatalogName } from './artistNames';
import { isMissingArtist } from '@/utils/artist';

export function mergeVerifiedAlbum(seed: Track, local: CatalogCollection, remote: CatalogCollection): CatalogCollection | null {
  if (normalizeCatalogName(remote.title) !== normalizeCatalogName(local.title)) return null;
  if (!remote.tracks.some(track => track.source === seed.source && track.sourceId === seed.sourceId)) return null;
  const known = new Map(local.tracks.map(track => [track.source + '\n' + track.sourceId, track]));
  const tracks = remote.tracks.map(track => {
    const saved = known.get(track.source + '\n' + track.sourceId);
    if (!saved) return track;
    return { ...track, ...saved, artist: isMissingArtist(saved.artist) ? track.artist : saved.artist,
      durationSec: saved.durationSec ?? track.durationSec, artworkUrl: saved.artworkUrl || track.artworkUrl };
  });
  return { ...local, tracks, imageUrl: local.imageUrl || remote.imageUrl };
}
