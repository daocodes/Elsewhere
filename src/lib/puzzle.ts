import { CONFIG } from '../config';
import promptsJson from '../data/prompts.json';
import type { PromptFile, Puzzle, RoundSpec, RoundType } from '../types';
import { dateKeyForPuzzle } from './date';
import { createRng } from './rng';

export const PROMPTS = promptsJson as unknown as PromptFile;
export const ROUND_ORDER: RoundType[] = ['rare', 'bullseye', 'constraint', 'gutcheck', 'crowd', 'wildcard'];

const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * Choose prompt for `type` on puzzle `n`. Each pool is walked through in a
 * seeded shuffled order, a fresh shuffle per cycle, so nothing repeats until
 * the whole pool has been used. Deterministic: same date → same prompt for everyone.
 */
function pickPrompt<T>(type: RoundType, pool: T[], n: number): T {
  const cycle = Math.floor(n / pool.length);
  const order = createRng(`elsewhere:${type}:cycle:${cycle}`).shuffle(pool.map((_, i) => i));
  return pool[order[mod(n, pool.length)]];
}

const cache = new Map<number, Puzzle>();

export function getPuzzle(n: number): Puzzle {
  const hit = cache.get(n);
  if (hit) return hit;
  const rounds = ROUND_ORDER.map((type, index) => {
    const seconds = type === 'wildcard' ? CONFIG.WILDCARD_SECONDS : CONFIG.ROUND_SECONDS;
    const multiplier = type === 'wildcard' ? 2 : 1;
    const prompt = pickPrompt(type, PROMPTS[type] as unknown[], n);
    return { index, type, prompt, seconds, multiplier } as RoundSpec;
  });
  const puzzle = { number: n, dateKey: dateKeyForPuzzle(n), rounds };
  cache.set(n, puzzle);
  return puzzle;
}
