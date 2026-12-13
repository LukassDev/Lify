import { isYouTubeChannelId } from './artistNames';

export function musicItemArtistChannels(item: any): { name: string; id: string }[] {
  const candidates = [item?.artists, item?.authors, [item?.author]].find(list =>
    Array.isArray(list) && list.some(credit => typeof credit?.name === 'string')) ?? [];
  return candidates.flatMap((credit: any) => {
    const id = credit?.channel_id ?? credit?.id ?? credit?.endpoint?.payload?.browseId;
    return typeof credit?.name === 'string' && typeof id === 'string' && isYouTubeChannelId(id)
      ? [{ name: credit.name, id }] : [];
  });
}

/** YouTube Music exposes video creators as authors and may put the ID on the watch endpoint. */
export function musicItemIdentity(item: any): { id: string | undefined; artist: string } {
  const id = item?.id ?? item?.video_id ?? item?.endpoint?.payload?.videoId
    ?? item?.flex_columns?.[0]?.title?.runs?.[0]?.endpoint?.payload?.videoId;
  const names = [item?.artists, item?.authors].map((list) => Array.isArray(list)
    ? list.map((creator: any) => typeof creator === 'string' ? creator : creator?.name)
      .filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : []).find((list) => list.length > 0) ?? [];
  const author = typeof item?.author === 'string' ? item.author : item?.author?.name;
  return { id: typeof id === 'string' && id ? id : undefined, artist: names.join(', ') || (typeof author === 'string' ? author : '') };
}
