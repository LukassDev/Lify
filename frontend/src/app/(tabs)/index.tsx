import { subscribeReturnToHome } from '@/utils/homeNavigation';
import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { IconButton } from '@/components';
import { Header, Home, Search, type HomeHandle } from '@/components/spotify-clone';
import { t, useTranslation } from '@/i18n';
import { colors, spacing } from '@/theme/tokens';

export default function HomeTab() {
  useTranslation();
  const router = useRouter();
  const homeRef = useRef<HomeHandle>(null);
  const { search } = useLocalSearchParams<{ search?: string }>();
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => subscribeReturnToHome(() => setSearchOpen(false)), []);
  useEffect(() => {
    if (search === '1') {
      setSearchOpen(true);
      router.setParams({ search: undefined });
    }
  }, [router, search]);
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 1024;
  const hour = new Date().getHours();
  const greeting = t(
    hour < 5 || hour >= 18
      ? 'home.greeting.evening'
      : hour < 12
        ? 'home.greeting.morning'
        : 'home.greeting.afternoon',
  );

  return (
    <View style={[s.container, desktop && s.desktopContainer]}>
      {!desktop ? (
        <Header
          title={greeting}
          right={
            <View style={s.headerActions}>
              {searchOpen ? <IconButton icon="arrow-back" label={t('tabs.home')} onPress={() => setSearchOpen(false)} /> : (
                <IconButton icon="search" label={t('search.title')} onPress={() => {
                  requestAnimationFrame(() => homeRef.current?.scrollToTop());
                  setSearchOpen(true);
                }} />
              )}
              <IconButton icon="settings-outline" label={t('home.settings')} onPress={() => router.push('/settings')} />
            </View>
          }
        />
      ) : null}
      {desktop ? (
        <View style={s.desktopActions}>
          {searchOpen ? (
            <IconButton icon="arrow-back" label={t('tabs.home')} onPress={() => setSearchOpen(false)} />
          ) : (
            <IconButton icon="search" label={t('search.title')} onPress={() => {
              requestAnimationFrame(() => homeRef.current?.scrollToTop());
              setSearchOpen(true);
            }} />
          )}
        </View>
      ) : null}
      <View style={s.homeContent}>
        <Home ref={homeRef} />
        {searchOpen ? <View style={s.searchLayer}><Search autoFocus /></View> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  desktopContainer: { backgroundColor: colors.surface },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopActions: { alignItems: 'flex-end', paddingHorizontal: spacing.lg },
  homeContent: { flex: 1, position: 'relative' },
  searchLayer: { ...StyleSheet.absoluteFill, zIndex: 10, backgroundColor: colors.bg },
});
