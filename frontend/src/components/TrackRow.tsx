import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import type { Track } from '@/types';
import { isMissingArtist } from '@/utils/artist';
import { formatDuration } from '@/utils/track';
import { colors, font, layout, radius, spacing } from '@/theme/tokens';
import { t, useTranslation } from '@/i18n';
import { useDownloadedTracksStore } from '@/features/downloads';
import { usePlayerStore } from '@/services/audio/store';
import { isTrackDownloaded } from '@/features/downloads/rowDownloadState';
import { Cover } from './Cover';
import { ScrollingTitle } from './ScrollingTitle';
import { Icon } from './Icon';
import { PlayingWaves } from './PlayingWaves';

export function TrackRow({ track, onPress, onMore, onArtistPress, active, trailing }: {
  track: Track; onPress: () => void; onMore?: (position: { x: number; y: number }) => void; onArtistPress?: () => void; active?: boolean; trailing?: React.ReactNode;
}) {
  useTranslation();
  const downloaded = useDownloadedTracksStore((state) => state.trackIds.has(track.id));
  const playing = usePlayerStore((state) => !!active && state.status === 'playing');
  useEffect(() => {
    if (track.source !== 'youtube') {
      useDownloadedTracksStore.getState().setDownloaded(track.id, false);
      return;
    }
    const store = useDownloadedTracksStore.getState();
    const revision = store.revisions[track.id] ?? 0;
    void isTrackDownloaded(track.id, revision)
      .then((available) => {
        const current = useDownloadedTracksStore.getState();
        if ((current.revisions[track.id] ?? 0) === revision) {
          current.setDownloaded(track.id, available);
        }
      })
      .catch((error: unknown) => {
        console.warn('[downloads] Could not check track download status', error);
      });
  }, [track.id, track.source]);

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.surface }]}>
      <View>
        <Cover uri={track.artworkUrl} size={layout.artwork} />
        {active ? (
          <View style={s.activeOverlay}>{playing ? <PlayingWaves /> : <Icon name="stats-chart" size={20} color={colors.accent} />}</View>
        ) : null}
      </View>
      <View style={s.info}>
        <View style={s.titleLine}>
          {active ? <ScrollingTitle text={track.title} containerStyle={s.titleContainer} style={[s.title, { color: colors.accent }]} />
            : <Text numberOfLines={1} style={[s.title, s.titleContainer]}>{track.title}</Text>}
          {downloaded ? (
            <View accessibilityRole="image" accessibilityLabel={t('downloads.available')}>
              <Icon name="checkmark-circle" size={16} color={colors.accent} />
            </View>
          ) : null}
        </View>
        <View style={s.metadata}>
          {onArtistPress && !isMissingArtist(track.artist) ? (
            <Pressable
              accessibilityRole="button"
              onPress={(event) => { event.stopPropagation(); onArtistPress(); }}
              hitSlop={4}
              style={s.artistContainer}
            >
              <Text numberOfLines={1} style={[s.sub, s.artistLink]}>{track.artist}</Text>
            </Pressable>
          ) : <Text numberOfLines={1} style={[s.sub, s.artistContainer]}>{isMissingArtist(track.artist) ? t('artist.unknown') : track.artist}</Text>}
          <Text style={s.sub}> · {formatDuration(track.durationSec)}</Text>
        </View>
      </View>
      {trailing}
      {onMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.more')}
          hitSlop={10}
          style={s.moreButton}
          onPress={(event: GestureResponderEvent) => {
            event.stopPropagation();
            onMore({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
          }}
        >
          <Icon name="ellipsis-horizontal" size={20} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.md },
  info: { flex: 1 },
  metadata: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  artistContainer: { flexShrink: 1 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  titleContainer: { flex: 1 },
  title: { color: colors.text, fontSize: font.lg, fontWeight: '600' },
  sub: { color: colors.textMuted, fontSize: font.md, marginTop: 2 },
  artistLink: { color: colors.accent },
  activeOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  moreButton: { padding: 6, alignItems: 'center', justifyContent: 'center' },
});
