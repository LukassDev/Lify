function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) {
      next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length];
}

export function rankSearchResults<T>(items: T[], query: string, text: (item: T) => string, adjust?: (item: T, query: string) => number): T[] {
  const q = normalize(query).slice(0, 100);
  if (!q) return items;
  const tokens = q.split(' ');
  const scored = items.map((item, index) => {
    const value = normalize(text(item)).slice(0, 200);
    const words = value.split(' ');
    const score = value === q ? 1000 : value.startsWith(q) ? 800 : value.includes(q) ? 600
      : tokens.reduce((sum, token) => sum + (words.some((word) => word.startsWith(token)) ? 80
        : token.length >= 4 && words.some((word) => Math.abs(word.length - token.length) <= 1 && distance(word, token) <= 1) ? 50 : 0), 0);
    return { item, index, score: score + (adjust?.(item, q) ?? 0) };
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map(({ item }) => item);
}

/** Prefer original recordings unless the listener explicitly asked for a different version. */
export function trackVersionScore(title: string, query: string, artist = ''): number {
  const value = normalize(title);
  const variants = [
    /\b(?:cover|covered|karaoke|tribute)\b|カバー|歌ってみた/u,
    /\b(?:remix|remixed|bootleg|mashup|mash up)\b|リミックス/u,
    /\b(?:sped up|slowed|nightcore|8d)\b/u,
    /\b(?:instrumental|piano version)\b/u,
  ];
  const normalizedArtist = normalize(artist);
  const artistRequested = query.length >= 3 && !!normalizedArtist && (` ${normalizedArtist} `.includes(` ${query} `) || ` ${query} `.includes(` ${normalizedArtist} `));
  let score = 0;
  for (const variant of variants) if (variant.test(value) && !variant.test(query) && !artistRequested) score -= 350;
  if (/\b(?:official audio|official music video|official video)\b|公式/u.test(value)) score += 60;
  return score;
}
