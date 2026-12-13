import { resolveArtist } from './index';
import { cachedCatalogRequest } from './cache';
import { normalizeCatalogName } from './artistNames';

export function findCreditedArtist(name: string, videoId?: string, artistId?: string) {
  const key = JSON.stringify([normalizeCatalogName(name), artistId ?? '', videoId ?? '']);
  return cachedCatalogRequest(`credited-artist:v2:${key}`, 60 * 60 * 1000, () => resolveArtist(name, videoId, artistId));
}
