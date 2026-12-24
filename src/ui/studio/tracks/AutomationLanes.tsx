import { memo, useEffect, useId, useImperativeHandle, useState } from 'react';
import type { KeyboardEvent, MouseEvent, Ref, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { RIDE_UNITY, type RideParam } from '@/engine/fx/types';
import { clamp } from '@/lib/audio-math';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { lineAt, restValue } from '@/studio/tracks/automation';
import type { AutomationPoint } from '@/studio/tracks/types';
import { LINES } from './automation-switch';
import { nudgeBeats, ROW_HEIGHT, snapBeats, snapTo, type PxWindow } from './geometry';
import {
  describeValue,
  linePath,
  nudgeValue,
  pointsToDraw,
  spokenPlace,
  spokenValue,
  yOf,
} from './line-geometry';
import { trackStyle } from './track-colors';
import { focusPoint, pointsOf, useLineDrag, type LineDrag } from './use-line-drag';
import styles from './AutomationLanes.module.css';

/** The height that changes nothing, marked all along the lane: as the fader, and the centre. */
const MIDDLE: Partial<Record<RideParam, number>> = { volume: RIDE_UNITY, pan: 0 };
/** Two points closer than this are at the same place. */
const SAME_BEAT = 1e-3;

export interface AutomationLanesHandle {
  /** Let go of a point that is held, and leave it where it was. */
  cancel: () => void;
}

interface AutomationLanesProps {
  ref?: Ref<AutomationLanesHandle>;
  param: RideParam;
  scroller: RefObject<HTMLDivElement | null>;
  lanes: RefObject<HTMLDivElement | null>;
  headWidth: number;
  pxPerBeat: number;
  /** Where the timeline ends. */
  beats: number;
  view: PxWindow;
}

/** The first and last rows worth drawing: those in view, and one more at either end. */
function useRowsInView(scroller: RefObject<HTMLDivElement | null>): {
  first: number;
  last: number;
} {
  const [rows, setRows] = useState({ first: 0, last: Infinity });
  useEffect(() => {
    const panel = scroller.current;
    if (!panel) return;
    const look = () => {
      const first = Math.floor(panel.scrollTop / ROW_HEIGHT) - 1;
      const last = Math.floor((panel.scrollTop + panel.clientHeight) / ROW_HEIGHT) + 1;
      setRows((was) => (was.first === first && was.last === last ? was : { first, last }));
    };
    const measure = new ResizeObserver(look);
    measure.observe(panel);
    panel.addEventListener('scroll', look, { passive: true });
    return () => {
      measure.disconnect();
      panel.removeEventListener('scroll', look);
    };
  }, [scroller]);
  return rows;
}

/** One kind of line over every track, to be drawn with a finger, a mouse or the arrow keys. */
export function AutomationLanes({
  ref,
  param,
  scroller,
  lanes,
  headWidth,
  pxPerBeat,
  beats,
  view,
}: AutomationLanesProps) {
  const songId = useTracks((state) => state.song.id);
  const tracks = useTracks((state) => state.song.tracks);
  const selectedPoint = useTracks((state) => state.selectedPoint);
  const selectedTrackId = useTracks((state) => state.selectedTrackId);
  const still = useTracks((state) => state.recording !== 'off');
  const hint = useId();
  const rows = useRowsInView(scroller);
  const { drag, onPointerDown, cancel, fromPointer } = useLineDrag({
    scroller,
    lanes,
    headWidth,
    pxPerBeat,
    beats,
    param,
  });
  useImperativeHandle(ref, () => ({ cancel }), [cancel]);
  // Whatever is held was on what was there before.
  useEffect(() => cancel, [cancel, param, songId, still]);

  const choose = (trackId: string, pointId: string) => {
    const { selectPoint, selectTrack } = useTracks.getState();
    selectTrack(trackId);
    selectPoint({ trackId, pointId });
  };

  const goTo = (trackId: string, point: AutomationPoint | undefined) => {
    if (!point) return;
    choose(trackId, point.id);
    focusPoint(point.id, true);
  };

  /** Where the line is already, so that a new point changes nothing until it is moved. */
  const addAtPlayhead = (trackId: string) => {
    const { readPosition, playing, snap, addPoint, selectTrack } = useTracks.getState();
    const track = tracks.find((each) => each.id === trackId);
    if (!track || still) return;
    const at = readPosition();
    const beat = clamp(playing ? snapTo(at, snapBeats(snap, false)) : at, 0, beats);
    const points = pointsOf(track, param);
    const there = points.find((point) => Math.abs(point.beat - beat) < SAME_BEAT);
    if (!there) {
      if (!addPoint(trackId, beat, lineAt(points, beat) ?? restValue(track, param))) return;
      selectTrack(trackId);
    }
    const pointId = there?.id ?? useTracks.getState().selectedPoint?.pointId;
    if (there) choose(trackId, there.id);
    if (pointId) focusPoint(pointId, true);
  };

  /** A press has been dealt with by the time its click comes: what is left is Enter, or a screen reader. */
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (fromPointer(event) || !(event.target instanceof Element)) return;
    if (event.target.closest('[data-point-id]')) return;
    const trackId = event.target.closest<HTMLElement>('[data-line-track]')?.dataset.lineTrack;
    if (trackId) addAtPlayhead(trackId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!(event.target instanceof Element)) return;
    const lane = event.target.closest<HTMLElement>('[data-line-track]');
    const trackId = lane?.dataset.lineTrack;
    const points = pointsOf(
      tracks.find((track) => track.id === trackId),
      param,
    );
    if (!trackId) return;
    const held = event.target.closest<HTMLElement>('[data-point-id]')?.dataset.pointId;
    const index = points.findIndex((point) => point.id === held);
    const point = points[index];
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const by = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;

    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        take();
        if (!point) {
          const chosen = points.find((each) => each.id === selectedPoint?.pointId);
          goTo(trackId, chosen ?? points[by > 0 ? 0 : points.length - 1]);
        } else if (event.shiftKey) {
          goTo(trackId, points[index + by]);
        } else {
          const { movePoint, snap } = useTracks.getState();
          const step = nudgeBeats(snap, false, useStudio.getState().project.bpm);
          const beat = clamp(point.beat + by * step, 0, beats);
          movePoint(trackId, point.id, { beat, value: point.value });
          focusPoint(point.id, true);
        }
        return;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        // On the lane itself they scroll, as everywhere in the timeline.
        if (!point) return;
        take();
        const value = nudgeValue(param, point.value, by);
        useTracks.getState().movePoint(trackId, point.id, { beat: point.beat, value });
        return;
      }
      case 'Home':
      case 'End':
        if (!point) return;
        take();
        goTo(trackId, points[event.key === 'Home' ? 0 : points.length - 1]);
        return;
      case 'Escape':
        if (!point) return;
        take();
        useTracks.getState().selectPoint(null);
        lane?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }
  };

  /** The point with the keyboard is the chosen one, so that Delete takes away what is meant. */
  const onFocus = (event: React.FocusEvent<HTMLElement>) => {
    const pointId = event.target.closest<HTMLElement>('[data-point-id]')?.dataset.pointId;
    const trackId = event.target.closest<HTMLElement>('[data-line-track]')?.dataset.lineTrack;
    if (!pointId || !trackId || drag) return;
    if (useTracks.getState().selectedPoint?.pointId !== pointId) choose(trackId, pointId);
  };

  return (
    <div
      className={styles.lanes}
      data-still={still}
      onPointerDown={onPointerDown}
      // The point that was meant gets the focus when it is let go, not what happened to be under the pointer.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      {tracks.map((track, row) => {
        const here = drag?.trackId === track.id ? drag : null;
        const own = selectedPoint?.trackId === track.id ? selectedPoint.pointId : null;
        const seen = row >= rows.first && row <= rows.last;
        return (
          <AutomationLane
            key={track.id}
            trackId={track.id}
            trackName={track.name}
            row={row}
            param={param}
            points={here?.points ?? pointsOf(track, param)}
            rest={restValue(track, param)}
            pxPerBeat={pxPerBeat}
            from={seen ? view.from : 0}
            to={seen ? Math.min(view.to, beats * pxPerBeat) : 0}
            // While one is held it is the chosen one, wherever that is.
            chosenId={drag ? (here?.pointId ?? null) : own}
            selected={track.id === selectedTrackId}
            still={still}
            hint={hint}
          />
        );
      })}
      <span id={hint} className={styles.hint}>
        Enter adds a point at the playhead. The left and right arrow keys go to its points. On a
        point, the arrow keys move it, with Shift they go to the next one, and Delete takes it away.
      </span>
      {drag && <Bubble drag={drag} param={param} />}
    </div>
  );
}

/**
 * The value of the point in hand, clear of the pointer. Outside the timeline,
 * whose ruler would lie over it above the first track.
 */
function Bubble({ drag, param }: { drag: LineDrag; param: RideParam }) {
  return createPortal(
    <span
      className={styles.bubble}
      data-finger={drag.finger}
      // Whole even at the side of the screen.
      style={{
        left: `clamp(var(--space-7), ${drag.left}px, calc(100vw - var(--space-7)))`,
        top: drag.top,
      }}
      aria-hidden="true"
    >
      {describeValue(param, drag.value)}
    </span>,
    document.body,
  );
}

interface AutomationLaneProps {
  trackId: string;
  trackName: string;
  row: number;
  param: RideParam;
  points: readonly AutomationPoint[];
  /** Where the line lies without points. */
  rest: number;
  pxPerBeat: number;
  /** The stretch of the lane worth drawing: none of one that is out of sight. */
  from: number;
  to: number;
  chosenId: string | null;
  /** The track that "Clear" is for. */
  selected: boolean;
  still: boolean;
  hint: string;
}

const AutomationLane = memo(function AutomationLane({
  trackId,
  trackName,
  row,
  param,
  points,
  rest,
  pxPerBeat,
  from,
  to,
  chosenId,
  selected,
  still,
  hint,
}: AutomationLaneProps) {
  const name = LINES.find((line) => line.value === param)?.name ?? '';
  const view: PxWindow = { from, to };
  const width = Math.max(1, to - from);
  const middle = MIDDLE[param];
  const path = to > from ? linePath(points, param, pxPerBeat, view) : '';
  const count = points.length === 1 ? '1 point' : `${points.length || 'no'} points`;
  const level = (value: number) => `M0 ${yOf(param, value)}H${width}`;

  return (
    <div
      className={styles.lane}
      role="group"
      aria-label={`${trackName}, ${name.toLowerCase()} line`}
      data-line-track={trackId}
      data-selected={selected}
      style={{ ...trackStyle(row), top: row * ROW_HEIGHT, height: ROW_HEIGHT }}
    >
      <button
        type="button"
        className={styles.face}
        aria-label={`${name} line of ${trackName}, ${count}`}
        aria-describedby={hint}
        aria-disabled={still}
      />
      {to > from && (
        <svg className={styles.drawing} style={{ left: from, width }} aria-hidden="true">
          {middle !== undefined && <path className={styles.middle} d={level(middle)} />}
          {path ? (
            <>
              <path className={styles.casing} d={path} />
              <path className={styles.line} d={path} />
            </>
          ) : (
            <path className={styles.rest} d={level(rest)} />
          )}
        </svg>
      )}
      {pointsToDraw(points, pxPerBeat, view, chosenId).map((point) => (
        <LinePoint
          key={point.id}
          id={point.id}
          name={name}
          param={param}
          beat={point.beat}
          value={point.value}
          pxPerBeat={pxPerBeat}
          chosen={point.id === chosenId}
          still={still}
        />
      ))}
    </div>
  );
});

interface LinePointProps {
  id: string;
  /** What the line is of. */
  name: string;
  param: RideParam;
  beat: number;
  value: number;
  pxPerBeat: number;
  chosen: boolean;
  still: boolean;
}

/** One point: a slider to a screen reader, whose value says where it is as well as how high. */
const LinePoint = memo(function LinePoint({
  id,
  name,
  param,
  beat,
  value,
  pxPerBeat,
  chosen,
  still,
}: LinePointProps) {
  return (
    <span
      className={styles.point}
      data-point-id={id}
      data-chosen={chosen}
      style={{ left: beat * pxPerBeat, top: yOf(param, value) }}
      role="slider"
      // The lane is the one stop for Tab; the arrow keys go on from there.
      tabIndex={-1}
      aria-orientation="vertical"
      aria-label={name}
      aria-valuemin={param === 'pan' ? -100 : 0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={`${spokenPlace(beat)}, ${spokenValue(param, value)}`}
      aria-disabled={still}
    >
      {chosen && <span className={styles.tag}>{describeValue(param, value)}</span>}
    </span>
  );
});
