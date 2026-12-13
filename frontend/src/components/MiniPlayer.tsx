import { isMissingArtist } from '@/utils/artist';
import { ActivityIndicator, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRef } from 'react';
import { useRouter } from 'expo-router';
import { useProgress } from '@/services/audio/useProgress';
import { usePlayer } from '@/features/player/usePlayer';
import { next, previous, togglePlay } from '@/services/audio/controller';
import { t, useTranslation } from '@/i18n';
import { tintFor } from '@/utils/color';
import { colors, font, layout, spacing } from '@/theme/tokens';
import { Cover } from './Cover';
import { ScrollingTitle } from './ScrollingTitle';
import { IconButton } from './IconButton';

/** Cartão flutuante com a faixa atual; toque abre o player em tela cheia. */
export function MiniPlayer({ desktop = false }: { desktop?: boolean }) {
  useTranslation();
  const router = useRouter();
  const { track, status, favorite, toggleFavorite } = usePlayer();
  const { position, duration } = useProgress(1000);
  const pointerStartX = useRef<number | null>(null);
  const swipeResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 18 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dx <= -45) void next(true);
      else if (gesture.dx >= 45) void previous();
    },
  });
  const pointerHandlers = Platform.OS === 'web' ? {
    onPointerDown: (event: { clientX: number; pointerType: string }) => {
      if (event.pointerType === 'mouse') pointerStartX.current = event.clientX;
    },
    onPointerUp: (event: { clientX: number; preventDefault: () => void }) => {
      if (pointerStartX.current === null) return;
      const delta = event.clientX - pointerStartX.current;
      pointerStartX.current = null;
      if (Math.abs(delta) < 45) return;
      event.preventDefault();
      if (delta < 0) void next(true);
      else void previous();
    },
    onPointerCancel: () => { pointerStartX.current = null; },
  } : {};
  if (!track) return null;

  const total = duration || track.durationSec || 0;
  const progress = total > 0 ? Math.min(1, Math.max(0, position / total)) : 0;
  const playing = status === 'playing';
  const busy = status === 'loading' || status === 'buffering';

  return (
    <View style={[s.slot, desktop && s.desktopSlot]}>
      <View style={[s.box, desktop && s.desktopBox, { backgroundColor: desktop ? colors.surface : tintFor(track.id, 0.2, 0.45) }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('player.nowPlaying')}
          onPress={() => router.push('/player')}
          style={s.trackInfo}
          {...swipeResponder.panHandlers}
          {...(pointerHandlers as React.ComponentProps<typeof Pressable>)}
        >
          <Cover uri={track.artworkUrl} size={44} />
          <View style={s.info}>
            <ScrollingTitle text={track.title} style={s.title} />
            <Text numberOfLines={1} style={[s.sub, status === 'error' && { color: colors.danger }]}>
              {status === 'loading' ? t('player.loading') : status === 'error' ? t('player.miniError') : (isMissingArtist(track.artist) ? t('artist.unknown') : track.artist)}
            </Text>
          </View>
        </Pressable>
        <IconButton icon={favorite ? 'heart' : 'heart-outline'} label={favorite ? t('player.unlike') : t('player.like')} size={22}
          color={favorite ? colors.accent : colors.text} onPress={toggleFavorite} />
        {busy ? (
          <View style={s.spinner}><ActivityIndicator color={colors.text} /></View>
        ) : (
          <IconButton icon={playing ? 'pause' : 'play'} label={playing ? t('player.pause') : t('player.play')} size={28} onPress={() => void togglePlay()} />
        )}
        <View accessibilityRole="progressbar" accessibilityLabel={t('player.position')}
          accessibilityValue={{ min: 0, max: total, now: Math.min(position, total) }} style={s.progressTrack}>
          <View style={[s.progressFill, { width: `${progress * 100}%` }]} />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  slot: { height: layout.miniPlayerHeight, justifyContent: 'flex-end' },
  desktopSlot: { height: layout.miniPlayerHeight, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  box: {
    height: layout.miniPlayerHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.md, borderRadius: 0, marginHorizontal: 0, marginBottom: 0,
    overflow: 'hidden',
  },
  desktopBox: { height: layout.miniPlayerHeight, marginHorizontal: 0, marginBottom: 0, borderRadius: 0 },
  trackInfo: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  info: { flex: 1, marginLeft: spacing.xs },
  title: { color: colors.text, fontSize: font.md, fontWeight: '700' },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: font.sm },
  spinner: { width: 40, alignItems: 'center' },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  progressFill: { height: '100%', backgroundColor: colors.accent },
});
