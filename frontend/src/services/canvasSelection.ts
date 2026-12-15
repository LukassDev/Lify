import { getDb } from '@/database';
const listeners = new Set<(trackId: string) => void>();
export const subscribeCanvas = (listener: (trackId: string) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const notifyCanvas = (trackId: string) => listeners.forEach((listener) => listener(trackId));
export async function savedCanvas(trackId: string): Promise<string | null> {
  return (await (await getDb()).getFirstAsync<{ video_id: string }>('SELECT video_id FROM track_canvas WHERE track_id=?', trackId))?.video_id ?? null;
}
export async function saveCanvas(trackId: string, videoId: string, automatic = false): Promise<void> {
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('Vídeo inválido');
  const db = await getDb();
  await db.runAsync(automatic ? 'INSERT OR IGNORE INTO track_canvas VALUES(?,?)' : 'INSERT INTO track_canvas VALUES(?,?) ON CONFLICT(track_id) DO UPDATE SET video_id=excluded.video_id', trackId, videoId);
  if (!automatic) notifyCanvas(trackId);
}
