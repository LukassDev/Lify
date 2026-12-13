import { artworkSources } from './artwork';
import { isYoutubeThumbnailPlaceholder } from './artworkValidation';
import { getWebFileUrl, saveWebFile } from '@/storage/webFiles';

const key = (uri: string) => `web-artwork:${uri}`;
const artworkPaths = new Map<string, Promise<string | null>>();

export async function savedDownloadArtwork(uri: string): Promise<string | null> {
  const cached = artworkPaths.get(uri);
  if (cached) return cached;
  const lookup = getWebFileUrl(key(uri));
  artworkPaths.set(uri, lookup);
  if (artworkPaths.size > 1000) artworkPaths.delete(artworkPaths.keys().next().value!);
  try {
    return await lookup;
  } catch (error) {
    if (artworkPaths.get(uri) === lookup) artworkPaths.delete(uri);
    throw error;
  }
}

export async function saveDownloadArtwork(uri: string): Promise<void> {
  if (!uri || await savedDownloadArtwork(uri)) return;
  for (const source of artworkSources(uri)) {
    try {
      const response = await fetch(source);
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith('image/')) continue;
      if (typeof createImageBitmap === 'function') {
        const image = await createImageBitmap(blob);
        const placeholder = isYoutubeThumbnailPlaceholder(uri, source, image.width, image.height);
        image.close();
        if (placeholder) continue;
      }
      await saveWebFile(key(uri), blob, 'artwork');
      artworkPaths.delete(uri);
      return;
    } catch {
      // Try the next artwork source.
    }
  }
}
