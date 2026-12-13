import { youtubeCatalog, artistForTrack, fetchChannelProfile } from './youtube';
import { cachedCatalogRequest } from './cache';
import type { CatalogProvider } from './types';
import { artistSearchNames, isYouTubeChannelId, matchesArtistName, officialArtistChannel } from './artistNames';
import { rankSearchResults, trackVersionScore } from './relevance';

export * from './types';

export function getChannelProfile(id: string) {
  return cachedCatalogRequest(`channel-profile:${id}`, CATALOG_TTL, () => fetchChannelProfile(id));
}

export async function resolveTrackArtist(name: string, track?: import('@/types').Track | null) {
  const credited = track?.artistChannels?.find(channel => matchesArtistName(channel.name, name))?.id;
  let stored: string | undefined;
  if (!credited && track) {
    const { getDb } = await import('@/database');
    const rows = await getDb().then(db => db.getAllAsync<{ name: string; artist_id: string }>(
      'SELECT name, artist_id FROM track_artists WHERE track_id = ? AND artist_id IS NOT NULL', track.id,
    )).catch(() => []);
    stored = rows.find(row => matchesArtistName(row.name, name))?.artist_id;
  }
  return resolveArtist(name, track?.source === 'youtube' ? track.sourceId : undefined, credited ?? stored);
}

export async function resolveArtist(name: string, videoId?: string, artistId?: string): Promise<import('./types').CatalogArtist | null> {
  const official = officialArtistChannel(artistId ?? name) ?? officialArtistChannel(name);
  const knownId = official?.id ?? artistId ?? (isYouTubeChannelId(name) ? name : undefined);
  const credit = knownId ? { id: knownId, name: official?.name ?? name, subtitle: '', imageUrl: null }
    : videoId ? await artistForTrack(videoId, name).catch(() => null) : null;

  let artist = credit;
  if (!artist) {
    const results = await Promise.all(artistSearchNames(name).map(query => catalog.searchArtists(query).catch(() => [])));
    const verified = results.flat().filter(item => matchesArtistName(item.name, name));
    const matches = new Map(verified.map(item => [item.id, item]));
    if (matches.size !== 1) return null;
    [artist] = matches.values();
  }
  if (!artist) return null;
  const channel = await getChannelProfile(artist.id).catch(() => null);
  return { ...artist, handle: channel?.handle ?? official?.handle, imageUrl: channel?.imageUrl ?? artist.imageUrl };
}

const SEARCH_TTL = 20 * 60 * 1000;
const ARTIST_SEARCH_TTL = 24 * 60 * 60 * 1000;
const CATALOG_TTL = 7 * 24 * 60 * 60 * 1000;
const RELATED_TTL = 24 * 60 * 60 * 1000;

function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export const catalog: CatalogProvider = {
  search(query) {
    const normalized = normalizeQuery(query);
    return cachedCatalogRequest(`search:v2:${normalized}`, SEARCH_TTL, () => youtubeCatalog.search(query))
      .then((items) => rankSearchResults(items, query, (item) => item.title + ' ' + item.artist, (item, normalizedQuery) => trackVersionScore(item.title, normalizedQuery, item.artist)));
  },
  searchYouTube(query) {
    return cachedCatalogRequest(`youtube-search:v2:${normalizeQuery(query)}`, SEARCH_TTL, () => youtubeCatalog.searchYouTube(query))
      .then((items) => rankSearchResults(items, query, (item) => item.title + ' ' + item.artist, (item, q) => trackVersionScore(item.title, q, item.artist)));
  },
  async searchArtists(query) {
    const official = officialArtistChannel(query);
    const normalized = normalizeQuery(query);
    const results = await cachedCatalogRequest(`artist-search:${normalized}`, ARTIST_SEARCH_TTL, () => youtubeCatalog.searchArtists(query))
      .catch(error => {
        if (!official) throw error;
        return [];
      });
    const ranked = rankSearchResults(results, query, item => item.name);
    if (!official) return ranked;
    const channel = await getChannelProfile(official.id).catch(() => null);
    const exact = ranked.find(item => item.id === official.id);
    return [{ ...official, subtitle: exact?.subtitle ?? '', handle: channel?.handle ?? official.handle,
      imageUrl: channel?.imageUrl ?? exact?.imageUrl ?? null },
    ...ranked.filter(item => item.id !== official.id && !matchesArtistName(item.name, official.name))];
  },
  searchCollections(query, kind) {
    return cachedCatalogRequest(`search:${kind}:${normalizeQuery(query)}`, SEARCH_TTL, () => youtubeCatalog.searchCollections(query, kind))
      .then((items) => rankSearchResults(items, query, (item) => item.title + ' ' + item.subtitle));
  },
  searchVideos(query) {
    return cachedCatalogRequest(`search:video:${normalizeQuery(query)}`, SEARCH_TTL, () => youtubeCatalog.searchVideos(query))
      .then((items) => rankSearchResults(items, query, (item) => item.title + ' ' + item.artist));
  },
  getArtist(id) {
    return cachedCatalogRequest(`artist:v5:${id}`, CATALOG_TTL, async () => {
      const [music, channel] = await Promise.allSettled([youtubeCatalog.getArtist(id), getChannelProfile(id)]);
      const profile = channel.status === 'fulfilled' ? channel.value : null;
      if (music.status === 'fulfilled') return { ...music.value, handle: profile?.handle, imageUrl: profile?.imageUrl ?? music.value.imageUrl };
      if (!profile) throw music.reason;
      return { id, name: profile.title || id, subtitle: '', handle: profile.handle, imageUrl: profile.imageUrl, description: '',
        tracks: [], albums: [], singles: [], eps: [], playlists: [], relatedArtists: [] };
    });
  },
  getCollection(id, kind) {
    return cachedCatalogRequest(`collection:${kind}:${id}`, CATALOG_TTL, () => youtubeCatalog.getCollection(id, kind));
  },
  suggestions(query) {
    return youtubeCatalog.suggestions(query);
  },
  getStream(track) {
    return youtubeCatalog.getStream(track);
  },
  prefetch(track, signal) {
    return youtubeCatalog.prefetch(track, signal);
  },
  getRelated(track) {
    return cachedCatalogRequest(`related:${track.sourceId}`, RELATED_TTL, () => youtubeCatalog.getRelated(track));
  },
};
