import type { Track } from '@/types';

const normalize = (value: string): string => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');

export function videoSearchTitle(title: string): string {
  return title
    .replace(/\s*[([][^\])]*(?:official|music video|video clip|lyrics?|audio|visuali[sz]er|remaster(?:ed)?|feat\.?|ft\.?)[^\])]*[\])]/ig, '')
    .replace(/\s*[-–—|]\s*(?:official|music video|video clip|lyrics?|audio|visuali[sz]er|remaster(?:ed)?).*$/i, '')
    .trim();
}

export function videoTitleVariants(title: string): string[] {
  const clean = videoSearchTitle(title);
  const bracket = /^(.*?)\s*[（(]([^()（）]+)[）)]\s*$/.exec(clean);
  const parts = bracket ? [bracket[1].trim(), bracket[2].trim()] : clean.split(/\s+[-–—/]\s+/).map((part) => part.trim()).filter(Boolean);
  const hasJapanese = (part: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(part);
  const mixedScripts = parts.length === 2 && parts.some(hasJapanese)
    && parts.some((part) => /[a-z]/i.test(part) && !hasJapanese(part));
  return [...new Set(mixedScripts ? [clean, ...parts] : [clean])];
}

export function videoArtistVariants(artist: string): string[] {
  const full = artist.trim();
  const primary = full.split(/\s*(?:,|;|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)[0].trim();
  return [...new Set([full, primary].filter(Boolean))];
}

export function videoSearchArtist(artist: string): string {
  return videoArtistVariants(artist).at(-1) ?? '';
}

function includesName(haystack: string, needle: string): boolean {
  if (!needle) return false;
  if (haystack.includes(needle)) return true;
  const tokens = needle.split(' ').filter(Boolean);
  return tokens.length > 1 && tokens.every((token) => haystack.split(' ').includes(token));
}

export function selectOfficialVideo(track: Track, results: Track[]): string | null {
  const titles = videoTitleVariants(track.title).map(normalize).filter(Boolean);
  const artists = videoArtistVariants(track.artist).map(normalize).filter(Boolean);
  if (!titles.length) return null;

  const matches = results.flatMap((video, index) => {
    if (!/^[\w-]{11}$/.test(video.sourceId)) return [];
    const videoTitle = normalize(video.title);
    const videoArtist = normalize(video.artist).replace(/(?:vevo|official|topic)$/g, '').replace(/\s+/g, ' ').trim();
    const sameVideo = track.source === 'youtube' && track.sourceId === video.sourceId;
    if (!titles.some((title) => includesName(videoTitle, title))) return [];
    const artistChannel = artists.some((artist) => videoArtist === artist || videoArtist.startsWith(`${artist} `));
    const artistInTitle = artists.some((artist) => (` ${videoTitle} `).includes(` ${artist} `));
    if (!artistChannel && !artistInTitle && !sameVideo) return [];
    if (/\b(?:karaoke|cover|lyrics?|reaction|instrumental|nightcore|sped up|slowed)\b/i.test(videoTitle)) return [];
    const explicitlyOfficial = /\b(?:official|vevo|music video|video clip|mv)\b/i.test(`${videoTitle} ${normalize(video.artist)}`)
      || /(?:公式|ミュージックビデオ|オフィシャル)/.test(video.title);
    if ((!explicitlyOfficial && !artistChannel && !sameVideo) || (/\blive\b/i.test(videoTitle) && !artistChannel && !sameVideo)) return [];
    return [{ id: video.sourceId, index, score: (sameVideo ? 8 : 0) + (explicitlyOfficial ? 4 : 0) + (artistChannel ? 2 : 0) }];
  });
  matches.sort((a, b) => b.score - a.score || a.index - b.index);
  return matches[0]?.id ?? null;
}
