'use strict';

const normalize = (value) => value.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
const userAgent = 'Lify/2.0.0 (https://github.com/LukassDev/Lify)';

function createArtistBiography(fetchImpl = fetch) {
  const cache = new Map();
  const pending = new Map();
  let musicBrainzQueue = Promise.resolve();
  let lastRequest = 0;

  async function request(url) {
    const response = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Biography provider HTTP ${response.status}`);
    return response.json();
  }

  function musicBrainz(url) {
    const task = musicBrainzQueue.then(async () => {
      const delay = Math.max(0, 1100 - (Date.now() - lastRequest));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      lastRequest = Date.now();
      return request(url);
    });
    musicBrainzQueue = task.then(() => {}, () => {});
    return task;
  }

  return async function lookup(name, language, channelId) {
    const cacheKey = `${normalize(name)}:${language}:${channelId || ''}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (pending.has(cacheKey)) return pending.get(cacheKey);
    const task = (async () => {
      const escaped = name.replace(/[\\"+\-&|!(){}\[\]^~*?:/]/g, '\\$&');
      const params = new URLSearchParams({ query: `artist:"${escaped}"`, fmt: 'json', limit: '100' });
      const search = await musicBrainz(`https://musicbrainz.org/ws/2/artist/?${params}`);
      const matches = (Array.isArray(search.artists) ? search.artists : []).filter((artist) =>
        typeof artist.name === 'string' && normalize(artist.name) === normalize(name));
      if (matches.length !== 1 || !/^[a-f0-9-]{36}$/i.test(matches[0].id)) return null;
      const artist = await musicBrainz(`https://musicbrainz.org/ws/2/artist/${matches[0].id}?inc=url-rels&fmt=json`);
      const relations = Array.isArray(artist.relations) ? artist.relations : [];
      const youtubeUrls = relations.filter((item) => item.type === 'youtube').map((item) => item.url?.resource).filter((url) => typeof url === 'string' && /\/channel\/UC[\w-]{22}/.test(url));
      if (channelId && youtubeUrls.length && !youtubeUrls.some((url) => url.includes(`/channel/${channelId}`))) return null;
      const wikidata = relations.find((item) => item.type === 'wikidata')?.url?.resource?.match(/^https?:\/\/www\.wikidata\.org\/wiki\/(Q\d+)$/i)?.[1];
      const linkedPages = relations.filter((item) => item.type === 'wikipedia').map((item) => item.url?.resource).filter(Boolean);
      const titles = {};
      for (const link of linkedPages) {
        const match = /^https?:\/\/(pt|en)\.wikipedia\.org\/wiki\/(.+)$/i.exec(link);
        if (match) titles[match[1].toLowerCase()] = decodeURIComponent(match[2]);
      }
      if (wikidata) {
        try {
          const data = await request(`https://www.wikidata.org/wiki/Special:EntityData/${wikidata}.json`);
          const sites = data.entities?.[wikidata]?.sitelinks;
          for (const lang of ['pt', 'en']) titles[lang] ||= sites?.[`${lang}wiki`]?.title;
        } catch { /* Direct Wikipedia links may still be available. */ }
      }
      for (const lang of language === 'pt' ? ['pt', 'en'] : ['en', 'pt']) {
        if (!titles[lang]) continue;
        const params = new URLSearchParams({ action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', redirects: '1', format: 'json', formatversion: '2', titles: titles[lang] });
        let data;
        try { data = await request(`https://${lang}.wikipedia.org/w/api.php?${params}`); }
        catch { continue; }
        const page = data.query?.pages?.[0];
        if (typeof page?.extract !== 'string' || !page.extract.trim() || page.missing) continue;
        return { description: page.extract.trim(), sourceUrl: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}` };
      }
      return null;
    })();
    pending.set(cacheKey, task);
    try {
      const value = await task;
      cache.set(cacheKey, { value, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
      if (cache.size > 500) cache.delete(cache.keys().next().value);
      return value;
    } finally { pending.delete(cacheKey); }
  };
}

module.exports = { createArtistBiography };
