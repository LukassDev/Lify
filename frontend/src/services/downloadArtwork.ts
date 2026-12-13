import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { artworkSources } from './artwork';
import { isYoutubeThumbnailPlaceholder } from './artworkValidation';

const artworkPaths = new Map<string, string | null>();

function artworkFile(uri: string): File {
  let first = 2166136261;
  let second = 5381;
  for (let i = 0; i < uri.length; i++) {
    first = Math.imul(first ^ uri.charCodeAt(i), 16777619);
    second = Math.imul(second, 33) ^ uri.charCodeAt(i);
  }
  return new File(new Directory(Paths.document, 'download-artwork'), `${first >>> 0}-${second >>> 0}.img`);
}

export async function savedDownloadArtwork(uri: string): Promise<string | null> {
  if (artworkPaths.has(uri)) return artworkPaths.get(uri) ?? null;
  const file = artworkFile(uri);
  const path = file.exists && (file.size ?? 0) > 0 ? file.uri : null;
  artworkPaths.set(uri, path);
  if (artworkPaths.size > 1000) artworkPaths.delete(artworkPaths.keys().next().value!);
  return path;
}

export async function saveDownloadArtwork(uri: string): Promise<void> {
  if (!uri || await savedDownloadArtwork(uri)) return;
  const destination = artworkFile(uri);
  for (const source of artworkSources(uri)) {
    try {
      if (!await Image.prefetch(source, { cachePolicy: 'disk' })) continue;
      const image = await Image.loadAsync(source);
      if (isYoutubeThumbnailPlaceholder(uri, source, image.width, image.height)) continue;
      const path = await Image.getCachePathAsync(source);
      if (!path) continue;
      new Directory(Paths.document, 'download-artwork').create({ intermediates: true, idempotent: true });
      new File(path).copy(destination);
      artworkPaths.set(uri, destination.uri);
      return;
    } catch {
      // Try the next artwork source.
    }
  }
}
