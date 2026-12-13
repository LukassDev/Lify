import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Track } from '@/types';
import { isMissingArtist } from '@/utils/artist';
import { t } from '@/i18n';
import { colors, font, spacing } from '@/theme/tokens';
import { ArtworkImage } from '../ArtworkImage';
import { ScrollingTitle } from '../ScrollingTitle';

export function PlaylistTrack({ track, active, onPress, onMore }: {
  track: Track;
  active: boolean;
  onPress: () => void;
  onMore: () => void;
}) {
  return (
    <View style={s.container}>
      <Pressable accessibilityRole="button" onPress={onPress} style={s.play}>
        <View style={s.imageWrap}><ArtworkImage uri={track.artworkUrl} style={s.image} /></View>
        <View style={s.content}>
          <ScrollingTitle text={track.title} style={[s.title, active && s.active]} />
          <Text numberOfLines={1} style={s.artist}>{isMissingArtist(track.artist) ? t('artist.unknown') : track.artist}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t('trackRow.moreOptions')} onPress={onMore} hitSlop={12} style={s.more}>
        <Text style={s.moreIcon}>⋯</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  container: { height: 66, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center' },
  play: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
  imageWrap: { width: 50, height: 50, marginRight: 10, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  image: { width: 50, height: 50 },
  content: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 17, lineHeight: 20 },
  active: { color: colors.accent },
  artist: { color: colors.textMuted, fontSize: font.md, lineHeight: 18, marginTop: 2 },
  more: { width: 40, alignItems: 'flex-end', justifyContent: 'center' },
  moreIcon: { color: colors.textMuted, fontSize: 22 },
});
