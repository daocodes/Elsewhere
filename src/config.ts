/** Game-wide tunables. Everything that affects scoring or the daily schedule lives here. */
export const CONFIG = {
  /** Puzzle #0 is played on this (local) date. Puzzle # = days since launch. */
  LAUNCH_DATE: '2026-11-20',

  /** URL appended to the share text. Override with VITE_SITE_URL at build time. */
  SITE_URL: (import.meta.env.VITE_SITE_URL as string | undefined) || '',

  ROUND_SECONDS: 20,
  WILDCARD_SECONDS: 15,
  /** Seconds the "next stop" title card shows before the timer starts. */
  TRANSITION_SECONDS: 2.6,

  /** Rare/Constraint/Wildcard pins snap to a city within this radius. */
  SNAP_RADIUS_KM: 50,

  /** Distance scoring: 1000 × exp(−km / scale), full points inside FULL_POINTS_KM. */
  FULL_POINTS_KM: 25,
  BULLSEYE_SCALE_KM: 1500,
  GUTCHECK_SCALE_KM: 800,

  /** Crowd Pin: count crowd pins within this radius of yours. */
  CROWD_RADIUS_KM: 500,
  /** Crowd Pin score = 1000 × (1 − exp(−share / CROWD_SHARE_SCALE)). */
  CROWD_SHARE_SCALE: 0.08,

  /** Simulated players per round. */
  CROWD_SIZE: 2000,
} as const;

export function siteUrl(): string {
  if (CONFIG.SITE_URL) return CONFIG.SITE_URL;
  if (typeof window === 'undefined') return '';
  return window.location.origin + window.location.pathname;
}
