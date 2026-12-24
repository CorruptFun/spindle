import { useEffect, useRef } from 'react';
import { usePads } from '@/state/pads';
import { MAX_PAD_SEC } from '@/studio/pads';
import { LevelMeter } from '@/ui/components/LevelMeter';
import styles from './Listening.module.css';
import { WordButton } from './tracks/controls';

/**
 * While a sound is recorded for a pad: how loud the microphone hears it, how
 * long it has been, and the way to want none of it. Stop, beside this, keeps
 * the sound; Cancel and Escape leave everything as it was. `onCancel` is told,
 * for Cancel is gone then, and the focus it had needs a place.
 */
export function Listening({ onCancel }: { onCancel?: () => void }) {
  const cancelRecordingPad = usePads((state) => state.cancelRecordingPad);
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // The sheet stays: this one is for the recording.
      event.preventDefault();
      void cancelRecordingPad();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelRecordingPad]);

  return (
    <div className={styles.listening}>
      <div className={styles.heard}>
        <LevelMeter read={readInputLevel} label="Microphone level" orientation="horizontal" />
        <p ref={count} className={styles.count} />
      </div>
      <WordButton
        aria-label="Cancel: keep nothing of this"
        onClick={() => {
          void cancelRecordingPad();
          onCancel?.();
        }}
      >
        Cancel
      </WordButton>
    </div>
  );
}
