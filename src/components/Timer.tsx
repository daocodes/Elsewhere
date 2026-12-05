import { useEffect, useRef, useState } from 'react';

interface Props {
  /** Epoch ms when time runs out. */
  deadline: number;
  totalSeconds: number;
  onExpire: () => void;
}

/**
 * Fuel-gauge style countdown bar. Turns red and pulses in the last 5 seconds.
 * The bar is animated by writing a transform straight to the DOM each frame;
 * React only re-renders when the whole-second number changes.
 */
export function Timer({ deadline, totalSeconds, onExpire }: Props) {
  const fill = useRef<HTMLDivElement>(null);
  const [secs, setSecs] = useState(() => Math.ceil(Math.max(0, deadline - Date.now()) / 1000));
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    let raf = 0;
    let fired = false;
    let lastSecs = -1;
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      if (fill.current) fill.current.style.transform = `scaleX(${left / (totalSeconds * 1000)})`;
      const s = Math.ceil(left / 1000);
      if (s !== lastSecs) {
        lastSecs = s;
        setSecs(s);
      }
      if (left <= 0) {
        if (!fired) {
          fired = true;
          onExpireRef.current();
        }
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [deadline, totalSeconds]);

  const state = secs <= 5 ? 'urgent' : secs <= totalSeconds / 2 ? 'warn' : 'ok';

  return (
    <div className={`timer timer--${state}`} role="timer" aria-live="off" aria-label={`${secs} seconds left`}>
      <div className="timer-track">
        <div className="timer-fill" ref={fill} />
      </div>
      <div className="timer-secs" key={state === 'urgent' ? secs : 'n'}>
        {secs}
      </div>
    </div>
  );
}
