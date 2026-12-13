import type { Track } from '@/types';
import { catalog } from '@/services/catalog';
import { usePersonalMixStore } from '@/features/playlists/personalMixStore';
import { t } from '@/i18n';

/** Open the radio immediately; filling it does not change the active playback queue. */
export function openTrackRadio(seed: Track, navigate: () => void, title = `${t('radio.track')} · ${seed.title}`): void {
  const request = usePersonalMixStore.getState().startRadio(title, seed);
  navigate();
  void (async () => {
    const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase();
    const source = seed.source === 'youtube' ? seed : (await catalog.search(`${seed.title} ${seed.artist}`)).find((candidate) =>
      normalize(candidate.title) === normalize(seed.title)
      && !!seed.artist.trim() && normalize(candidate.artist).includes(normalize(seed.artist)));
    if (!source) throw new Error(t('radio.unavailable'));
    const related = await catalog.getRelated(source);
    if (!related.length) throw new Error(t('radio.unavailable'));
    const seen = new Set([seed.id]);
    const tracks = [seed, ...related.filter((track) => {
      if (seen.has(track.id)) return false;
      seen.add(track.id); return true;
    })];
    usePersonalMixStore.getState().finishRadio(request, tracks);
  })().catch((error: unknown) => {
    usePersonalMixStore.getState().finishRadio(request, [seed], error instanceof Error ? error.message : t('radio.unavailable'));
  });
}
