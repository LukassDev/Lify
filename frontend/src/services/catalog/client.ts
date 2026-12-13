import type { ChannelProfile } from './types';
import { Innertube } from 'youtubei.js/react-native';

export interface CatalogClient {
  getChannelProfile(id: string): Promise<ChannelProfile>;
  searchYouTube(query: string): Promise<any[]>;
  music: {
    search(query: string, options: { type: 'song' | 'artist' | 'album' | 'playlist' | 'video' }): Promise<any>;
    getArtist(id: string): Promise<any>;
    getArtistDetails?(id: string): Promise<{ thumbnails: { url: string }[] }>;
    getAlbum(id: string): Promise<any>;
    getPlaylist(id: string): Promise<any>;
    getSearchSuggestions(query: string): Promise<any>;
    getUpNext(videoId: string, automix: boolean): Promise<any>;
  };
}

export async function createCatalogClient(): Promise<CatalogClient> {
  const client = await Innertube.create({
    retrieve_player: true,
    generate_session_locally: true,
  });
  Object.assign(client.music, {
    async getArtistDetails(id: string) {
      const response: any = await client.actions.execute('/browse', { browseId: id, client: 'YTMUSIC' });
      const header = response.data?.header?.musicImmersiveHeaderRenderer;
      return {
        thumbnails: header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [],
      };
    },
  });
  return {
    music: client.music,
    searchYouTube: async (query) => (await client.search(query, { type: 'video' })).results,
    async getChannelProfile(id) {
      const { metadata } = await client.getChannel(id);
      const handle = metadata.vanity_channel_url?.match(/\/(@[^/?#]+)\/?$/)?.[1] ?? null;
      const imageUrl = metadata.avatar?.reduce<{width: number; url: string} | null>(
        (best, image) => !best || image.width > best.width ? image : best, null)?.url ?? null;
      return { title: metadata.title ?? '', handle, imageUrl };
    },
  };
}
