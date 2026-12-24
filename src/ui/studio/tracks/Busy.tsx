import { useEffect, useRef } from 'react';
import { useTracks } from '@/state/tracks';
import { WordButton } from './controls';
import styles from './sheets.module.css';

/** A file or a deck is being made: how far it has come, and a way to call it off. */
export function Busy({ label }: { label: string }) {
  const cancel = useTracks((state) => state.cancelExport);
  return (
    <>
      <Progress label={label} />
      <div className={styles.line}>
        <WordButton onClick={cancel}>Cancel</WordButton>
        <p className={styles.note} role="status">
          {label}…
        </p>
      </div>
    </>
  );
}

/** How far along the export is. Drawn straight to the page. */
function Progress({ label }: { label: string }) {
  const barRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const read = useTracks((state) => state.readExportProgress);

  useEffect(() => {
    let frame = 0;
    let shown = -1;
    const tick = () => {
      const done = Math.min(1, Math.max(0, read()));
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${done.toFixed(4)})`;
      const percent = Math.round(done * 100);
      if (percent !== shown) {
        shown = percent;
        barRef.current?.setAttribute('aria-valuenow', String(percent));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [read]);

  return (
    <div
      ref={barRef}
      className={styles.progress}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div ref={fillRef} className={styles.progressFill} />
    </div>
  );
}
