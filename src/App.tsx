import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GameMap } from './components/GameMap';
import { HowToPlay } from './components/HowToPlay';
import { Passport } from './components/Passport';
import { PlaneIcon } from './components/Plane';
import { RevealSheet } from './components/RevealSheet';
import { RoundCard } from './components/RoundCard';
import { StatsModal } from './components/StatsModal';
import { Timer } from './components/Timer';
import { crowdStore } from './crowd';
import { loadData } from './lib/data';
import { whenIdle } from './lib/idle';
import { formatDateKey, puzzleNumberFor, todayKey } from './lib/date';
import { evaluateRound } from './lib/evaluate';
import { getPuzzle, ROUND_ORDER } from './lib/puzzle';
import { emojiTier, rankFor, ROUND_META } from './lib/scoring';
import { hasSeenHowTo, loadProgress, markSeenHowTo, recordFinishedTrip, saveProgress, type DayProgress } from './lib/storage';
import type { LatLng, RevealData } from './types';

type Phase = 'loading' | 'error' | 'intro' | 'transition' | 'playing' | 'scoring' | 'reveal' | 'done';

export default function App() {
  const [dateKey] = useState(() => {
    // Dev-only: ?date=YYYY-MM-DD previews another day's trip. Stripped from production builds.
    if (import.meta.env.DEV) {
      const d = new URLSearchParams(window.location.search).get('date');
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    }
    return todayKey();
  });
  const puzzleNo = useMemo(() => puzzleNumberFor(dateKey), [dateKey]);
  const puzzle = useMemo(() => getPuzzle(puzzleNo), [puzzleNo]);

  const [phase, setPhaseState] = useState<Phase>('loading');
  const phaseRef = useRef<Phase>('loading');
  const setPhase = useCallback((ph: Phase) => {
    phaseRef.current = ph;
    setPhaseState(ph);
  }, []);
  const [progress, setProgress] = useState<DayProgress>(() => loadProgress(puzzleNo));
  const progressRef = useRef(progress);
  const [pin, setPin] = useState<LatLng | null>(null);
  const [reveal, setReveal] = useState<RevealData | null>(null);
  const [modal, setModal] = useState<'howto' | 'stats' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const submitting = useRef(false);

  const update = useCallback((p: DayProgress) => {
    progressRef.current = p;
    saveProgress(p);
    setProgress(p);
  }, []);

  /** Index of the round being played (or just revealed). */
  const playingIndex = Math.min(progress.results.length, 5);
  const revealIndex = progress.results.length - 1;
  const activeIndex = phase === 'reveal' || phase === 'done' ? Math.max(0, revealIndex) : playingIndex;
  const spec = puzzle.rounds[activeIndex];

  // ---- submit a pin (or a timeout) -----------------------------------------
  const submit = useCallback(
    async (chosen: LatLng | null) => {
      if (submitting.current) return;
      submitting.current = true;
      setPhase('scoring');
      const p = progressRef.current;
      const round = puzzle.rounds[p.results.length];
      try {
        const { result, reveal } = await evaluateRound(puzzle.number, round, chosen);
        const results = [...p.results, result];
        const finished = results.length === ROUND_ORDER.length;
        update({ ...p, results, roundStartedAt: null, pendingPin: null, finished });
        if (finished) recordFinishedTrip(puzzle.number, results.reduce((s, r) => s + r.score, 0));
        setReveal(reveal);
        setPin(chosen);
        setPhase('reveal');
      } finally {
        submitting.current = false;
      }
    },
    [puzzle, update, setPhase],
  );

  // ---- boot: load data, then resume wherever the player left off ----------
  useEffect(() => {
    let cancelled = false;
    loadData()
      .then(() => {
        if (cancelled) return;
        const p = progressRef.current;
        if (p.finished) setPhase('done');
        else if (p.roundStartedAt) {
          const round = puzzle.rounds[p.results.length];
          const deadline = p.roundStartedAt + round.seconds * 1000;
          if (Date.now() >= deadline) submit(p.pendingPin);
          else {
            setPin(p.pendingPin);
            setPhase('playing');
          }
        } else setPhase('intro');
        if (!hasSeenHowTo()) setModal('howto');
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setPhase('error');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- phase transitions -----------------------------------------------------
  const goToNextStop = () => {
    setReveal(null);
    setPin(null);
    setPhase('transition');
  };

  const startRound = useCallback(() => {
    if (phaseRef.current !== 'transition') return;
    update({ ...progressRef.current, roundStartedAt: Date.now(), pendingPin: null });
    setPhase('playing');
  }, [update, setPhase]);

  const onPick = useCallback(
    (ll: LatLng) => {
      setPin(ll);
      update({ ...progressRef.current, pendingPin: ll });
    },
    [update],
  );

  const onContinue = () => {
    if (progressRef.current.finished) {
      setReveal(null);
      setPhase('done');
    } else goToNextStop();
  };

  const closeModal = useCallback(() => {
    if (modal === 'howto') markSeenHowTo();
    setModal(null);
  }, [modal]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  // Precompute the crowd for the round being played (or about to be), in idle
  // time, so pressing "Drop pin" doesn't stall on simulating 2,000 players.
  useEffect(() => {
    if (phase !== 'transition' && phase !== 'playing') return;
    const round = progressRef.current.results.length;
    if (round >= puzzle.rounds.length || !crowdStore.warm) return;
    return whenIdle(() => crowdStore.warm!(puzzle.number, round));
  }, [phase, puzzle]);

  // Keyboard: Enter / Space confirms the pin.
  useEffect(() => {
    if (phase !== 'playing') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && pin && !modal) {
        e.preventDefault();
        submit(pin);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, pin, modal, submit]);

  // ---- render ------------------------------------------------------------------
  const total = progress.results.reduce((s, r) => s + r.score, 0);
  const deadline = progress.roundStartedAt ? progress.roundStartedAt + spec.seconds * 1000 : 0;
  const showMap = phase !== 'done' && phase !== 'loading' && phase !== 'error';
  const lastResult = progress.results[revealIndex];

  return (
    <div className="app">
      <header className="topbar">
        <button className="icon-btn" onClick={() => setModal('howto')} aria-label="How to play">
          ?
        </button>
        <div className="brand">
          <h1>
            Elsewhere <PlaneIcon size={20} />
          </h1>
          <div className="brand-sub">
            #{puzzleNo} · {formatDateKey(dateKey)}
          </div>
        </div>
        <button className="icon-btn" onClick={() => setModal('stats')} aria-label="Statistics">
          📊
        </button>
      </header>

      {phase === 'loading' && <div className="loading">Packing your bags…</div>}
      {phase === 'error' && <div className="loading">Couldn't load the map data. Check your connection and refresh.</div>}

      {showMap && (
        <>
          <div className={`prompt-bar ${phase === 'playing' ? 'is-live' : ''}`}>
            <div className="prompt-meta">
              <span className="prompt-round">
                {ROUND_META[spec.type].icon} Stop {activeIndex + 1}/6 · {ROUND_META[spec.type].name}
                {spec.type === 'wildcard' && <span className="tag">×2</span>}
              </span>
              <span className="prompt-progress">
                {puzzle.rounds.map((_, i) => (
                  <span key={i} className={`pip ${i === activeIndex ? 'is-current' : ''}`}>
                    {progress.results[i] ? emojiTier(progress.results[i].score, progress.results[i].maxScore).emoji : '○'}
                  </span>
                ))}
              </span>
            </div>
            <div className="prompt-text">{phase === 'intro' ? 'Six stops. Two minutes. One map.' : spec.prompt.text}</div>
            {phase === 'playing' && deadline > 0 && (
              <Timer deadline={deadline} totalSeconds={spec.seconds} onExpire={() => submit(progressRef.current.pendingPin)} />
            )}
          </div>

          <main className="stage">
            <GameMap wildcard={spec.type === 'wildcard'} interactive={phase === 'playing'} pin={pin} onPick={onPick} reveal={reveal} />

            {phase === 'playing' && (
              <div className="action-bar">
                <button className="btn btn--primary btn--big btn--confirm" disabled={!pin} onClick={() => pin && submit(pin)}>
                  {pin ? 'Drop pin here 📍' : 'Tap the map to place a pin'}
                </button>
              </div>
            )}

            {phase === 'scoring' && (
              <div className="action-bar">
                <div className="scoring-badge">Checking the logbook…</div>
              </div>
            )}

            {phase === 'intro' && (
              <div className="intro-card">
                <div className="intro-kicker">Today's itinerary</div>
                <ol className="intro-stops">
                  {puzzle.rounds.map((r, i) => (
                    <li key={i} className={progress.results[i] ? 'is-done' : ''}>
                      <span>{ROUND_META[r.type].icon}</span> {ROUND_META[r.type].name}
                      {r.type === 'wildcard' && <em> ×2</em>}
                    </li>
                  ))}
                </ol>
                <button className="btn btn--primary btn--big btn--block" onClick={goToNextStop}>
                  {progress.results.length ? `Resume trip · Stop ${progress.results.length + 1}` : 'Start trip ✈'}
                </button>
                <p className="muted small">{ROUND_ORDER.length} rounds · 20s each · same trip for everyone today</p>
              </div>
            )}

            {phase === 'reveal' && reveal && lastResult && (
              <RevealSheet result={lastResult} reveal={reveal} isLast={progress.finished} onContinue={onContinue} />
            )}

            {phase === 'transition' && <RoundCard spec={spec} results={progress.results} onDone={startRound} />}
          </main>
        </>
      )}

      {phase === 'done' && (
        <Passport puzzle={puzzleNo} dateKey={dateKey} results={progress.results} onStats={() => setModal('stats')} onToast={setToast} />
      )}

      {modal === 'howto' && <HowToPlay onClose={closeModal} />}
      {modal === 'stats' && <StatsModal today={puzzleNo} todayRank={progress.finished ? rankFor(total) : null} onClose={closeModal} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
