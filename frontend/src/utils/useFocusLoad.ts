import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { t } from '@/i18n';
import { subscribeLibraryRestored } from './libraryEvents';

/** Executa `loader` sempre que a tela ganha foco; expõe estado e reload manual. */
export function useFocusLoad<T>(loader: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loaderRef = useRef(loader);
  const requestId = useRef(0);
  loaderRef.current = loader; // sempre a versão mais recente (ex.: depende de um id)

  const reload = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const result = await loaderRef.current();
      if (request === requestId.current) {
        setData(result);
        setError(null);
      }
    } catch (e) {
      if (request === requestId.current) setError(e instanceof Error ? e.message : t('common.error'));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void reload();
    return subscribeLibraryRestored(() => { void reload(); });
  }, [reload]));
  return { data, loading, error, reload };
}
