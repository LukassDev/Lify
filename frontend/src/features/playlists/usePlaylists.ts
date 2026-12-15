import { useCallback } from 'react';
import { getDb, playlistsRepo } from '@/database';
import { useFocusLoad } from '@/utils/useFocusLoad';
import type { PlaylistSummary, Track } from '@/types';
import { cleanupUnreferencedLocalAudio } from '@/storage/localAudioCleanup';
import { beginPlaylistLoad, cachePlaylistSnapshot, cachePlaylistSummaries, getPlaylistSnapshot, isLatestPlaylistLoad, removePlaylistSnapshot, type PlaylistSnapshot } from './playlistCache';

export function usePlaylists() {
  const state = useFocusLoad<PlaylistSummary[]>(async () => {
    const playlists = await playlistsRepo.listPlaylists(await getDb());
    cachePlaylistSummaries(playlists);
    return playlists;
  }, []);
  const create = useCallback(async (name: string, coverUrl: string | null = null, description: string | null = null) => {
    const id = await playlistsRepo.createPlaylist(await getDb(), name, description?.trim() || null, coverUrl);
    await state.reload();
    return id;
  }, [state.reload]);
  const setPinned = useCallback(async (id: number, pinned: boolean) => {
    await playlistsRepo.setPlaylistPinned(await getDb(), id, pinned);
    await state.reload();
  }, [state.reload]);
  return { ...state, create, setPinned };
}

const NO_MEMBERSHIP = new Map<string, number>();

export function usePlaylistByTrack() {
  return useFocusLoad<Map<string, number>>(async () => playlistsRepo.playlistByTrack(await getDb()), NO_MEMBERSHIP);
}

export function usePlaylistDetail(id: number) {
  const state = useFocusLoad<PlaylistSnapshot>(async () => {
    const request = beginPlaylistLoad(id);
    const db = await getDb();
    const [playlist, tracks] = await Promise.all([
      playlistsRepo.getPlaylist(db, id),
      playlistsRepo.getPlaylistTracks(db, id),
    ]);
    const snapshot = { playlist, tracks, tracksLoaded: true };
    if (isLatestPlaylistLoad(id, request)) {
      if (playlist) cachePlaylistSnapshot(id, snapshot);
      else removePlaylistSnapshot(id);
    }
    return snapshot;
  }, getPlaylistSnapshot(id) ?? { playlist: null, tracks: [], tracksLoaded: false });

  const rename = useCallback(async (name: string) => {
    await playlistsRepo.renamePlaylist(await getDb(), id, name);
    await state.reload();
  }, [id, state.reload]);
  const setDescription = useCallback(async (description: string) => {
    await playlistsRepo.setPlaylistDescription(await getDb(), id, description);
    await state.reload();
  }, [id, state.reload]);
  const setCover = useCallback(async (coverUrl: string) => {
    await playlistsRepo.setPlaylistCover(await getDb(), id, coverUrl);
    await state.reload();
  }, [id, state.reload]);
  const remove = useCallback(async () => {
    await playlistsRepo.deletePlaylist(await getDb(), id);
    removePlaylistSnapshot(id);
    await cleanupUnreferencedLocalAudio();
  }, [id]);
  const setPinned = useCallback(async (pinned: boolean) => {
    await playlistsRepo.setPlaylistPinned(await getDb(), id, pinned);
    await state.reload();
  }, [id, state.reload]);
  const removeTrack = useCallback(async (t: Track) => {
    await playlistsRepo.removeTrackFromPlaylist(await getDb(), id, t.id);
    await cleanupUnreferencedLocalAudio();
    await state.reload();
  }, [id, state.reload]);
  const move = useCallback(async (from: number, to: number) => {
    await playlistsRepo.moveTrackInPlaylist(await getDb(), id, from, to);
    await state.reload();
  }, [id, state.reload]);

  return { ...state, rename, setDescription, setCover, remove, setPinned, removeTrack, move };
}
