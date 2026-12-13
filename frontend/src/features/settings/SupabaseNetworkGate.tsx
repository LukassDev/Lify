import { useEffect } from 'react';
import { Platform } from 'react-native';
import { checkSupabaseConnection, resumeSupabaseSync, useSupabaseSync } from '@/storage/supabase/sync';

export function SupabaseNetworkGate() {
  const enabled = useSupabaseSync((state) => state.enabled);
  useEffect(() => {
    if (!enabled) return;
    const check = () => { void checkSupabaseConnection(true).then((online) => { if (online) void resumeSupabaseSync(true); }); };
    const offline = () => useSupabaseSync.setState({ network: 'offline' });
    check();
    const timer = setInterval(check, 5000);
    if (Platform.OS === 'web') { window.addEventListener('offline', offline); window.addEventListener('online', check); }
    return () => {
      clearInterval(timer);
      if (Platform.OS === 'web') { window.removeEventListener('offline', offline); window.removeEventListener('online', check); }
    };
  }, [enabled]);
  return null;
}
