import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { BeatRange, TakePart } from '@/state/takes';
import { useTracks } from '@/state/tracks';
import { snapBeats } from '../geometry';
import { rangeBetween } from './lane-geometry';

/** A press becomes a drag once it has moved this far; less is a tap with an unsteady hand. */
const SLOP_PX = 4;
/** Holding this close to a side scrolls along, faster the further out. */
const EDGE_PX = 24;
const EDGE_SPEED = 0.35;
const EDGE_MAX_PX = 14;

interface Gesture {
  readonly pointerId: number;
  readonly lane: number;
  readonly startX: number;
  readonly startY: number;
  /** The beat the pointer came down on. */
  readonly startBeat: number;
  readonly touch: boolean;
  x: number;
  free: boolean;
  dragging: boolean;
  range: BeatRange | null;
  frame: number;
}

interface LaneDragOptions {
  /** The panel that scrolls. */
  scroller: RefObject<HTMLDivElement | null>;
  /** What the lanes lie in; its left edge is the start of the part. */
  sheet: RefObject<HTMLDivElement | null>;
  namesWidth: number;
  pxPerBeat: number;
  part: TakePart;
  onChoose: (lane: number, range: BeatRange) => void;
}

/**
 * Drawing a stretch along a take. While the pointer is down it is only marked;
 * letting go chooses it, Escape or the browser taking the pointer away forgets
 * it. A finger that goes up or down is scrolling, and the browser takes it.
 */
export function useLaneDrag(options: LaneDragOptions) {
  const [marked, setMarked] = useState<{ lane: number; range: BeatRange } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** The last press turned into a drag, so the click that ends it is not a tap. */
  const dragged = useRef(false);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  const beatAt = useCallback((clientX: number): number => {
    const { sheet, pxPerBeat, part } = latest.current;
    const left = sheet.current?.getBoundingClientRect().left ?? 0;
    return part.from + (clientX - left) / pxPerBeat;
  }, []);

  const finish = useCallback((keep: boolean) => {
    const now = gesture.current;
    if (!now) return;
    gesture.current = null;
    cancelAnimationFrame(now.frame);
    if (!now.dragging) return;
    setMarked(null);
    if (keep && now.range) latest.current.onChoose(now.lane, now.range);
  }, []);
  const cancel = useCallback(() => finish(false), [finish]);

  useEffect(() => {
    const update = (now: Gesture) => {
      const grid = snapBeats(useTracks.getState().snap, false, now.free);
      const range = rangeBetween(now.startBeat, beatAt(now.x), grid, latest.current.part);
      if (range?.from === now.range?.from && range?.to === now.range?.to) return;
      now.range = range;
      setMarked(range && { lane: now.lane, range });
    };
    /** While it is held: follow the pointer once a frame, and scroll when it is at a side. */
    const tick = () => {
      const now = gesture.current;
      const panel = latest.current.scroller.current;
      if (!now || !panel) return;
      const box = panel.getBoundingClientRect();
      const speed = (past: number) =>
        past > 0 ? Math.min(EDGE_MAX_PX, Math.ceil(past * EDGE_SPEED)) : 0;
      if (now.x > now.startX) panel.scrollLeft += speed(now.x - (box.right - EDGE_PX));
      else panel.scrollLeft -= speed(box.left + latest.current.namesWidth + EDGE_PX - now.x);
      update(now);
      now.frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.x = event.clientX;
      now.free = event.altKey;
      if (now.dragging) return;
      const [across, down] = [now.x - now.startX, event.clientY - now.startY];
      if (Math.hypot(across, down) < SLOP_PX) return;
      dragged.current = true;
      if (now.touch && Math.abs(down) > Math.abs(across)) {
        finish(false);
        return;
      }
      now.dragging = true;
      now.frame = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.x = event.clientX;
      if (now.dragging) update(now);
      finish(true);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === gesture.current?.pointerId) finish(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const now = gesture.current;
      if (!now) return;
      now.free = event.altKey;
      if (event.type !== 'keydown' || !now.dragging) return;
      // Nothing else may change the song while a stretch of it is being drawn.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') finish(false);
    };
    const onBlur = () => finish(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
      finish(false);
    };
  }, [beatAt, finish]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent, lane: number) => {
      dragged.current = false;
      if (gesture.current || !event.isPrimary || event.button !== 0) return;
      if (useTracks.getState().recording !== 'off') return;
      gesture.current = {
        pointerId: event.pointerId,
        lane,
        startX: event.clientX,
        startY: event.clientY,
        startBeat: beatAt(event.clientX),
        touch: event.pointerType === 'touch',
        x: event.clientX,
        free: event.altKey,
        dragging: false,
        range: null,
        frame: 0,
      };
    },
    [beatAt],
  );

  /** Whether the press that has just ended was a drag. */
  const wasDrag = useCallback(() => dragged.current, []);

  return { marked, onPointerDown, cancel, wasDrag, beatAt };
}
