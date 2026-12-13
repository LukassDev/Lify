const listeners = new Set<(trackId: string) => void>();

export function subscribeLyricsChanged(listener: (trackId: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyLyricsChanged(trackId: string): void {
  listeners.forEach((listener) => listener(trackId));
}
