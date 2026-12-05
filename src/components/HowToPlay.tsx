import { CONFIG } from '../config';
import { ROUND_ORDER } from '../lib/puzzle';
import { EMOJI_TIERS, RANKS, RARITY_TIERS, ROUND_META } from '../lib/scoring';
import { Modal } from './Modal';

const RULES: Record<string, string> = {
  rare: 'Pin a city that fits the rule. Fewer travelers picked it? More miles.',
  bullseye: 'Find the place. Closer is better.',
  constraint: 'Pin a city or country that fits the rule. Rare answers win.',
  gutcheck: 'Midpoints, antipodes, compass headings. Estimate the spot.',
  crowd: 'An opinion question. Score by how many travelers pinned near you.',
  wildcard: `A harder Rare Pin with no borders and ${CONFIG.WILDCARD_SECONDS}s on the clock. Double points.`,
};

export function HowToPlay({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How to play" onClose={onClose}>
      <p className="lede">
        One trip a day, six stops, about two minutes. Tap the map to drop a pin and confirm before the clock runs out ({CONFIG.ROUND_SECONDS}s).
        Everyone gets the same trip.
      </p>
      <ol className="howto-rounds">
        {ROUND_ORDER.map((t) => (
          <li key={t}>
            <span className="howto-icon">{ROUND_META[t].icon}</span>
            <div>
              <strong>{ROUND_META[t].name}</strong>
              <span>{RULES[t]}</span>
            </div>
          </li>
        ))}
      </ol>
      <h3>Scoring</h3>
      <p>
        Each stop earns up to <strong>1,000 miles</strong> (the Wildcard up to 2,000), so a perfect trip is 7,000. In rarity rounds, pins snap to the
        nearest 100k+ city within {CONFIG.SNAP_RADIUS_KM} km.
      </p>
      <div className="chips">
        {RARITY_TIERS.map((t) => (
          <span key={t.name} className="chip">
            {t.name} <b>{t.score}</b>
          </span>
        ))}
      </div>
      <p className="muted">
        {EMOJI_TIERS.map((t) => `${t.emoji} ${t.name}`).join('  ·  ')}
      </p>
      <p className="muted">Ranks: {RANKS.map((r) => r.name).join(' → ')}</p>
      <p className="muted">A new trip departs every day at midnight.</p>
      <button className="btn btn--primary btn--block" onClick={onClose}>
        Let's go ✈
      </button>
    </Modal>
  );
}
