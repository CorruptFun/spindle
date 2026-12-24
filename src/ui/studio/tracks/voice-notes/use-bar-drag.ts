import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useTracks } from '@/state/tracks';
import { PITCH_HEIGHT } from '../roll/roll-geometry';
import { snapPitch, type Allowed, type VoiceBar } from './voice-geometry';

const SLOP_PX = 4;
const EDGE_PX = 24;
/** Slow enough to stop on the note that is meant: about ten rows a second at most. */
const EDGE_SPEED = 0.1;
const EDGE_MAX_PX = 4;

interface Gesture {
  readonly pointerId: number;
  readonly bar: VoiceBar;
  /** The pointer's height in the sheet when it took hold, in px. */
  readonly grabbedY: number;
  readonly startY: number;
  y: number;
  free: boolean;
  dragging: boolean;
  to: number;
  frame: number;
}

interface BarDragOptions {
  scroller: RefObject<HTMLDivElement | null>;
  sheet: RefObject<HTMLDivElement | null>;
  bars: readonly VoiceBar[];
  chosen: string | null;
  allowed: Allowed;
  choose: (bar: VoiceBar) => void;
  /** The bar has been let go on another pitch. */
  put: (bar: VoiceBar, midi: number) => void;
}

/** Between which heights on the screen the middle of a row can be seen. The ruler stands over the top of the sheet. */
function rowsInSight(panel: HTMLElement): { top: number; bottom: number } {
  const box = panel.getBoundingClientRect();
  const ruler = panel.querySelector('[data-ruler]')?.getBoundingClientRect().height ?? 0;
  return { top: box.top + ruler + PITCH_HEIGHT / 2, bottom: box.bottom - PITCH_HEIGHT / 2 };
}

/**
 * Dragging a sung note up and down, in the manner of `use-note-drag`: only drawn
 * until it is let go, forgotten on Escape, and with a finger only for the bar
 * that is chosen, so that a finger anywhere else scrolls.
 */
export function useBarDrag(options: BarDragOptions) {
  const { scroller, sheet } = options;
  /** Where the bar in hand would go if it were let go now. */
  const [held, setHeld] = useState<{ key: string; midi: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const dragged = useRef(false);
  const latest = useRef(options);

  useLayoutEffect(() => {
    latest.current = options;
  });

  const update = useCallback(() => {
    const now = gesture.current;
    const box = sheet.current?.getBoundingClientRect();
    const rows = scroller.current && rowsInSight(scroller.current);
    if (!now?.dragging || !box || !rows) return;
    // A pointer that has gone on past the edge leaves the note there, in sight.
    const y = Math.min(rows.bottom, Math.max(rows.top, now.y));
    const moved = (now.grabbedY - (y - box.top)) / PITCH_HEIGHT;
    // Off the scale with Alt held, but always on a note.
    const to = snapPitch(now.bar.goes + moved, now.free ? null : latest.current.allowed);
    if (to === now.to) return;
    now.to = to;
    useTracks.getState().hearPitch(to);
    setHeld({ key: now.bar.key, midi: to });
  }, [scroller, sheet]);

  const finish = useCallback((keep: boolean) => {
    const now = gesture.current;
    if (!now) return;
    gesture.current = null;
    cancelAnimationFrame(now.frame);
    if (!now.dragging) return;
    // In the same breath, so that it is not seen going back in between.
    if (keep && !Number.isNaN(now.to) && now.to !== now.bar.goes)
      latest.current.put(now.bar, now.to);
    setHeld(null);
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = gesture.current;
      const panel = scroller.current;
      if (!now || !panel) return;
      const rows = rowsInSight(panel);
      const speed = (past: number) =>
        past > 0 ? Math.min(EDGE_MAX_PX, Math.ceil(past * EDGE_SPEED)) : 0;
      if (now.y > now.startY) panel.scrollTop += speed(now.y - (rows.bottom - EDGE_PX));
      else panel.scrollTop -= speed(rows.top + EDGE_PX - now.y);
      update();
      now.frame = requestAnimationFrame(tick);
    };
    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.y = event.clientY;
      now.free = event.altKey;
      if (now.dragging || Math.abs(now.y - now.startY) < SLOP_PX) return;
      now.dragging = true;
      dragged.current = true;
      now.frame = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.y = event.clientY;
      now.free = event.altKey;
      update();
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
      // Nothing else may change the song under a note that is being held.
      event.preventDefault();
      event.stopImmediatePropagation();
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
  }, [finish, scroller, update]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      dragged.current = false;
      if (gesture.current || !event.isPrimary || event.button !== 0) return;
      if (!(event.target instanceof Element) || !sheet.current) return;
      const key = event.target.closest<HTMLElement>('[data-bar]')?.dataset.bar;
      const { bars, chosen, choose } = latest.current;
      const bar = bars.find((each) => each.key === key);
      if (!bar) return;
      if (chosen !== bar.key) {
        // A finger may be about to scroll: only its tap chooses the note.
        if (event.pointerType === 'touch') return;
        choose(bar);
      }
      if (useTracks.getState().recording !== 'off') return;
      gesture.current = {
        pointerId: event.pointerId,
        bar,
        grabbedY: event.clientY - sheet.current.getBoundingClientRect().top,
        startY: event.clientY,
        y: event.clientY,
        free: event.altKey,
        dragging: false,
        to: NaN,
        frame: 0,
      };
    },
    [sheet],
  );

  const cancel = useCallback(() => finish(false), [finish]);
  const wasDrag = useCallback(() => dragged.current, []);
  return { held, onPointerDown, cancel, wasDrag };
}
