import { useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { maxBeat } from '@/studio/tracks/time';
import { BEATS_PER_BAR, MIN_DRUM_CLIP_BEATS, type Cycle } from '@/studio/tracks/types';
import {
  barsPerLabel,
  nudgeBeats,
  snapBeats,
  snapTo,
  spokenPosition,
  type PxWindow,
} from './geometry';
import styles from './Timeline.module.css';

/** Lines closer together than this are left out: they would be a grey smear. */
const LEAST_LINE_GAP_PX = 10;
/** The shortest stretch that can be repeated: a beat. */
const LEAST_CYCLE = 1;

interface RulerProps {
  pxPerBeat: number;
  beats: number;
  window: PxWindow;
}

/** Bar numbers. A press or a drag puts the cursor there; the marked bars and their two ends lie along the top. */
export function Ruler({ pxPerBeat, beats, window: view }: RulerProps) {
  const rulerRef = useRef<HTMLDivElement>(null);
  const cursor = useTracks((state) => state.cursor);
  const cycle = useTracks((state) => state.song.cycle);
  const recording = useTracks((state) => state.recording !== 'off');
  const setCursor = useTracks((state) => state.setCursor);
  const setCycle = useTracks((state) => state.setCycle);
  /** What the pointer is moving, for as long as it is down. */
  const held = useRef<'cursor' | 'start' | 'end' | null>(null);

  /** How far from the end it takes hold of the pointer came down, in beats, so that the end does not jump to it. */
  const grip = useRef(0);

  const rawBeatAt = (event: PointerEvent): number =>
    (event.clientX - (rulerRef.current?.getBoundingClientRect().left ?? 0)) / pxPerBeat;
  const beatAt = (event: PointerEvent): number => {
    const beat = Math.min(beats, Math.max(0, rawBeatAt(event) - grip.current));
    return snapTo(beat, snapBeats(useTracks.getState().snap, false, event.altKey));
  };

  const moveEnd = (end: 'start' | 'end', beat: number) => {
    const next: Cycle =
      end === 'start'
        ? { ...cycle, start: Math.min(Math.max(0, beat), cycle.end - LEAST_CYCLE) }
        : { ...cycle, end: Math.max(beat, cycle.start + LEAST_CYCLE) };
    if (next.start !== cycle.start || next.end !== cycle.end) setCycle(next);
  };

  const move = (event: PointerEvent) => {
    const beat = beatAt(event);
    if (held.current === 'cursor') {
      // While playing, every move would start the song again: that waits for the release.
      const { cursor: now, playing } = useTracks.getState();
      if (!playing && beat !== now) setCursor(beat);
    } else if (held.current) {
      moveEnd(held.current, beat);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const end = event.target.closest<HTMLElement>('[data-end]')?.dataset.end;
    held.current = end === 'start' || end === 'end' ? end : 'cursor';
    // The cursor stays put while recording: the take is being played from it.
    if (held.current === 'cursor' && recording) held.current = null;
    if (!held.current) return;
    grip.current = held.current === 'cursor' ? 0 : rawBeatAt(event) - cycle[held.current];
    event.currentTarget.setPointerCapture(event.pointerId);
    if (held.current === 'cursor') setCursor(beatAt(event));
  };
  const onPointerUp = (event: PointerEvent) => {
    const beat = beatAt(event);
    if (held.current === 'cursor' && beat !== useTracks.getState().cursor) setCursor(beat);
    held.current = null;
  };
  const letGo = () => {
    held.current = null;
  };

  /** Arrow keys, by the snap unit. */
  const arrows = (event: KeyboardEvent, from: number, to: (beat: number) => void) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const by =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : 0;
    if (by === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const { bpm } = useStudio.getState().project;
    const step = nudgeBeats(useTracks.getState().snap, false, bpm);
    to(Math.min(maxBeat(bpm), Math.max(0, from + by * step)));
  };

  const every = barsPerLabel(pxPerBeat);
  const barPx = BEATS_PER_BAR * pxPerBeat;
  const firstBar = Math.floor(view.from / barPx / every) * every;
  const lastBar = Math.min(beats / BEATS_PER_BAR, view.to / barPx);
  const labels = [];
  for (let bar = firstBar; bar < lastBar; bar += every) {
    labels.push(
      <span key={bar} className={styles.bar} style={{ left: bar * barPx }}>
        {bar + 1}
      </span>,
    );
  }

  const cycleEnd = (end: 'start' | 'end') => (
    <span
      className={styles.cycleEnd}
      data-end={end}
      style={{ left: cycle[end] * pxPerBeat }}
      role="slider"
      tabIndex={0}
      aria-label={end === 'start' ? 'Repeat from' : 'Repeat until'}
      aria-valuemin={0}
      aria-valuemax={beats}
      aria-valuenow={cycle[end]}
      aria-valuetext={spokenPosition(cycle[end])}
      onKeyDown={(event) => arrows(event, cycle[end], (beat) => moveEnd(end, beat))}
    >
      <span className={styles.cycleGrip} />
    </span>
  );

  return (
    <div
      ref={rulerRef}
      className={styles.ruler}
      style={{ width: beats * pxPerBeat }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (held.current) move(event);
      }}
      onPointerUp={onPointerUp}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      <div
        className={styles.cursor}
        style={{ left: cursor * pxPerBeat }}
        role="slider"
        tabIndex={0}
        aria-label="Cursor"
        aria-disabled={recording}
        aria-valuemin={0}
        aria-valuemax={beats}
        aria-valuenow={cursor}
        aria-valuetext={spokenPosition(cursor)}
        onKeyDown={(event) => {
          if (!recording) arrows(event, cursor, setCursor);
        }}
      />
      <TimeLines
        pxPerBeat={pxPerBeat}
        window={{ from: view.from, to: Math.min(view.to, beats * pxPerBeat) }}
      />
      {labels}
      {cycle.on && cycle.end > cycle.start && (
        <>
          <span
            className={styles.cycle}
            style={{ left: cycle.start * pxPerBeat, width: (cycle.end - cycle.start) * pxPerBeat }}
          />
          {cycleEnd('start')}
          {cycleEnd('end')}
        </>
      )}
    </div>
  );
}

interface TimeLinesProps {
  pxPerBeat: number;
  window: PxWindow;
}

/** Bar lines, and beat and sixteenth lines where there is room for them, for the stretch in view. */
export function TimeLines({ pxPerBeat, window: view }: TimeLinesProps) {
  const fits = (beats: number) => beats * pxPerBeat >= LEAST_LINE_GAP_PX;
  const bars = fits(BEATS_PER_BAR) ? BEATS_PER_BAR : barsPerLabel(pxPerBeat) * BEATS_PER_BAR;
  const width = Math.max(1, view.to - view.from);

  /** A line every `step` beats, but none where the bolder lines every `skip` beats go. */
  const lines = (step: number, skip: number) => {
    let d = '';
    for (let i = Math.floor(view.from / pxPerBeat / step); i * step * pxPerBeat <= view.to; i++) {
      const beat = i * step;
      if (skip > 0 && Number.isInteger(beat / skip)) continue;
      // On whole pixels, so that every line is equally sharp.
      d += `M${Math.round(beat * pxPerBeat - view.from) + 0.5} 0V1`;
    }
    return d;
  };

  return (
    <svg
      className={styles.lines}
      style={{ left: view.from, width }}
      viewBox={`0 0 ${width} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {fits(MIN_DRUM_CLIP_BEATS) && (
        <path className={styles.stepLine} d={lines(MIN_DRUM_CLIP_BEATS, 1)} />
      )}
      {fits(1) && <path className={styles.beatLine} d={lines(1, BEATS_PER_BAR)} />}
      <path className={styles.barLine} d={lines(bars, 0)} />
    </svg>
  );
}
