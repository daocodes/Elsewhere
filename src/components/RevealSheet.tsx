import { emojiTier, formatMiles, ROUND_META } from '../lib/scoring';
import type { RevealData, RoundResult } from '../types';

interface Props {
  result: RoundResult;
  reveal: RevealData;
  isLast: boolean;
  onContinue: () => void;
}

const pct = (s: number) => (s < 0.001 ? '<0.1%' : `${(s * 100).toFixed(s < 0.1 ? 1 : 0)}%`);

export function RevealSheet({ result, reveal, isLast, onContinue }: Props) {
  const tier = emojiTier(result.score, result.maxScore);
  const meta = ROUND_META[result.type];
  const isCrowd = result.type === 'crowd';
  return (
    <section className="reveal-sheet" aria-live="polite">
      <div className="reveal-head">
        <div className="reveal-score" style={{ color: tier.color, borderColor: tier.color }}>
          <span className="reveal-score-num">+{formatMiles(result.score)}</span>
          <span className="reveal-score-unit">miles</span>
        </div>
        <div className="reveal-text">
          <div className="reveal-kicker">
            {meta.icon} {meta.name} {tier.emoji}
          </div>
          <h3 className="reveal-headline">{reveal.headline}</h3>
          <p className="reveal-detail">{reveal.detail}</p>
        </div>
      </div>

      {reveal.topAnswers && reveal.topAnswers.length > 0 && (
        <div className="reveal-answers">
          <div className="reveal-answers-title">{isCrowd ? 'Crowd favorites' : 'Most-picked answers'}</div>
          <ol>
            {reveal.topAnswers.map((a) => (
              <li key={a.label}>
                <span className="bar" style={{ width: `${Math.max(4, Math.min(100, a.share * 100 * (isCrowd ? 2 : 2.5)))}%` }} />
                <span className="name">{a.label}</span>
                <span className="share">{pct(a.share)}</span>
              </li>
            ))}
          </ol>
          {reveal.deepCuts && reveal.deepCuts.length > 0 && (
            <div className="reveal-deepcuts">Nobody picked: {reveal.deepCuts.join(' · ')}</div>
          )}
        </div>
      )}

      <button className="btn btn--primary btn--block" onClick={onContinue} autoFocus>
        {isLast ? 'Stamp my passport →' : 'Next stop ✈'}
      </button>
    </section>
  );
}
