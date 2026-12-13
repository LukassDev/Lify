import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { catalog, resolveTrackArtist, type ArtistProfile } from '@/services/catalog';
import type { Track } from '@/types';
import { t, useTranslation } from '@/i18n';
import { colors, spacing } from '@/theme/tokens';
import { isMissingArtist } from '@/utils/artist';
import { ArtworkImage } from './ArtworkImage';
import { useArtistBiography } from '@/services/artistBiography';

export function ArtistPreview({ track, coverColor }: { track: Track; coverColor?: string | null }) {
  const language = useTranslation();
  const router = useRouter();
  const [profile, setProfile] = useState<ArtistProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const name = track.artist.split(',')[0].trim();
  const biography = useArtistBiography(loading ? '' : profile?.name || name, profile?.id, profile?.description ?? '', language);

  useEffect(() => {
    let active = true;
    setProfile(null);
    setExpanded(false);
    if (isMissingArtist(name)) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void resolveTrackArtist(name, track).then(async (artist) => {
      if (!artist) return null;
      let profile: ArtistProfile;
      try {
        profile = await catalog.getArtist(artist.id);
      } catch {
        profile = { ...artist, description: '', tracks: [], albums: [], singles: [], eps: [], playlists: [], relatedArtists: [] };
      }
      return { ...profile, imageUrl: artist.imageUrl ?? profile.imageUrl };
    }).then((result) => {
      if (active) setProfile(result);
    }).catch(() => {}).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [name, track.source, track.sourceId]);

  if (isMissingArtist(name)) return null;
  const openProfile = () => router.push({ pathname: '/artist/[id]', params: profile ? { id: profile.id } : { id: 'search', name, videoId: track.source === 'youtube' ? track.sourceId : '' } });
  const description = profile?.description || biography?.description;
  return <View style={[s.card, { backgroundColor: coverColor ?? colors.surfaceAlt }]}>
    <Text style={s.heading}>{t('artist.about')}</Text>
    {loading ? <ActivityIndicator color={colors.text} style={s.loading} /> : <>
      <Pressable accessibilityRole="button" accessibilityLabel={t('artist.openProfile', { name })} onPress={openProfile}>
        <ArtworkImage uri={profile?.imageUrl} placeholderIcon="person" style={s.image} />
      </Pressable>
      <View style={s.content}>
        <Pressable accessibilityRole="button" onPress={openProfile}><Text style={s.name}>{profile?.name || name}</Text></Pressable>
        <Text numberOfLines={expanded ? undefined : 3} style={s.description}>{description || t('artist.descriptionUnavailable')}</Text>
        {description ? <Pressable accessibilityRole="button" onPress={() => setExpanded(!expanded)}>
          <Text style={s.more}>{t(expanded ? 'artist.descriptionCollapse' : 'artist.seeMore')}</Text>
        </Pressable> : null}
        {!profile?.description && biography ? <Text accessibilityRole="link" onPress={() => void Linking.openURL(biography.sourceUrl)} style={s.secondary}>{t('artist.biographySource')}</Text> : null}
      </View>
    </>}
  </View>;
}

const s = StyleSheet.create({
  card: { marginHorizontal: spacing.lg, marginTop: spacing.xl, borderRadius: 16, overflow: 'hidden' },
  heading: { color: colors.text, fontSize: 17, fontWeight: '800', padding: spacing.md },
  image: { width: '100%', height: 190 },
  content: { padding: spacing.md, gap: spacing.sm },
  name: { color: colors.text, fontSize: 20, fontWeight: '800' },
  secondary: { color: colors.textMuted, fontSize: 14 },
  description: { color: colors.text, fontSize: 14, lineHeight: 21 },
  more: { color: colors.text, fontWeight: '700' },
  loading: { margin: spacing.xl },
});
