import { FlatList, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState, IconButton, Screen, TrackRow } from '@/components';
import { useHistory } from '@/features/library/useLibrary';
import { t, useTranslation } from '@/i18n';
import { playQueue } from '@/services/audio/controller';
import { layout } from '@/theme/tokens';
import { uniqueRecentTracks } from '@/utils/recent';

export default function RecentTracksScreen() {
  useTranslation();
  const router = useRouter();
  const { data, loading } = useHistory(500);
  const tracks = uniqueRecentTracks(data);

  return (
    <Screen
      title={t('home.recent')}
      right={<IconButton
        icon="close"
        label={t('common.close')}
        onPress={() => router.canGoBack() ? router.back() : router.replace('/library')}
      />}
    >
      <FlatList
        data={tracks}
        keyExtractor={(track, index) => `${track.id}-${index}`}
        contentContainerStyle={{ paddingBottom: layout.listBottomPad }}
        renderItem={({ item, index }) => (
          <TrackRow track={item} onPress={() => playQueue(tracks, index)} />
        )}
        ListEmptyComponent={
          loading ? null : <EmptyState message={t('library.emptyHistory')} />
        }
        showsVerticalScrollIndicator={false}
      />
      {loading && tracks.length === 0 ? <View pointerEvents="none" style={s.loadingOverlay}><EmptyState loading message={t('common.loading')} /></View> : null}
    </Screen>
  );
}

const s = StyleSheet.create({ loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' } });
