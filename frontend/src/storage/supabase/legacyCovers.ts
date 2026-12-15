import { File } from 'expo-file-system';
import type { SyncDb } from './repository';

/** Promote existing native file covers to portable image data when possible. */
export async function promoteLegacyCovers(db: SyncDb): Promise<void> {
  const rows = await db.getAllAsync<{ id: number; cover_url: string }>("SELECT id,cover_url FROM playlists WHERE cover_url LIKE 'file:%'");
  for (const row of rows) {
    try {
      const file = new File(row.cover_url);
      if (!file.exists || file.size > 600 * 1024) continue;
      const extension = row.cover_url.match(/\.([a-z0-9]+)(?:\?.*)?$/i)?.[1]?.toLowerCase();
      const mime = extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : extension === 'gif' ? 'image/gif' : 'image/jpeg';
      const data = `data:${mime};base64,${await file.base64()}`;
      await db.runAsync('UPDATE playlists SET cover_url=? WHERE id=? AND cover_url=?', data, row.id, row.cover_url);
    } catch (error) { console.warn('[supabase] Could not share playlist cover', error); }
  }
}
