import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useProgress } from '@/services/audio/useProgress';
import { activeLyricsLine, type Lyrics } from '@/services/lyrics';
import { loadTrackLyrics } from '@/services/trackLyrics';
import { subscribeLyricsChanged } from '@/services/lyricsEvents';
import { t, useTranslation } from '@/i18n';
import { colors, spacing } from '@/theme/tokens';
import type { Track } from '@/types';
import { Icon } from './Icon';

export function LyricsPreview({ track, duration, coverColor, onPress }: { track: Track; duration: number; coverColor?: string | null; onPress: () => void }) {
  useTranslation();
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const { position } = useProgress(200);
  useEffect(() => {
    const controller = new AbortController();
    setLyrics(null); setLoading(true);
    void loadTrackLyrics(track, duration, controller.signal).then((value) => {
      if (!controller.signal.aborted) setLyrics(value);
    }).catch(() => {}).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [track.id, track.title, track.artist, duration, revision]);
  useEffect(() => subscribeLyricsChanged((id) => {
    if (id === track.id) setRevision((value) => value + 1);
  }), [track.id]);
  const active = lyrics?.kind === 'synced' ? activeLyricsLine(lyrics.lines, position) : -1;
  const first = Math.max(0, active);
  const syncedLines = lyrics?.kind === 'synced' ? lyrics.lines.slice(first, first + 5) : [];
  const plainPreview = lyrics?.kind === 'plain' ? lyrics.text.split('\n').slice(0, 5).join('\n') : '';
  return <Pressable accessibilityRole="button" accessibilityLabel={t('player.lyrics.open')} onPress={onPress} style={[s.card, { backgroundColor: coverColor ?? colors.surfaceAlt }]}>
    <View style={s.heading}><Text style={s.title}>{t('player.lyrics.title')}</Text><Icon name="expand-outline" size={20} /></View>
    {loading ? <ActivityIndicator color={colors.text} style={s.loading} />
      : lyrics?.kind === 'synced' && syncedLines.length ? <Text numberOfLines={5} style={s.lines}>
          {syncedLines.map((line, index) => <Text key={first + index} style={first + index === active ? s.active : s.inactive}>
            {index ? '\n' : ''}{line.text || '♪'}
          </Text>)}
        </Text> : <Text numberOfLines={5} style={plainPreview ? s.lines : s.unavailable}>{plainPreview || t('player.lyrics.unavailable')}</Text>}
  </Pressable>;
}

const s = StyleSheet.create({
  card: { marginHorizontal: spacing.lg, marginTop: spacing.xl, borderRadius: 16, padding: spacing.md, minHeight: 220, gap: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  lines: { color: colors.text, fontSize: 21, lineHeight: 30, fontWeight: '700' },
  active: { color: colors.accent },
  inactive: { color: colors.textMuted },
  unavailable: { color: 'rgba(255,255,255,0.78)', fontSize: 14, lineHeight: 20 },
  loading: { alignSelf: 'flex-start', marginTop: spacing.md },
});
