import { musicItemIdentity } from './catalog/musicItemIdentity';

export interface CanvasSearchResult { id: string; title: string; artist: string }
export type CanvasSearchResponse = { results: CanvasSearchResult[]; source: 'youtube' | 'music' };

/** Prefer YouTube; older servers or temporary YouTube failures can use the music video catalog. */
export async function searchCanvasVideos(base: string, query: string, request: typeof fetch = fetch): Promise<CanvasSearchResponse> {
  const encoded = encodeURIComponent(query);
  const sources = [
    { source: 'youtube' as const, path: `/catalog/youtube-search?q=${encoded}` },
    { source: 'music' as const, path: `/catalog/search?q=${encoded}&type=video` },
  ];
  const failures: string[] = [];
  let empty: CanvasSearchResponse | null = null;
  for (const { source, path } of sources) {
    try {
      const response = await request(`${base}${path}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('invalid response');
      const seen = new Set<string>();
      const results = data.flatMap((item): CanvasSearchResult[] => {
        const { id, artist } = musicItemIdentity(item);
        if (!id || !/^[\w-]{11}$/.test(id) || seen.has(id)) return [];
        seen.add(id);
        const title = typeof item?.title === 'string' ? item.title : item?.title?.text ?? '';
        return [{ id, title, artist }];
      });
      if (results.length) return { results, source };
      empty ??= { results, source };
    } catch (error) {
      failures.push(`${source}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (empty) return empty;
  throw new Error(failures.join('; '));
}
