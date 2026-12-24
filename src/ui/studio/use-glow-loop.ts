import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** With everything dark, this often is looked for a sound that was started elsewhere. */
const LOOK_EVERY_MS = 100;

/**
 * One frame loop for lights that follow the sound. `paint` writes them straight
 * to the page and says whether anything is lit: once nothing is and the
 * sequencer is stopped, the loop sleeps. Returns what wakes it at once.
 */
export function useGlowLoop(paint: (now: number) => boolean, running: boolean): () => void {
  const latest = useRef(paint);
  const runningRef = useRef(running);
  const frame = useRef(0);

  useLayoutEffect(() => {
    latest.current = paint;
  });

  const wake = useCallback(() => {
    if (frame.current !== 0) return;
    const tick = (now: number) => {
      const lit = latest.current(now);
      frame.current = lit || runningRef.current ? requestAnimationFrame(tick) : 0;
    };
    frame.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    runningRef.current = running;
    if (running) wake();
  }, [running, wake]);

  useEffect(() => {
    const timer = window.setInterval(wake, LOOK_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [wake]);

  return wake;
}
