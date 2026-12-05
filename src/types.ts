export type RoundType = 'rare' | 'bullseye' | 'constraint' | 'gutcheck' | 'crowd' | 'wildcard';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Place extends LatLng {
  label: string;
}

// ---------------------------------------------------------------------------
// Validator rules (see README → "Prompts & validators")
// ---------------------------------------------------------------------------

export type Op =
  | 'eq' | 'neq' | 'in' | 'nin'
  | 'startsWith' | 'endsWith' | 'contains' | 'matches'
  | 'gt' | 'gte' | 'lt' | 'lte'
  | 'has';

export type Rule =
  | { all: Rule[] }
  | { any: Rule[] }
  | { not: Rule }
  | { prop: string; op: Op; value: string | number | (string | number)[] };

export interface Validator {
  /** What the pin resolves to: the snapped city, or the country under the pin. */
  target: 'city' | 'country';
  rule: Rule;
}

// ---------------------------------------------------------------------------
// Distance answers (Bullseye / Gut Check)
// ---------------------------------------------------------------------------

export type DistanceAnswer =
  | { type: 'point'; lat: number; lng: number; label: string }
  | { type: 'midpoint'; a: Place; b: Place; label?: string }
  | { type: 'antipode'; of: Place; label?: string }
  | { type: 'destination'; from: Place; distanceKm: number; bearing: number; label?: string }
  | { type: 'centroid'; points: Place[]; label?: string };

export interface Hotspot extends Place {
  weight: number;
  /** Std-dev of simulated pins around this hotspot. Default 150 km. */
  spreadKm?: number;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

interface PromptBase {
  id: string;
  text: string;
}
export interface RarityPrompt extends PromptBase {
  validator: Validator;
}
export interface DistancePrompt extends PromptBase {
  answer: DistanceAnswer;
}
export interface CrowdPrompt extends PromptBase {
  hotspots: Hotspot[];
}

export interface PromptFile {
  rare: RarityPrompt[];
  bullseye: DistancePrompt[];
  constraint: RarityPrompt[];
  gutcheck: DistancePrompt[];
  crowd: CrowdPrompt[];
  wildcard: RarityPrompt[];
}

export type RoundSpec =
  | { index: number; type: 'rare' | 'constraint' | 'wildcard'; prompt: RarityPrompt; seconds: number; multiplier: number }
  | { index: number; type: 'bullseye' | 'gutcheck'; prompt: DistancePrompt; seconds: number; multiplier: number }
  | { index: number; type: 'crowd'; prompt: CrowdPrompt; seconds: number; multiplier: number };

export interface Puzzle {
  number: number;
  dateKey: string;
  rounds: RoundSpec[];
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface RoundResult {
  round: number;
  type: RoundType;
  score: number;
  maxScore: number;
  /** Where the player tapped (wrapped to −180..180), or null on timeout. */
  pin: LatLng | null;
  timedOut: boolean;
  /** Short name for the passport stamp. */
  stampLabel: string;
  /** Distance rounds */
  distanceKm?: number;
  /** Rarity rounds */
  valid?: boolean;
  answerKey?: string;
  share?: number;
  tier?: string;
  /** Crowd round */
  nearbyShare?: number;
}

/** Transient data the reveal screen draws; not persisted. */
export interface RevealData {
  headline: string;
  detail: string;
  tierLabel?: string;
  truth?: Place;
  /** Polylines to draw (already split at the antimeridian). */
  lines: { points: LatLng[][]; kind: 'guess' | 'truth' }[];
  extraPoints: Place[];
  heat: LatLng[];
  circleKm?: number;
  snapped?: Place;
  topAnswers?: { label: string; share: number }[];
  deepCuts?: string[];
}
