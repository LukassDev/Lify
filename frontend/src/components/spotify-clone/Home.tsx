import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { LibraryCategory } from './LibraryRelated';
import { EmptyState } from '@/components';
import { useFavorites, useHistory } from '@/features/library/useLibrary';
import { usePlaylistByTrack, usePlaylists } from '@/features/playlists/usePlaylists';
import { buildRecentEntries, interleaveUnique } from '@/utils/recent';
import { catalog } from '@/services/catalog';
import type { CatalogArtist } from '@/services/catalog/types';
import type { Track } from '@/types';
import { t, useTranslation } from '@/i18n';
import { playQueue } from '@/services/audio/controller';
import { colors, font, radius, spacing } from '@/theme/tokens';
import { Slider } from './Slider';
import type { CardItem } from './Card';
import { ArtworkImage } from '../ArtworkImage';
import { Icon } from '../Icon';
import { getDb } from '@/database';
import { loadListeningStats, periodBounds, type ListeningStats } from '@/features/stats/stats';
import { subscribeListeningStats } from '@/services/audio/listeningStats';
import { subscribeLibraryRestored } from '@/utils/libraryEvents';
import { buildPersonalMixes } from '@/features/playlists/personalMixes';
import { usePersonalMixStore } from '@/features/playlists/personalMixStore';
import { DEFAULT_SETTINGS } from '@/types';
import { usePlayer } from '@/features/player/usePlayer';

const ARTIST_LOOKUP_LIMIT = 8;
const INITIAL_SECTIONS = 3;
const SECTION_BATCH = 2;

function PlayingWaves() {
  const bars = useMemo(() => [new Animated.Value(0.35), new Animated.Value(0.75), new Animated.Value(0.5)], []);
  useEffect(() => {
    const loops = bars.map((bar, index) => Animated.loop(Animated.sequence([
      Animated.timing(bar, { toValue: 1, duration: 230 + index * 75, useNativeDriver: true }),
      Animated.timing(bar, { toValue: 0.25, duration: 260 + index * 65, useNativeDriver: true }),
    ])));
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [bars]);
  return <View style={s.waves} pointerEvents="none">
    {bars.map((bar, index) => <Animated.View key={index} style={[s.waveBar, { transform: [{ scaleY: bar }] }]} />)}
  </View>;
}

function RelatedShelf({ seed, listened, desktop }: { seed: Track; listened: Set<string>; desktop: boolean }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    setTracks([]);
    void catalog.getRelated(seed).then((related) => {
      if (active) setTracks(related.filter((track) => track.id !== seed.id && !listened.has(track.id)).slice(0, 12));
    }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [seed.id, listened, retry]);
  if (loading) return <ActivityIndicator color={colors.accent} style={s.shelfLoading} />;
  if (failed) return <View style={s.artistError}>
    <Text style={s.artistErrorText}>{t('home.recommendationsFailed')}</Text>
    <Pressable accessibilityRole="button" onPress={() => setRetry((value) => value + 1)}>
      <Text style={s.artistRetry}>{t('common.retry')}</Text>
    </Pressable>
  </View>;
  if (!tracks.length) return null;
  const items = tracks.map((track, index) => ({
    id: track.id,
    title: track.title,
    subtitle: track.artist,
    imageUrl: track.artworkUrl,
    onPress: () => void playQueue(tracks, index),
  }));
  return <Slider title={t('home.becauseYouListened', { title: seed.title })} items={items} desktop={desktop} />;
}

export type HomeHandle = { scrollToTop: () => void };

export const Home = forwardRef<HomeHandle>(function Home(_props, ref) {
  useTranslation();
  const router = useRouter();
  const listRef = useRef<FlatList>(null);
  useImperativeHandle(ref, () => ({ scrollToTop: () => listRef.current?.scrollToOffset({ offset: 0, animated: true }) }), []);
  const openLibrary = (category: LibraryCategory) => router.navigate({
    pathname: '/library',
    params: { category, nonce: String(Date.now()) },
  });
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 1024;
  const tablet = Platform.OS === 'web' && width >= 768 && width < 1024;
  const sidebarWidth = width >= 1440 ? 280 : 72;
  const shellContentWidth = desktop ? Math.min(width - sidebarWidth - spacing.md, 1400) : 0;
  const tabletContentWidth = Math.min(width, 960);
  const recentTileWidth = desktop
    ? (shellContentWidth - spacing.lg * 2 - spacing.sm) / 2
    : tablet
      ? (tabletContentWidth - spacing.md * 2 - spacing.md * 2 - spacing.sm) / 2
      : width / 2 - 20;
  const history = useHistory(500);
  const favorites = useFavorites();
  const playlists = usePlaylists();
  const { track: playingTrack, status: playbackStatus } = usePlayer();
  const [homeStatsVisible, setHomeStatsVisible] = useState(DEFAULT_SETTINGS.homeStatsVisible);
  const playlistByTrack = usePlaylistByTrack();
  const tracks = useMemo(() => history.data.map(({ track }) => track), [history.data]);
  // Chave estável: o foco recria os arrays, mas só o conteúdo real deve disparar buscas.
  const historyKey = history.data.map(({ track }) => track.id).join('|');
  const recentEntries = useMemo(() => {
    const playlistsById = new Map(playlists.data.map((playlist) => [playlist.id, playlist] as const));
    return buildRecentEntries(history.data, playlistByTrack.data, playlistsById);
  }, [history.data, playlistByTrack.data, playlists.data]);
  const [topArtistStats, setTopArtistStats] = useState<ListeningStats['artists']>([]);
  const artistNames = topArtistStats.slice(0, ARTIST_LOOKUP_LIMIT);
  const artistKey = artistNames.map(({ name }) => name).join('\n');
  const [topArtists, setTopArtists] = useState<CatalogArtist[]>([]);
  const [artistsLoading, setArtistsLoading] = useState(false);
  const [artistsError, setArtistsError] = useState<string | null>(null);
  const [artistsRetry, setArtistsRetry] = useState(0);
  const [recommended, setRecommended] = useState<Track[]>([]);
  const [releases, setReleases] = useState<Track[]>([]);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'music' | 'playlists'>('all');
  const [visibleSections, setVisibleSections] = useState(INITIAL_SECTIONS);
  const [statsWidth, setStatsWidth] = useState(0);
  const [statsPage, setStatsPage] = useState(0);
  const [monthlyStats, setMonthlyStats] = useState<ListeningStats | null>(null);
  const listened = useMemo(() => new Set(history.data.map(({ track }) => track.id)), [history.data]);
  useFocusEffect(useCallback(() => {
    let active = true;
    void getDb().then(async (db) => {
      const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'homeStatsVisible');
      if (active) setHomeStatsVisible(row ? JSON.parse(row.value) === true : DEFAULT_SETTINGS.homeStatsVisible);
    }).catch(() => {});
    return () => { active = false; };
  }, []));
  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      const range = periodBounds('month');
      void getDb().then(async (db) => Promise.all([
        loadListeningStats(db, range.start, range.end),
        loadListeningStats(db, 0, Date.now() + 1),
      ]))
        .then(([month, allTime]) => {
          if (active && generation === request) {
            setMonthlyStats(month);
            setTopArtistStats(allTime.artists);
          }
        })
        .catch(() => {});
    };
    refresh();
    const unsubscribe = subscribeListeningStats(refresh);
    const unsubscribeRestore = subscribeLibraryRestored(refresh);
    return () => { active = false; unsubscribe(); unsubscribeRestore(); };
  }, []);

  useEffect(() => {
    let active = true;
    const artists = topArtists.filter((artist) => artist.id !== 'search').slice(0, 8);
    if (!artists.length) { setReleases([]); return; }
    const timer = setTimeout(() => {
      void Promise.allSettled(artists.map((artist) => catalog.getArtist(artist.id))).then(async (profiles) => {
        const year = String(new Date().getFullYear());
        const albums = profiles.flatMap((result) => result.status === 'fulfilled'
          ? [...result.value.albums, ...result.value.singles, ...result.value.eps] : [])
          .filter((album) => new RegExp(`(?:^|\\D)${year}(?:\\D|$)`).test(album.subtitle)).slice(0, 4);
        const results = await Promise.allSettled(albums.map((album) => catalog.getCollection(album.id, 'album')));
        const tracks = results.flatMap((result) => result.status === 'fulfilled' ? result.value.tracks : []);
        if (active) setReleases([...new Map(tracks.map((track) => [track.id, track])).values()].slice(0, 40));
      }).catch(() => { if (active) setReleases([]); });
    }, 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [topArtists]);

  useEffect(() => {
    if (history.loading || favorites.loading) return;
    const names = artistKey ? artistKey.split('\n') : [];
    if (!names.length) {
      setTopArtists([]);
      setArtistsError(null);
      setArtistsLoading(false);
      return;
    }

    let active = true;
    // Rede só depois da primeira renderização, para não travar a abertura.
    const task = setTimeout(() => {
      if (!active) return;
      setArtistsLoading(true);
      setArtistsError(null);
      const artistMatches: (CatalogArtist | undefined)[] = [];
      let hadArtistFailure = false;
      const lookups = names.slice(0, ARTIST_LOOKUP_LIMIT).map(async (name, index) => {
        let match: CatalogArtist = { id: 'search', name, subtitle: '', imageUrl: null };
        try {
          const results = await catalog.searchArtists(name);
          const query = name.toLocaleLowerCase();
          match = results.find((candidate) => candidate.name.toLocaleLowerCase() === query)
            ?? results[0]
            ?? match;
        } catch (error) {
          hadArtistFailure = true;
          console.warn(`[home] Could not find artist "${name}"`, error);
        }
        if (!active) return;
        artistMatches[index] = match;
        const seen = new Set<string>();
        setTopArtists(artistMatches.filter((artist): artist is CatalogArtist => artist !== undefined).filter((artist) => {
          const key = artist.id === 'search' ? artist.name.toLocaleLowerCase() : artist.id;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }));
      });
      void Promise.all(lookups)
        .then(() => {
          if (active) setArtistsError(hadArtistFailure ? t('artist.searchFailed') : null);
        })
        .finally(() => {
          if (active) setArtistsLoading(false);
        });
    }, 400);

    return () => {
      active = false;
      clearTimeout(task);
    };
  }, [artistKey, artistsRetry, favorites.loading, history.loading]);

  useEffect(() => {
    let current = true;
    if (history.loading) return () => { current = false; };
    setRecommendationError(null);
    const listened = new Set(history.data.map(({ track }) => track.id));
    const seeds = history.data.slice(0, 2).map(({ track }) => track);
    if (!seeds.length) {
      setRecommended([]);
      setRecommendationError(null);
      return () => { current = false; };
    }

    const task = setTimeout(() => {
      const suggestions = new Map<string, Track>();
      const lookups = seeds.map(async (track) => {
        try {
          const related = await catalog.getRelated(track);
          if (!current) return;
          for (const suggestion of related) {
            if (!listened.has(suggestion.id)) suggestions.set(suggestion.id, suggestion);
          }
          setRecommended([...suggestions.values()].slice(0, 12));
        } catch (error) {
          console.warn('[home] Could not load related tracks', error);
          if (current && !suggestions.size) setRecommendationError(t('home.recommendationsFailed'));
        }
      });
      void Promise.all(lookups);
    }, 500);

    return () => {
      current = false;
      clearTimeout(task);
    };
  }, [historyKey, history.loading]);

  const favoriteCards: CardItem[] = favorites.data.slice(0, 12).map((track, index) => ({
    id: `favorite-${track.id}`,
    title: track.title,
    subtitle: track.artist,
    imageUrl: track.artworkUrl,
    onPress: () => playQueue(favorites.data, index),
  }));
  const playlistCards: CardItem[] = playlists.data.slice(0, 12).map((playlist) => ({
    id: `playlist-${playlist.id}`,
    title: playlist.name,
    subtitle: playlist.description || t('common.tracks', { count: playlist.trackCount }),
    imageUrl: playlist.coverUrl ?? undefined,
    onPress: () => router.push({ pathname: '/playlist/[id]', params: { id: String(playlist.id) } }),
  }));
  const recentCards: CardItem[] = recentEntries.map((entry) => entry.kind === 'track'
    ? {
        id: entry.key,
        title: entry.track.title,
        subtitle: entry.track.artist,
        imageUrl: entry.track.artworkUrl,
        onPress: () => playQueue(tracks, entry.queueIndex),
      }
    : {
        id: entry.key,
        title: entry.playlist.name,
        subtitle: entry.playlist.description || t('common.tracks', { count: entry.playlist.trackCount }),
        imageUrl: entry.playlist.coverUrl ?? undefined,
        onPress: () => router.push({ pathname: '/playlist/[id]', params: { id: String(entry.playlist.id) } }),
      });
  const artistCards: CardItem[] = topArtists.map((artist) => ({
    id: artist.id === 'search' ? `artist-name-${artist.name.toLocaleLowerCase()}` : `artist-${artist.id}`,
    title: artist.name,
    subtitle: artist.subtitle || undefined,
    imageUrl: artist.imageUrl ?? undefined,
    onPress: () => router.push({ pathname: '/artist/[id]', params: { id: artist.id, name: artist.name } }),
  }));
  const filteredRecent = recentCards.filter((_, index) =>
    filter === 'all' || (filter === 'music' ? recentEntries[index].kind === 'track' : recentEntries[index].kind === 'playlist'));
  const gridItems = interleaveUnique<CardItem>(filter === 'music'
    ? [filteredRecent, favoriteCards]
    : filter === 'playlists' ? [filteredRecent, playlistCards] : [filteredRecent, playlistCards, artistCards], 6, (item) => item.id);
  const recommendedCards: CardItem[] = recommended.map((track, index) => ({
    id: `recommended-${track.id}`,
    title: track.title,
    subtitle: track.artist,
    imageUrl: track.artworkUrl,
    onPress: () => playQueue(recommended, index),
  }));
  const mixCards: CardItem[] = buildPersonalMixes(history.data, favorites.data, recommended).map((mix) => ({
    id: 'mix-' + mix.kind,
    title: t(`mix.${mix.kind}` as const),
    subtitle: t('common.tracks', { count: mix.tracks.length }),
    imageUrl: mix.tracks[0].artworkUrl,
    onPress: () => { usePersonalMixStore.getState().open(t(`mix.${mix.kind}` as const), mix.tracks); router.push('/mix'); },
  }));
  if (releases.length) mixCards.push({
    id: 'mix-releases',
    title: t('mix.releases'),
    subtitle: t('common.tracks', { count: releases.length }),
    imageUrl: releases[0].artworkUrl,
    onPress: () => { usePersonalMixStore.getState().open(t('mix.releases'), releases); router.push('/mix'); },
  });
  const seedCandidates = [...tracks, ...favorites.data].filter((track) => track.source === 'youtube');
  const seeds = seedCandidates.filter((track, index) =>
    seedCandidates.findIndex((other) => other.id === track.id) === index).slice(2, 7);

  return (
    <View style={[s.container, desktop && s.desktopContainer]}>
      <FlatList
        ref={listRef}
        data={filter === 'playlists' ? [] : seeds.slice(0, Math.max(0, visibleSections - INITIAL_SECTIONS))}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <RelatedShelf seed={item} listened={listened} desktop={desktop} />}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={5}
        onEndReachedThreshold={0.6}
        onEndReached={() => setVisibleSections((count) => Math.min(INITIAL_SECTIONS + seeds.length, count + SECTION_BATCH))}
        contentContainerStyle={[
          s.scroll,
          tablet && s.tabletScroll,
          desktop && s.desktopScroll,
        ]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={<>
        <View style={[s.filters, desktop && s.desktopFilters]}>
          {([
            ['all', 'home.filterAll'],
            ['music', 'home.filterMusic'],
            ['playlists', 'home.filterPlaylists'],
          ] as const).map(([value, label]) => (
            <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: filter === value }}
              onPress={() => { setFilter(value); setVisibleSections(INITIAL_SECTIONS); }} style={[s.filter, filter === value && s.filterSelected]}>
              <Text style={[s.filterText, filter === value && s.filterTextSelected]}>{t(label)}</Text>
            </Pressable>
          ))}
        </View>
        {filter === 'all' && homeStatsVisible ? (
          <View style={[s.statsSection, desktop && s.desktopStats]}>
            <Text style={s.statsHeading}>{t('home.statsTitle')}</Text>
            <View style={s.statsCarousel} onLayout={(event) => setStatsWidth(event.nativeEvent.layout.width)}>
              <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={(event) => {
                  const width = event.nativeEvent.layoutMeasurement.width;
                  if (width > 0) setStatsPage(Math.max(0, Math.min(3, Math.round(event.nativeEvent.contentOffset.x / width))));
                }}>
              {([
                { icon: 'bar-chart-outline', text: t('home.statsMinutes', { count: Math.floor((monthlyStats?.seconds ?? 0) / 60) }) },
                { icon: 'disc-outline', text: `${monthlyStats?.albums.length ?? 0} ${t('stats.albums')}` },
                { icon: 'musical-notes-outline', text: `${monthlyStats?.tracks.length ?? 0} ${t('stats.tracks')}` },
                { icon: 'people-outline', text: `${monthlyStats?.artists.length ?? 0} ${t('stats.artists')}` },
              ] as const).map(({ icon, text }) => (
                <Pressable key={icon} accessibilityRole="button" onPress={() => router.navigate('/stats')} style={[s.statsCard, { width: statsWidth }]} >
                  <View style={s.statsIcon}><Icon name={icon} size={22} color={colors.accent} /></View>
                  <Text style={s.statsText}>{text}</Text>
                </Pressable>
              ))}
              </ScrollView>
              <View style={s.statsDots} pointerEvents="none">
                {[0, 1, 2, 3].map((page) => <View key={page} style={[s.statsDot, page === statsPage && s.statsDotActive]} />)}
              </View>
            </View>
          </View>
        ) : null}
        <View style={[s.recentGrid, desktop && s.desktopRecentGrid]}>
          {gridItems.map((item) => {
            const playing = playbackStatus === 'playing' && playingTrack !== null && (
              item.id === `track-${playingTrack.id}` ||
              item.id === `playlist-${playlistByTrack.data.get(playingTrack.id)}`
            );
            return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={item.onPress}
              style={({ pressed }) => [s.recentTile, { width: recentTileWidth }, playing && s.playingTile, pressed && s.pressed]}
            >
              <View style={[s.recentCoverWrap, playing && s.playingCoverWrap]}>
                <ArtworkImage uri={item.imageUrl} style={[s.recentCover, playing && s.playingCover]} />
                {playing ? <PlayingWaves /> : null}
              </View>
              <Text numberOfLines={2} style={s.recentTitle}>{item.title}</Text>
            </Pressable>
            );
          })}
        </View>

        {filter !== 'playlists' && mixCards.length ? <Slider title={t('home.personalMixes')} items={mixCards} desktop={desktop} /> : null}
        {filteredRecent.length ? (
          <Slider
            title={t('home.recent')}
            items={filteredRecent.slice(0, 12)}
            onShowAll={() => router.push('/recent')}
            showAllLabel={t('common.seeMore')}
            desktop={desktop}
          />
        ) : null}
        {filter !== 'playlists' && recommendedCards.length ? (
          <Slider title={t('home.recommended')} items={recommendedCards} desktop={desktop} />
        ) : null}
        {filter !== 'playlists' && recommendationError ? <Text style={s.recommendationError}>{recommendationError}</Text> : null}
        {filter !== 'playlists' && artistNames.length ? (
          <View>
            {artistCards.length ? (
              <Slider title={t('home.topArtists')} items={artistCards} size={104} shape="circle" desktop={desktop} />
            ) : artistsLoading ? (
              <EmptyState loading message={t('common.loading')} />
            ) : null}
            {artistsError ? (
              <View style={s.artistError}>
                <Text style={s.artistErrorText}>{artistsError}</Text>
                <Pressable accessibilityRole="button" onPress={() => setArtistsRetry((value) => value + 1)}>
                  <Text style={s.artistRetry}>{t('common.retry')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
        {filter !== 'playlists' && favoriteCards.length ? (
          <Slider title={t('library.tab.liked')} items={favoriteCards} onShowAll={() => openLibrary('favorites')} showAllLabel={t('common.seeAll')} desktop={desktop} />
        ) : null}
        {filter !== 'music' && playlistCards.length ? (
          <Slider title={t('home.playlists')} items={playlistCards} onShowAll={() => openLibrary('playlists')} showAllLabel={t('common.seeAll')} desktop={desktop} />
        ) : filter !== 'music' && (tracks.length || favoriteCards.length) ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/playlists')} style={s.createPlaylist}>
            <Text style={s.createGlyph}>＋</Text>
            <View style={s.createCopy}>
              <Text style={s.createTitle}>{t('library.newPlaylist')}</Text>
              <Text style={s.createHint}>{t('library.emptyPlaylists')}</Text>
            </View>
          </Pressable>
        ) : null}

        </>}
      />
    </View>
  );
});

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  shelfLoading: { marginVertical: spacing.lg },
  scroll: { paddingVertical: spacing.md, paddingBottom: spacing.xl },
  tabletScroll: { width: '100%', maxWidth: 960, alignSelf: 'center', paddingHorizontal: spacing.md },
  desktopScroll: { width: '100%', maxWidth: 1400, alignSelf: 'center', paddingHorizontal: spacing.lg },
  desktopContainer: { backgroundColor: colors.surface },
  filters: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.md },
  desktopFilters: { paddingHorizontal: 0 },
  filter: { paddingHorizontal: 17, paddingVertical: 9, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill },
  filterSelected: { backgroundColor: colors.accent },
  filterText: { color: colors.text, fontWeight: '600', fontSize: font.md },
  filterTextSelected: { color: colors.accentText },
  statsSection: { paddingHorizontal: spacing.md, marginBottom: spacing.lg },
  desktopStats: { paddingHorizontal: 0 },
  statsHeading: { color: colors.text, fontSize: 20, fontWeight: '800', marginBottom: spacing.sm },
  statsCarousel: { borderRadius: radius.md, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  statsCard: { minHeight: 94, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, paddingRight: 70 },
  statsDots: { position: 'absolute', right: spacing.md, bottom: spacing.md, flexDirection: 'row', gap: 5 },
  statsDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.textMuted },
  statsDotActive: { backgroundColor: colors.accent },
  statsIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  statsText: { flex: 1, color: colors.textMuted, fontSize: font.md },
  recentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.lg },
  desktopRecentGrid: { paddingHorizontal: 0 },
  recentTile: { height: 64, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', borderRadius: 0, backgroundColor: '#303030', borderWidth: 1, borderColor: 'rgba(255,255,255,0.05)' },
  playingTile: { height: 56 },
  recentCoverWrap: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  playingCoverWrap: { width: 52, height: 52 },
  recentCover: { width: 64, height: 64, backgroundColor: colors.surface },
  playingCover: { width: 52, height: 52 },
  waves: { position: 'absolute', right: 4, bottom: 4, height: 18, width: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: 3, backgroundColor: 'rgba(0,0,0,0.65)' },
  waveBar: { width: 3, height: 12, borderRadius: 2, backgroundColor: colors.accent },
  recentTitle: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 16, fontWeight: '700', paddingHorizontal: spacing.sm },
  seeMore: { alignSelf: 'flex-end', marginHorizontal: spacing.md, marginTop: -spacing.sm, marginBottom: spacing.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.xs },
  seeMoreLabel: { color: colors.textMuted, fontSize: font.sm, fontWeight: '700' },
  recommendationError: { color: colors.textMuted, fontSize: font.sm, marginHorizontal: spacing.md, marginBottom: spacing.md },
  artistError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.md },
  artistErrorText: { flex: 1, color: colors.danger, fontSize: font.sm },
  artistRetry: { color: colors.text, fontSize: font.sm, fontWeight: '700' },
  createPlaylist: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.md, padding: spacing.md, backgroundColor: colors.surfaceAlt, borderRadius: radius.sm },
  createGlyph: { color: colors.text, fontSize: 28 },
  createCopy: { flex: 1, gap: spacing.xs },
  createTitle: { color: colors.text, fontSize: font.md, fontWeight: '700' },
  createHint: { color: colors.textMuted, fontSize: font.sm },
  pressed: { opacity: 0.78 },
});
