import { CONFIG } from '../config';
import { getData, type City, type Country } from '../lib/data';
import { destination, resolveDistanceAnswer } from '../lib/geo';
import { getPuzzle } from '../lib/puzzle';
import { createRng, weightedSampler, type Rng } from '../lib/rng';
import { answerKey, answerLabel, validCandidates } from '../lib/validators';
import type { RoundSpec, Validator } from '../types';
import type { CrowdAnswer, CrowdStore } from './CrowdStore';
import { getLocalSubmission, saveLocalSubmission } from './localSubmissions';

/** Share of simulated players who pick an arbitrary valid answer instead of a famous one: the long tail. */
const DEEP_CUT_RATE = 0.18;
/** Share of simulated players in distance rounds who guess somewhere wild. */
const WILD_GUESS_RATE = 0.08;

/**
 * A plausible crowd of fake players, seeded per puzzle and round so everyone
 * sees the same crowd on the same day. Famous and populous places are picked
 * most often ("Madrid" is common, "Mytilene" is rare). The local player's own
 * submission (from localStorage) is mixed in.
 */
export class SimulatedCrowdStore implements CrowdStore {
  private cache = new Map<string, CrowdAnswer[]>();

  private simulated(puzzleId: number, round: number): CrowdAnswer[] {
    const key = `${puzzleId}:${round}`;
    let sim = this.cache.get(key);
    if (!sim) {
      const puzzle = getPuzzle(puzzleId);
      sim = simulateRound(puzzle.rounds[round], createRng(`elsewhere:crowd:${puzzle.dateKey}:${round}`));
      this.cache.set(key, sim);
    }
    return sim;
  }

  async getAnswers(puzzleId: number, round: number): Promise<CrowdAnswer[]> {
    const sim = this.simulated(puzzleId, round);
    const own = getLocalSubmission(puzzleId, round);
    return own ? [...sim, own] : sim;
  }

  warm(puzzleId: number, round: number): void {
    this.simulated(puzzleId, round);
  }

  async submitAnswer(puzzleId: number, round: number, answer: CrowdAnswer): Promise<void> {
    saveLocalSubmission(puzzleId, round, answer);
  }
}

export function simulateRound(spec: RoundSpec, rng: Rng, n: number = CONFIG.CROWD_SIZE): CrowdAnswer[] {
  switch (spec.type) {
    case 'rare':
    case 'constraint':
    case 'wildcard':
      return simulateRarity(spec.prompt.validator, rng, n);
    case 'bullseye':
    case 'gutcheck': {
      const { truth } = resolveDistanceAnswer(spec.prompt.answer);
      // Typical miss: Bullseye ~350 km, Gut Check ~900 km (log-normal spread).
      const median = spec.type === 'bullseye' ? 350 : 900;
      const famous = famousCitySampler();
      return Array.from({ length: n }, () => {
        if (rng.next() < WILD_GUESS_RATE) return jitter(famous(rng), 30, rng);
        const km = median * Math.exp(0.9 * rng.gaussian());
        return { ...destination(truth, km, rng.next() * 360), key: null };
      });
    }
    case 'crowd': {
      const hotspot = weightedSampler(spec.prompt.hotspots, (h) => h.weight);
      const famous = famousCitySampler();
      return Array.from({ length: n }, () => {
        if (rng.next() < 0.2) return jitter(famous(rng), 30, rng);
        const h = hotspot(rng);
        const km = Math.abs(rng.gaussian()) * (h.spreadKm ?? 150);
        return { ...destination(h, km, rng.next() * 360), key: null, label: h.label };
      });
    }
  }
}

function simulateRarity(validator: Validator, rng: Rng, n: number): CrowdAnswer[] {
  const candidates = validCandidates(validator);
  if (!candidates.length) return [];
  const byFame = weightedSampler(candidates, (c) => c.fame);
  return Array.from({ length: n }, () => {
    const item = rng.next() < DEEP_CUT_RATE ? rng.pick(candidates) : byFame(rng);
    const at = validator.target === 'city' ? (item as City) : (item as Country).label;
    return {
      ...jitter(at, validator.target === 'city' ? 12 : 120, rng),
      key: answerKey(validator.target, item),
      label: answerLabel(validator.target, item),
    };
  });
}

let famousSampler: ((rng: Rng) => City) | null = null;
function famousCitySampler() {
  if (!famousSampler) famousSampler = weightedSampler(getData().cities.slice(0, 800), (c) => c.fame ** 1.3);
  return famousSampler;
}

function jitter(p: { lat: number; lng: number }, km: number, rng: Rng): CrowdAnswer {
  return { ...destination(p, Math.abs(rng.gaussian()) * km, rng.next() * 360), key: null };
}
