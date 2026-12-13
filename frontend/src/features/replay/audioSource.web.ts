import { resolveDownloadedTrack } from '@/features/downloads';
import { catalog } from '@/services/catalog';
import { getWebFileUrl } from '@/storage/webFiles';
import type { Track } from '@/types';

export async function replayAudioSource(track: Track): Promise<string> {
  if (track.source === 'local') {
    if (track.sourceId.startsWith('local-unavailable:')) throw new Error('Local audio unavailable');
    if (track.sourceId.startsWith('web-audio:')) {
      const uri = await getWebFileUrl(track.sourceId);
      if (!uri) throw new Error('Local audio unavailable');
      return uri;
    }
    return track.sourceId;
  }
  const downloaded = await resolveDownloadedTrack(track.id).catch(() => null);
  return downloaded?.uri ?? (await catalog.getStream(track)).url;
}
