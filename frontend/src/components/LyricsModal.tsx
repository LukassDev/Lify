import { searchLyricsFind } from '@/services/lyricsFind';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useProgress } from '@/services/audio/useProgress';
import { activeLyricsLine, searchLyricsCandidates, type Lyrics, type LyricsCandidate } from '@/services/lyrics';
import { loadTrackLyrics } from '@/services/trackLyrics';
import { getDb, settingsRepo } from '@/database';
import { seekTo } from '@/services/audio/controller';
import { saveManualLyrics } from '@/database/repositories/manualLyrics';
import { notifyLyricsChanged } from '@/services/lyricsEvents';
import type { Track } from '@/types';
import { t, useTranslation } from '@/i18n';
import { colors, font, spacing } from '@/theme/tokens';
import { FullscreenOverlay } from './Overlays';
import { SheetHeader } from './overlay/SheetHeader';
import { Button } from './Button';

export function LyricsModal({ track, duration, coverColor, onClose }: { track: Track; duration: number; coverColor?: string | null; onClose: () => void }) {
  useTranslation();
  const insets = useSafeAreaInsets();
  const { position } = useProgress(200);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; lyrics: Lyrics | null }>({ status: 'loading', lyrics: null });
  const [attempt, setAttempt] = useState(0);
  const [correcting, setCorrecting] = useState(false);
  const [query, setQuery] = useState(track.title);
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searched, setSearched] = useState(false);
  const [lyricsSeekEnabled, setLyricsSeekEnabled] = useState(false);
  const searchController = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef<Record<number, number>>({});
  const viewport = useRef(0);
  const title = track.title;
  const artist = track.artist;

  useEffect(() => {
    let mounted = true;
    void getDb().then(settingsRepo.loadSettings).then((settings) => {
      if (mounted) setLyricsSeekEnabled(settings.lyricsSeekEnabled);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', lyrics: null });
    offsets.current = {};
    scroll.current?.scrollTo({ y: 0, animated: false });
    loadTrackLyrics(track, duration, controller.signal).then((lyrics) => {
      if (!controller.signal.aborted) setState({ status: 'ready', lyrics });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error', lyrics: null });
    });
    return () => controller.abort();
  }, [title, artist, duration, attempt]);

  const lyrics = state.lyrics;
  const active = lyrics?.kind === 'synced' ? activeLyricsLine(lyrics.lines, position) : -1;
  const follow = () => {
    const y = offsets.current[active];
    if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - viewport.current / 3), animated: true });
  };
  useEffect(follow, [active, lyrics]);
  useEffect(() => () => searchController.current?.abort(), []);

  const search = async () => {
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true); setSearchError(false); setSearched(false); setCandidates([]);
    try {
      const results = await Promise.allSettled([searchLyricsCandidates(query, controller.signal), searchLyricsFind(query, controller.signal)]);
      if (results.every((result) => result.status === 'rejected')) throw new Error('Lyrics search failed');
      if (!controller.signal.aborted) { setCandidates(results.flatMap((result) => result.status === 'fulfilled' ? result.value : [])); setSearched(true); }
    } catch {
      if (!controller.signal.aborted) setSearchError(true);
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  return (
    <FullscreenOverlay visible onClose={onClose} contentStyle={{ flex: 1, backgroundColor: coverColor ?? colors.bg, paddingTop: Math.max(insets.top, spacing.md), paddingBottom: Math.max(insets.bottom, spacing.md) }}>
      <SheetHeader title={t('player.lyrics.title')} subtitle={`${track.title} · ${track.artist.trim() || t('artist.unknown')}`} onClose={onClose} />
      {correcting ? (
        <View style={s.correction}>
          <TextInput value={query} onChangeText={setQuery} onSubmitEditing={() => void search()}
            placeholder={t('player.lyrics.searchPlaceholder')} placeholderTextColor={colors.textMuted} style={s.input} />
          <Button label={t('player.lyrics.search')} disabled={!query.trim()} loading={searching} onPress={() => void search()} />
          {searchError ? <Text style={s.muted}>{t('player.lyrics.error')}</Text> : null}
          {searched && candidates.length === 0 ? <Text style={s.muted}>{t('player.lyrics.unavailable')}</Text> : null}
          <ScrollView style={s.scroll}>
            {candidates.map((candidate) => (
              <Pressable key={`${candidate.lyrics.source}:${candidate.id}`} accessibilityRole="button" style={s.candidate} onPress={() => {
                void getDb().then((db) => saveManualLyrics(db, track, candidate.lyrics))
                  .then(() => { setState({ status: 'ready', lyrics: candidate.lyrics }); setCorrecting(false); notifyLyricsChanged(track.id); })
                  .catch(() => setSearchError(true));
              }}>
                <Text style={s.candidateTitle}>{candidate.title}</Text>
                <Text style={s.muted}>{candidate.artist} · {candidate.lyrics.source === 'lyricfind' ? 'LyricFind' : 'LRCLIB'} · {t(candidate.lyrics.kind === 'synced' ? 'player.lyrics.synced' : 'player.lyrics.plain')}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Button label={t('common.cancel')} variant="secondary" onPress={() => { searchController.current?.abort(); setSearching(false); setCorrecting(false); }} />
        </View>
      ) : state.status === 'loading' ? (
        <View style={s.message}><ActivityIndicator color={colors.accent} /><Text style={s.muted}>{t('player.lyrics.loading')}</Text></View>
      ) : state.status === 'error' ? (
        <View style={s.message}><Text style={s.muted}>{t('player.lyrics.error')}</Text><Button label={t('common.retry')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} /></View>
      ) : !lyrics ? (
        <View style={s.message}><Text style={s.muted}>{t('player.lyrics.unavailable')}</Text></View>
      ) : (
        <>
          <Text style={s.muted}>{t(lyrics.kind === 'synced' ? 'player.lyrics.synced' : 'player.lyrics.plain')}</Text>
          <ScrollView ref={scroll} style={s.scroll} contentContainerStyle={s.content}
            onLayout={(event) => { viewport.current = event.nativeEvent.layout.height; follow(); }}
            onContentSizeChange={follow}>
            {lyrics.kind === 'plain' ? <Text selectable style={s.plain}>{lyrics.text}</Text> : lyrics.lines.map((line, index) => (
              <View key={index} onLayout={(event) => { offsets.current[index] = event.nativeEvent.layout.y; if (index === active) follow(); }}>
                {lyricsSeekEnabled ? <Pressable accessibilityRole="button" accessibilityLabel={line.text || '♪'}
                  accessibilityHint={t('player.lyrics.seekHint')} onPress={() => void seekTo(line.time)}>
                  <Text style={[s.line, index === active && s.active]}>{line.text || '♪'}</Text>
                </Pressable> : <Text selectable style={[s.line, index === active && s.active]}>{line.text || '♪'}</Text>}
              </View>
            ))}
          </ScrollView>
          <Text style={s.credit}>{lyrics.source === 'lyricfind' ? 'LyricFind' : t('player.lyrics.source')}</Text>
        </>
      )}
      {!correcting && state.status !== 'loading' ? <Button label={t('player.lyrics.correct')} variant="secondary" onPress={() => setCorrecting(true)} /> : null}
    </FullscreenOverlay>
  );
}

const s = StyleSheet.create({
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  muted: { color: colors.textMuted, fontSize: font.md, textAlign: 'center' },
  scroll: { flex: 1, minHeight: 0 },
  content: { paddingVertical: spacing.lg, gap: spacing.lg },
  plain: { color: colors.text, fontSize: font.lg, lineHeight: 28 },
  line: { color: colors.textMuted, fontSize: font.xl, fontWeight: '700', lineHeight: 32 },
  active: { color: colors.accent },
  credit: { color: colors.textMuted, fontSize: font.xs, textAlign: 'center' },
  correction: { flex: 1, minHeight: 0, gap: spacing.sm },
  input: { color: colors.text, backgroundColor: colors.surfaceAlt, borderRadius: 8, padding: spacing.md },
  candidate: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, alignItems: 'flex-start', gap: 4 },
  candidateTitle: { color: colors.text, fontSize: font.md, fontWeight: '700' },
});
