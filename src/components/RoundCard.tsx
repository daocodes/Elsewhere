import { useEffect } from 'react';
import { CONFIG } from '../config';
import { emojiTier, ROUND_META } from '../lib/scoring';
import type { RoundResult, RoundSpec } from '../types';
import { PLANE_PATH } from './Plane';

interface Props {
  spec: RoundSpec;
  results: RoundResult[];
  onDone: () => void;
}

/** "Next stop" title card shown between rounds: a plane flies the dashed route, then the timer starts. */
export function RoundCard({ spec, results, onDone }: Props) {
  useEffect(() => {
    const t = setTimeout(onDone, CONFIG.TRANSITION_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [onDone]);

  const meta = ROUND_META[spec.type];
  const dur = `${CONFIG.TRANSITION_SECONDS * 0.85}s`;

  return (
    <div className="round-card-backdrop" onClick={onDone} role="dialog" aria-label={`Stop ${spec.index + 1}: ${meta.name}`}>
      <div className="round-card">
        <svg className="flight" viewBox="0 0 300 80" aria-hidden="true">
          <path id="route" d="M16 66 Q150 -6 284 66" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="1 7" strokeLinecap="round" />
          <circle cx="16" cy="66" r="4" className="flight-dot" />
          <circle cx="284" cy="66" r="4" className="flight-dot flight-dot--to" />
          <g>
            <path d={PLANE_PATH} transform="translate(-12 -12)" className="flight-plane" />
            <animateMotion dur={dur} fill="freeze" rotate="auto" keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.35 1">
              <mpath href="#route" />
            </animateMotion>
          </g>
        </svg>
        <div className="round-card-stop">
          Stop {spec.index + 1} of 6
          <span className="round-card-dots">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i}>{results[i] ? emojiTier(results[i].score, results[i].maxScore).emoji : i === spec.index ? '✈️' : '·'}</span>
            ))}
          </span>
        </div>
        <div className="round-card-icon">{meta.icon}</div>
        <h2 className="round-card-title">{meta.name}</h2>
        {spec.type === 'wildcard' && <div className="round-card-badge">Double points · {spec.seconds}s · No borders</div>}
        <p className="round-card-prompt">{spec.prompt.text}</p>
        <p className="round-card-blurb">{meta.blurb}</p>
        <div className="round-card-hint">Tap to start</div>
      </div>
    </div>
  );
}
