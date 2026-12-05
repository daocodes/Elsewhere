import type { LatLng } from '../types';

/** One player's answer for one round. */
export interface CrowdAnswer extends LatLng {
  /**
   * Discrete answer id for rarity rounds, e.g. "city:2643743" or "country:FRA".
   * null for invalid answers and for rounds without discrete answers.
   */
  key: string | null;
  /** Display name of the answer ("Madrid, Spain"). */
  label?: string;
  /** True for the local player's own submission. */
  own?: boolean;
}

/**
 * Where other players' answers come from. The game only talks to this
 * interface, so swapping the simulated crowd for a real backend means writing
 * one class and changing src/crowd/index.ts.
 */
export interface CrowdStore {
  /** All answers for a round, including the local player's own (flagged `own`). */
  getAnswers(puzzleId: number, round: number): Promise<CrowdAnswer[]>;
  /** Record the local player's answer. Called before getAnswers() at the end of a round. */
  submitAnswer(puzzleId: number, round: number, answer: CrowdAnswer): Promise<void>;
  /** Optional: do expensive prep for a round ahead of time (called during idle time while it's being played). */
  warm?(puzzleId: number, round: number): void;
}
