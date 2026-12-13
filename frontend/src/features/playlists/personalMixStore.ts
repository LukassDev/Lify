import { create } from 'zustand';
import type { Track } from '@/types';

interface PersonalMixStore {
  title: string;
  tracks: Track[];
  loading: boolean;
  error: string | null;
  requestId: number;
  open: (title: string, tracks: Track[]) => void;
  startRadio: (title: string, seed: Track) => number;
  finishRadio: (requestId: number, tracks: Track[], error?: string) => void;
}

export const usePersonalMixStore = create<PersonalMixStore>((set, get) => ({
  title: '', tracks: [], loading: false, error: null, requestId: 0,
  open: (title, tracks) => set({ title, tracks, loading: false, error: null, requestId: get().requestId + 1 }),
  startRadio: (title, seed) => {
    const requestId = get().requestId + 1;
    set({ title, tracks: [seed], loading: true, error: null, requestId });
    return requestId;
  },
  finishRadio: (requestId, tracks, error) => {
    if (get().requestId === requestId) set({ tracks, loading: false, error: error ?? null });
  },
}));
