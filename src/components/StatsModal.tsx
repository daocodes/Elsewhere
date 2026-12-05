import { displayStreak, loadStats } from '../lib/storage';
import { formatMiles, rankFor, RANKS, type RankName } from '../lib/scoring';
import { Modal } from './Modal';

interface Props {
  today: number;
  todayRank: RankName | null;
  onClose: () => void;
}

export function StatsModal({ today, todayRank, onClose }: Props) {
  const s = loadStats();
  const avg = s.played ? Math.round(s.totalMiles / s.played) : 0;
  const maxCount = Math.max(1, ...Object.values(s.rankCounts));
  return (
    <Modal title="Travel log" onClose={onClose}>
      <div className="stat-grid">
        <Stat value={s.played} label="Trips" />
        <Stat value={formatMiles(avg)} label="Avg miles" />
        <Stat value={displayStreak(s, today)} label="Streak" />
        <Stat value={s.maxStreak} label="Best streak" />
      </div>
      <div className="stat-best">
        Best trip: <strong>{s.played ? `${formatMiles(s.bestScore)} mi · ${rankFor(s.bestScore)}` : 'Not yet'}</strong>
      </div>
      <h3>Rank distribution</h3>
      <div className="histogram">
        {[...RANKS].reverse().map((r) => {
          const n = s.rankCounts[r.name] ?? 0;
          return (
            <div key={r.name} className={`hist-row ${todayRank === r.name ? 'is-today' : ''}`}>
              <span className="hist-label">{r.name}</span>
              <span className="hist-bar-wrap">
                <span className="hist-bar" style={{ width: `${Math.max(6, (n / maxCount) * 100)}%` }}>
                  {n}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}
