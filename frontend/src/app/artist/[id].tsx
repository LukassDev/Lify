import { useEffect, useState } from 'react';
import { FlatList, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArtworkImage, EmptyState, Icon, IconButton, TrackRow } from '@/components';
import { AddTracksToPlaylistModal } from '@/components/AddTracksToPlaylistModal';
import { findCreditedArtist } from '@/services/catalog/libraryCollections';
import { matchesArtistName } from '@/services/catalog/artistNames';
import { getDb, tracksRepo } from '@/database';
import { artistCredits } from '@/features/stats/stats';
import { catalog, resolveArtist } from '@/services/catalog';
import type { ArtistProfile } from '@/services/catalog/types';
import { t, useTranslation } from '@/i18n';
import { playQueue } from '@/services/audio/controller';
import { openTrackRadio } from '@/services/audio/radio';
import { colors, font, layout, radius, spacing } from '@/theme/tokens';
import { Slider } from '@/components/spotify-clone/Slider';
import type { CardItem } from '@/components/spotify-clone/Card';
import { FullscreenOverlay } from '@/components/Overlays';
import { showToast } from '@/components/overlay';
import { shareContent } from '@/services/shareContent';
import { useArtistBiography } from '@/services/artistBiography';

const HERO_HEIGHT = 370;
const INITIAL_TRACK_COUNT = 5;

export default function ArtistScreen() {
  const language = useTranslation();
  const { id, name, videoId, fromStats } = useLocalSearchParams<{ id: string; name?: string; videoId?: string; fromStats?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<ArtistProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [failedArtistId, setFailedArtistId] = useState<string | null>(null);
  const [showAllTracks, setShowAllTracks] = useState(false);
  const [showAddTracks, setShowAddTracks] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const biography = useArtistBiography(profile?.name ?? '', profile?.id, profile?.description ?? '', language);

  useEffect(() => {
    let active = true;
    setProfile(null);
    setLoading(true);
    setError(null);
    setFailedArtistId(null);
    setShowAllTracks(false);
    setDescriptionExpanded(false);

    const load = async () => {
      try {
        if (fromStats === '1' && name) {
          const artist = await findCreditedArtist(name, videoId, id === 'search' ? undefined : id).catch(() => null);
          const result = artist && await catalog.getArtist(artist.id).catch(() => null);
          if (!active) return;
          if (result?.tracks.length) {
            setProfile(result);
            return;
          }
          const db = await getDb();
          const artistId = result?.id ?? artist?.id;
          const rows = await db.getAllAsync<tracksRepo.TrackRow & { matched: number; identified: number }>(`SELECT t.*,
            EXISTS(SELECT 1 FROM track_artists a WHERE a.track_id = t.id AND a.artist_id = ?) AS matched,
            EXISTS(SELECT 1 FROM track_artists a WHERE a.track_id = t.id AND a.artist_id IS NOT NULL) AS identified
            FROM tracks t ORDER BY t.title`, artistId ?? null);
          const tracks = rows.filter(row => row.matched || ((!artistId || !row.identified)
            && artistCredits(row.artist).some(credit => matchesArtistName(credit, name)))).map(tracksRepo.rowToTrack);
          if (!active) return;
          setProfile(result ? { ...result, tracks } : { id: artistId ?? '', name, subtitle: '', imageUrl: artist?.imageUrl ?? null,
            description: '', tracks, albums: [], singles: [], eps: [], playlists: [], relatedArtists: [] });
          return;
        }

        if (id !== 'search') {
          const result = await catalog.getArtist(id);
          if (active) setProfile(result);
          return;
        }

        const query = typeof name === 'string' ? name.trim() : '';
        if (!query) {
          setError(t('artist.notFound'));
          return;
        }
        const artist = await resolveArtist(query, videoId);
        if (!active) return;
        if (artist) {
          const result = await catalog.getArtist(artist.id);
          if (active) setProfile(result);
        } else {
          setError(t('artist.notFound'));
        }
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : t('artist.loadFailed'));
          if (id !== 'search') setFailedArtistId(id);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => { active = false; };
  }, [id, name, videoId, fromStats, retry]);

  const openArtist = async (artistId: string) => {
    setLoading(true);
    setError(null);
    setFailedArtistId(artistId);
    try {
      setProfile(await catalog.getArtist(artistId));
      setFailedArtistId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('artist.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const tracks = profile?.tracks.slice(0, INITIAL_TRACK_COUNT) ?? [];
  const relatedArtistItems: CardItem[] = (profile?.relatedArtists ?? []).map((artist) => ({
    id: artist.id,
    title: artist.name,
    subtitle: artist.subtitle,
    imageUrl: artist.imageUrl ?? undefined,
    onPress: () => router.push({ pathname: '/artist/[id]', params: { id: artist.id, name: artist.name } }),
  }));
  const collectionItems = (items: ArtistProfile['albums']): CardItem[] => items.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    imageUrl: item.imageUrl ?? undefined,
    onPress: () => {
      if (item.track) {
        void playQueue([item.track], 0);
        return;
      }
      router.push({
        pathname: '/collection/[id]',
        params: { id: item.id, kind: item.kind === 'playlist' ? 'playlist' : 'album' },
      });
    },
  }));

  const banner = profile?.bannerUrl ?? profile?.imageUrl;
  const header = profile ? (
    <>
      <View style={s.hero}>
        {banner ? (
          <ArtworkImage uri={banner} style={s.heroImage} />
        ) : (
          <View style={[s.heroImage, s.heroPlaceholder]}>
            <Icon name="person" size={104} color="rgba(255,255,255,0.52)" />
          </View>
        )}
        <LinearGradient
          colors={['rgba(10,10,16,0.08)', 'rgba(10,10,16,0.18)', colors.bg]}
          locations={[0, 0.5, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={[s.heroCopy, { paddingTop: insets.top + 76 }]}>
          <Text style={s.artistLabel}>{t('artist.profile')}</Text>
          <Text accessibilityRole="header" style={s.name}>{profile.handle ?? profile.name}</Text>
        </View>
      </View>
      <View style={s.profileContent}>
        {profile.subtitle ? <Text style={s.subtitle}>{profile.subtitle}</Text> : null}
        <View style={s.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.play')}
            disabled={!profile.tracks.length}
            onPress={() => playQueue(profile.tracks, 0)}
            style={[s.playButton, !profile.tracks.length && s.disabled]}
          >
            <Icon name="play" size={26} color={colors.accentText} />
          </Pressable>
          <Text style={s.sectionTitle}>{t('artist.topTracks')}</Text>
          <IconButton icon="share-outline" label={t('actions.share')} disabled={!profile.id}
            onPress={() => void shareContent(profile.name, profile.name,
              `https://music.youtube.com/${profile.id.startsWith('UC') ? 'channel' : 'browse'}/${encodeURIComponent(profile.id)}`)
              .then((result) => { if (result === 'copied') showToast(t('actions.linkCopied')); })
              .catch((error: unknown) => showToast(error instanceof Error ? error.message : t('common.error'), { icon: 'warning-outline' }))} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('radio.artist')}
          disabled={!profile.tracks.length}
          onPress={() => { const seed = profile.tracks[0]; if (seed) openTrackRadio(seed, () => router.push('/mix'), `${t('radio.artist')} · ${profile.name}`); }}
          style={({ pressed }) => [s.addTracksButton, (pressed || !profile.tracks.length) && s.addTracksButtonDimmed]}
        >
          <Icon name="radio-outline" size={18} color={colors.textMuted} />
          <Text style={s.addTracksLabel}>{t('radio.artist')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('artist.addAllTracks')}
          disabled={!profile.tracks.length}
          onPress={() => setShowAddTracks(true)}
          style={({ pressed }) => [s.addTracksButton, (pressed || !profile.tracks.length) && s.addTracksButtonDimmed]}
        >
          <Icon name="add" size={18} color={colors.textMuted} />
          <Text style={s.addTracksLabel}>{t('artist.addAllTracks')}</Text>
        </Pressable>
        {profile.tracks.length > INITIAL_TRACK_COUNT ? (
          <Pressable accessibilityRole="button" onPress={() => setShowAllTracks(true)} hitSlop={8} style={s.showMore}>
            <Text style={s.showMoreText}>{t('artist.showAllTracks', { count: profile.tracks.length })}</Text>
          </Pressable>
        ) : null}
        {profile.description || biography?.description ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={descriptionExpanded ? t('artist.descriptionCollapse') : t('artist.descriptionExpand')}
            onPress={() => setDescriptionExpanded((expanded) => !expanded)}
            style={s.descriptionBlock}
          >
            <Text numberOfLines={descriptionExpanded ? undefined : 2} style={s.description}>{profile.description || biography?.description}</Text>
            <Text style={s.descriptionToggle}>
              {descriptionExpanded ? t('artist.descriptionCollapse') : t('artist.descriptionExpand')}
            </Text>
          </Pressable>
        ) : null}
        {!profile.description && biography ? <Text accessibilityRole="link" onPress={() => void Linking.openURL(biography.sourceUrl)} style={s.description}>{t('artist.biographySource')}</Text> : null}
      </View>
    </>
  ) : null;

  return (
    <View style={s.root}>
      <FlatList
        data={tracks}
        keyExtractor={(track) => track.id}
        contentContainerStyle={{ paddingBottom: layout.listBottomPad }}
        ListHeaderComponent={header}
        renderItem={({ item, index }) => (
          <TrackRow track={item} onPress={() => profile && playQueue(profile.tracks, index)} />
        )}
        ListEmptyComponent={
          loading
            ? null
            : error
              ? <EmptyState
                  message={error}
                  actionLabel={t('common.retry')}
                  onAction={() => failedArtistId ? void openArtist(failedArtistId) : setRetry((value) => value + 1)}
                />
              : profile
                ? <EmptyState message={t('artist.noSongs')} />
                : null
        }
        ListFooterComponent={profile ? (
          <View style={s.artistSections}>
            <Slider title={t('artist.albums')} items={collectionItems(profile.albums)} />
            <Slider title={t('artist.singles')} items={collectionItems(profile.singles)} />
            <Slider title={t('artist.eps')} items={collectionItems(profile.eps)} />
            <Slider title={t('artist.playlists')} items={collectionItems(profile.playlists)} />
            <Slider title={t('artist.relatedArtists')} items={relatedArtistItems} shape="circle" />
          </View>
        ) : null}
        showsVerticalScrollIndicator={false}
      />
      {loading ? <View pointerEvents="none" style={s.loadingOverlay}><EmptyState loading message={t('common.loading')} /></View> : null}
      <View style={[s.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <IconButton
          icon="chevron-back"
          filled
          label={t('common.back')}
          onPress={() => router.canGoBack() ? router.back() : router.replace('/search')}
        />
      </View>
      {profile ? (
        <FullscreenOverlay
          visible={showAllTracks}
          onClose={() => setShowAllTracks(false)}
          contentStyle={[s.allTracksModal, Platform.OS !== 'web' && s.allTracksMobileModal]}
        >
          <SafeAreaProvider style={s.allTracksContent}>
          <SafeAreaView edges={['top', 'bottom']} style={s.allTracksContent}>
            <View style={s.allTracksHeader}>
              <IconButton icon="chevron-back" filled label={t('common.back')} onPress={() => setShowAllTracks(false)} />
              <View style={s.allTracksTitleWrap}>
                <Text style={s.allTracksEyebrow}>{t('artist.topTracks')}</Text>
                <Text numberOfLines={1} style={s.allTracksTitle}>{profile.name}</Text>
              </View>
            </View>
            <FlatList
              style={s.allTracksList}
              contentContainerStyle={{ paddingBottom: spacing.lg }}
              contentInsetAdjustmentBehavior="never"
              data={profile.tracks}
              keyExtractor={(track) => track.id}
              renderItem={({ item, index }) => (
                <TrackRow
                  track={item}
                  onPress={() => {
                    void playQueue(profile.tracks, index);
                    setShowAllTracks(false);
                  }}
                />
              )}
              ListEmptyComponent={<EmptyState message={t('artist.noSongs')} />}
              showsVerticalScrollIndicator
            />
          </SafeAreaView>
          </SafeAreaProvider>
        </FullscreenOverlay>
      ) : null}
      {profile && showAddTracks ? (
        <AddTracksToPlaylistModal tracks={profile.tracks} onClose={() => setShowAddTracks(false)} />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2, paddingHorizontal: spacing.md },
  hero: { height: HERO_HEIGHT, justifyContent: 'flex-end', overflow: 'hidden', backgroundColor: colors.surfaceAlt },
  heroImage: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  heroPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  artistLabel: { color: colors.text, fontSize: font.sm, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
  name: { color: colors.text, fontSize: font.hero, lineHeight: 40, fontWeight: '900', marginTop: spacing.xs },
  profileContent: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  subtitle: { color: colors.textMuted, fontSize: font.sm, marginBottom: spacing.md },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
  playButton: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', paddingLeft: 3 },
  disabled: { opacity: 0.45 },
  sectionTitle: { color: colors.text, fontSize: font.xl, fontWeight: '800' },
  addTracksButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs, marginBottom: spacing.sm },
  addTracksButtonDimmed: { opacity: 0.5 },
  addTracksLabel: { color: colors.textMuted, fontSize: font.sm, fontWeight: '600' },
  descriptionBlock: { marginBottom: spacing.md },
  description: { color: colors.textMuted, fontSize: font.sm, lineHeight: 18 },
  descriptionToggle: { color: colors.text, fontSize: font.sm, fontWeight: '700', marginTop: spacing.xs },
  showMore: { alignSelf: 'flex-start', paddingVertical: spacing.xs, marginBottom: spacing.sm },
  showMoreText: { color: colors.textMuted, fontSize: font.sm, fontWeight: '700' },
  allTracksModal: { flex: 1, minHeight: 0, backgroundColor: colors.bg },
  allTracksMobileModal: { paddingTop: 0, paddingBottom: 0, paddingHorizontal: 0 },
  allTracksContent: { flex: 1, minHeight: 0 },
  allTracksList: { flex: 1, minHeight: 0 },
  allTracksHeader: { minHeight: 72, flexShrink: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, gap: spacing.md },
  allTracksTitleWrap: { flex: 1 },
  allTracksEyebrow: { color: colors.textMuted, fontSize: font.sm },
  allTracksTitle: { color: colors.text, fontSize: font.lg, fontWeight: '800' },
  artistSections: { paddingTop: spacing.lg },
  candidates: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  chooseTitle: { color: colors.text, fontSize: font.xxl, fontWeight: '800' },
  chooseHint: { color: colors.textMuted, fontSize: font.md, marginTop: spacing.xs, marginBottom: spacing.md },
  candidate: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  candidateImage: { width: 64, height: 64, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  candidateImageWrap: { width: 64, height: 64, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  candidateInfo: { flex: 1 },
  candidateName: { color: colors.text, fontSize: font.lg, fontWeight: '700' },
  candidateSubtitle: { color: colors.textMuted, fontSize: font.sm, marginTop: 2 },
});
