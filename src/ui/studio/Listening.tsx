import { useEffect, useRef } from 'react';
import { usePads } from '@/state/pads';
import { MAX_PAD_SEC } from '@/studio/pads';
import { LevelMeter } from '@/ui/components/LevelMeter';
import styles from './Listening.module.css';

/** While a sound is recorded for a pad: how loud the microphone hears it, and how long it has been. */
export function Listening() {
  const readInputLevel = usePads((state) => state.readInputLevel);
  const readRecorded = usePads((state) => state.readRecorded);
  const count = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let frame = 0;
    let shown = '';
    const tick = () => {
      const seconds = readRecorded();
      const text =
        seconds > 0
          ? `${Math.min(MAX_PAD_SEC, seconds).toFixed(1)} of ${MAX_PAD_SEC} seconds`
          : 'Waiting for the microphone';
      if (text !== shown && count.current) {
        shown = text;
        count.current.textContent = text;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [readRecorded]);

  return (
    <div className={styles.listening}>
      <LevelMeter read={readInputLevel} label="Microphone level" orientation="horizontal" />
      <p ref={count} className={styles.count} />
    </div>
  );
}
