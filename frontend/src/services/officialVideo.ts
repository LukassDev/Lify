import type { Track } from '@/types';
import { musicItemIdentity } from '@/services/catalog/musicItemIdentity';
import { selectOfficialVideo, videoSearchArtist, videoTitleVariants } from './officialVideoMatch';

export function preferredCanvasVideoId(track: Track): string | null {
  return track.source === 'youtube' && /^[\w-]{11}$/.test(track.sourceId) ? track.sourceId : null;
}

/** Use the same backend catalog on native and web, so search does not depend on a second YouTube session. */
export async function findVideoForCanvas(track: Track, baseUrl: string, excludedIds: string | readonly string[] = []): Promise<string | null> {
  const excluded = new Set(typeof excludedIds === 'string' ? [excludedIds] : excludedIds);
  const artist = videoSearchArtist(track.artist);
  const escapedArtist = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const titleWithoutArtist = escapedArtist
    ? track.title.replace(new RegExp(`^\\s*${escapedArtist}\\s*[-–—|:]\\s*`, 'i'), '') : track.title;
  const searchTrack = { ...track, title: titleWithoutArtist.replace(/\s+(?:official\s+)?(?:music\s+)?video\s*$/i, '').trim() };
  const titles = videoTitleVariants(searchTrack.title).filter(Boolean);
  if (!titles.length) return null;
  const queries = titles.flatMap((title, index) => {
    const base = `${artist} ${title}`.trim();
    return index === 0 ? [`${base} official music video`, base, `${base} MV`] : [base];
  });
  let successfulSearch = false;
  let lastError: unknown;
  for (const source of ['music', 'youtube'] as const) {
    for (const query of [...new Set(queries)].slice(0, 5)) {
      const path = source === 'music'
        ? `catalog/search?q=${encodeURIComponent(query)}&type=video`
        : `catalog/youtube-search?q=${encodeURIComponent(query)}`;
      try {
        const response = await fetch(`${baseUrl}/${path}`);
        if (!response.ok) throw new Error(`Video search failed (${response.status})`);
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error('Invalid video search response');
        successfulSearch = true;
        const results: Track[] = data.flatMap((item) => {
          const { id, artist } = musicItemIdentity(item);
          if (!id || !/^[\w-]{11}$/.test(id) || excluded.has(id)) return [];
          const title = typeof item?.title === 'string' ? item.title : item?.title?.text ?? '';
          return [{ id: `youtube:${id}`, source: 'youtube' as const, sourceId: id, title, artist,
            album: null, durationSec: null, artworkUrl: '' }];
        });
        const official = selectOfficialVideo(searchTrack, results);
        if (official) return official;
      } catch (error) { lastError = error; }
    }
  }
  if (!successfulSearch && lastError) throw lastError;
  return null;
}
