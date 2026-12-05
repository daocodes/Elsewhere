import { CONFIG } from '../config';

const DAY_MS = 86_400_000;

/** Local calendar date as YYYY-MM-DD. A new puzzle starts at local midnight, like Wordle. */
export function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function keyToUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function puzzleNumberFor(dateKey: string): number {
  return Math.round((keyToUtc(dateKey) - keyToUtc(CONFIG.LAUNCH_DATE)) / DAY_MS);
}

export function dateKeyForPuzzle(n: number): string {
  const d = new Date(keyToUtc(CONFIG.LAUNCH_DATE) + n * DAY_MS);
  return d.toISOString().slice(0, 10);
}

export function formatDateKey(key: string): string {
  return new Date(keyToUtc(key)).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function msUntilTomorrow(now = new Date()): number {
  const t = new Date(now);
  t.setHours(24, 0, 0, 0);
  return t.getTime() - now.getTime();
}
