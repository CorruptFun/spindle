import { useEffect, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { MAX_BPM, MIN_BPM } from '@/engine/sequencer/types';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { nudgeTempo, tempoForKey } from '../tempo';
import { Icon } from './icons';
import styles from './TracksBar.module.css';

/** Holding minus or plus repeats, as on the Beat view's tempo. */
const REPEAT_DELAY_MS = 420;
const REPEAT_EVERY_MS = 70;
const REPEATS_BEFORE_COARSE = 12;

/** The song's tempo between minus and plus. Locked while recording, because the take is being played to it. */
export function Tempo() {
  const bpm = useStudio((state) => state.project.bpm);
  const setTempo = useTracks((state) => state.setTempo);
  const locked = useTracks((state) => state.recording !== 'off');
  /** The tempo last asked for, so a fast repeat does not wait for a render. */
  const asked = useRef(bpm);
  const timer = useRef(0);
  const shown = Math.round(bpm);

  useLayoutEffect(() => {
    asked.current = bpm;
  }, [bpm]);

  const stopRepeat = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
  };
  useEffect(() => stopRepeat, []);
  useEffect(() => {
    if (locked) stopRepeat();
  }, [locked]);

  const step = (direction: -1 | 1, coarse: boolean): boolean => {
    const next = nudgeTempo(asked.current, direction, coarse);
    if (locked || next === Math.round(asked.current)) return false;
    asked.current = next;
    setTempo(next);
    return true;
  };

  const startRepeat = (direction: -1 | 1, event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stopRepeat();
    if (!step(direction, false)) return;
    let repeats = 0;
    const again = () => {
      repeats += 1;
      const moved = step(direction, repeats > REPEATS_BEFORE_COARSE);
      timer.current = moved ? window.setTimeout(again, REPEAT_EVERY_MS) : 0;
    };
    timer.current = window.setTimeout(again, REPEAT_DELAY_MS);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tempoForKey(bpm, event.key);
    if (next === null) return;
    event.preventDefault();
    if (!locked && next !== shown) setTempo(next);
  };

  const nudge = (direction: -1 | 1, label: string, stopped: boolean) => (
    <button
      type="button"
      className={styles.nudge}
      aria-label={label}
      aria-disabled={locked || stopped}
      onPointerDown={(event) => startRepeat(direction, event)}
      onPointerUp={stopRepeat}
      onPointerCancel={stopRepeat}
      onLostPointerCapture={stopRepeat}
      onClick={(event) => {
        // The keyboard and screen readers press it without a pointer: one step a press.
        if (event.detail === 0) step(direction, false);
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className={styles.nudgeMark}>
        <Icon name={direction < 0 ? 'minus' : 'add'} />
      </span>
    </button>
  );

  return (
    <div className={styles.tempo} data-locked={locked} role="group" aria-label="Tempo">
      {nudge(-1, 'Slower', shown <= MIN_BPM)}
      <div
        className={styles.bpm}
        role="spinbutton"
        tabIndex={0}
        aria-label="Tempo"
        aria-disabled={locked}
        aria-valuemin={MIN_BPM}
        aria-valuemax={MAX_BPM}
        aria-valuenow={shown}
        aria-valuetext={`${shown} beats per minute`}
        onKeyDown={onKeyDown}
      >
        <span className={styles.number}>{shown}</span>
        <span className={styles.unit} aria-hidden="true">
          BPM
        </span>
      </div>
      {nudge(1, 'Faster', shown >= MAX_BPM)}
    </div>
  );
}
