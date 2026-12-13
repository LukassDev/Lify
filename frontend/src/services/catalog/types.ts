import type { Track } from '@/types';

export interface StreamInfo {
  url: string;
  mimeType: string | null;
  /** epoch ms em que a URL expira (se conhecido) */
  expiresAt: number | null;
}

export interface ChannelProfile {
  title: string;
  handle: string | null;
  imageUrl: string | null;
}

export interface CatalogArtist {
  id: string;
  name: string;
  subtitle: string;
  handle?: string | null;
  imageUrl: string | null;
}

export interface ArtistCollectionItem {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string | null;
  artistName?: string;
  kind: 'album' | 'single' | 'ep' | 'playlist' | 'track';
  track?: Track;
}

export interface CatalogCollection {
  title: string;
  subtitle: string;
  imageUrl: string | null;
  tracks: Track[];
}

export interface ArtistProfile extends CatalogArtist {
  bannerUrl?: string | null;
  description: string;
  tracks: Track[];
  albums: ArtistCollectionItem[];
  singles: ArtistCollectionItem[];
  eps: ArtistCollectionItem[];
  playlists: ArtistCollectionItem[];
  relatedArtists: CatalogArtist[];
}

/**
 * Contrato do catálogo. A UI e o player só conhecem esta interface, então
 * trocar a biblioteca de extração (youtubei.js → outro fork) afeta 1 arquivo.
 */
export interface CatalogProvider {
  search(query: string): Promise<Track[]>;
  searchYouTube(query: string): Promise<Track[]>;
  searchArtists(query: string): Promise<CatalogArtist[]>;
  searchCollections(query: string, kind: 'album' | 'playlist'): Promise<ArtistCollectionItem[]>;
  searchVideos(query: string): Promise<Track[]>;
  getArtist(id: string): Promise<ArtistProfile>;
  getCollection(id: string, kind: 'album' | 'playlist'): Promise<CatalogCollection>;
  suggestions(query: string): Promise<string[]>;
  getStream(track: Track): Promise<StreamInfo>;
  /** Pré-resolve o stream em segundo plano; falhas são ignoradas. */
  prefetch(track: Track, signal?: AbortSignal): Promise<void>;
  /** Faixas relacionadas/“próximas” para preencher a fila automática. */
  getRelated(track: Track): Promise<Track[]>;
}

export class CatalogError extends Error {
  constructor(
    message: string,
    public readonly code: 'network' | 'unavailable' | 'parse' | 'unknown' = 'unknown',
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}
