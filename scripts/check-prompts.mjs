#!/usr/bin/env node
/**
 * Sanity-checks src/data/prompts.json against the bundled data:
 *  - every validator parses and has enough valid answers
 *  - shows the simulated crowd's top picks + how many answers would be "Uncharted"
 *  - resolves every distance answer to coordinates
 *  - prints the next week of puzzles
 *
 *   npm run check-prompts
 *
 * Loads the game's real TypeScript modules through Vite, so there's no duplicated logic.
 */
import { createServer } from 'vite';

const MIN_VALID = 5;

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
let failed = false;
try {
  const { loadData } = await server.ssrLoadModule('/src/lib/data.ts');
  const { validCandidates, answerLabel } = await server.ssrLoadModule('/src/lib/validators.ts');
  const { resolveDistanceAnswer } = await server.ssrLoadModule('/src/lib/geo.ts');
  const { PROMPTS, getPuzzle } = await server.ssrLoadModule('/src/lib/puzzle.ts');
  const { simulateRound } = await server.ssrLoadModule('/src/crowd/SimulatedCrowdStore.ts');
  const { createRng } = await server.ssrLoadModule('/src/lib/rng.ts');
  const { rarityTier } = await server.ssrLoadModule('/src/lib/scoring.ts');
  const { todayKey, puzzleNumberFor } = await server.ssrLoadModule('/src/lib/date.ts');
  await loadData();

  const ids = new Set();
  for (const [type, list] of Object.entries(PROMPTS)) {
    console.log(`\n== ${type} (${list.length} prompts)`);
    for (const p of list) {
      if (ids.has(p.id)) { console.log(`  ✗ duplicate id ${p.id}`); failed = true; }
      ids.add(p.id);
      if (p.validator) {
        let candidates;
        try {
          candidates = validCandidates(p.validator);
        } catch (e) {
          console.log(`  ✗ ${p.id}: ${e.message}`);
          failed = true;
          continue;
        }
        const crowd = simulateRound({ index: 0, type, prompt: p, seconds: 20, multiplier: 1 }, createRng(p.id));
        const counts = new Map();
        for (const a of crowd) counts.set(a.label, (counts.get(a.label) ?? 0) + 1);
        const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
        const top = sorted.slice(0, 3).map(([l, n]) => `${l.split(',')[0]} ${((n / crowd.length) * 100).toFixed(0)}%`).join(', ');
        const uncharted = candidates.filter((c) => rarityTier((counts.get(answerLabel(p.validator.target, c)) ?? 1) / crowd.length).score === 1000).length;
        const ok = candidates.length >= MIN_VALID;
        if (!ok) failed = true;
        console.log(`  ${ok ? '✓' : '✗'} ${p.id.padEnd(24)} ${String(candidates.length).padStart(5)} valid · top: ${top}${uncharted ? '' : ' · (no Uncharted answers)'}`);
      } else if (p.answer) {
        const { truth } = resolveDistanceAnswer(p.answer);
        console.log(`  ✓ ${p.id.padEnd(24)} → ${truth.lat.toFixed(2)}, ${truth.lng.toFixed(2)}  ${truth.label}`);
      } else if (p.hotspots) {
        const ok = p.hotspots.length >= 3;
        if (!ok) failed = true;
        console.log(`  ${ok ? '✓' : '✗'} ${p.id.padEnd(24)} ${p.hotspots.length} hotspots`);
      }
    }
  }

  const today = puzzleNumberFor(todayKey());
  console.log('\n== Upcoming puzzles');
  for (let n = today; n < today + 7; n++) {
    const pz = getPuzzle(n);
    console.log(`  #${n} ${pz.dateKey}: ${pz.rounds.map((r) => r.prompt.id).join(' · ')}`);
  }
} finally {
  await server.close();
}
process.exit(failed ? 1 : 0);
