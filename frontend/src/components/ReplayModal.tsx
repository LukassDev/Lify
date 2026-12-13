import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import { capturePoster } from '@/features/stats/capturePoster';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tracksRepo, getDb } from '@/database';
import { loadListeningStats, statsArtistKey, type ListeningStats } from '@/features/stats/stats';
import { t, useTranslation } from '@/i18n';
import { pause, play } from '@/services/audio/controller';
import type { AudioPlayer } from 'expo-audio';
import { prepareReplayAudio } from '@/features/replay/prepareAudio';
import { selectCurrentTrack, usePlayerStore } from '@/services/audio/store';
import { prefetchArtwork } from '@/services/artwork';
import { ArtworkImage } from './ArtworkImage';
import { durationLabel, ListeningNumber } from './ListeningNumber';
import { ArtistAvatar, useStatsArtist } from './StatsPortrait';

import { IconButton } from './IconButton';
import { showToast } from './overlay';

const scenes = [
  ['#743752', '#331735', '#ffbc8f'],
  ['#16484e', '#062c37', '#b6fada'],
  ['#67418d', '#2e164c', '#ecc9ff'],
  ['#963c34', '#421d31', '#ffd29e'],
  ['#33388a', '#181a52', '#d2d6ff'],
] as const;

function Grooves({ color, size }: { color: string; size: number }) {
  return <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
    {Array.from({ length: 14 }, (_, i) => {
      const diameter = size * (1 - i * .061);
      return <View key={i} style={{ position: 'absolute', width: diameter, height: diameter, borderRadius: diameter / 2, borderWidth: i === 13 ? 8 : 1.5, borderColor: color }} />;
    })}
  </View>;
}


const TOP_COUNT = 5;

function ArtistRank({ artist, index, size, accent }: {
  artist: ListeningStats['artists'][number]; index: number; size: number; accent: string;
}) {
  const profile = useStatsArtist(artist);
  return (
    <View style={s.rankRow}>
      <Text style={[s.rank, { color: accent }]}>{String(index + 1).padStart(2, '0')}</Text>
      <ArtistAvatar uri={profile?.imageUrl ?? artist.imageUrl} size={size} />
      <Text style={s.rankName} numberOfLines={1}>{profile?.handle ?? artist.handle ?? artist.name}</Text>
      <Text style={s.rankTime}>{durationLabel(artist.seconds)}</Text>
    </View>
  );
}

type Story = { kind: 'intro' | 'time' | 'artists' | 'tracks' | 'poster' }
  | { kind: 'artist'; index: number }
  | { kind: 'track'; index: number };

function ArtistStory({ artist, index, size, accent }: {
  artist: ListeningStats['artists'][number]; index: number; size: number; accent: string;
}) {
  const profile = useStatsArtist(artist);
  return <>
    <Text style={[s.storyRank, { color: accent }]}>#{index + 1}</Text>
    <ArtistAvatar uri={profile?.imageUrl ?? artist.imageUrl} size={size} />
    <Text style={s.brand}>{t('stats.topArtists').toLocaleUpperCase()}</Text>
    <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{profile?.handle ?? artist.handle ?? artist.name}</Text>
    <Text style={s.label}>{durationLabel(artist.seconds)}</Text>
  </>;
}

export function ReplayModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const language = useTranslation();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [period, setPeriod] = useState<'month' | 'year'>('year');
  const [anchor, setAnchor] = useState(() => new Date());
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [paletteOffset, setPaletteOffset] = useState(0);
  const [stats, setStats] = useState<ListeningStats | null>(null);
  const stories = useMemo<Story[]>(() => [
    { kind: 'intro' }, { kind: 'time' },
    ...(stats?.artists.slice(0, TOP_COUNT).map((_, index) => ({ kind: 'artist' as const, index })).reverse() ?? []),
    { kind: 'artists' },
    ...(stats?.tracks.slice(0, TOP_COUNT).map((_, index) => ({ kind: 'track' as const, index })).reverse() ?? []),
    { kind: 'tracks' }, { kind: 'poster' },
  ], [stats]);
  const finalStep = stories.length - 1;
  const story = stories[step];
  const finalStepRef = useRef(finalStep);
  finalStepRef.current = finalStep;
  const mostPlayedArtist = stats?.artists[0];
  const featured = useStatsArtist(visible ? mostPlayedArtist : undefined);
  const posterImage = featured?.imageUrl ?? mostPlayedArtist?.imageUrl;
  useEffect(() => {
    if (visible && posterImage) prefetchArtwork([posterImage]);
  }, [visible, posterImage]);
  const [loading, setLoading] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [audioRetry, setAudioRetry] = useState(0);
  const preparation = useRef<ReturnType<typeof prepareReplayAudio> | null>(null);
  const opacity = useRef(new Animated.Value(1)).current;
  const motion = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!playing || !visible || paused) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(motion, { toValue: 1, duration: 5000, useNativeDriver: true }),
      Animated.timing(motion, { toValue: 0, duration: 5000, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [playing, visible, paused, motion]);
  const card = useRef<View>(null);
  const [posterType, setPosterType] = useState<'summary' | 'tracks' | 'artists'>('summary');
  const replayPlayer = useRef<AudioPlayer | null>(null);
  const mainPlayback = useRef<{ id: string; queue: ReturnType<typeof usePlayerStore.getState>['queue'] } | null>(null);
  const startToken = useRef(0);
  const [muted, setMuted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    const start = period === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth(), 1) : new Date(anchor.getFullYear(), 0, 1);
    const end = period === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1) : new Date(anchor.getFullYear() + 1, 0, 1);
    setLoading(true);
    setStats(null);
    void getDb().then((db) => loadListeningStats(db, start.getTime(), end.getTime()))
      .then((result) => { if (active) setStats(result); })
      .catch(() => { if (active) setStats(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [visible, period, anchor]);
  useEffect(() => {
    if (!visible || !stats?.tracks.length) return;
    let active = true;
    const task = prepareReplayAudio(stats);
    preparation.current = task;
    setAudioLoading(true);
    setAudioFailed(false);
    void task.ready.then(failures => {
      if (!active) return;
      setAudioFailed(failures.length > 0);
      setAudioLoading(false);
    });
    return () => {
      active = false;
      if (preparation.current === task) preparation.current = null;
      replayPlayer.current = null;
      task.dispose();
    };
  }, [visible, stats, audioRetry]);
  useEffect(() => {
    opacity.setValue(0);
    const animation = Animated.timing(opacity, { toValue: 1, duration: 280, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [step, playing, opacity]);
  const advance = (delta: number) => setStep((current) => Math.min(finalStepRef.current, Math.max(0, current + delta)));
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 18 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => { if (Math.abs(g.dx) > 42) advance(g.dx < 0 ? 1 : -1); },
  }), []);
  const progress = useRef(new Animated.Value(0)).current;
  const fraction = useRef(0);
  useEffect(() => {
    fraction.current = 0;
    progress.setValue(0);
  }, [step, playing, progress]);
  useEffect(() => {
    if (!playing || !visible || paused || step === finalStep) return;
    const listener = progress.addListener(({ value }) => { fraction.current = value; });
    const timer = Animated.timing(progress, { toValue: 1, duration: (story?.kind === 'artists' || story?.kind === 'tracks' ? 11000 : 8500) * (1 - fraction.current), easing: (v) => v, useNativeDriver: false });
    timer.start(({ finished }) => { if (finished) advance(1); });
    return () => { timer.stop(); progress.removeListener(listener); };
  }, [visible, playing, paused, step, progress, finalStep, story?.kind]);
  useEffect(() => {
    if (!playing || !visible || !stats || !story) return;
    let track: ListeningStats['tracks'][number] | undefined = stats.tracks[0];
    if (story.kind === 'track') track = stats.tracks[story.index];
    if (story.kind === 'artist') {
      const artist = stats.artists[story.index];
      const key = statsArtistKey(artist.name, artist.artistId);
      track = stats.tracks.find(item => item.artistKeys?.includes(key));
    }
    const next = track ? preparation.current?.players.get(track.id) : undefined;
    if (replayPlayer.current !== next) {
      replayPlayer.current?.pause();
      replayPlayer.current = next ?? null;
      if (next) void next.seekTo(0).catch(() => {});
    }
    if (!muted) next?.play(); else next?.pause();
    return () => { if (next && replayPlayer.current === next) next.pause(); };
  }, [visible, playing, step, stats, story, muted]);
  if (!visible) return null;
  const periodName = period === 'year' ? String(anchor.getFullYear())
    : anchor.toLocaleDateString(language, { month: 'long', year: 'numeric' });
  const top = stats?.tracks[0];
  const [bright, dark, accent] = scenes[playing ? (step + paletteOffset) % scenes.length : 0];
  const posterWidth = Math.max(90, Math.min(350, width - 48, (height - insets.top - insets.bottom - 154) * 9 / 16));
  const rowSize = Math.min(52, Math.max(26, Math.floor((height - insets.top - insets.bottom - 220) / 5) - 8));
  const close = () => {
    startToken.current++;
    setStarting(false);
    replayPlayer.current?.pause();
    replayPlayer.current = null;
    const previous = mainPlayback.current;
    const state = usePlayerStore.getState();
    if (previous && state.queue === previous.queue && selectCurrentTrack(state)?.id === previous.id && state.status === 'paused') {
      void play().catch(() => {});
    }
    mainPlayback.current = null;
    setPlaying(false); setPaused(false); setMuted(false); setStep(0); setPosterType('summary'); onClose();
  };
  const startReplay = async () => {
    if (starting || audioLoading || audioFailed) return;
    setStarting(true);
    const token = ++startToken.current;
    const state = usePlayerStore.getState();
    const current = selectCurrentTrack(state);
    if (current && state.status === 'playing') {
      mainPlayback.current = { id: current.id, queue: state.queue };
      await pause().catch(() => { mainPlayback.current = null; });
    }
    if (token !== startToken.current) return;
    setStarting(false);
    setStep(0);
    setPlaying(true);
    setPaletteOffset(Math.floor(Math.random() * scenes.length));
  };
  const shift = (direction: number) => {
    setAnchor((current) => period === 'month'
      ? new Date(current.getFullYear(), current.getMonth() + direction, 1)
      : new Date(current.getFullYear() + direction, 0, 1));
    setStep(0);
  };
  const shareCard = async () => {
    if (!card.current || sharing) return;
    setSharing(true);
    try {
      const uri = await capturePoster(card.current);
      if (Platform.OS === 'web') {
        const blob = await (await fetch(uri)).blob();
        const fileName = `lify-replay-${posterType}.png`;
        const file = new File([blob], fileName, { type: 'image/png' });
        let shared = false;
        if (navigator.share && navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({ title: 'Lify Replay', files: [file] });
            shared = true;
          } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return;
          }
        }
        if (!shared) {
          const link = document.createElement('a');
          link.href = uri;
          link.download = fileName;
          link.click();
          showToast(t('stats.posterDownloaded'));
        }
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Lify Replay', UTI: 'public.png' });
      } else throw new Error(t('actions.shareUnavailable'));
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) showToast(error instanceof Error ? error.message : t('common.error'), { icon: 'warning-outline' });
    } finally { setSharing(false); }
  };
  return <Modal visible animationType="fade" onRequestClose={close}>
    <LinearGradient colors={[bright, dark]} style={[s.root, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 14 }]}>
      <Animated.View pointerEvents="none" style={[s.record, { opacity: .35, transform: [{ translateY: opacity.interpolate({inputRange: [0, 1], outputRange: [36, 0]}) }, { rotate: motion.interpolate({ inputRange: [0, 1], outputRange: ['-22deg', '12deg'] }) }, { scaleX: step === 1 ? .45 : .8 }, { scale: motion.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] }]}>
        <Grooves color={accent} size={Math.min(width * 1.45, 780)} />
      </Animated.View>
      {playing && <View style={s.progress}>{stories.map((_, index) =>
        <View style={s.segment} key={index}><Animated.View style={[s.fill, { width: index < step || (step === finalStep && index === step) ? '100%' : index > step ? '0%' : progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} /></View>)}</View>}
      <View style={s.top}><Text style={s.brand}>LIFY  /  REPLAY {playing && periodName.toLocaleUpperCase()}</Text>
        <View style={s.row}>{playing && <IconButton icon={muted ? 'volume-mute' : 'volume-high'}
          label={t(muted ? 'stats.replayUnmute' : 'stats.replayMute')}
          onPress={() => {
            setMuted(!muted);
          }} />}
          {playing && step < finalStep && <IconButton icon={paused ? 'play' : 'pause'} label={t(paused ? 'stats.resume' : 'stats.pause')} onPress={() => setPaused(!paused)} />}
          <IconButton icon="close" label={t('common.close')} onPress={close} /></View>
      </View>
      {!playing ? <View style={s.intro}>
        <Text style={s.title}>{t('stats.choose')}</Text>
        <View style={s.row}>{(['month', 'year'] as const).map((value) =>
          <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: period === value }}
            onPress={() => setPeriod(value)} style={[s.chip, period === value && s.active]}>
            <Text style={s.small}>{t(value === 'month' ? 'stats.replayMonthly' : 'stats.replayYearly')}</Text></Pressable>)}</View>
        <View style={s.row}><IconButton icon="chevron-back" label={t('stats.replayPrevious')} onPress={() => shift(-1)} />
          <Text style={s.period}>{periodName}</Text><IconButton icon="chevron-forward" label={t('stats.replayNext')} onPress={() => shift(1)} /></View>
        {loading || audioLoading ? <><ActivityIndicator color="white" /><Text style={s.small}>{t('stats.replayPreparing')}</Text></>
          : audioFailed ? <><Text style={s.small}>{t('stats.replayPrepareError')}</Text>
            <Pressable accessibilityRole="button" style={s.button} onPress={() => setAudioRetry(value => value + 1)}>
              <Text style={s.buttonText}>{t('common.retry')}</Text></Pressable></>
          : stats?.tracks.length ? <Pressable accessibilityRole="button" disabled={starting} style={s.button} onPress={() => void startReplay()}>
          <Text style={s.buttonText}>{t('stats.start')}  →</Text></Pressable> : <Text style={s.label}>{t(stats ? 'stats.empty' : 'common.error')}</Text>}
      </View> : stats && <View style={s.stage} {...swipe.panHandlers}>
        <Animated.View style={[s.scene, { opacity, transform: [{ translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [42, 0] }) }, { scale: opacity.interpolate({ inputRange: [0, 1], outputRange: [.90, 1] }) }] }]}>
          {story?.kind === 'intro' && <><Text style={s.brand}>{t('stats.periodStory', { period: periodName })}</Text><Text style={s.title}>{t('stats.soundtrack')}</Text></>}
          {story?.kind === 'time' && <><Text style={s.label}>{t('stats.timeStory')}</Text><ListeningNumber seconds={stats.seconds} style={[s.number, { color: accent }]} /></>}
          {story?.kind === 'artist' && stats.artists[story.index] && <ArtistStory
            artist={stats.artists[story.index]} index={story.index} accent={accent}
            size={Math.min(width * .65, height * .32, 260)} />}
          {story?.kind === 'track' && stats.tracks[story.index] && <>
            <Text style={[s.storyRank, { color: accent }]}>#{story.index + 1}</Text>
            <ArtworkImage uri={stats.tracks[story.index].artwork_url}
              style={{ width: Math.min(width * .65, height * .32, 260), height: Math.min(width * .65, height * .32, 260), borderRadius: 16, backgroundColor: dark }} />
            <Text style={s.brand}>{t('stats.topTracks').toLocaleUpperCase()}</Text>
            <Text numberOfLines={2} adjustsFontSizeToFit style={s.title}>{stats.tracks[story.index].title}</Text>
            <Text numberOfLines={2} style={s.label}>{stats.tracks[story.index].artist}</Text>
          </>}
          {story?.kind === 'artists' && <>
            <Text accessibilityRole="header" style={s.rankingTitle}>{t('stats.replayTopArtists')}</Text>
            {stats.artists.length ? <View style={s.ranking}>
              {stats.artists.slice(0, TOP_COUNT).map((artist, index) =>
                <ArtistRank key={artist.artistId ?? artist.name} artist={artist} index={index} size={rowSize} accent={accent} />)}
            </View> : <Text style={s.label}>{t('artist.unknown')}</Text>}
          </>}
          {story?.kind === 'tracks' && <>
            <Text accessibilityRole="header" style={s.rankingTitle}>{t('stats.replayTopTracks')}</Text>
            <View style={s.ranking}>
              {stats.tracks.slice(0, TOP_COUNT).map((track, index) => (
                <View key={track.id} style={s.rankRow}>
                  <Text style={[s.rank, { color: accent }]}>{String(index + 1).padStart(2, '0')}</Text>
                  <ArtworkImage uri={track.artwork_url} style={{ width: rowSize, height: rowSize, borderRadius: 6, backgroundColor: dark }} />
                  <View style={s.rankTrack}>
                    <Text style={s.rankName} numberOfLines={1}>{track.title}</Text>
                    <Text style={s.rankTime} numberOfLines={1}>{track.artist || t('artist.unknown')}</Text>
                  </View>
                  <Text style={s.rankTime}>{durationLabel(track.seconds)}</Text>
                </View>
              ))}
            </View>
          </>}
          {step === finalStep && <View ref={card} collapsable={false} style={[s.poster, { width: posterWidth, padding: posterWidth * .07 }]}>
            <Text style={[s.brand, {fontSize: posterWidth * .04}]}>LIFY / REPLAY</Text>
            {posterType === 'summary' ? <>
            <View style={s.posterArt}>
              <Grooves size={posterWidth * .80} color="#7279b9" />
              {posterImage && <View style={s.posterPortrait}>
                <ArtworkImage uri={posterImage} placeholderIcon="person" style={{ width: posterWidth * .67, height: posterWidth * .67, borderRadius: posterWidth * .335, backgroundColor: '#343968' }} />
              </View>}
            </View>
            <Text numberOfLines={2} adjustsFontSizeToFit style={[s.posterTitle, { fontSize: posterWidth * .125 }]}>{periodName}</Text>
            {mostPlayedArtist && <Text numberOfLines={2} style={[s.small, { fontSize: posterWidth * .058 }]}>
              {featured?.handle ?? mostPlayedArtist.handle ?? mostPlayedArtist.name}
            </Text>}
            <Text numberOfLines={2} style={[s.label, {fontSize: posterWidth * .05}]}>{top?.title}</Text>
            <Text style={[s.posterValue, {fontSize: posterWidth * .1}]}>{durationLabel(stats.seconds)}</Text>
            <Text style={[s.small, {fontSize: posterWidth * .04}]}>{stats.artists.length} {t('stats.artists')}  ·  {stats.tracks.length} {t('stats.tracks')}</Text>
            </> : <>
              <Text numberOfLines={2} style={[s.posterTitle, { fontSize: posterWidth * .10 }]}>
                {t(posterType === 'tracks' ? 'stats.replayTopTracks' : 'stats.replayTopArtists')}
              </Text>
              <Text style={[s.small, { fontSize: posterWidth * .045 }]}>{periodName}</Text>
              <View style={{ flex: 1, justifyContent: 'center', gap: posterWidth * .04 }}>
                {posterType === 'tracks' ? stats.tracks.slice(0, TOP_COUNT).map((track, index) =>
                  <View key={track.id} style={s.posterRow}>
                    <Text style={[s.posterRank, { fontSize: posterWidth * .06 }]}>{index + 1}</Text>
                    <ArtworkImage uri={track.artwork_url} style={{ width: posterWidth * .14, height: posterWidth * .14, borderRadius: 5 }} />
                    <View style={s.rankTrack}><Text numberOfLines={1} style={[s.small, { fontSize: posterWidth * .047 }]}>{track.title}</Text>
                      <Text numberOfLines={1} style={[s.rankTime, { fontSize: posterWidth * .038 }]}>{track.artist}</Text></View>
                  </View>) : stats.artists.slice(0, TOP_COUNT).map((artist, index) =>
                  <ArtistRank key={artist.artistId ?? artist.name} artist={artist} index={index} size={posterWidth * .14} accent="#ffe6ad" />)}
              </View>
              <Text style={[s.small, { fontSize: posterWidth * .04 }]}>LIFY / REPLAY · {periodName.toLocaleUpperCase()}</Text>
            </>}

          </View>}
        </Animated.View>
        <View style={[StyleSheet.absoluteFill, s.row]} pointerEvents="box-none">
          <Pressable accessibilityRole="button" accessibilityLabel={t('stats.replayPrevious')} disabled={step === 0} style={s.tap} onPress={() => advance(-1)} />
          <Pressable accessibilityRole="button" accessibilityLabel={t('stats.replayNext')} disabled={step === finalStep} style={s.tap} onPress={() => advance(1)} />
        </View>
      </View>}
      {playing && <View style={s.footer}><Text style={s.brand}>{String(step + 1).padStart(2, '0')}  /  {String(stories.length).padStart(2, '0')}</Text>
        {step === finalStep && <View style={s.shareControls}>
          <View style={s.row}>{(['summary', 'tracks', 'artists'] as const).map(type =>
            <Pressable key={type} accessibilityRole="button" accessibilityState={{ selected: posterType === type }}
              onPress={() => setPosterType(type)} style={[s.chip, posterType === type && s.active]}>
              <Text style={s.small}>{t(type === 'summary' ? 'stats.posterSummary' : type === 'tracks' ? 'stats.tracks' : 'stats.artists')}</Text>
            </Pressable>)}</View>
          <Pressable accessibilityRole="button" disabled={sharing} style={s.button} onPress={() => void shareCard()}><Text style={s.buttonText}>{t('stats.shareStory')}  ↗</Text></Pressable>
        </View>}</View>}
    </LinearGradient>
  </Modal>;
}

const s = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden', paddingHorizontal: 20 },
  record: { position: 'absolute', right: '-20%', top: '-12%' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brand: { color: '#fff3ec', fontWeight: '800', letterSpacing: 1.8, fontSize: 12, flexShrink: 1 },
  stage: { flex: 1 },
  scene: { flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center', justifyContent: 'center', gap: 14 },
  intro: { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center', justifyContent: 'center', alignItems: 'flex-start', gap: 22 },
  progress: { flexDirection: 'row', gap: 4, marginBottom: 8 },
  segment: { flex: 1, height: 3, backgroundColor: '#ffffff44', overflow: 'hidden', borderRadius: 2 },
  fill: { height: 3, backgroundColor: '#fff' },
  chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24, backgroundColor: '#321a32' },
  active: { backgroundColor: '#975476' },
  period: { color: 'white', fontSize: 20, fontWeight: '700' },
  title: { color: '#fff4ea', fontWeight: '900', letterSpacing: -2, fontSize: 52, lineHeight: 55 },
  small: { color: '#fff4ea', fontSize: 14, fontWeight: '700' },
  label: { color: '#f3e5ee', fontSize: 20 },
  number: { fontWeight: '900', fontSize: 84, letterSpacing: -4 },
  button: { backgroundColor: '#fff1de', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 28 },
  buttonText: { color: '#2a1930', fontWeight: '800' },
  tap: { flex: 1, height: '100%' },
  poster: { alignSelf: 'center', aspectRatio: 9 / 16, justifyContent: 'space-between', backgroundColor: '#202459', overflow: 'hidden' },
  storyRank: { fontSize: 64, lineHeight: 72, fontWeight: '900', letterSpacing: -3 },
  rankingTitle: { color: '#fff4ea', fontWeight: '900', letterSpacing: -1.6, fontSize: 41 },
  ranking: { gap: 5 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 12, backgroundColor: '#160e263b' },
  rank: { width: 23, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  rankTrack: { flex: 1, minWidth: 0 },
  rankName: { flexShrink: 1, flexGrow: 1, color: '#fff4ea', fontWeight: '800', fontSize: 15 },
  rankTime: { color: '#ffe9f1', fontSize: 12 },
  posterArt: { alignSelf: 'center', justifyContent: 'center', alignItems: 'center' },
  posterPortrait: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  posterTitle: { color: '#ffe6ad', fontWeight: '900', letterSpacing: -2 },
  posterValue: { color: '#ffe6ad', fontWeight: '900' },
  posterRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  posterRank: { color: '#ffe6ad', fontWeight: '900', width: 22 },
  shareControls: { flex: 1, alignItems: 'flex-end', gap: 8 },
  footer: { minHeight: 40, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
});
