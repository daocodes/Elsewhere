import { CONFIG } from '../config';
import type { RoundType } from '../types';

export function distanceScore(km: number, scaleKm: number): number {
  if (km <= CONFIG.FULL_POINTS_KM) return 1000;
  return Math.round(1000 * Math.exp(-km / scaleKm));
}

/** Rarity tiers by share of players who picked the same answer. */
export const RARITY_TIERS = [
  { minShare: 0.2, score: 100, name: 'Tourist Trap' },
  { minShare: 0.1, score: 300, name: 'Well-Trodden' },
  { minShare: 0.05, score: 500, name: 'Scenic Route' },
  { minShare: 0.02, score: 700, name: 'Off the Beaten Path' },
  { minShare: 0.005, score: 900, name: 'Hidden Gem' },
  { minShare: 0, score: 1000, name: 'Uncharted' },
] as const;

export function rarityTier(share: number): (typeof RARITY_TIERS)[number] {
  // >20% → Tourist Trap, 10–20% → Well-Trodden, …, 0.5–2% → Hidden Gem, <0.5% → Uncharted
  for (const t of RARITY_TIERS.slice(0, 4)) if (share > t.minShare) return t;
  return share >= 0.005 ? RARITY_TIERS[4] : RARITY_TIERS[5];
}

/** Crowd Pin: the bigger the share of the crowd within CROWD_RADIUS_KM, the better. */
export function crowdScore(share: number): number {
  return Math.round(1000 * (1 - Math.exp(-share / CONFIG.CROWD_SHARE_SCALE)));
}

export function crowdLabel(share: number): string {
  if (share >= 0.25) return 'Hive Mind';
  if (share >= 0.12) return 'Crowd Favorite';
  if (share >= 0.05) return 'In Good Company';
  if (share >= 0.015) return 'Road Less Traveled';
  return 'Lone Wolf';
}

export const RANKS = [
  { name: 'Tourist', min: 0 },
  { name: 'Backpacker', min: 1500 },
  { name: 'Explorer', min: 3000 },
  { name: 'Cartographer', min: 4500 },
  { name: 'Off the Map', min: 6000 },
] as const;
export type RankName = (typeof RANKS)[number]['name'];

export function rankFor(total: number): RankName {
  let r: RankName = RANKS[0].name;
  for (const t of RANKS) if (total >= t.min) r = t.name;
  return r;
}

export const EMOJI_TIERS = [
  { min: 900, emoji: '🟣', name: 'exceptional', color: 'var(--ink-purple)' },
  { min: 650, emoji: '🟢', name: 'great', color: 'var(--ink-green)' },
  { min: 400, emoji: '🔵', name: 'good', color: 'var(--ink-blue)' },
  { min: 150, emoji: '🟡', name: 'meh', color: 'var(--ink-yellow)' },
  { min: 0, emoji: '⚫', name: 'miss', color: 'var(--ink-grey)' },
] as const;

/** Emoji tier for a round result, normalized to a 0–1000 scale (so Wildcard's 2000 max maps fairly). */
export function emojiTier(score: number, maxScore: number) {
  const normalized = (score / maxScore) * 1000;
  return EMOJI_TIERS.find((t) => normalized >= t.min) ?? EMOJI_TIERS[EMOJI_TIERS.length - 1];
}

export const ROUND_META: Record<RoundType, { name: string; icon: string; blurb: string }> = {
  rare: { name: 'Rare Pin', icon: '💎', blurb: 'Pick a valid city nobody else thinks of.' },
  bullseye: { name: 'Bullseye', icon: '🎯', blurb: 'Pin the exact spot.' },
  constraint: { name: 'Constraint Pin', icon: '🧩', blurb: 'Follow the rule, and go somewhere rare.' },
  gutcheck: { name: 'Gut Check', icon: '🧭', blurb: 'Spatial reasoning. Trust your gut.' },
  crowd: { name: 'Crowd Pin', icon: '👥', blurb: 'Think like everyone else.' },
  wildcard: { name: 'Wildcard', icon: '🃏', blurb: 'No borders. Short timer. Double points.' },
};

export function formatMiles(n: number): string {
  return n.toLocaleString('en-US');
}
