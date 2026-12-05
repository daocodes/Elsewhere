import type { LatLng, RoundResult } from '../types';
import { RANKS, rankFor, type RankName } from './scoring';

const PREFIX = 'elsewhere:v1:';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: the game still works for this session */
  }
}

// ---------------------------------------------------------------------------
// Today's progress (resume on refresh, no replays)
// ---------------------------------------------------------------------------

export interface DayProgress {
  puzzle: number;
  results: RoundResult[];
  /** Epoch ms when the current round's timer started; null between rounds. */
  roundStartedAt: number | null;
  /** Pin placed but not yet confirmed (auto-submitted if the timer runs out, even across a refresh). */
  pendingPin: LatLng | null;
  finished: boolean;
}

export function loadProgress(puzzle: number): DayProgress {
  const p = read<DayProgress | null>(`progress:${puzzle}`, null);
  return p ?? { puzzle, results: [], roundStartedAt: null, pendingPin: null, finished: false };
}

export function saveProgress(p: DayProgress) {
  write(`progress:${p.puzzle}`, p);
  // Tidy: drop progress older than a week.
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const m = k?.match(/^elsewhere:v1:progress:(-?\d+)$/);
      if (m && Number(m[1]) < p.puzzle - 7) localStorage.removeItem(k!);
    }
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Lifetime stats
// ---------------------------------------------------------------------------

export interface Stats {
  played: number;
  totalMiles: number;
  currentStreak: number;
  maxStreak: number;
  lastPlayed: number | null;
  bestScore: number;
  rankCounts: Record<RankName, number>;
}

const emptyStats = (): Stats => ({
  played: 0,
  totalMiles: 0,
  currentStreak: 0,
  maxStreak: 0,
  lastPlayed: null,
  bestScore: 0,
  rankCounts: Object.fromEntries(RANKS.map((r) => [r.name, 0])) as Record<RankName, number>,
});

export function loadStats(): Stats {
  return { ...emptyStats(), ...read<Partial<Stats>>('stats', {}) };
}

/** Record a finished trip. Idempotent per puzzle. */
export function recordFinishedTrip(puzzle: number, total: number): Stats {
  const s = loadStats();
  if (s.lastPlayed !== null && puzzle <= s.lastPlayed) return s;
  s.currentStreak = s.lastPlayed === puzzle - 1 ? s.currentStreak + 1 : 1;
  s.maxStreak = Math.max(s.maxStreak, s.currentStreak);
  s.lastPlayed = puzzle;
  s.played += 1;
  s.totalMiles += total;
  s.bestScore = Math.max(s.bestScore, total);
  s.rankCounts[rankFor(total)] += 1;
  write('stats', s);
  return s;
}

/** Streak shown to the player: broken if yesterday's puzzle was skipped. */
export function displayStreak(s: Stats, today: number): number {
  if (s.lastPlayed === null) return 0;
  return s.lastPlayed >= today - 1 ? s.currentStreak : 0;
}

// ---------------------------------------------------------------------------
// Misc flags
// ---------------------------------------------------------------------------

export const hasSeenHowTo = () => read('seenHowTo', false);
export const markSeenHowTo = () => write('seenHowTo', true);
