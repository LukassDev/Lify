import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Cover, EmptyState, IconButton, TrackActionsModal, TrackRow } from '@/components';
import type { Track } from '@/types';
import { usePersonalMixStore } from '@/features/playlists/personalMixStore';
import { playQueue } from '@/services/audio/controller';
import { selectCurrentTrack, usePlayerStore } from '@/services/audio/store';
import { t, useTranslation } from '@/i18n';
import { colors, font, layout, spacing } from '@/theme/tokens';
import { gradientFor } from '@/utils/color';
import { savedDownloadArtwork } from '@/services/downloadArtwork';

export default function MixScreen() {
  useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const title = usePersonalMixStore((state) => state.title);
  const tracks = usePersonalMixStore((state) => state.tracks);
  const loading = usePersonalMixStore((state) => state.loading);
  const error = usePersonalMixStore((state) => state.error);
  const current = usePlayerStore(selectCurrentTrack);
  const shuffle = usePlayerStore((state) => state.shuffle);
  const [menuTrack, setMenuTrack] = useState<Track | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number }>();
  const [coverColor, setCoverColor] = useState<string | null>(null);
  const coverUrl = tracks[0]?.artworkUrl;
  useEffect(() => {
    let active = true;
    setCoverColor(null);
    if (coverUrl) void (async () => {
      const uri = await savedDownloadArtwork(coverUrl) ?? coverUrl;
      const { getColors } = await import('react-native-image-colors');
      const palette = await getColors(uri, { cache: true, key: coverUrl, quality: 'lowest', fallback: '#343b45' });
      const color = palette.platform === 'ios' ? palette.background : palette.dominant;
      if (active && /^#[0-9a-f]{6}$/i.test(color)) {
        const channels = [1, 3, 5].map((index) => Math.round(parseInt(color.slice(index, index + 2), 16) * 0.55).toString(16).padStart(2, '0'));
        setCoverColor(`#${channels.join('')}`);
      }
    })().catch(() => {});
    return () => { active = false; };
  }, [coverUrl]);
  const [fallbackColor] = gradientFor(coverUrl || title, colors.bg);
  return <View style={s.root}>
    <FlatList
      data={tracks}
      keyExtractor={(track) => track.id}
      contentContainerStyle={{ paddingBottom: layout.listBottomPad }}
      ListHeaderComponent={<LinearGradient colors={[coverColor ?? fallbackColor, '#20252c', colors.bg]} locations={[0, 0.55, 1]} style={[s.header, { paddingTop: insets.top + 64 }]}>
        <Cover uri={tracks[0]?.artworkUrl} size={180} seed={title} />
        <Text style={s.title}>{title}</Text>
        <Text style={s.meta}>{t('common.tracks', { count: tracks.length })}</Text>
        <View style={s.actions}>
          <IconButton icon="shuffle" size={26} label={t(shuffle ? 'player.shuffle.on' : 'player.shuffle.off')}
            color={shuffle ? colors.accent : colors.textMuted} selected={shuffle} disabled={!tracks.length}
            onPress={() => void playQueue(tracks, 0, !shuffle)} />
          <IconButton icon="play-circle" size={64} color={colors.accent} label={t('common.play')}
            disabled={!tracks.length} onPress={() => void playQueue(tracks, 0)} />
        </View>
      </LinearGradient>}
      renderItem={({ item, index }) => <TrackRow track={item} active={item.id === current?.id}
        onPress={() => void playQueue(tracks, index)}
        onMore={(position) => { setMenuTrack(item); setMenuPosition(position); }} />}
      ListEmptyComponent={!loading ? <EmptyState message={t('search.startTyping')} /> : null}
      ListFooterComponent={loading ? <ActivityIndicator color={colors.accent} style={{ margin: spacing.lg }} /> : error ? <Text style={s.error}>{error}</Text> : null}
    />
    <View style={[s.back, { paddingTop: insets.top + spacing.sm }]}>
      <IconButton icon="chevron-back" filled label={t('common.back')}
        onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    </View>
    <TrackActionsModal track={menuTrack} position={menuPosition}
      onClose={() => { setMenuTrack(null); setMenuPosition(undefined); }} />
  </View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  actions: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.lg, paddingRight: spacing.lg, marginTop: spacing.xs },
  title: { color: colors.text, fontSize: font.xxl, fontWeight: '800', textAlign: 'center' },
  meta: { color: colors.textMuted, fontSize: font.md },
  error: { color: colors.textMuted, textAlign: 'center', padding: spacing.md },
  back: { position: 'absolute', top: 0, left: spacing.md },
});
