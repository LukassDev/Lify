import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDb, tracksRepo } from '@/database';
import { playTrack } from '@/services/audio/controller';
import { showToast } from '@/components/overlay';
import { loadListeningStats, periodBounds, type ListeningStats, type StatsPeriod } from '@/features/stats/stats';
import { enrichStatsMetadata } from '@/features/stats/enrichMetadata';
import { subscribeListeningStats } from '@/services/audio/listeningStats';
import { subscribeLibraryRestored } from '@/utils/libraryEvents';
import { LinearGradient } from 'expo-linear-gradient';
import { ArtworkImage } from '@/components/ArtworkImage';
import { ArtistAvatar, useStatsArtist } from '@/components/StatsPortrait';
import { durationLabel, ListeningNumber } from '@/components/ListeningNumber';
import { MusicalHabits } from '@/components/MusicalHabits';
import { loadHabitHistory } from '@/features/stats/habits';
import { ReplayModal } from '@/components/ReplayModal';
import { t, useTranslation } from '@/i18n';
import { colors, font, radius, spacing } from '@/theme/tokens';

function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export default function StatsScreen() {
  useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [period, setPeriod] = useState<StatsPeriod | 'custom'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [stats, setStats] = useState<(ListeningStats & { range: { start: number; end: number }; history: Awaited<ReturnType<typeof loadHabitHistory>> }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [allArtists, setAllArtists] = useState(false);
  const [retry, setRetry] = useState(0);

  useFocusEffect(useCallback(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      const start = parseDate(from), end = parseDate(to);
      if (period === 'custom' && (!start || !end || start > end)) { setLoading(false); return; }
      const range = period === 'custom' && start && end
        ? { start: start.getTime(), end: new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() }
        : periodBounds(period as StatsPeriod);
      void getDb().then(async (db) => {
        const [stats, history] = await Promise.all([loadListeningStats(db, range.start, range.end), loadHabitHistory(db)]);
        return { ...stats, history, range };
      })
        .then((result) => { if (active && current === request) { setStats(result); setError(false); } })
        .catch((cause: unknown) => { console.error('[stats] Could not load listening statistics', cause); if (active && current === request) setError(true); })
        .finally(() => { if (active && current === request) setLoading(false); });
    };
    setLoading(true);
    refresh();
    void enrichStatsMetadata().catch(() => {});
    const metadataTimer = setInterval(() => { void enrichStatsMetadata().catch(() => {}); }, 60000);
    const unsubscribe = subscribeListeningStats(refresh);
    const unsubscribeRestore = subscribeLibraryRestored(refresh);
    return () => { active = false; clearInterval(metadataTimer); unsubscribe(); unsubscribeRestore(); };
  }, [period, from, to, retry]));
  const topTracks = stats?.tracks.slice().sort((a, b) => b.seconds - a.seconds).slice(0, 5) ?? [];
  const metrics = stats ? [
    { key: 'stats.artists' as const, value: stats.artists.length },
    { key: 'stats.tracks' as const, value: stats.tracks.length },
    { key: 'stats.albums' as const, value: stats.albums.length },
  ] : [];
  return <View style={s.root}>
    <ScrollView contentContainerStyle={[s.content, { paddingTop: insets.top + spacing.lg }]} showsVerticalScrollIndicator={false}>
      <Text style={s.kicker}>LIFY  /  STATS</Text>
      <Text accessibilityRole="header" style={s.title}>{t('stats.title')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
        {(['today', 'week', 'month', 'year', 'all', 'custom'] as const).map((value) =>
          <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: period === value }}
            onPress={() => setPeriod(value)} style={[s.chip, period === value && s.chipSelected]}>
            <Text style={[s.chipText, period === value && s.chipTextSelected]}>{t(`stats.${value}` as const)}</Text>
          </Pressable>)}
      </ScrollView>
      {period === 'custom' ? <View style={s.dateRow}>
        <TextInput value={from} onChangeText={setFrom} placeholder={t('stats.dateFrom')} placeholderTextColor={colors.textMuted} style={s.dateInput} />
        <TextInput value={to} onChangeText={setTo} placeholder={t('stats.dateTo')} placeholderTextColor={colors.textMuted} style={s.dateInput} />
      </View> : null}
      {period === 'custom' && (!parseDate(from) || !parseDate(to) || parseDate(from)!.getTime() > parseDate(to)!.getTime()) ? <Text style={s.muted}>{t('stats.dateHint')}</Text> : null}
      {period === 'custom' && (!parseDate(from) || !parseDate(to) || parseDate(from)!.getTime() > parseDate(to)!.getTime()) ? null
        : loading ? <ActivityIndicator color={colors.accent} /> : error ? <View style={s.section}>
          <Text style={s.muted}>{t('common.error')}</Text>
          <Pressable accessibilityRole="button" onPress={() => setRetry((value) => value + 1)} style={s.chip}>
            <Text style={s.chipText}>{t('common.retry')}</Text>
          </Pressable>
        </View>
        : stats ? <>
          <LinearGradient colors={['#213c40', '#15292e', '#151c23']} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={s.hero}>
            <View pointerEvents="none" style={s.wave}>{Array.from({ length: 44 }, (_, i) =>
              <View key={i} style={{ width: 3, borderRadius: 2, height: 7 + 74 * Math.abs(Math.sin(i * 0.19) * Math.cos(i * 0.43)), backgroundColor: '#83eacb' }} />)}</View>
            <Text style={s.kicker}>{t('stats.listeningTime').toLocaleUpperCase()}</Text>
            <ListeningNumber seconds={stats.seconds} style={s.heroNumber} />
            {!stats.tracks.length && <Text style={s.muted}>{t('stats.empty')}</Text>}
          </LinearGradient>
          <View style={s.metrics}>
            {metrics.map((metric) => <View key={metric.key} style={s.metric}>
              <Text style={s.metricValue}>{metric.value.toLocaleString()}</Text><Text style={s.muted}>{t(metric.key)}</Text>
            </View>)}
          </View>
          <Pressable accessibilityRole="button" onPress={() => setReplayOpen(true)}>
            <LinearGradient colors={['#452961', '#6a3459', '#ad5843']} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={s.replay}>
              <View style={s.rankInfo}><Text style={s.replayBrand}>LIFY REPLAY  /  {new Date().getFullYear()}</Text>
                <Text style={s.replayText}>{t('stats.relive')}</Text></View><Text style={s.replayArrow}>↗</Text>
            </LinearGradient>
          </Pressable>
          {stats.artists.length > 0 && <View style={s.section}><View style={s.sectionHeader}><Text style={s.heading}>{t('stats.topArtists')}</Text>
            {stats.artists.length > 5 && <Pressable accessibilityRole="button" onPress={() => setAllArtists(!allArtists)}><Text style={s.kicker}>{t(allArtists ? 'stats.less' : 'common.seeAll')}</Text></Pressable>}</View>
            {(allArtists ? stats.artists : stats.artists.slice(0, 5)).map((artist, index) =>
              <ArtistRank key={artist.artistId ?? artist.name} artist={artist} index={index} />)}
          </View>}
          {topTracks.length > 0 && <View style={s.section}><Text style={s.heading}>{t('stats.topTracks')}</Text>
            {topTracks.map((track) => <Pressable key={track.id} accessibilityRole="button"
              accessibilityLabel={t('stats.playTrack', { title: track.title })}
              onPress={() => void playTrack(tracksRepo.rowToTrack(track)).catch(() => showToast(t('common.error'), { icon: 'warning-outline' }))}
              style={({ pressed }) => [s.rankRow, pressed && s.pressed]}>
              <ArtworkImage uri={track.artwork_url} style={s.trackArt} /><View style={s.rankInfo}><Text numberOfLines={1} style={s.rankTitle}>{track.title}</Text>
                <Text numberOfLines={1} style={s.muted}>{track.artist?.trim() || t('artist.unknown')}</Text>
              </View><Text style={s.rankValue}>{durationLabel(track.seconds)}</Text>
            </Pressable>)}
          </View>}
          {stats.albums.length > 0 && <View style={s.section}><Text style={s.heading}>{t('stats.topAlbums')}</Text>
            <View style={s.albumGrid}>{stats.albums.slice(0, 6).map((album) => <Pressable key={album.trackId} accessibilityRole="link"
              accessibilityLabel={t('stats.openAlbum', { title: album.name })}
              onPress={() => router.push({ pathname: '/collection/[id]', params: { id: album.trackId, kind: 'album', fromStats: '1' } })}
              style={({ pressed }) => [s.album, pressed && s.pressed]}>
              <ArtworkImage uri={album.artworkUrl} style={s.albumArt} /><Text numberOfLines={1} style={s.rankTitle}>{album.name}</Text>
              <Text numberOfLines={1} style={s.muted}>{album.artist} · {durationLabel(album.seconds)}</Text>
            </Pressable>)}</View>
          </View>}
          <MusicalHabits key={`${period}/${from}/${to}`} stats={stats} range={stats.range} history={stats.history} />
        </> : null}
    </ScrollView>
    <ReplayModal visible={replayOpen} onClose={() => setReplayOpen(false)} />
  </View>;
}

function ArtistRank({ artist, index }: { artist: ListeningStats['artists'][number]; index: number }) {
  const router = useRouter();
  const profile = useStatsArtist(artist);
  return <Pressable accessibilityRole="link" accessibilityLabel={t('artist.openProfile', { name: artist.name })}
    onPress={() => router.push({ pathname: '/artist/[id]', params: {
      id: artist.artistId ?? profile?.id ?? 'search', name: artist.name, videoId: artist.videoId ?? '', fromStats: '1',
    } })}
    style={({ pressed }) => [s.rankRow, pressed && s.pressed]}>
    <ArtistAvatar uri={profile?.imageUrl ?? artist.imageUrl} size={52} />
    <View style={s.rankInfo}>
      <Text numberOfLines={1} style={s.rankTitle}>{profile?.handle ?? artist.handle ?? artist.name}</Text>
      <Text style={s.muted}>{durationLabel(artist.seconds)}</Text>
    </View>
    <Text style={s.rankNumber}>{String(index + 1).padStart(2, '0')}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg }, content: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg, width: '100%', maxWidth: 850, alignSelf: 'center' },
  hero: { borderRadius: 24, padding: 24, minHeight: 160, justifyContent: 'space-between', overflow: 'hidden' },
  heroNumber: { color: '#edfff8', fontWeight: '900', fontSize: 62, letterSpacing: -3 },
  wave: { position: 'absolute', right: -24, top: 16, bottom: 0, flexDirection: 'row', gap: 3, alignItems: 'center', opacity: .21, transform: [{rotate: '-12deg'}] },
  kicker: { color: '#a5e3d3', fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
  replayBrand: { color: '#ffdfda', fontSize: 11, letterSpacing: 1.6, fontWeight: '800' },
  replayArrow: { color: 'white', fontSize: 28 },
  trackArt: { width: 48, height: 48, backgroundColor: colors.surfaceAlt, borderRadius: 7 },
  albumGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  album: { width: '46%', maxWidth: 188, gap: 5 },
  albumArt: { width: '100%', aspectRatio: 1, borderRadius: 12, backgroundColor: colors.surfaceAlt },
  title: { color: colors.text, fontSize: 42, letterSpacing: -2, fontWeight: '900' }, filters: { gap: spacing.sm, paddingBottom: spacing.xs },
  chip: { backgroundColor: colors.surfaceAlt, borderRadius: radius.pill, paddingVertical: 9, paddingHorizontal: 15 },
  chipSelected: { backgroundColor: colors.accent }, chipText: { color: colors.text, fontWeight: '600' }, chipTextSelected: { color: colors.accentText },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metric: { flex: 1, minWidth: 0, backgroundColor: colors.surfaceAlt, padding: spacing.md, borderRadius: radius.md, gap: spacing.xs },
  metricValue: { color: colors.text, fontSize: 26, fontWeight: '900' }, muted: { color: colors.textMuted, fontSize: font.sm },
  replay: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, padding: 20 }, replayText: { color: colors.text, fontSize: 24, fontWeight: '800' },
  section: { gap: spacing.sm, paddingTop: spacing.xs }, heading: { color: colors.text, fontSize: 20, fontWeight: '800' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, sortControl: { flexDirection: 'row', gap: spacing.xs }, sortChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  sortChipActive: { backgroundColor: colors.accent }, sortText: { color: colors.textMuted, fontSize: font.sm }, sortTextActive: { color: colors.accentText },
  pressed: { opacity: 0.65 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs }, rankNumber: { color: colors.textMuted, fontSize: font.md, minWidth: 26, textAlign: 'center' },
  rankInfo: { flex: 1, minWidth: 0, gap: 3 }, rankTitle: { color: colors.text, fontSize: font.md, fontWeight: '700' }, rankValue: { color: colors.textMuted, fontSize: font.sm },
  dateRow: { flexDirection: 'row', gap: spacing.sm }, dateInput: { flex: 1, color: colors.text, backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: spacing.sm },
});
