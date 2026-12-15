import { savedCanvas, saveCanvas, subscribeCanvas } from '@/services/canvasSelection';
import { isMissingArtist, splitArtistCredits } from '@/utils/artist';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, FlatList, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextStyle } from 'react-native';
import { useRouter } from 'expo-router';
import Slider from '@react-native-community/slider';
import { LinearGradient } from 'expo-linear-gradient';
import { useProgress } from '@/services/audio/useProgress';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Cover, EmptyState, FavoriteToast, Icon, IconButton, QueueSheet, SleepTimerModal, TrackActionsModal } from '@/components';
import { usePlayer } from '@/features/player/usePlayer';
import { LyricsModal } from '@/components/LyricsModal';
import { LyricsPreview } from '@/components/LyricsPreview';
import { ScrollingTitle } from '@/components/ScrollingTitle';
import { ArtistPreview } from '@/components/ArtistPreview';
import { BottomSheet } from '@/components/Overlays';
import { SheetHeader } from '@/components/overlay';
import { ArtworkImage } from '@/components/ArtworkImage';
import { CanvasVideo } from '@/components/CanvasVideo';
import { getDb, settingsRepo, tracksRepo } from '@/database';
import { getStreamServerUrl } from '@/services/catalog/server';
import { resolveTrackArtist } from '@/services/catalog';
import { catalog } from '@/services/catalog';
import { findVideoForCanvas, preferredCanvasVideoId } from '@/services/officialVideo';
import { savedDownloadArtwork } from '@/services/downloadArtwork';
import { openTrackRadio } from '@/services/audio/radio';
import { showToast } from '@/components/overlay';
import {
  cancelSleepTimer, next, previous, seekTo, setRepeat, setSleepTimer, setSleepTimerAtTrackEnd, setVolume, toggleShuffle, togglePlay,
} from '@/services/audio/controller';
import { usePlayerStore } from '@/services/audio/store';
import { t, useTranslation } from '@/i18n';
import type { RepeatMode } from '@/types';
import { gradientFor } from '@/utils/color';
import { formatDuration } from '@/utils/track';
import { colors, font, radius, shadow, spacing } from '@/theme/tokens';

const REPEAT_NEXT: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'reverse', reverse: 'off' };

function OutlinedText({ children, style, numberOfLines }: { children: string; style: StyleProp<TextStyle>; numberOfLines?: number }) {
  return <View pointerEvents="none">
    {[[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], index) => (
      <Text key={index} accessible={false} numberOfLines={numberOfLines} style={[style, { position: 'absolute', top: 0, left: 0, right: 0, color: '#000', transform: [{ translateX: x }, { translateY: y }] }]}>{children}</Text>
    ))}
    <Text numberOfLines={numberOfLines} style={style}>{children}</Text>
  </View>;
}

export default function PlayerScreen() {
  useTranslation();
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = Platform.OS === 'web' && width >= 1024;
  const { track, status, error, repeat, shuffle, favorite, toggleFavorite } = usePlayer();
  const playbackContext = usePlayerStore((state) => state.context);
  const volume = usePlayerStore((state) => state.volume);
  const sleepTimerEndsAt = usePlayerStore((state) => state.sleepTimerEndsAt);
  const sleepTimerPreset = usePlayerStore((state) => state.sleepTimerPreset);
  const { position, duration } = useProgress(500);
  const [dragging, setDragging] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number }>();
  const [queueOpen, setQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [artistChooserOpen, setArtistChooserOpen] = useState(false);
  const [artistChoices, setArtistChoices] = useState<{ name: string; id: string | null; imageUrl: string | null; description: string; subtitle: string }[]>([]);
  const [expandedArtist, setExpandedArtist] = useState<string | null>(null);
  const [sleepTimerVisible, setSleepTimerVisible] = useState(false);
  const [timerNow, setTimerNow] = useState(Date.now());
  const [coverColor, setCoverColor] = useState<string | null>(null);
  const [failedArtwork, setFailedArtwork] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<{ trackId: string; uri: string; videoId: string; primary: boolean } | null>(null);
  const [readyCanvasUri, setReadyCanvasUri] = useState<string | null>(null);
  const canvasRequestId = useRef(0);
  const failedCanvasUri = useRef<string | null>(null);
  const failedCanvasIds = useRef(new Set<string>());
  const retriedCanvasIds = useRef(new Set<string>());
  const [showCanvas, setShowCanvas] = useState(true);
  const [immersive, setImmersive] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [canvasSearchVersion, setCanvasSearchVersion] = useState(0);
  const [canvasSearching, setCanvasSearching] = useState(false);
  const canvasManualSearch = useRef(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coverOpacity = useRef(new Animated.Value(1)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  const artistNames = splitArtistCredits(track?.artist);
  const artistNamesKey = artistNames.join('|');

  const playing = status === 'playing';
  const scale = useRef(new Animated.Value(playing ? 1 : 0.9)).current;
  useEffect(() => {
    Animated.spring(scale, { toValue: playing ? 1 : 0.9, useNativeDriver: true, friction: 7 }).start();
  }, [playing, scale]);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => subscription.remove();
  }, []);
  useEffect(() => () => { if (releaseTimer.current) clearTimeout(releaseTimer.current); }, []);
  useEffect(() => {
    coverOpacity.setValue(0.35);
    const transition = Animated.timing(coverOpacity, { toValue: 1, duration: 280, useNativeDriver: true });
    transition.start();
    return () => transition.stop();
  }, [track?.id, coverOpacity]);
  useEffect(() => {
    let active = true;
    setCoverColor(null);
    if (track?.artworkUrl) {
      void (async () => {
        const uri = await savedDownloadArtwork(track.artworkUrl) ?? track.artworkUrl;
        const { getColors } = await import('react-native-image-colors');
        const palette = await getColors(uri, { cache: true, key: `${track.id}:${track.artworkUrl}`, quality: 'lowest', fallback: '#343b45' });
        const color = palette.platform === 'ios' ? palette.background : palette.dominant;
        if (active && /^#[0-9a-f]{6}$/i.test(color)) {
          const channels = [1, 3, 5].map((index) => Math.round(parseInt(color.slice(index, index + 2), 16) * 0.55).toString(16).padStart(2, '0'));
          setCoverColor(`#${channels.join('')}`);
        }
      })().catch(() => {});
    }
    return () => { active = false; };
  }, [track?.id, track?.artworkUrl]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!artistChooserOpen || artistNames.length < 2) return;
    let active = true;
    setExpandedArtist(null);
    setArtistChoices(artistNames.map((name) => ({ name, id: null, imageUrl: null, description: '', subtitle: '' })));
    void Promise.all(artistNames.map(async (name) => {
      try {
        const artist = await resolveTrackArtist(name, track);
        const profile = artist ? await catalog.getArtist(artist.id).catch(() => null) : null;
        const choice = {
          name,
          id: artist?.id ?? null,
          imageUrl: artist?.imageUrl ?? profile?.imageUrl ?? null,
          description: profile?.description ?? '',
          subtitle: profile?.subtitle ?? artist?.subtitle ?? '',
        };
        if (track) await tracksRepo.saveArtistProfileForTrack(await getDb(), track.id, {
          name,
          artistId: choice.id,
          imageUrl: choice.imageUrl,
        });
        return choice;
      } catch {
        return { name, id: null, imageUrl: null, description: '', subtitle: '' };
      }
    })).then((choices) => { if (active) setArtistChoices(choices); });
    return () => { active = false; };
  }, [artistChooserOpen, artistNamesKey, track?.source, track?.sourceId]);
  useEffect(() => subscribeCanvas((id) => { if (id === track?.id) setCanvasSearchVersion((v) => v + 1); }), [track?.id]);
  useEffect(() => {
    let active = true;
    const notifySearch = canvasManualSearch.current;
    canvasRequestId.current++;
    canvasManualSearch.current = false;
    failedCanvasUri.current = null;
    failedCanvasIds.current.clear();
    retriedCanvasIds.current.clear();
    setCanvas(null);
    if (track) {
      setCanvasSearching(true);
      void (async () => {
        const settings = await settingsRepo.loadSettings(await getDb());
        const baseUrl = getStreamServerUrl(settings);
        const primaryId = preferredCanvasVideoId(track);
        const existing = await savedCanvas(track.id);
        const id = existing ?? await findVideoForCanvas(track, baseUrl).catch((error: unknown) => {
          if (!primaryId) throw error;
          console.warn('[canvas] Video search failed; using track video', error);
          return null;
        }) ?? primaryId;
        if (id && !existing) await saveCanvas(track.id, id, true);
        const selected = id ? await savedCanvas(track.id) : null;
        if (active && selected) setCanvas({ trackId: track.id, uri: `${baseUrl}/canvas/${encodeURIComponent(selected)}`, videoId: selected, primary: selected === primaryId });
        else if (active && notifySearch) showToast(t('player.videoUnavailable'), { icon: 'warning-outline' });
      })().catch((error: unknown) => {
        if (active) {
          console.warn('[canvas] Video search failed', error);
          if (notifySearch) showToast(t('common.error'), { icon: 'warning-outline' });
        }
      }).finally(() => { if (active) setCanvasSearching(false); });
    }
    return () => { active = false; canvasRequestId.current++; };
  }, [track?.id, track?.title, track?.artist, canvasSearchVersion]);
  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const interval = setInterval(() => setTimerNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [sleepTimerEndsAt]);

  if (!track) {
    return (
      <SafeAreaView style={s.root}>
        <EmptyState icon="musical-notes" message={t('player.nothing')} />
        <View style={{ alignItems: 'center' }}>
          <Button
            label={t('common.close')}
            onPress={() => router.canGoBack() ? router.back() : router.replace('/')}
          />
        </View>
      </SafeAreaView>
    );
  }

  const total = duration || track.durationSec || 0;
  const shown = dragging ?? position;
  const busy = status === 'loading' || status === 'buffering';
  const [fallbackTop] = gradientFor(track.id, colors.bg);
  const top = coverColor ?? fallbackTop;
  const fallbackVideoId = canvas?.trackId === track.id ? canvas.videoId : preferredCanvasVideoId(track);
  const fallbackArtwork = fallbackVideoId ? `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` : null;
  const artworkUri = track.artworkUrl && failedArtwork !== track.artworkUrl ? track.artworkUrl : fallbackArtwork;
  const cover = desktop
    ? Math.min(360, Math.max(220, height - 250), (width - spacing.lg * 4) * 0.34)
    : Math.min(width - spacing.lg * 2, 360);
  const timerRemaining = sleepTimerEndsAt
    ? Math.ceil(Math.max(0, sleepTimerEndsAt - timerNow) / 1000)
    : null;
  const handleCanvasError = (failed: NonNullable<typeof canvas>) => {
    if (failed.trackId !== track.id || failedCanvasUri.current === failed.uri) return;
    failedCanvasUri.current = failed.uri;
    setCanvas((current) => current?.uri === failed.uri ? null : current);
    const requestId = ++canvasRequestId.current;
    setCanvasSearching(true);
    void (async () => {
      // Uma resposta temporária de servidor ocupado não significa que o vídeo falhou.
      if (failed.primary && !retriedCanvasIds.current.has(failed.videoId)) {
        retriedCanvasIds.current.add(failed.videoId);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (canvasRequestId.current === requestId) {
          setCanvas({ ...failed, uri: `${failed.uri}${failed.uri.includes('?') ? '&' : '?'}retry=1` });
        }
        return;
      }
      // Keep the selected video even when the server is temporarily unavailable.
    })().catch((error: unknown) => console.warn('[canvas] Alternate video search failed', error))
      .finally(() => { if (canvasRequestId.current === requestId) setCanvasSearching(false); });
  };

  const toggleCanvas = () => {
    if (!canvas || canvas.trackId !== track.id) {
      setShowCanvas(true);
      if (canvasSearching) showToast(t('common.loading'));
      else { canvasManualSearch.current = true; showToast(t('common.loading')); setCanvasSearchVersion((value) => value + 1); }
      return;
    }
    setShowCanvas((value) => !value);
  };

  const onRelease = (v: number) => {
    void seekTo(v);
    setDragging(v); // segura o polegar no lugar até o player reportar a nova posição
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    releaseTimer.current = setTimeout(() => setDragging(null), 1200);
  };

  const header = (
    <View>
      <View style={[s.top, desktop && s.desktopTop]}>
        <IconButton outlined
          icon="chevron-down"
          size={28}
          label={t('common.close')}
          onPress={() => router.canGoBack() ? router.back() : router.replace('/')}
        />
        <View style={s.topHeading}><OutlinedText numberOfLines={1} style={s.topEyebrow}>{t('player.nowPlaying')}</OutlinedText>{playbackContext?.name ? <OutlinedText numberOfLines={1} style={s.topTitle}>{playbackContext.name}</OutlinedText> : null}</View>
        <View style={s.topActions}>
          {desktop ? <IconButton outlined icon={showCanvas ? 'image-outline' : 'videocam-outline'} label={t(showCanvas ? 'player.showCover' : 'player.showCanvas')} onPress={toggleCanvas} /> : null}
          {desktop ? <IconButton outlined
            icon="timer-outline"
            color={sleepTimerEndsAt ? colors.accent : colors.textMuted}
            label={t('player.sleepTimer.open')}
            onPress={() => setSleepTimerVisible(true)}
          /> : null}
          <IconButton outlined
            icon="ellipsis-horizontal"
            label={t('common.more')}
            onPress={() => setMenu(true)}
            onPressWithPosition={setMenuPosition}
          />
        </View>
      </View>

      <View style={[s.playerContent, desktop && s.desktopPlayerContent]}>
        <View style={desktop && s.desktopArtworkColumn}>
          {!desktop ? <View style={{ height: Math.max(130, Math.min(height * 0.39, 390)) }} /> : (
          <Animated.View style={[s.artWrap, desktop && s.desktopArtWrap, desktop && shadow.card, { opacity: coverOpacity, transform: [{ scale }] }]}>
            <Cover uri={artworkUri} size={cover} radius={radius.lg} />
            {showCanvas && canvas?.trackId === track.id ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius.lg, overflow: 'hidden', opacity: readyCanvasUri === canvas.uri ? 1 : 0 }]}><CanvasVideo key={canvas.uri} uri={canvas.uri} playing={playing && appActive && !reduceMotion && !immersive} onReady={() => setReadyCanvasUri(canvas.uri)} onError={() => handleCanvasError(canvas)} /></View> : null}
          </Animated.View>
          )}
        </View>

        <View style={[s.playerControls, desktop && s.desktopPlayerControls]}>
          <View style={[s.titleRow, desktop && s.desktopTitleRow]}>
            {!desktop ? <Cover uri={artworkUri} size={56} radius={radius.sm} onError={() => { if (track.artworkUrl && artworkUri === track.artworkUrl) setFailedArtwork(track.artworkUrl); }} /> : null}
            <View style={{ flex: 1 }}>
              <ScrollingTitle text={track.title} style={[s.title, s.titleShadow]} />
              {!isMissingArtist(track.artist) ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('artist.openProfile', { name: track.artist })}
                  onPress={() => artistNames.length > 1 ? setArtistChooserOpen(true) : router.push({
                    pathname: '/artist/[id]',
                    params: { id: 'search', name: artistNames[0] ?? track.artist, videoId: track.source === 'youtube' ? track.sourceId : '' },
                  })}
                  hitSlop={6}
                >
                  <OutlinedText numberOfLines={1} style={s.artist}>{track.artist}</OutlinedText>
                </Pressable>
              ) : <OutlinedText numberOfLines={1} style={s.artist}>{t('artist.unknown')}</OutlinedText>}
              {desktop && playbackContext?.type === 'playlist' ? (
                <OutlinedText numberOfLines={1} style={s.artist}>{playbackContext.name}</OutlinedText>
              ) : null}
            </View>
            {desktop ? <IconButton outlined icon="reader-outline" size={22} label={t('player.lyrics.open')} onPress={() => setLyricsOpen(true)} /> : null}
            {desktop ? <IconButton outlined icon="radio-outline" size={22} label={t('radio.track')}
              onPress={() => openTrackRadio(track, () => router.push('/mix'))} /> : null}
            <IconButton outlined icon={favorite ? 'heart' : 'heart-outline'} size={28} color={favorite ? colors.accent : colors.text}
              label={favorite ? t('player.unlike') : t('player.like')} onPress={toggleFavorite} />
          </View>
          {status === 'error' ? (
            <View style={s.errBox}>
              <Text style={s.err}>{error ?? t('player.error')}</Text>
              <Button variant="secondary" icon="refresh" label={t('common.retry')} onPress={() => void togglePlay()} />
            </View>
          ) : null}

          <View style={[s.seek, desktop && s.desktopSeek]}>
            <Slider
              accessibilityLabel={t('player.position')}
              style={{ height: 40 }}
              minimumValue={0}
              maximumValue={Math.max(total, 1)}
              value={Math.min(shown, Math.max(total, 1))}
              disabled={total <= 0}
              minimumTrackTintColor={colors.accent}
              maximumTrackTintColor="rgba(0,0,0,0.55)"
              thumbTintColor={colors.accent}
              onValueChange={setDragging}
              onSlidingComplete={onRelease}
            />
            <View style={s.times}>
              <OutlinedText style={s.time}>{formatDuration(shown)}</OutlinedText>
              <OutlinedText style={s.time}>{formatDuration(total)}</OutlinedText>
            </View>
          </View>

          <View style={[s.controls, desktop && s.desktopControls]}>
            <IconButton outlined
              icon="shuffle"
              size={24}
              color={shuffle ? colors.accent : colors.textMuted}
              selected={shuffle}
              label={t(shuffle ? 'player.shuffle.on' : 'player.shuffle.off')}
              onPress={toggleShuffle}
            />
            <IconButton outlined icon="play-skip-back" size={34} label={t('player.previous')} onPress={() => void previous()} />
            <Pressable accessibilityRole="button" accessibilityLabel={playing ? t('player.pause') : t('player.play')} onPress={() => void togglePlay()} style={s.playBtn}>
              {busy ? <ActivityIndicator color={colors.accentText} /> : <Icon name={playing ? 'pause' : 'play'} size={36} color={colors.accentText} />}
            </Pressable>
            <IconButton outlined icon="play-skip-forward" size={34} label={t('player.next')} onPress={() => void next(true)} />
            <View style={s.repeatButton}>
              {repeat === 'one' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('player.repeat.one')}
                  hitSlop={10}
                  onPress={() => void setRepeat(REPEAT_NEXT[repeat])}
                  style={s.repeatOneButton}
                >
                  <View style={s.reversedRepeatIcon}>
                    <Icon name="refresh" size={25} color={colors.accent} outlined />
                  </View>
                  <Text style={s.repeatOneNumber}>1</Text>
                </Pressable>
              ) : (
                <IconButton outlined
                  icon={repeat === 'reverse' ? 'arrow-undo' : 'repeat'}
                  size={24}
                  color={repeat === 'off' ? colors.textMuted : colors.accent}
                  label={t(`player.repeat.${repeat}`)}
                  onPress={() => void setRepeat(REPEAT_NEXT[repeat])}
                />
              )}
            </View>
          </View>

          {!desktop ? <View style={s.quickActions}>
            <IconButton outlined icon={showCanvas ? 'image-outline' : 'videocam-outline'} label={t(showCanvas ? 'player.showCover' : 'player.showCanvas')} onPress={toggleCanvas} />
            <IconButton outlined icon="reader-outline" label={t('player.lyrics.open')} onPress={() => setLyricsOpen(true)} />
            <IconButton outlined icon="radio-outline" label={t('radio.track')} onPress={() => openTrackRadio(track, () => router.push('/mix'))} />
            <IconButton outlined icon="timer-outline" color={sleepTimerEndsAt ? colors.accent : colors.text} label={t('player.sleepTimer.open')} onPress={() => setSleepTimerVisible(true)} />
          </View> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: queueOpen }}
            accessibilityLabel={queueOpen ? t('player.hideQueue') : t('player.showQueue')}
            onPress={() => setQueueOpen((open) => !open)}
            style={[s.sectionRow, desktop && s.desktopSectionRow]}
            hitSlop={6}
          >
            <OutlinedText style={s.section}>{t('player.nextUp')}</OutlinedText>
            <Icon name={queueOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.text} outlined />
          </Pressable>
        </View>
      </View>
      <LyricsPreview key={`lyrics:${track.id}`} track={track} duration={track.durationSec || duration} coverColor={coverColor} onPress={() => setLyricsOpen(true)} />
      <ArtistPreview key={`artist:${track.id}`} track={track} coverColor={coverColor} />
    </View>
  );

  return (
    <LinearGradient colors={[top, colors.bg]} locations={desktop ? [0, 0.7] : [0, 1]} style={s.root}>
      {(!desktop || immersive) ? <View pointerEvents="none" style={s.ambient}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: coverOpacity }]}>
          <ArtworkImage uri={artworkUri} preferHighResolution style={StyleSheet.absoluteFill} />
        </Animated.View>
        {showCanvas && canvas?.trackId === track.id ? <View style={[StyleSheet.absoluteFill, { opacity: readyCanvasUri === canvas.uri ? 1 : 0 }]}><CanvasVideo key={canvas.uri} uri={canvas.uri} playing={playing && appActive && !reduceMotion} onReady={() => setReadyCanvasUri(canvas.uri)} onError={() => handleCanvasError(canvas)} /></View> : null}
      </View> : null}
      <SafeAreaView style={{ flex: 1 }}>
        <FlatList
          style={immersive ? s.hiddenControls : undefined}
          data={[]}
          renderItem={() => null}
          ListHeaderComponent={header}
          contentContainerStyle={[{ paddingBottom: spacing.xl }, desktop && s.desktopListContent]}
        />
        <View pointerEvents="box-none" style={[s.immersiveOverlay, { top: insets.top + 52 }]}>
          <View pointerEvents="box-none" style={s.immersiveButtonRow}>
            <View style={s.volumeRow}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('player.volume')} accessibilityState={{ expanded: volumeOpen }}
                hitSlop={8} onPress={() => setVolumeOpen((open) => !open)} style={s.volumeButton}>
                <Icon name={volume === 0 ? 'volume-mute-outline' : volume < 0.5 ? 'volume-low-outline' : 'volume-high-outline'} size={22} color={colors.text} outlined />
              </Pressable>
              {volumeOpen ? <View style={s.volumePopover}>
                <Slider accessibilityLabel={t('player.volume')} style={s.volumeSlider} minimumValue={0} maximumValue={1}
                  value={volume} minimumTrackTintColor={colors.accent} maximumTrackTintColor="rgba(255,255,255,0.4)"
                  thumbTintColor={colors.accent} onValueChange={(value) => { void setVolume(value); }} />
              </View> : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t(immersive ? 'player.showControls' : 'player.hideControls')}
              accessibilityState={{ selected: immersive }} hitSlop={10} onPress={() => setImmersive((value) => !value)} style={s.immersiveToggle}>
              <View style={[s.immersiveArrow, s.immersiveArrowTop]}><Icon outlined size={15} name={immersive ? 'arrow-down-outline' : 'arrow-up-outline'} /></View>
              <View style={[s.immersiveArrow, s.immersiveArrowBottom]}><Icon outlined size={15} name={immersive ? 'arrow-up-outline' : 'arrow-down-outline'} /></View>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
      <TrackActionsModal
        track={menu ? track : null}
        position={menuPosition}
        onClose={() => { setMenu(false); setMenuPosition(undefined); }}
      />
      <FavoriteToast />
      {lyricsOpen ? <LyricsModal key={track.id} track={track} duration={track.durationSec || duration} coverColor={coverColor} onClose={() => setLyricsOpen(false)} /> : null}
      <BottomSheet visible={artistChooserOpen} onClose={() => setArtistChooserOpen(false)}>
        <SheetHeader title={t('artist.chooseArtist')} subtitle={t('artist.chooseArtistHint')} onClose={() => setArtistChooserOpen(false)} />
        {artistChoices.map((artist) => <View key={artist.name} style={s.artistChoice}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandedArtist === artist.name }}
            onPress={() => setExpandedArtist((current) => current === artist.name ? null : artist.name)} style={s.artistChoiceHeader}>
            <ArtworkImage uri={artist.imageUrl} placeholderIcon="person" style={s.artistAvatar} />
            <Text numberOfLines={1} style={s.artistChoiceName}>{artist.name}</Text>
            <Icon name={expandedArtist === artist.name ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
          </Pressable>
          {expandedArtist === artist.name ? <View style={s.artistChoiceDetails}>
            {artist.subtitle ? <Text style={s.artistChoiceSubtitle}>{artist.subtitle}</Text> : null}
            {artist.description ? <Text numberOfLines={4} style={s.artistChoiceDescription}>{artist.description}</Text> : null}
            <Button label={t('artist.openProfile', { name: artist.name })} variant="secondary" onPress={() => {
              setArtistChooserOpen(false);
              router.push({ pathname: '/artist/[id]', params: { id: artist.id ?? 'search', name: artist.name, videoId: track.source === 'youtube' ? track.sourceId : '' } });
            }} />
          </View> : null}
        </View>)}
      </BottomSheet>
      <QueueSheet visible={queueOpen} onClose={() => setQueueOpen(false)} />
      <SleepTimerModal
        visible={sleepTimerVisible}
        selectedPreset={sleepTimerPreset}
        remainingTime={timerRemaining === null ? null : formatDuration(timerRemaining)}
        onSelect={(minutes) => { setSleepTimer(minutes); setSleepTimerVisible(false); }}
        onSelectTrackEnd={() => { setSleepTimerAtTrackEnd(); setSleepTimerVisible(false); }}
        onCancel={() => { cancelSleepTimer(); setSleepTimerVisible(false); }}
        onClose={() => setSleepTimerVisible(false)}
      />
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopTop: { maxWidth: 1200, width: '100%', alignSelf: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.xs },
  hiddenControls: { display: 'none' },
  immersiveToggle: { width: 36, height: 36, position: 'relative' },
  immersiveArrow: { position: 'absolute', transform: [{ rotate: '45deg' }] },
  immersiveArrowTop: { top: 4, right: 4 },
  immersiveArrowBottom: { bottom: 4, left: 4 },
  immersiveOverlay: { position: 'absolute', left: 0, right: 0 },
  immersiveButtonRow: { width: '100%', maxWidth: 1200, alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: spacing.md },
  ambient: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden' },
  topHeading: { flex: 1, alignItems: 'center', paddingHorizontal: spacing.xs },
  topEyebrow: { color: colors.text, fontSize: font.xs },
  topTitle: { color: colors.text, fontSize: font.md, fontWeight: '700' },
  quickActions: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.lg, marginTop: spacing.md },
  playerContent: {},
  desktopPlayerContent: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl, width: '100%', maxWidth: 1100, alignSelf: 'center', paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.md },
  desktopArtworkColumn: { flexShrink: 0 },
  artWrap: { alignItems: 'center', marginTop: spacing.md },
  desktopArtWrap: { marginTop: 0 },
  playerControls: {},
  desktopPlayerControls: { flex: 1, minWidth: 0, justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  desktopTitleRow: { paddingHorizontal: 0, marginTop: 0 },
  title: { color: colors.text, fontSize: font.xl, fontWeight: '800' },
  titleShadow: { textShadowColor: '#000', textShadowOffset: { width: 1, height: 1 }, textShadowRadius: 2 },
  artist: { color: '#dedede', fontSize: font.lg, marginTop: 2 },
  artistChoice: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  artistAvatar: { width: 40, height: 40, borderRadius: 20 },
  artistChoiceHeader: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm },
  artistChoiceName: { flex: 1, color: colors.text, fontSize: font.md, fontWeight: '600' },
  artistChoiceDetails: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
  artistChoiceSubtitle: { color: colors.textMuted, fontSize: font.sm },
  artistChoiceDescription: { color: colors.text, fontSize: font.sm, lineHeight: 20 },
  errBox: { paddingHorizontal: spacing.lg, gap: spacing.sm, marginTop: spacing.sm, alignItems: 'flex-start' },
  err: { color: colors.danger },
  seek: { paddingHorizontal: spacing.md, marginTop: spacing.md },
  desktopSeek: { paddingHorizontal: 0, marginTop: spacing.md },
  times: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.md },
  time: { color: '#f0f0f0', fontSize: font.sm },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingHorizontal: spacing.md, marginTop: spacing.md },
  desktopControls: { paddingHorizontal: 0, marginTop: spacing.sm },
  volumeRow: { flexDirection: 'row', alignItems: 'center' },
  volumeButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  volumePopover: { flexDirection: 'row', alignItems: 'center', width: 140 },
  volumeSlider: { flex: 1, height: 36 },
  playBtn: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  repeatButton: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  repeatOneButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  reversedRepeatIcon: { transform: [{ scaleX: -1 }] },
  repeatOneNumber: { position: 'absolute', color: colors.accent, fontSize: 11, fontWeight: '900', lineHeight: 14, textAlign: 'center', textShadowColor: colors.bg, textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 2 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.sm },
  desktopSectionRow: { paddingRight: 0, marginTop: spacing.md, marginBottom: 0 },
  section: { color: colors.text, fontSize: font.lg, fontWeight: '800', paddingHorizontal: spacing.lg },
  qrow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  qmain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  qtitle: { color: colors.text, fontSize: font.md, fontWeight: '600' },
  qsub: { color: colors.textMuted, fontSize: font.sm },
  qPast: { opacity: 0.5 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, marginVertical: spacing.md },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.textMuted },
  dividerText: { color: colors.textMuted, fontSize: font.sm, fontWeight: '700' },
  note: { color: colors.textMuted, fontSize: font.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, textAlign: 'center' },
  desktopListContent: { paddingBottom: spacing.xl },
});
