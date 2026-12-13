import { attachPlayerEvents, restoreNativeQueue } from './controller';

/** Serviço registrado em index.ts via TrackPlayer.registerPlaybackService. */
export async function playbackService() {
  attachPlayerEvents();
  await restoreNativeQueue().catch((error: unknown) => console.warn('[stats] Could not restore playback tracking', error));
}
