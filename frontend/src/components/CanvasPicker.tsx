import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { getDb, settingsRepo } from '@/database';
import { getStreamServerUrl } from '@/services/catalog/server';
import { musicItemIdentity } from '@/services/catalog/musicItemIdentity';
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
  const choose = async (id: string) => {
    try { await saveCanvas(track.id, id); onClose(); showToast(t('canvas.saved')); }
    catch { showToast(t('common.error'), { icon: 'warning-outline' }); }
  };
  const search = async () => {
    const input = query.trim();
    const direct = input.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})(?:[?&#/].*)?$/)?.[1];
    if (direct) { await choose(direct); return; }
    setBusy(true); setSearched(false);
    try {
      const base = getStreamServerUrl(await settingsRepo.loadSettings(await getDb()));
      const response = await fetch(`${base}/catalog/youtube-search?q=${encodeURIComponent(input)}`);
      if (!response.ok) throw new Error('search');
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('search');
      setResults(data.flatMap((item) => {
        const { id, artist } = musicItemIdentity(item);
        const title = typeof item?.title === 'string' ? item.title : item?.title?.text ?? '';
        return id && /^[\w-]{11}$/.test(id) ? [{ id, title, artist }] : [];
      }));
      setSearched(true);
    } catch { showToast(t('common.error'), { icon: 'warning-outline' }); }
    finally { setBusy(false); }
  };
  return <BottomSheet visible onClose={onClose}>
    <SheetHeader title={t('canvas.correct')} subtitle={track.title} onClose={onClose} />
    <TextInput value={query} onChangeText={setQuery} onSubmitEditing={() => void search()} placeholder={t('canvas.placeholder')} placeholderTextColor={colors.textMuted} style={styles.input} />
    <Button label={t('canvas.search')} disabled={!query.trim()} loading={busy} onPress={() => void search()} />
    <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
      {searched && !results.length ? <Text style={styles.subtitle}>{t('canvas.empty')}</Text> : null}
      {results.map((item) => <Pressable key={item.id} style={styles.row} onPress={() => void choose(item.id)} accessibilityRole="button">
        <Text style={styles.title}>{item.title}</Text><Text style={styles.subtitle}>{item.artist}</Text>
      </Pressable>)}
    </ScrollView>
  </BottomSheet>;
}
const styles = StyleSheet.create({ input: { color: colors.text, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginVertical: spacing.sm }, list: { maxHeight: 350 }, row: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }, title: { color: colors.text }, subtitle: { color: colors.textMuted } });
