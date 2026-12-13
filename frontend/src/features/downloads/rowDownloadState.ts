import { getDownloadedTrackIds } from '@/features/downloads';

const checks = new Map<string, { revision: number; expiresAt: number; result: Promise<boolean> }>();
const cacheDurationMs = 60_000;
let queued = new Map<string, { resolve: (value: boolean) => void; reject: (error: unknown) => void }[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function checkQueuedTracks(): Promise<void> {
  timer = null;
  const batch = queued;
  queued = new Map();
  const ids = [...batch.keys()];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const chunk = ids.slice(offset, offset + 400);
    try {
      const downloaded = await getDownloadedTrackIds(chunk);
      for (const id of chunk) batch.get(id)?.forEach(({ resolve }) => resolve(downloaded.has(id)));
    } catch (error) {
      for (const id of chunk) batch.get(id)?.forEach(({ reject }) => reject(error));
    }
  }
}

export function isTrackDownloaded(trackId: string, revision: number): Promise<boolean> {
  const cached = checks.get(trackId);
  if (cached && cached.revision === revision && cached.expiresAt > Date.now()) return cached.result;

  const result = new Promise<boolean>((resolve, reject) => {
    const requests = queued.get(trackId) ?? [];
    requests.push({ resolve, reject });
    queued.set(trackId, requests);
    if (!timer) timer = setTimeout(() => { void checkQueuedTracks(); }, 0);
  });
  const entry = { revision, expiresAt: Date.now() + cacheDurationMs, result };
  checks.delete(trackId);
  checks.set(trackId, entry);
  if (checks.size > 1000) checks.delete(checks.keys().next().value!);
  void result.catch(() => {
    if (checks.get(trackId) === entry) checks.delete(trackId);
  });
  return result;
}
