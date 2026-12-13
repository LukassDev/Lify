/** YouTube returns a 120×90 placeholder for unavailable higher-resolution thumbnails. */
export function isYoutubeThumbnailPlaceholder(original: string | null | undefined, candidate: string | null | undefined, width: number, height: number): boolean {
  if (!original || !candidate || width !== 120 || height !== 90) return false;
  if (!/^https?:\/\/(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\//i.test(original)) return false;
  const originalIsDefault = /\/default\.[a-z]+(?:[?#]|$)/i.test(original);
  return !originalIsDefault && (/^(?:blob:|file:|content:)/i.test(candidate)
    || /\/(?:maxresdefault|sddefault|hqdefault|mqdefault|default)\.[a-z]+(?:[?#]|$)/i.test(candidate));
}

/** Only replace a cached cover when the new image contains more pixels. */
export function shouldUpgradeArtwork(original: string, candidate: string, width: number, height: number, currentWidth: number, currentHeight: number): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    && !isYoutubeThumbnailPlaceholder(original, candidate, width, height)
    && width * height > currentWidth * currentHeight;
}
