import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { RideParam } from '@/engine/fx/types';
import { useBooth } from '@/state/booth';
import { useTracks } from '@/state/tracks';
import type { PointPlace } from '@/state/tracks-types';
import { addPoint, restValue } from '@/studio/tracks/automation';
import { MAX_LINE_POINTS, type AutomationPoint, type Track } from '@/studio/tracks/types';
import { ROW_HEIGHT, snapBeats } from './geometry';
import { nearestPoint, placeFor, yOf } from './line-geometry';

/** A press becomes a drag once it has moved this far. */
const SLOP_PX = 4;
/** A finger that moves further than this before it has rested is scrolling. */
const SCROLL_PX = 8;
/** A finger that rests this long has taken hold: of the point under it, or of a new one. */
const HOLD_MS = 250;
/** Two taps closer together than this are one double tap. */
const DOUBLE_MS = 400;
/** How near a point a press has to be to mean it. */
const FINGER_PX = 24;
const MOUSE_PX = 10;
/** Holding a point this close to the side of the timeline scrolls it, faster the further out. */
const EDGE_PX = 28;
const EDGE_SPEED = 0.35;
const EDGE_MAX_PX = 18;
/** What a point is called until it has been let go. */
const NEW_POINT = 'new';

const NO_POINTS: readonly AutomationPoint[] = [];

export function pointsOf(track: Track | undefined, param: RideParam): readonly AutomationPoint[] {
  return track?.automation[param] ?? NO_POINTS;
}

/** Give a point the keyboard, once it is on the page. */
export function focusPoint(pointId: string, scroll = false): void {
  requestAnimationFrame(() => {
    const point = document.querySelector<HTMLElement>(`[data-point-id="${CSS.escape(pointId)}"]`);
    point?.focus({ preventScroll: true });
    if (scroll) point?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

export interface LineDrag {
  readonly trackId: string;
  readonly pointId: string;
  /** The line as it would be if the point were let go now. */
  readonly points: readonly AutomationPoint[];
  readonly value: number;
  /** Where the point is in the window. */
  readonly left: number;
  readonly top: number;
  /** Held by a finger, which hides what is under it. */
  readonly finger: boolean;
}

interface Gesture {
  readonly pointerId: number;
  readonly finger: boolean;
  readonly trackId: string;
  /** What moves with the pointer. Null: a point that is not there yet. */
  readonly point: AutomationPoint | null;
  /** What a tap means, which may be a neighbour of the point in hand. */
  readonly tapped: AutomationPoint | null;
  /** From the pointer to the point, so that it does not jump under it. */
  readonly beatsOff: number;
  readonly pxOff: number;
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  free: boolean;
  /** False for a finger that may still be about to scroll. */
  held: boolean;
  /** It was taken hold of by resting on it, so letting go is not a tap. */
  rested: boolean;
  /** Which ways it has moved: a point taken sideways keeps its height until it is meant to change. */
  along: boolean;
  upDown: boolean;
  /** Where it was last drawn, which is where it goes on release. */
  place: PointPlace | null;
  frame: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** The last tap, to tell the second of two from a new one. */
interface Tap {
  /** Null once the second has taken the point away. */
  readonly pointId: string | null;
  /** The tap made the point, so another right after it does not take it away again. */
  readonly made: boolean;
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

interface LineDragOptions {
  /** The panel that scrolls. */
  scroller: RefObject<HTMLDivElement | null>;
  /** The layer the lanes lie in; its left edge is bar 1. */
  lanes: RefObject<HTMLDivElement | null>;
  headWidth: number;
  pxPerBeat: number;
  /** Where the timeline ends. */
  beats: number;
  param: RideParam;
}

/**
 * Drawing a line with a mouse or a finger. A press on a point takes hold of it,
 * anywhere else it makes one. While it is held the result is only drawn
 * (`drag`); letting go makes it so, Escape or the browser taking the pointer
 * away forgets it. A finger that moves at once scrolls: it takes hold by
 * resting for a moment, or at once on the chosen point.
 */
export function useLineDrag(options: LineDragOptions) {
  const { scroller, lanes } = options;
  const [drag, setDrag] = useState<LineDrag | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<Tap | null>(null);
  /** When a pointer was last heard of, to tell a click it made from one made by a key or a screen reader. */
  const lastPointer = useRef(-Infinity);
  const latest = useRef(options);

  useLayoutEffect(() => {
    latest.current = options;
  });

  /** Work out where the point is now, and draw it there. */
  const update = useCallback(() => {
    const now = gesture.current;
    const box = lanes.current?.getBoundingClientRect();
    if (!now?.held || !box) return;
    const { song, snap, previewPoint } = useTracks.getState();
    const { param, pxPerBeat, beats } = latest.current;
    const row = song.tracks.findIndex((track) => track.id === now.trackId);
    const track = song.tracks[row];
    if (!track) return;

    const top = box.top + row * ROW_HEIGHT;
    const rest = restValue(track, param);
    let { beat, value } = placeFor(
      param,
      { beat: (now.x - box.left) / pxPerBeat + now.beatsOff, y: now.y - top + now.pxOff },
      {
        grid: snapBeats(snap, false, now.free),
        rests: param === 'pan' ? [rest, 0] : [rest],
        free: now.free,
        last: beats,
      },
    );
    if (now.point && !now.along) beat = now.point.beat;
    if (now.point && !now.upDown) value = now.point.value;
    now.place = { beat, value };

    const pointId = now.point?.id ?? NEW_POINT;
    const tracks = now.point
      ? previewPoint(track.id, pointId, now.place)
      : addPoint(song.tracks, track.id, param, now.place, NEW_POINT);
    const points = pointsOf(tracks[row], param);
    // Not always where it was asked to be: a point stops at its neighbours.
    const point = points.find((each) => each.id === pointId);
    if (!point) return;
    const next: LineDrag = {
      trackId: track.id,
      pointId,
      points,
      value: point.value,
      left: box.left + point.beat * pxPerBeat,
      top: top + yOf(param, point.value),
      finger: now.finger,
    };
    setDrag((was) =>
      was?.pointId === pointId &&
      was.value === next.value &&
      was.left === next.left &&
      was.top === next.top
        ? was
        : next,
    );
  }, [lanes]);

  const finish = useCallback(
    (keep: boolean, at = 0) => {
      const now = gesture.current;
      if (!now) return;
      if (keep && !now.held && !now.tapped) {
        // A finger that came and went on an empty place.
        now.held = true;
        update();
      }
      gesture.current = null;
      clearTimeout(now.timer);
      cancelAnimationFrame(now.frame);
      setDrag(null);
      if (!keep) return;

      const { trackId, point, place } = now;
      const state = useTracks.getState();
      const spot = { x: now.startX, y: now.startY, at };
      if (now.held && point === null) {
        if (!place || !state.addPoint(trackId, place.beat, place.value)) return;
        state.selectTrack(trackId);
        const pointId = useTracks.getState().selectedPoint?.pointId;
        if (!pointId) return;
        lastTap.current = { pointId, made: true, ...spot };
        focusPoint(pointId);
        return;
      }
      if (point && place && (now.along || now.upDown)) {
        state.movePoint(trackId, point.id, place);
        focusPoint(point.id);
        return;
      }
      const tapped = now.tapped ?? point;
      if (!tapped) return;
      state.selectTrack(trackId);
      state.selectPoint({ trackId, pointId: tapped.id });
      const last = lastTap.current;
      if (!now.rested && last?.pointId === tapped.id && !last.made && at - last.at < DOUBLE_MS) {
        state.removePoint();
        lastTap.current = { pointId: null, made: false, ...spot };
        return;
      }
      if (!now.rested) lastTap.current = { pointId: tapped.id, made: false, ...spot };
      focusPoint(tapped.id);
    },
    [update],
  );

  const cancel = useCallback(() => finish(false), [finish]);

  useEffect(() => {
    /** While a point is held: follow the pointer once a frame, and scroll when it is held at a side. */
    const tick = () => {
      const now = gesture.current;
      const panel = scroller.current;
      if (!now || !panel) return;
      const box = panel.getBoundingClientRect();
      const speed = (past: number) =>
        past > 0 ? Math.min(EDGE_MAX_PX, Math.ceil(past * EDGE_SPEED)) : 0;
      // Only on the side it is being taken to: a point can be picked up right beside the edge.
      if (now.along && now.x > now.startX) {
        panel.scrollLeft += speed(now.x - (box.right - EDGE_PX));
      } else if (now.along) {
        panel.scrollLeft -= speed(box.left + latest.current.headWidth + EDGE_PX - now.x);
      }
      update();
      now.frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      lastPointer.current = event.timeStamp;
      now.x = event.clientX;
      now.y = event.clientY;
      now.free = event.altKey;
      const across = Math.abs(now.x - now.startX);
      const upDown = Math.abs(now.y - now.startY);
      if (!now.held) {
        if (Math.hypot(across, upDown) > SCROLL_PX) finish(false);
        return;
      }
      const moving = now.along || now.upDown;
      if (across >= SLOP_PX) now.along = true;
      if (upDown >= SLOP_PX) now.upDown = true;
      if (!moving && (now.along || now.upDown)) now.frame = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      lastPointer.current = event.timeStamp;
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      if (now.along || now.upDown) {
        now.x = event.clientX;
        now.y = event.clientY;
        update();
      }
      finish(true, event.timeStamp);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === gesture.current?.pointerId) finish(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const now = gesture.current;
      if (!now?.held) return;
      now.free = event.altKey;
      if (event.type !== 'keydown') return;
      // Nothing else may change the song under a point that is being held.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') finish(false);
    };
    const onBlur = () => finish(false);
    // The finger has taken hold, so it does not scroll any more.
    const onTouchMove = (event: TouchEvent) => {
      if (gesture.current?.held && event.cancelable) event.preventDefault();
    };
    // A finger that rests is what some browsers open a menu for.
    const onMenu = (event: Event) => {
      if (gesture.current?.finger) event.preventDefault();
    };

    const layer = lanes.current;
    layer?.addEventListener('touchmove', onTouchMove, { passive: false });
    layer?.addEventListener('contextmenu', onMenu);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      layer?.removeEventListener('touchmove', onTouchMove);
      layer?.removeEventListener('contextmenu', onMenu);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
      finish(false);
    };
  }, [finish, lanes, scroller, update]);

  /** A press anywhere on the lines. */
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      lastPointer.current = event.timeStamp;
      if (gesture.current || !event.isPrimary || event.button !== 0 || event.ctrlKey) return;
      const box = lanes.current?.getBoundingClientRect();
      if (!box || !(event.target instanceof Element)) return;
      const { song, recording, selectTrack, selectPoint } = useTracks.getState();
      if (recording !== 'off') return;
      const { param, pxPerBeat } = latest.current;
      const finger = event.pointerType === 'touch';
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;

      // A point near the edge of its lane is also hit from the lane beside it.
      const under = event.target.closest<HTMLElement>('[data-point-id]');
      const itsTrack = under?.closest<HTMLElement>('[data-line-track]')?.dataset.lineTrack;
      const itsRow = song.tracks.findIndex((track) => track.id === itsTrack);
      const pointIn = (row: number) =>
        nearestPoint(
          pointsOf(song.tracks[row], param),
          param,
          { x, y: y - row * ROW_HEIGHT },
          pxPerBeat,
          finger ? FINGER_PX : MOUSE_PX,
        );
      let row = itsRow;
      let tapped = pointIn(itsRow);
      if (!tapped) {
        row = Math.floor(y / ROW_HEIGHT);
        tapped = pointIn(row);
      }

      const last = lastTap.current;
      if (
        last &&
        event.timeStamp - last.at < DOUBLE_MS &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) < FINGER_PX
      ) {
        // One tap too many, after the point has gone.
        if (last.pointId === null) return;
        // The first tap may have put the point on the grid, some way from the finger.
        tapped =
          pointsOf(song.tracks[row], param).find((point) => point.id === last.pointId) ?? tapped;
      }

      // On the chosen point the browser does not scroll (see the stylesheet), so it is taken at once.
      const chosen =
        finger && under?.dataset.chosen === 'true'
          ? pointsOf(song.tracks[itsRow], param).find((point) => point.id === under.dataset.pointId)
          : undefined;
      if (chosen) row = itsRow;
      const point = chosen ?? tapped;
      const track = song.tracks[row];
      if (!track) return;
      if (!point && pointsOf(track, param).length >= MAX_LINE_POINTS) {
        useBooth
          .getState()
          .notify('This line has as many points as it can hold. Take some away first.');
        return;
      }

      const now: Gesture = {
        pointerId: event.pointerId,
        finger,
        trackId: track.id,
        point,
        tapped,
        beatsOff: point ? point.beat - x / pxPerBeat : 0,
        pxOff: point ? yOf(param, point.value) - (y - row * ROW_HEIGHT) : 0,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        free: event.altKey,
        held: !finger || chosen !== undefined,
        rested: false,
        along: false,
        upDown: false,
        place: null,
        frame: 0,
        timer: undefined,
      };
      gesture.current = now;
      if (!now.held) {
        now.timer = setTimeout(() => {
          now.held = true;
          now.rested = true;
          selectTrack(track.id);
          if (point) selectPoint({ trackId: track.id, pointId: point.id });
          update();
        }, HOLD_MS);
      } else if (!finger) {
        selectTrack(track.id);
        if (point) selectPoint({ trackId: track.id, pointId: point.id });
        else update();
      }
    },
    [lanes, update],
  );

  /** Whether a click was made by a pointer, whose press has been dealt with. */
  const fromPointer = useCallback(
    (click: { readonly detail: number; readonly timeStamp: number }) =>
      click.detail !== 0 && click.timeStamp - lastPointer.current < DOUBLE_MS,
    [],
  );

  return { drag, onPointerDown, cancel, fromPointer };
}
