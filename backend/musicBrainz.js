'use strict';

const normalize = (value) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

function selectArtist(title, duration, recordings) {
  const matches = (Array.isArray(recordings) ? recordings : []).filter((item) =>
    typeof item.title === 'string' && normalize(item.title) === normalize(title)
    && Number.isFinite(item.length) && Math.abs(item.length / 1000 - duration) <= 3
    && Number(item.score) >= 90 && Array.isArray(item['artist-credit']));
  const artists = new Map();
  for (const item of matches) {
    const name = item['artist-credit'].map((part) => typeof part === 'string' ? part : `${part.name ?? part.artist?.name ?? ''}${part.joinphrase ?? ''}`).join('').trim();
    if (name && !['unknown artist', 'artista desconhecido'].includes(normalize(name))) artists.set(normalize(name), name);
  }
  return artists.size === 1 ? [...artists.values()][0] : null;
}

function createMusicBrainzArtist(fetchImpl = fetch) {
  let queue = Promise.resolve();
  let lastStart = 0;
  let pending = 0;
  return function lookup(title, duration) {
    if (pending >= 12) return Promise.reject(new Error('MusicBrainz lookup queue is full'));
    pending += 1;
    const task = queue.then(async () => {
      const delay = Math.max(0, 1100 - (Date.now() - lastStart));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      lastStart = Date.now();
      const escaped = title.replace(/[\\"+\-&|!(){}\[\]^~*?:/]/g, '\\$&');
      const params = new URLSearchParams({ query: `recording:"${escaped}"`, fmt: 'json', limit: '100' });
      const response = await fetchImpl(`https://musicbrainz.org/ws/2/recording/?${params}`, {
        headers: { 'User-Agent': 'Lify/2.0.0 (https://github.com/LukassDev/Lify)', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`MusicBrainz HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.recordings)) throw new Error('Invalid MusicBrainz response');
      return selectArtist(title, duration, data.recordings);
    });
    queue = task.then(() => {}, () => {});
    return task.finally(() => { pending -= 1; });
  };
}

module.exports = { createMusicBrainzArtist, selectArtist };
