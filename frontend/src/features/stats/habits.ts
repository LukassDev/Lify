import type { Db } from '@/database/types';
import type { ListeningStats } from './stats';

export type ActivityScale = 'daily' | 'weekly' | 'monthly';
export const dateKey = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
export const localDate = (key: string) => new Date(key + 'T00:00:00');
export const shiftDay = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
export const shiftMonth = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth() + count, 1);
const dayIndex = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;

export async function loadHabitHistory(db: Db) {
  const firstTimed = await db.getFirstAsync<{ first_at: number | null }>(
    'SELECT MIN(occurred_at) AS first_at FROM listening_events WHERE seconds > 0',
  );
  return { first: firstTimed?.first_at ?? null };
}

export function habitMetrics(stats: ListeningStats, start: Date, end: Date) {
  const active = new Set(stats.days.filter(day => day.seconds > 0).map(day => day.date));
  let cursor = end;
  if (!active.has(dateKey(cursor))) cursor = shiftDay(cursor, -1);
  let streak = 0;
  while (active.has(dateKey(cursor))) {
    streak++;
    cursor = shiftDay(cursor, -1);
  }
  const genreTime = new Map<string, { name: string; seconds: number }>();
  for (const track of stats.tracks) {
    const genres = new Map((track.genre ?? '').split(/[,;|]/).map(g => g.trim()).filter(Boolean).map(g => [g.toLowerCase(), g]));
    for (const [key, name] of genres) {
      const item = genreTime.get(key) ?? { name, seconds: 0 };
      item.seconds += track.seconds / genres.size;
      genreTime.set(key, item);
    }
  }
  return { active: active.size, streak, average: stats.seconds / Math.max(1, dayIndex(end) - dayIndex(start) + 1),
    genres: [...genreTime.values()].filter(item => item.seconds > 0).sort((a,b) => b.seconds - a.seconds) };
}

export function activityBuckets(days: Map<string, number>, end: Date, scale: ActivityScale) {
  const anchor = scale === 'weekly' ? shiftDay(end, -((end.getDay() + 6) % 7)) : end;
  const length = scale === 'monthly' ? 12 : scale === 'weekly' ? 8 : 7;
  return Array.from({ length }, (_, index) => {
    const offset = index + 1 - length;
    const start = scale === 'monthly' ? shiftMonth(anchor, offset) : shiftDay(anchor, offset * (scale === 'weekly' ? 7 : 1));
    const next = scale === 'monthly' ? shiftMonth(start, 1) : shiftDay(start, scale === 'weekly' ? 7 : 1);
    let seconds = 0;
    for (let date = start; date < next && date <= end; date = shiftDay(date, 1)) seconds += days.get(dateKey(date)) ?? 0;
    return { start, end: new Date(Math.min(shiftDay(next, -1).getTime(), end.getTime())), seconds };
  });
}
