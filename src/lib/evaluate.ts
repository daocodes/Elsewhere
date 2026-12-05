import { CONFIG } from '../config';
import { crowdStore } from '../crowd';
import type { CrowdAnswer } from '../crowd';
import type { LatLng, RevealData, RoundResult, RoundSpec } from '../types';
import type { City, Country } from './data';
import { arc, countryAt, distanceKm, fastDistanceKm, nearestCity, resolveDistanceAnswer, snapToCity } from './geo';
import { crowdLabel, crowdScore, distanceScore, rarityTier } from './scoring';
import { answerKey, answerLabel, cityPasses, countryPasses, validCandidates } from './validators';

export interface Evaluation {
  result: RoundResult;
  reveal: RevealData;
}

const fmtKm = (km: number) => `${Math.round(km).toLocaleString('en-US')} km`;
const pct = (share: number) => (share < 0.001 ? '<0.1%' : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`);
const heatOf = (answers: CrowdAnswer[]) => answers.filter((a) => !a.own).map(({ lat, lng }) => ({ lat, lng }));

/** Score a pin (null = timed out with no pin) and build what the reveal screen shows. */
export async function evaluateRound(puzzleId: number, spec: RoundSpec, pin: LatLng | null): Promise<Evaluation> {
  const base = {
    round: spec.index,
    type: spec.type,
    maxScore: 1000 * spec.multiplier,
    pin,
    timedOut: pin === null,
  };

  switch (spec.type) {
    // ---------------------------------------------------------------- distance
    case 'bullseye':
    case 'gutcheck': {
      const { truth, extraPoints, truthLines } = resolveDistanceAnswer(spec.prompt.answer);
      if (pin) await crowdStore.submitAnswer(puzzleId, spec.index, { ...pin, key: null });
      const crowd = await crowdStore.getAnswers(puzzleId, spec.index);
      const km = pin ? distanceKm(pin, truth) : undefined;
      const scale = spec.type === 'bullseye' ? CONFIG.BULLSEYE_SCALE_KM : CONFIG.GUTCHECK_SCALE_KM;
      const score = km === undefined ? 0 : distanceScore(km, scale) * spec.multiplier;
      const better = km === undefined ? 0 : crowd.filter((a) => !a.own && fastDistanceKm(a, truth) < km).length;
      return {
        result: { ...base, score, stampLabel: shortLabel(truth.label), distanceKm: km },
        reveal: {
          headline: km === undefined ? 'Out of time' : km <= CONFIG.FULL_POINTS_KM ? 'Dead on!' : `${fmtKm(km)} away`,
          detail:
            km === undefined
              ? `The answer was ${truth.label}.`
              : `${truth.label}. Closer than ${Math.round((1 - better / Math.max(1, crowd.length - 1)) * 100)}% of travelers.`,
          truth,
          extraPoints,
          lines: [
            ...(truthLines.length ? [{ points: truthLines, kind: 'truth' as const }] : []),
            ...(pin ? [{ points: arc(pin, truth), kind: 'guess' as const }] : []),
          ],
          heat: heatOf(crowd),
        },
      };
    }

    // ----------------------------------------------------------------- rarity
    case 'rare':
    case 'constraint':
    case 'wildcard': {
      const v = spec.prompt.validator;
      let item: City | Country | null = null;
      let valid = false;
      let reason = '';
      if (!pin) {
        reason = 'No pin dropped.';
      } else if (v.target === 'city') {
        item = snapToCity(pin, (c) => cityPasses(v, c));
        if (!item) reason = `No city of 100k+ within ${CONFIG.SNAP_RADIUS_KM} km of your pin.`;
        else if (!(valid = cityPasses(v, item))) reason = `${item.name} doesn't fit the rule.`;
      } else {
        item = countryAt(pin);
        if (!item) reason = "That's open water: no country there.";
        else if (!(valid = countryPasses(v, item))) reason = `${item.name} doesn't fit the rule.`;
      }

      const key = item && valid ? answerKey(v.target, item) : null;
      const label = item ? answerLabel(v.target, item) : undefined;
      if (pin) await crowdStore.submitAnswer(puzzleId, spec.index, { ...pin, key, label });
      const crowd = await crowdStore.getAnswers(puzzleId, spec.index);

      const counts = new Map<string, { label: string; n: number }>();
      let total = 0;
      for (const a of crowd) {
        if (!a.key) continue;
        total++;
        const c = counts.get(a.key);
        if (c) c.n++;
        else counts.set(a.key, { label: a.label ?? a.key, n: 1 });
      }
      const share = key ? (counts.get(key)?.n ?? 1) / Math.max(1, total) : undefined;
      const tier = share !== undefined ? rarityTier(share) : undefined;
      const score = tier ? tier.score * spec.multiplier : 0;

      const topAnswers = [...counts.values()]
        .sort((a, b) => b.n - a.n)
        .slice(0, 5)
        .map((c) => ({ label: c.label, share: c.n / total }));
      const deepCuts = validCandidates(v)
        .filter((c) => !counts.has(answerKey(v.target, c)))
        .sort((a, b) => b.fame - a.fame)
        .slice(0, 3)
        .map((c) => c.name);

      const snapped = item ? (v.target === 'city' ? (item as City) : (item as Country).label) : null;
      return {
        result: {
          ...base,
          score,
          stampLabel: item && valid ? item.name : pin ? 'Denied' : 'No entry',
          valid,
          answerKey: key ?? undefined,
          share,
          tier: tier?.name,
        },
        reveal: {
          headline: tier ? tier.name : pin ? 'Visa denied' : 'Out of time',
          tierLabel: tier?.name,
          detail: tier && label ? `${label}: picked by ${pct(share!)} of travelers.` : reason,
          snapped: snapped && label ? { lat: snapped.lat, lng: snapped.lng, label } : undefined,
          lines: pin && snapped && v.target === 'city' ? [{ points: [[pin, snapped]], kind: 'guess' }] : [],
          extraPoints: [],
          heat: heatOf(crowd),
          topAnswers,
          deepCuts,
        },
      };
    }

    // ------------------------------------------------------------------ crowd
    case 'crowd': {
      const near = pin ? nearestCity(pin) : null;
      if (pin) await crowdStore.submitAnswer(puzzleId, spec.index, { ...pin, key: null, label: near?.name });
      const crowd = (await crowdStore.getAnswers(puzzleId, spec.index)).filter((a) => !a.own);
      const nearby = pin ? crowd.filter((a) => fastDistanceKm(a, pin) <= CONFIG.CROWD_RADIUS_KM).length : 0;
      const share = pin ? nearby / Math.max(1, crowd.length) : 0;
      const score = pin ? crowdScore(share) * spec.multiplier : 0;
      // Crowd favorites: assign each crowd pin to its nearest hotspot (within the radius) so shares don't overlap.
      const hotspotCounts = new Map<string, number>();
      for (const a of crowd) {
        let best: string | null = null;
        let bestD: number = CONFIG.CROWD_RADIUS_KM;
        for (const h of spec.prompt.hotspots) {
          const d = fastDistanceKm(a, h);
          if (d <= bestD) {
            best = h.label;
            bestD = d;
          }
        }
        if (best) hotspotCounts.set(best, (hotspotCounts.get(best) ?? 0) + 1);
      }
      const favorites = [...hotspotCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([label, n]) => ({ label, share: n / Math.max(1, crowd.length) }));
      return {
        result: { ...base, score, stampLabel: pin ? (near?.name ?? 'Somewhere') : 'No entry', nearbyShare: pin ? share : undefined },
        reveal: {
          headline: pin ? crowdLabel(share) : 'Out of time',
          tierLabel: pin ? crowdLabel(share) : undefined,
          detail: pin
            ? `${pct(share)} of travelers pinned within ${CONFIG.CROWD_RADIUS_KM} km of you.`
            : 'No pin dropped.',
          lines: [],
          extraPoints: [],
          heat: heatOf(crowd),
          circleKm: pin ? CONFIG.CROWD_RADIUS_KM : undefined,
          topAnswers: favorites,
        },
      };
    }
  }
}

function shortLabel(label: string): string {
  return label.length > 28 ? label.slice(0, 26) + '…' : label;
}
