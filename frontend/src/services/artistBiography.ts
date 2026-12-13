import { useEffect, useState } from 'react';
import { getDb, settingsRepo } from '@/database';
import { getStreamServerUrl } from '@/services/catalog/server';
import { isMissingArtist } from '@/utils/artist';
import type { Language } from '@/i18n';

interface Biography {
  description: string;
  sourceUrl: string;
}

export function useArtistBiography(name: string, channelId: string | undefined, description: string, language: Language): Biography | null {
  const [result, setResult] = useState<{ key: string; biography: Biography } | null>(null);
  const key = JSON.stringify([name, channelId, description, language]);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    if (!description.trim() && !isMissingArtist(name)) {
      void (async () => {
        const baseUrl = getStreamServerUrl(await settingsRepo.loadSettings(await getDb()));
        const params = new URLSearchParams({ name, language, channelId: channelId ?? '' });
        const response = await fetch(`${baseUrl}/metadata/artist-biography?${params}`, { signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted && typeof data?.description === 'string' && typeof data?.sourceUrl === 'string') setResult({ key, biography: data });
      })().catch(() => {});
    }
    return () => controller.abort();
  }, [name, channelId, description, language, key]);
  return result?.key === key ? result.biography : null;
}
