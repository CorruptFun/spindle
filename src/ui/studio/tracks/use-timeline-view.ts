import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { clampZoom, scrollForZoom, windowFor, type PxWindow } from './geometry';

/** How the timeline first looks: about four bars on a phone, twelve on a laptop. */
const START_ZOOM = 24;
/** How much one notch of ctrl or cmd and the wheel zooms. */
const WHEEL_ZOOM = 0.0025;
const LINE_PX = 16;
/** Safari on a Mac tells of a trackpad pinch with events of its own. */
interface SafariGestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
}

interface Look {
  readonly pxPerBeat: number;
  /** The stretch of the lanes worth drawing. */
  readonly window: PxWindow;
  /** Where to scroll once this zoom is on the page. Null for a change that came from scrolling. */
  readonly scrollTo: number | null;
}

/**
 * How the timeline is looked at: how close, and which part. Zooming keeps the
 * beat under the pointer, the fingers or the given point where it is. React
 * only hears about scrolling when there is something new to draw.
 */
export function useTimelineView(
  scroller: RefObject<HTMLDivElement | null>,
  headWidth: number,
  /** Two fingers are down, or have just moved: whatever one finger was doing is off. */
  onPinch: () => void,
  startZoom = START_ZOOM,
) {
  const [look, setLook] = useState<Look>(() => ({
    pxPerBeat: startZoom,
    window: windowFor(0, window.innerWidth),
    scrollTo: null,
  }));
  const [laneWidth, setLaneWidth] = useState(0);
  /** The latest zoom asked for, which may not be on the page yet when the next one comes. */
  const latest = useRef(look);
  const head = useRef(headWidth);
  const pinched = useRef(onPinch);

  useLayoutEffect(() => {
    head.current = headWidth;
    pinched.current = onPinch;
  });

  const widthNow = useCallback(
    () => Math.max(1, (scroller.current?.clientWidth ?? 1) - head.current),
    [scroller],
  );

  useLayoutEffect(() => {
    if (look.scrollTo === null || !scroller.current) return;
    scroller.current.scrollLeft = look.scrollTo;
    if (latest.current === look) latest.current = { ...look, scrollTo: null };
  }, [look, scroller]);

  const show = useCallback((next: Look) => {
    latest.current = next;
    setLook(next);
  }, []);

  /** Zoom by a factor, holding still what is `at` pixels from the left edge of the lanes. */
  const zoomBy = useCallback(
    (factor: number, at?: number) => {
      const panel = scroller.current;
      if (!panel) return;
      const { pxPerBeat, scrollTo } = latest.current;
      const next = clampZoom(pxPerBeat * factor);
      if (next === pxPerBeat) return;
      const width = widthNow();
      const left = scrollForZoom(scrollTo ?? panel.scrollLeft, at ?? width / 2, pxPerBeat, next);
      show({ pxPerBeat: next, window: windowFor(left, width), scrollTo: left });
    },
    [scroller, show, widthNow],
  );

  /** The panel has been scrolled or resized: draw what has come into view. */
  const redraw = useCallback(() => {
    const panel = scroller.current;
    if (!panel || latest.current.scrollTo !== null) return;
    const next = windowFor(panel.scrollLeft, widthNow());
    const { window: shown } = latest.current;
    if (next.from === shown.from && next.to === shown.to) return;
    show({ ...latest.current, window: next });
  }, [scroller, show, widthNow]);

  useEffect(() => {
    const panel = scroller.current;
    if (!panel) return;
    const measure = new ResizeObserver(() => {
      setLaneWidth(widthNow());
      redraw();
    });
    measure.observe(panel);

    const laneX = (clientX: number) =>
      Math.max(0, clientX - panel.getBoundingClientRect().left - head.current);

    // Not React handlers: the browser must be told not to zoom the page, which it only
    // listens to from a listener that says so.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const px =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * LINE_PX : event.deltaY;
      // A trackpad pinch arrives as ctrl and a wheel that turns only a little.
      const strength = Math.abs(px) < LINE_PX ? 4 : 1;
      zoomBy(Math.exp(-px * WHEEL_ZOOM * strength), laneX(event.clientX));
    };

    let pinch: { apart: number; middle: number } | null = null;
    const measurePinch = (event: TouchEvent) => {
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      return {
        apart: Math.max(1, Math.abs(a.clientX - b.clientX) + Math.abs(a.clientY - b.clientY)),
        middle: (a.clientX + b.clientX) / 2,
      };
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      pinched.current();
      pinch = measurePinch(event);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const next = measurePinch(event);
      zoomBy(next.apart / pinch.apart, laneX(next.middle));
      // Two fingers also carry the timeline along with them.
      const carried = pinch.middle - next.middle;
      const { scrollTo, pxPerBeat } = latest.current;
      const left = Math.max(0, (scrollTo ?? panel.scrollLeft) + carried);
      show({ pxPerBeat, window: windowFor(left, widthNow()), scrollTo: left });
      pinch = next;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };

    let gestureScale = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureScale = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      // On a touch screen the same pinch is already being followed finger by finger.
      if (pinch) return;
      const { scale, clientX } = event as SafariGestureEvent;
      zoomBy(scale / gestureScale, laneX(clientX));
      gestureScale = scale;
    };

    const active = { passive: false };
    panel.addEventListener('scroll', redraw, { passive: true });
    panel.addEventListener('wheel', onWheel, active);
    panel.addEventListener('touchstart', onTouchStart, active);
    panel.addEventListener('touchmove', onTouchMove, active);
    panel.addEventListener('touchend', onTouchEnd);
    panel.addEventListener('touchcancel', onTouchEnd);
    panel.addEventListener('gesturestart', onGestureStart);
    panel.addEventListener('gesturechange', onGestureChange);
    return () => {
      measure.disconnect();
      panel.removeEventListener('scroll', redraw);
      panel.removeEventListener('wheel', onWheel);
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
      panel.removeEventListener('gesturestart', onGestureStart);
      panel.removeEventListener('gesturechange', onGestureChange);
    };
  }, [redraw, scroller, show, widthNow, zoomBy]);

  return { pxPerBeat: look.pxPerBeat, window: look.window, laneWidth, zoomBy };
}
