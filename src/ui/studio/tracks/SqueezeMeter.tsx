import { useEffect, useRef } from 'react';
import { useTracks } from '@/state/tracks';
import styles from './Mixer.module.css';
import { SlideRow } from './Slide';
import { sayDb } from './tapers';

/** The whole length of the meter. More than this is hardly ever wanted. */
const FULL_DB = 20;
/** How quickly it goes back, so that the eye can follow what the ear does. */
const FALL_DB_PER_SEC = 40;
/** The figure and the screen reader get it at a pace that can be read. */
const SAY_EVERY_MS = 200;

/** How much a track's compressor is turning it down. Drawn straight to the page. */
export function SqueezeMeter({ trackId, name }: { trackId: string; name: string }) {
  const meterRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const { readTrackSqueeze } = useTracks.getState();
    let shown = 0;
    let drawn = '';
    let said = '';
    let last = performance.now();
    let saidAt = 0;
    let frame = 0;
    const tick = (now: number) => {
      const fallen = shown - (FALL_DB_PER_SEC * (now - last)) / 1000;
      last = now;
      shown = Math.max(readTrackSqueeze(trackId), fallen, 0);
      const scale = `scaleX(${Math.min(1, shown / FULL_DB).toFixed(3)})`;
      if (scale !== drawn && fillRef.current) {
        drawn = scale;
        fillRef.current.style.transform = scale;
      }
      if (now - saidAt > SAY_EVERY_MS) {
        saidAt = now;
        const text = sayDb(-Math.round(shown));
        if (text !== said && textRef.current && meterRef.current) {
          said = text;
          textRef.current.textContent = text;
          meterRef.current.setAttribute('aria-valuenow', String(Math.round(shown)));
          meterRef.current.setAttribute('aria-valuetext', text);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [trackId]);

  return (
    <SlideRow label="Turned down" value={<span ref={textRef}>0 dB</span>}>
      <div
        ref={meterRef}
        className={styles.squeeze}
        role="meter"
        aria-label={`${name}, turned down by its compressor`}
        aria-valuemin={0}
        aria-valuemax={FULL_DB}
        aria-valuenow={0}
        aria-valuetext="0 dB"
      >
        <span ref={fillRef} className={styles.squeezeFill} />
      </div>
    </SlideRow>
  );
}
