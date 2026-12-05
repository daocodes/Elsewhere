import { useEffect, useState } from 'react';
import { siteUrl } from '../config';
import { formatDateKey, msUntilTomorrow, todayKey } from '../lib/date';
import { emojiTier, formatMiles, rankFor, ROUND_META } from '../lib/scoring';
import type { RoundResult } from '../types';
import { PlaneIcon } from './Plane';

interface Props {
  puzzle: number;
  dateKey: string;
  results: RoundResult[];
  onStats: () => void;
  onToast: (msg: string) => void;
}

const SHAPES = ['circle', 'rect', 'oval', 'rect', 'circle', 'hex'] as const;
const ROTATIONS = [-7, 5, -3, 8, -5, 4];

export function buildShareText(puzzle: number, results: RoundResult[]): string {
  const total = results.reduce((s, r) => s + r.score, 0);
  const emojis = results.map((r) => emojiTier(r.score, r.maxScore).emoji).join('');
  return `Elsewhere #${puzzle} ✈️ ${emojis} · ${formatMiles(total)} mi · ${rankFor(total)}\n${siteUrl()}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for older mobile browsers / non-secure contexts.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function Passport({ puzzle, dateKey, results, onStats, onToast }: Props) {
  const total = results.reduce((s, r) => s + r.score, 0);
  const rank = rankFor(total);
  const emojis = results.map((r) => emojiTier(r.score, r.maxScore).emoji).join('');
  const mrzRank = rank.toUpperCase().replace(/[^A-Z]/g, '<');

  const share = async () => {
    const ok = await copyText(buildShareText(puzzle, results));
    onToast(ok ? 'Copied to clipboard. Paste it anywhere!' : "Couldn't copy, sorry");
  };

  return (
    <div className="passport-scroll">
      <article className="passport">
        <header className="passport-head">
          <div>
            <div className="passport-kicker">Passport · Visa page</div>
            <h2 className="passport-title">Elsewhere #{puzzle}</h2>
            <div className="passport-date">{formatDateKey(dateKey)}</div>
          </div>
          <div className="passport-seal" aria-hidden="true">
            <PlaneIcon size={28} />
          </div>
        </header>

        <div className="stamps">
          {results.map((r, i) => {
            const tier = emojiTier(r.score, r.maxScore);
            const meta = ROUND_META[r.type];
            return (
              <div
                key={i}
                className={`stamp stamp--${SHAPES[i]}`}
                style={{ color: tier.color, ['--rot' as string]: `${ROTATIONS[i]}deg`, animationDelay: `${0.25 + i * 0.22}s` }}
              >
                <div className="stamp-inner">
                  <div className="stamp-top">
                    {String(i + 1).padStart(2, '0')} · {meta.name}
                  </div>
                  <div className="stamp-icon">{meta.icon}</div>
                  <div className="stamp-place">{r.stampLabel}</div>
                  <div className="stamp-score">
                    {formatMiles(r.score)} mi {r.type === 'wildcard' && <span className="stamp-x2">×2</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="passport-total">
          <div>
            <div className="passport-label">Miles traveled</div>
            <div className="passport-miles">{formatMiles(total)}</div>
            <div className="passport-emoji">{emojis}</div>
          </div>
          <div className="rank-stamp" style={{ animationDelay: `${0.25 + results.length * 0.22 + 0.2}s` }}>
            <span className="rank-stamp-small">Traveler class</span>
            <span className="rank-stamp-name">{rank}</span>
          </div>
        </div>

        <div className="mrz" aria-hidden="true">
          P&lt;ELSEWHERE&lt;&lt;{mrzRank}&lt;&lt;{String(puzzle).padStart(4, '0')}&lt;&lt;{String(total).padStart(5, '0')}&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;
        </div>
      </article>

      <div className="passport-actions">
        <button className="btn btn--primary btn--big" onClick={share}>
          Share trip ✈️
        </button>
        <button className="btn btn--ghost btn--big" onClick={onStats}>
          📊 Stats
        </button>
      </div>
      <NextTrip dateKey={dateKey} />
    </div>
  );
}

function NextTrip({ dateKey }: { dateKey: string }) {
  const [ms, setMs] = useState(msUntilTomorrow());
  useEffect(() => {
    const t = setInterval(() => setMs(msUntilTomorrow()), 1000);
    return () => clearInterval(t);
  }, []);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (todayKey() !== dateKey) {
    return (
      <button className="btn btn--ghost next-trip" onClick={() => window.location.reload()}>
        A new trip is boarding: tap to depart
      </button>
    );
  }
  return (
    <div className="next-trip">
      Next departure in{' '}
      <strong>
        {pad(h)}:{pad(m)}:{pad(s)}
      </strong>
    </div>
  );
}
