import { create } from 'zustand';
import type { RepeatMode, Track } from '@/types';
import { emptyQueue, type QueueState } from './queue';

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'error';
export type PlaybackContext = { type: 'playlist'; id: number; name: string };

interface PlayerStore {
  queue: QueueState;
  context: PlaybackContext | null;
  status: PlayerStatus;
  error: string | null;
  repeat: RepeatMode;
  shuffle: boolean;
  volume: number;
  sleepTimerEndsAt: number | null;
  sleepTimerPreset: number | 'trackEnd' | null;
  set: (patch: Partial<Omit<PlayerStore, 'set'>>) => void;
}

export const usePlayerStore = create<PlayerStore>((set) => ({
  queue: emptyQueue,
  context: null,
  status: 'idle',
  error: null,
  repeat: 'off',
  shuffle: false,
  volume: 1,
  sleepTimerEndsAt: null,
  sleepTimerPreset: null,
  set: (patch) => set(patch),
}));

export const selectCurrentTrack = (s: PlayerStore): Track | null => s.queue.items[s.queue.index] ?? null;
