import { useCallback, useEffect, useRef, useState } from 'react';
import { catalog } from '@/services/catalog';
import type { CatalogArtist } from '@/services/catalog/types';
import type { Track } from '@/types';
import { rankSearchResults, trackVersionScore } from '@/services/catalog/relevance';
import { t } from '@/i18n';

const AUTO_SEARCH_DELAY = 700;

export function useSearch() {
  const [query, setQueryState] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [artists, setArtists] = useState<CatalogArtist[]>([]);
  const [artistError, setArtistError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const searchReqId = useRef(0);
  const suggestionReqId = useRef(0);
  const lastSubmittedQuery = useRef('');

  const setQuery = useCallback((value: string) => {
    searchReqId.current++;
    suggestionReqId.current++;
    lastSubmittedQuery.current = '';
    setQueryState(value);
    setResults([]);
    setArtists([]);
    setSuggestions([]);
    setLoading(false);
    setError(null);
    setArtistError(null);
    setSearched(false);
  }, []);

  useEffect(() => {
    const q = query.trim();
    const requestId = ++suggestionReqId.current;
    if (searched || q.length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const found = await catalog.suggestions(q);
        if (requestId === suggestionReqId.current) setSuggestions(found);
      } catch {
        if (requestId === suggestionReqId.current) setSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query, searched]);

  const submit = useCallback(async (override?: string) => {
    const q = (override ?? query).trim();
    if (!q) return;
    lastSubmittedQuery.current = q;
    suggestionReqId.current++;
    const requestId = ++searchReqId.current;
    if (override !== undefined) setQueryState(q);
    setSuggestions([]);
    setResults([]);
    setArtists([]);
    setLoading(true); setError(null); setArtistError(null); setSearched(true);
    void catalog.searchArtists(q).then((foundArtists) => {
      if (requestId === searchReqId.current) {
        setArtists(foundArtists);
        setArtistError(null);
      }
    }).catch((reason: unknown) => {
      if (requestId === searchReqId.current) {
        setArtists([]);
        setArtistError(reason instanceof Error ? reason.message : t('artist.searchFailed'));
      }
    });
    let music: Track[] = [];
    let youtube: Track[] = [];
    let succeeded = false;
    let failure: unknown;
    const update = () => {
      if (requestId !== searchReqId.current) return;
      const unique = new Map<string, Track>();
      for (const track of [...music, ...youtube]) if (!unique.has(track.id)) unique.set(track.id, track);
      setResults(rankSearchResults([...unique.values()], q, (item) => `${item.title} ${item.artist}`, (item, normalized) => trackVersionScore(item.title, normalized, item.artist)));
      setError(null);
    };
    await Promise.all([
      catalog.search(q).then((items) => { succeeded = true; music = items; update(); }).catch((error: unknown) => { failure = error; }),
      catalog.searchYouTube(q).then((items) => { succeeded = true; youtube = items; update(); }).catch((error: unknown) => { failure = error; }),
    ]);
    if (requestId !== searchReqId.current) return;
    if (!succeeded) setError(failure instanceof Error ? failure.message : t('search.failed'));
    setLoading(false);
  }, [query]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || query !== query.trimEnd() || lastSubmittedQuery.current === q) return;

    const timeout = setTimeout(() => {
      if (lastSubmittedQuery.current !== q) void submit(q);
    }, AUTO_SEARCH_DELAY);
    return () => clearTimeout(timeout);
  }, [query, submit]);

  const clear = useCallback(() => {
    searchReqId.current++;
    suggestionReqId.current++;
    setQueryState('');
    setResults([]); setArtists([]); setSuggestions([]); setError(null); setArtistError(null); setSearched(false); setLoading(false);
  }, []);

  return { query, setQuery, results, artists, artistError, suggestions, loading, error, searched, submit, clear };
}
