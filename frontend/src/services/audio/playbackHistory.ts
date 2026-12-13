import type { Track } from '@/types';

/** Conta uma audição após 30 segundos, ou metade de uma faixa mais curta. */
export class PlaybackHistoryTracker {
  private listenedSeconds = 0;
  private recorded = false;
  private playing = false;
  private lastPosition: number;
  private lastUpdatedAt: number | null = null;
  private unrecordedSeconds = 0;

  constructor(
    readonly track: Track,
    private readonly record: (track: Track) => void,
    startAt = 0,
    private readonly recordTime?: (track: Track, seconds: number, at: number) => void,
  ) {
    this.lastPosition = startAt;
  }

  setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    if (!playing) this.flush();
    this.playing = playing;
    this.lastUpdatedAt = playing ? Date.now() : null;
  }

  seek(position: number): void {
    this.flush();
    this.lastPosition = position;
    this.lastUpdatedAt = this.playing ? Date.now() : null;
  }

  update(position: number, duration: number): void {
    if (!this.playing || !Number.isFinite(position)) return;
    const now = Date.now();
    if (this.lastUpdatedAt !== null) {
      const advanced = Math.max(0, position - this.lastPosition);
      const elapsed = Math.max(0, (now - this.lastUpdatedAt) / 1000);
      // Saltar na barra de progresso não equivale a ouvir esse intervalo.
      const listened = Math.min(advanced, elapsed);
      this.listenedSeconds += listened;
      this.unrecordedSeconds += listened;
      if (this.unrecordedSeconds >= 5) this.flush();
    }
    this.lastPosition = position;
    this.lastUpdatedAt = now;

    const durationSeconds = Number.isFinite(duration) && duration > 0
      ? duration
      : this.track.durationSec;
    const threshold = durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? Math.min(30, durationSeconds / 2) : 30;
    if (!this.recorded && this.listenedSeconds >= threshold) {
      this.recorded = true;
      this.record(this.track);
    }
  }

  private flush(): void {
    if (this.unrecordedSeconds <= 0) return;
    const seconds = this.unrecordedSeconds;
    this.unrecordedSeconds = 0;
    this.recordTime?.(this.track, seconds, Date.now());
  }
}
