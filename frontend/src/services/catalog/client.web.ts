import type { ChannelProfile } from './types';
import type { CatalogClient } from './client';
import { getDb, settingsRepo } from '@/database';
import { getStreamServerUrl } from './server';

async function requestCatalog<T>(path: string): Promise<T> {
  const settings = await settingsRepo.loadSettings(await getDb());
  const response = await fetch(`${getStreamServerUrl(settings)}/catalog/${path}`);
  if (!response.ok) throw new Error(`Catalog request failed with status ${response.status}`);
  return response.json();
}

function continuationPage() {
  return {
    contents: [],
    items: [],
    has_continuation: false,
    getContinuation: async () => continuationPage(),
  };
}

export async function createCatalogClient(): Promise<CatalogClient> {
  return {
    getChannelProfile: id => requestCatalog<ChannelProfile>(`channel/${encodeURIComponent(id)}`),
    searchYouTube: (query) => requestCatalog<any[]>(`youtube-search?q=${encodeURIComponent(query)}`),
    music: {
      async search(query, { type }) {
        const items = await requestCatalog<any[]>(
          `search?q=${encodeURIComponent(query)}&type=${type}`,
        );
        const key = { artist: 'artists', song: 'songs', video: 'videos', album: 'albums', playlist: 'playlists' }[type];
        return { [key]: { contents: items } };
      },
      async getArtist(id) {
        const result = await requestCatalog<{ header: any; sections: any[]; allSongs: any[]; artistThumbnails?: { url: string }[] }>(
          `artist/${encodeURIComponent(id)}`,
        );
        return {
          header: result.header,
          artistThumbnails: result.artistThumbnails,
          sections: result.sections,
          getAllSongs: async () => ({ contents: result.allSongs }),
        };
      },
      async getAlbum(id) {
        const result = await requestCatalog<{ header: any; contents: any[]; hasMore: boolean }>(
          `collection/album/${encodeURIComponent(id)}`,
        );
        return {
          header: result.header,
          contents: result.contents,
          has_continuation: result.hasMore,
          getContinuation: async () => continuationPage(),
        };
      },
      async getPlaylist(id) {
        const result = await requestCatalog<{
          header: any;
          contents: any[];
          items: any[];
          hasMore: boolean;
        }>(`collection/playlist/${encodeURIComponent(id)}`);
        return {
          header: result.header,
          contents: result.contents,
          items: result.items,
          has_continuation: result.hasMore,
          getContinuation: async () => continuationPage(),
        };
      },
      async getSearchSuggestions(query) {
        return requestCatalog<any[]>(`suggestions?q=${encodeURIComponent(query)}`);
      },
      async getUpNext(videoId, automix) {
        const contents = await requestCatalog<any[]>(`related/${encodeURIComponent(videoId)}${automix ? '' : '?seed=1'}`);
        return { contents };
      },
    },
  };
}
