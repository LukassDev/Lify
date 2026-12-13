'use strict';

const normalize = (value) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
function selectItunesArtist(title, duration, results) {
  const artists = new Map();
  for (const item of Array.isArray(results) ? results : []) {
    if (item.kind !== 'song' || typeof item.trackName !== 'string' || normalize(item.trackName) !== normalize(title)
      || typeof item.artistName !== 'string' || !item.artistName.trim() || ['unknown artist', 'artista desconhecido'].includes(normalize(item.artistName)) || !Number.isFinite(item.trackTimeMillis)
      || Math.abs(item.trackTimeMillis / 1000 - duration) > 3) continue;
    artists.set(normalize(item.artistName), item.artistName.trim());
  }
  return artists.size === 1 ? [...artists.values()][0] : null;
}

function selectItunesMetadata(title, artist, duration, results) {
  const matches = (Array.isArray(results) ? results : []).filter((item) =>
    item.kind === 'song' && typeof item.trackName === 'string' && normalize(item.trackName) === normalize(title)
    && typeof item.artistName === 'string' && normalize(item.artistName) === normalize(artist)
    && Number.isFinite(item.trackTimeMillis) && Math.abs(item.trackTimeMillis / 1000 - duration) <= 3
    && Number.isSafeInteger(item.trackId) && item.trackId > 0);
  const ids = new Set(matches.map((item) => item.trackId));
  if (ids.size !== 1) return null;
  const genres = new Set(matches.map((item) => typeof item.primaryGenreName === 'string' ? item.primaryGenreName.trim() : '').filter(Boolean));
  return { recordingId: String(matches[0].trackId), genre: genres.size === 1 ? [...genres][0] : null };
}

function createItunesArtist(fetchImpl = fetch) {
  let queue = Promise.resolve();
  let lastStart = 0;
  let pending = 0;
  function lookup(title, duration, artist = null) {
    if (pending >= 12) return Promise.reject(new Error('iTunes lookup queue is full'));
    pending++;
    const task = queue.then(async () => {
      const delay = Math.max(0, 3200 - (Date.now() - lastStart));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      lastStart = Date.now();
      const country = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title) ? 'JP' : 'US';
      const params = new URLSearchParams({ term: title, media: 'music', entity: 'song', country, limit: '100' });
      const response = await fetchImpl(`https://itunes.apple.com/search?${params}`, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`iTunes HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.results)) throw new Error('Invalid iTunes response');
      return artist ? selectItunesMetadata(title, artist, duration, data.results) : selectItunesArtist(title, duration, data.results);
    });
    queue = task.then(() => {}, () => {});
    return task.finally(() => { pending--; });
  }
  lookup.metadata = (title, artist, duration) => lookup(title, duration, artist);
  return lookup;
}
module.exports = { createItunesArtist, selectItunesArtist, selectItunesMetadata };
