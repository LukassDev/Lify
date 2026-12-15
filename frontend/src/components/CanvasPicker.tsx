import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { getDb, settingsRepo } from '@/database';
import { getStreamServerUrl } from '@/services/catalog/server';
import { searchCanvasVideos } from '@/services/canvasSearch';
import { saveCanvas } from '@/services/canvasSelection';
import type { Track } from '@/types';
import { t } from '@/i18n';
import { colors, spacing } from '@/theme/tokens';
import { BottomSheet } from './Overlays';
import { SheetHeader, showToast } from './overlay';
import { Button } from './Button';

export function CanvasPicker({ track, onClose }: { track: Track; onClose: () => void }) {
  const [query, setQuery] = useState(`${track.artist} ${track.title}`.trim());
  const [results, setResults] = useState<{ id: string; title: string; artist: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const choose = async (id: string) => {
    try { await saveCanvas(track.id, id); onClose(); showToast(t('canvas.saved')); }
    catch { showToast(t('common.error'), { icon: 'warning-outline' }); }
  };
  const search = async () => {
    const input = query.trim();
    const direct = input.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})(?:[?&#/].*)?$/)?.[1];
    if (direct) { await choose(direct); return; }
    setBusy(true); setSearched(false); setError(null); setResults([]); setFallback(false);
    try {
      const base = getStreamServerUrl(await settingsRepo.loadSettings(await getDb()));
      const response = await searchCanvasVideos(base, input);
      setResults(response.results);
      setFallback(response.source === 'music');
      setSearched(true);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      setError(`${t('canvas.searchError')} (${detail})`);
    }
    finally { setBusy(false); }
  };
  return <BottomSheet visible onClose={onClose}>
    <SheetHeader title={t('canvas.correct')} subtitle={track.title} onClose={onClose} />
    <TextInput value={query} onChangeText={setQuery} onSubmitEditing={() => void search()} placeholder={t('canvas.placeholder')} placeholderTextColor={colors.textMuted} style={styles.input} />
    <Button label={t('canvas.search')} disabled={!query.trim()} loading={busy} onPress={() => void search()} />
    {error ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{error}</Text> : null}
    {fallback ? <Text style={styles.subtitle}>{t('canvas.musicFallback')}</Text> : null}
    <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
      {searched && !results.length ? <Text style={styles.subtitle}>{t('canvas.empty')}</Text> : null}
      {results.map((item) => <Pressable key={item.id} style={styles.row} onPress={() => void choose(item.id)} accessibilityRole="button">
        <Text style={styles.title}>{item.title}</Text><Text style={styles.subtitle}>{item.artist}</Text>
      </Pressable>)}
    </ScrollView>
  </BottomSheet>;
}
const styles = StyleSheet.create({ input: { color: colors.text, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginVertical: spacing.sm }, list: { maxHeight: 350 }, row: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }, title: { color: colors.text }, subtitle: { color: colors.textMuted } });
