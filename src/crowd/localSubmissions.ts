import type { CrowdAnswer } from './CrowdStore';

/** The local player's own answers, kept in localStorage and merged into whatever crowd we show. */
const KEY = 'elsewhere:v1:submissions';

type Store = Record<string, CrowdAnswer>;

function read(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store;
  } catch {
    return {};
  }
}

export function saveLocalSubmission(puzzleId: number, round: number, answer: CrowdAnswer): void {
  const store = read();
  store[`${puzzleId}:${round}`] = { ...answer, own: true };
  // Keep the last ~60 puzzles' worth.
  const keys = Object.keys(store);
  if (keys.length > 360) for (const k of keys.slice(0, keys.length - 360)) delete store[k];
  localStorage.setItem(KEY, JSON.stringify(store));
}

export function getLocalSubmission(puzzleId: number, round: number): CrowdAnswer | null {
  return read()[`${puzzleId}:${round}`] ?? null;
}
