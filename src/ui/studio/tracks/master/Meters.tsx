import { useEffect, useRef } from 'react';
import { useTracks } from '@/state/tracks';
import { LOUDNESS_TARGETS } from '@/studio/tracks/master';
import mixer from '../Mixer.module.css';
import { Section } from '../sheet-parts';
import { SlideRow } from '../Slide';
import { sayDb } from '../tapers';
import { useChoices } from './choice';
import styles from './Master.module.css';
import { chosenTarget, matchAgain, sayLufs } from './words';

/** The two ends of the loudness meter, in LUFS. */
const QUIETEST = -36;
const LOUDEST = -4;
/** More than this off the peaks and the limiter is working far too hard. */
const MOST_OFF_DB = 12;
const FALL_DB_PER_SEC = 24;
/** The figures and the screen reader get them at a pace that can be read. */
const SAY_EVERY_MS = 300;
const SILENT = { shortTerm: -Infinity, limiting: 0 };

const shareOf = (lufs: number) =>
  Math.min(1, Math.max(0, (lufs - QUIETEST) / (LOUDEST - QUIETEST)));

/** How loud the song is just now, and how much the limiter takes off. Drawn straight to the page. */
export function Meters() {
  const master = useTracks((state) => state.song.master);
  const loudness = useTracks((state) => state.loudness);
  const choices = useChoices();
  if (!master.on) return null;
  const chosen = chosenTarget(master, loudness, choices);
  // The line stays where the song was meant to be, also when it may be there no more.
  const target =
    matchAgain(master, loudness, choices) ?? LOUDNESS_TARGETS.find(({ id }) => id === chosen);
  return <Running target={target?.lufs ?? null} />;
}

function Running({ target }: { target: number | null }) {
  const playing = useTracks((state) => state.playing || state.recording !== 'off');
  const shortRef = useRef<HTMLDivElement>(null);
  const shortFill = useRef<HTMLSpanElement>(null);
  const shortText = useRef<HTMLSpanElement>(null);
  const limitRef = useRef<HTMLDivElement>(null);
  const limitFill = useRef<HTMLSpanElement>(null);
  const limitText = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const { readMasterMeter } = useTracks.getState();
    let taken = 0;
    let last = performance.now();
    let saidAt = -Infinity;
    let frame = 0;
    const draw = (fill: HTMLSpanElement | null, share: number) => {
      const scale = `scaleX(${share.toFixed(3)})`;
      if (fill && fill.style.transform !== scale) fill.style.transform = scale;
    };
    const say = (
      meter: HTMLDivElement | null,
      text: HTMLSpanElement | null,
      words: string,
      value: number,
    ) => {
      if (!meter || !text || text.textContent === words) return;
      text.textContent = words;
      meter.setAttribute('aria-valuenow', String(Math.round(value)));
      meter.setAttribute('aria-valuetext', words);
    };
    const tick = (now: number) => {
      const { playing, recording } = useTracks.getState();
      // Standing still, the meter has nothing to measure and says nothing.
      const going = playing || recording !== 'off';
      const { shortTerm, limiting } = going ? readMasterMeter() : SILENT;
      taken = going ? Math.max(limiting, taken - (FALL_DB_PER_SEC * (now - last)) / 1000, 0) : 0;
      last = now;
      draw(shortFill.current, shareOf(shortTerm));
      draw(limitFill.current, Math.min(1, taken / MOST_OFF_DB));
      if (now - saidAt > SAY_EVERY_MS) {
        saidAt = now;
        const heard = Number.isFinite(shortTerm);
        say(
          shortRef.current,
          shortText.current,
          heard ? sayLufs(shortTerm) : '–',
          heard ? shortTerm : QUIETEST,
        );
        say(limitRef.current, limitText.current, sayDb(-Number(taken.toFixed(1))), taken);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Section heading="Meter">
      <div>
        <SlideRow label="Loudness now" value={<span ref={shortText}>–</span>}>
          <div
            ref={shortRef}
            className={styles.meter}
            role="meter"
            aria-label="Loudness of the last three seconds"
            aria-valuemin={QUIETEST}
            aria-valuemax={LOUDEST}
            aria-valuenow={QUIETEST}
            aria-valuetext="Nothing playing"
          >
            <span ref={shortFill} className={mixer.squeezeFill} />
            {target !== null && (
              <span
                className={styles.target}
                style={{ left: `${shareOf(target) * 100}%` }}
                aria-hidden="true"
              />
            )}
          </div>
        </SlideRow>
        <SlideRow label="Limiter takes off" value={<span ref={limitText}>0 dB</span>}>
          <div
            ref={limitRef}
            className={styles.meter}
            role="meter"
            aria-label="Taken off by the limiter"
            aria-valuemin={0}
            aria-valuemax={MOST_OFF_DB}
            aria-valuenow={0}
            aria-valuetext="0 dB"
          >
            <span ref={limitFill} className={mixer.squeezeFill} />
          </div>
        </SlideRow>
      </div>
      <p className={styles.hint}>
        {!playing
          ? 'Press play to see it move.'
          : target !== null
            ? `The line marks ${sayLufs(target)}. Quiet parts sit below it, loud parts above.`
            : 'The last three seconds.'}
      </p>
    </Section>
  );
}
