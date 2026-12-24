import type { Ref } from 'react';
import { usePads } from '@/state/pads';
import { sample } from './sampler-view';
import styles from './SampleButton.module.css';

/**
 * Record a sound straight onto the next free pad: tap, make a noise, tap
 * again. The button to stop is the one that started it.
 */
export function SampleButton({ ref }: { ref?: Ref<HTMLButtonElement> }) {
  const recording = usePads((state) => state.recordingPad !== null);
  const busy = usePads((state) => state.busyPad !== null);
  const stopRecordingPad = usePads((state) => state.stopRecordingPad);
  return (
    <button
      ref={ref}
      type="button"
      className={styles.sample}
      aria-pressed={recording}
      aria-disabled={busy}
      aria-label={recording ? 'Stop sampling' : 'Sample a sound onto a pad'}
      onClick={() => {
        if (recording) void stopRecordingPad();
        else if (!busy) void sample();
      }}
    >
      <span className={styles.lamp} aria-hidden="true" />
      <span aria-hidden="true">{recording ? 'Stop' : 'Sample'}</span>
    </button>
  );
}
