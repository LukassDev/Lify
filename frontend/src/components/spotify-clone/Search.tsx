import { useEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { EmptyState } from '../EmptyState';
import { IconButton } from '../IconButton';
import { TrackActionsModal } from '../TrackActionsModal';
import { TrackRow } from '../TrackRow';
import { useSearch } from '@/features/search/useSearch';
import { t } from '@/i18n';
import { playQueue } from '@/services/audio/controller';
import { selectCurrentTrack, usePlayerStore } from '@/services/audio/store';
import type { Track } from '@/types';
import { colors, font, radius, spacing } from '@/theme/tokens';
import { ArtworkImage } from '../ArtworkImage';
import { catalog, type ArtistCollectionItem } from '@/services/catalog';

export function Search({ autoFocus = false }: { autoFocus?: boolean }) {
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 1024;
  const { genre } = useLocalSearchParams<{ genre?: string }>();
  const router = useRouter();
  const { query, setQuery, results, artists, artistError, suggestions, loading, error, searched, submit, clear } = useSearch();
  const current = usePlayerStore(selectCurrentTrack);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const [kind, setKind] = useState<'song' | 'artist' | 'album' | 'playlist' | 'video'>('song');
  const [collections, setCollections] = useState<ArtistCollectionItem[]>([]);
  const [videos, setVideos] = useState<Track[]>([]);
  const [extraLoading, setExtraLoading] = useState(false);
  const [extraError, setExtraError] = useState(false);
  useEffect(() => {
    let active = true;
    if (!searched || !query.trim() || kind === 'song' || kind === 'artist') return;
    setCollections([]); setVideos([]); setExtraError(false); setExtraLoading(true);
    const request = kind === 'video' ? catalog.searchVideos(query) : catalog.searchCollections(query, kind);
    void request.then((items) => {
      if (!active) return;
      if (kind === 'video') setVideos(items as Track[]);
      else setCollections(items as ArtistCollectionItem[]);
    }).catch(() => { if (active) setExtraError(true); }).finally(() => { if (active) setExtraLoading(false); });
    return () => { active = false; };
  }, [kind, query, searched]);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number }>();
  const lastRouteGenre = useRef<string | null>(null);
  const browse = !searched && query.trim().length === 0 && suggestions.length === 0;

  useEffect(() => {
    const selectedGenre = typeof genre === 'string' ? genre.trim() : '';
    if (!selectedGenre) {
      lastRouteGenre.current = null;
      return;
    }
    if (lastRouteGenre.current === selectedGenre) return;

    lastRouteGenre.current = selectedGenre;
    void submit(selectedGenre);
    router.setParams({ genre: undefined });
  }, [genre, router, submit]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const style = document.createElement('style');
    style.textContent = '#lify-search-input:focus { outline: none !important; border: none !important; box-shadow: none !important; }';
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  return (
    <View style={[s.container, desktop && s.desktopContainer]}>
      <View style={[s.searchBox, desktop && s.desktopSearchBox]}>
        <Text style={[s.searchIcon, desktop && s.desktopSearchIcon]}>⌕</Text>
        <TextInput
          nativeID="lify-search-input"
          autoFocus={autoFocus}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => {
            Keyboard.dismiss();
            void submit();
          }}
          placeholder={t('search.placeholder')}
          placeholderTextColor={desktop ? colors.textMuted : colors.bg}
          returnKeyType="search"
          autoCorrect={false}
          style={[s.input, desktop && s.desktopInput]}
        />
        {query ? (
          <IconButton icon="close-circle" size={20} color={colors.textMuted} label={t('search.clear')} onPress={clear} />
        ) : null}
      </View>

      {searched ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.typeBar} contentContainerStyle={s.typeBarContent}>
        {(['song', 'artist', 'album', 'playlist', 'video'] as const).map((value) => (
          <Pressable key={value} onPress={() => setKind(value)} accessibilityRole="button"
            accessibilityState={{ selected: kind === value }} style={[s.typeChip, kind === value && s.typeChipSelected]}>
            <Text style={[s.typeChipText, kind === value && s.typeChipTextSelected]}>{t(`search.type.${value}` as const)}</Text>
          </Pressable>
        ))}
      </ScrollView> : null}

      {suggestions.length && !searched ? (
        <View style={[s.suggestions, desktop && s.desktopContentPadding]}>
          {suggestions.map((suggestion) => (
            <Pressable key={suggestion} onPress={() => {
              Keyboard.dismiss();
              void submit(suggestion);
            }} style={s.suggestion}>
              <Text style={s.suggestionIcon}>⌕</Text>
              <Text numberOfLines={1} style={s.suggestionText}>{suggestion}</Text>
            </Pressable>
          ))}
        </View>
      ) : browse ? (
        null
      ) : kind === 'artist' ? (
        <FlatList data={artists} keyExtractor={(item) => item.id}
          renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/artist/[id]', params: { id: item.id, name: item.name } })} style={s.categoryRow}>
            <ArtworkImage uri={item.imageUrl} style={s.categoryImage} /><Text style={s.categoryTitle}>{item.name}</Text>
          </Pressable>}
          ListEmptyComponent={<EmptyState loading={loading} message={artistError ?? t('search.startTyping')} />} />
      ) : kind === 'album' || kind === 'playlist' ? (
        <FlatList data={collections} keyExtractor={(item) => item.id}
          renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/collection/[id]', params: { id: item.id, kind } })} style={s.categoryRow}>
            <ArtworkImage uri={item.imageUrl} style={s.categoryImage} /><View style={{ flex: 1 }}><Text style={s.categoryTitle}>{item.title}</Text><Text style={s.categorySubtitle}>{item.subtitle}</Text></View>
          </Pressable>}
          ListEmptyComponent={<EmptyState loading={extraLoading} message={extraError ? t('search.failed') : t('search.noResults', { query })} />} />
      ) : kind === 'video' ? (
        <FlatList data={videos} keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => <TrackRow track={item} active={item.id === current?.id}
            onPress={() => void playQueue(videos, index)} onMore={(position) => { setMenuTrack(item); setMenuPosition(position); }} />}
          ListEmptyComponent={<EmptyState loading={extraLoading} message={extraError ? t('search.failed') : t('search.noResults', { query })} />} />
      ) : (
        <FlatList
          key="results"
          data={results}
          keyExtractor={(track) => track.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item, index }) => (
            <TrackRow
              track={item}
              active={item.id === current?.id}
              onPress={() => playQueue(results, index)}
              onMore={(position) => { setMenuTrack(item); setMenuPosition(position); }}
            />
          )}
          contentContainerStyle={desktop ? s.desktopResults : undefined}
          ListHeaderComponent={searched && query.trim() ? (
            <View>
              <Text style={[s.resultsTitle, desktop && s.desktopResultsTitle]}>{t('search.resultsFor', { query: query.trim() })}</Text>
              {artists.length ? (
                <View style={s.artistResults}>
                  <Text style={[s.artistHeading, desktop && s.desktopResultsTitle]}>{t('artist.searchResults')}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.artistItems}>
                    {artists.map((artist) => (
                      <Pressable
                        key={artist.id}
                        accessibilityRole="button"
                        onPress={() => router.push({ pathname: '/artist/[id]', params: { id: artist.id } })}
                        style={({ pressed }) => [s.artistItem, pressed && { opacity: 0.75 }]}
                      >
                        {artist.imageUrl
                          ? <View style={s.artistImageWrap}><ArtworkImage uri={artist.imageUrl} style={s.artistImage} /></View>
                          : <View style={[s.artistImage, s.artistPlaceholder]}><Text style={s.artistGlyph}>♫</Text></View>}
                        <Text numberOfLines={1} style={s.artistName}>{artist.name}</Text>
                        <Text numberOfLines={1} style={s.artistSubtitle}>{artist.subtitle || t('artist.profile')}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              ) : artistError ? <Text style={s.artistError}>{artistError}</Text> : null}
            </View>
          ) : null}
          ListEmptyComponent={
            loading ? <EmptyState loading message={t('search.searching')} />
              : artists.length ? <EmptyState message={t('artist.noSongs')} />
              : error ? <EmptyState message={error} actionLabel={t('common.retry')} onAction={() => submit()} />
              : <EmptyState message={searched ? t('search.noResults', { query: query.trim() }) : t('search.startTyping')} />
          }
          showsVerticalScrollIndicator={false}
        />
      )}
      <TrackActionsModal
        track={menuTrack}
        position={menuPosition}
        onClose={() => { setMenuTrack(null); setMenuPosition(undefined); }}
        showIcons={false}
      />
    </View>
  );
}

const s = StyleSheet.create({
  typeBar: { flexGrow: 0, flexShrink: 0, height: 48 },
  typeBarContent: { alignItems: 'center', paddingHorizontal: spacing.md, paddingBottom: spacing.sm, gap: spacing.sm },
  typeChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  typeChipSelected: { backgroundColor: colors.accent },
  typeChipText: { color: colors.text, fontSize: font.sm, fontWeight: '600' },
  typeChipTextSelected: { color: colors.accentText },
  categoryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  categoryImage: { width: 52, height: 52, borderRadius: radius.sm },
  categoryTitle: { color: colors.text, fontSize: font.md, fontWeight: '700', flexShrink: 1 },
  categorySubtitle: { color: colors.textMuted, fontSize: font.sm, marginTop: 4 },
  container: { flex: 1, backgroundColor: colors.bg },
  desktopContainer: { backgroundColor: colors.surface },
  searchBox: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.md, marginTop: spacing.sm, marginBottom: spacing.md, paddingHorizontal: spacing.md, backgroundColor: colors.text, borderRadius: radius.sm },
  desktopSearchBox: { width: '100%', maxWidth: 560, alignSelf: 'flex-start', marginHorizontal: spacing.lg, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  searchIcon: { color: colors.bg, fontSize: 26, lineHeight: 28 },
  desktopSearchIcon: { color: colors.textMuted },
  input: { flex: 1, color: colors.bg, fontSize: font.md, paddingVertical: spacing.sm, borderWidth: 0, outlineWidth: 0 },
  desktopInput: { color: colors.text },
  suggestions: { paddingHorizontal: spacing.md },
  desktopContentPadding: { paddingHorizontal: spacing.lg },
  suggestion: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.surfaceAlt },
  suggestionIcon: { color: colors.textMuted, fontSize: 22 },
  suggestionText: { color: colors.text, flex: 1, fontSize: font.md },
  browseContent: { paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  desktopBrowseContent: { width: '100%', maxWidth: 1400, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  columns: { alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  browseTitle: { color: colors.text, fontSize: 16, lineHeight: 18, fontWeight: '700', marginBottom: spacing.sm },
  resultsTitle: { color: colors.text, fontSize: font.lg, fontWeight: '700', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  desktopResults: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  desktopResultsTitle: { paddingHorizontal: 0 },
  artistResults: { marginBottom: spacing.md },
  artistHeading: { color: colors.text, fontSize: font.md, fontWeight: '700', paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  artistItems: { gap: spacing.md, paddingHorizontal: spacing.md },
  artistItem: { width: 112, alignItems: 'center', gap: spacing.xs },
  artistImage: { width: 96, height: 96, borderRadius: 48, backgroundColor: colors.surfaceAlt },
  artistImageWrap: { width: 96, height: 96, borderRadius: 48, overflow: 'hidden' },
  artistPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  artistGlyph: { color: colors.textMuted, fontSize: 40 },
  artistName: { width: '100%', color: colors.text, fontSize: font.sm, fontWeight: '700', textAlign: 'center' },
  artistSubtitle: { width: '100%', color: colors.textMuted, fontSize: font.xs, textAlign: 'center' },
  artistError: { color: colors.textMuted, fontSize: font.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
});
