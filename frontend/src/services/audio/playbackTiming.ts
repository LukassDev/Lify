let current: { token: number; started: number; marks: Record<string, number> } | null = null;

export function startPlaybackTiming(token: number): void {
  if (__DEV__) current = { token, started: Date.now(), marks: {} };
}

export function markPlaybackTiming(token: number, stage: string): void {
  if (!__DEV__ || current?.token !== token) return;
  current.marks[stage] = Date.now() - current.started;
  if (stage === 'playing') {
    console.info('[playback-timing]', current.marks);
    current = null;
  }
}
