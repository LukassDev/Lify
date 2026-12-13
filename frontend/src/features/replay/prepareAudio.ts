import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { tracksRepo } from '@/database';
import { statsArtistKey, type ListeningStats } from '@/features/stats/stats';
import { replayAudioSource } from './audioSource';

export function replayTracks(stats: ListeningStats) {
  const tracks = [...stats.tracks.slice(0, 5)];
  for (const artist of stats.artists.slice(0, 5)) {
    const key = statsArtistKey(artist.name, artist.artistId);
    const track = stats.tracks.find(item => item.artistKeys?.includes(key));
    if (track) tracks.push(track);
  }
  return [...new Map(tracks.map(track => [track.id, track])).values()];
}

export function prepareReplayAudio(stats: ListeningStats) {
  const players = new Map<string, AudioPlayer>();
  const pending = new Set<AudioPlayer>();
  const cancellations = new Set<() => void>();
  let cancelled = false;

  const dispose = () => {
    cancelled = true;
    for (const cancel of cancellations) cancel();
    for (const player of [...players.values(), ...pending]) player.remove();
    players.clear();
    pending.clear();
  };

  const load = async (track: ListeningStats['tracks'][number]) => {
    const uri = await replayAudioSource(tracksRepo.rowToTrack(track));
    if (cancelled) return;
    const player = createAudioPlayer({ uri }, { preferredForwardBufferDuration: 12 });
    pending.add(player);
    try {
      await new Promise<void>((resolve, reject) => {
        let finished = false;
        let subscription: ReturnType<AudioPlayer['addListener']> | undefined;
        const finish = (error?: Error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          cancellations.delete(cancel);
          subscription?.remove();
          if (error) reject(error); else resolve();
        };
        const cancel = () => finish(new Error('Audio preparation cancelled'));
        cancellations.add(cancel);
        const timer = setTimeout(() => finish(new Error('Audio loading timed out')), 20000);
        subscription = player.addListener('playbackStatusUpdate', status => {
          if (status.error) finish(new Error(status.error));
          else if (status.isLoaded) finish();
        });
        if (player.isLoaded) finish();
      });
      if (!cancelled) {
        player.loop = true;
        players.set(track.id, player);
      }
    } catch (error) {
      if (!cancelled) player.remove();
      throw error;
    } finally {
      pending.delete(player);
    }
  };

  const tracks = replayTracks(stats);
  let index = 0;
  const failures: string[] = [];
  const worker = async () => {
    while (!cancelled && index < tracks.length) {
      const track = tracks[index++];
      try {
        await load(track);
      } catch {
        if (!cancelled) failures.push(track.id);
      }
    }
  };
  const ready = Promise.all(Array.from({ length: Math.min(3, tracks.length) }, worker)).then(() => failures);
  return { players, ready, dispose };
}
