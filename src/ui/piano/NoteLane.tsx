import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { layoutKeys, type KeyRange } from '@/piano/layout';
import { pitchClass } from '@/piano/notes';
import { stepBeats } from '@/piano/timeline';
import type { Lesson } from '@/piano/types';
import { beatsInView, glideTowards, rollBlocks } from './roll';
import styles from './NoteLane.module.css';

interface NoteLaneProps {
  /** The stretch of piano below the lane: blocks fall onto its keys. */
  range: KeyRange;
  lesson: Lesson;
  /** The beat that is at the keys while a lesson waits for the player. The lane glides to it. */
  target: number;
  /**
   * While the app plays the tune: the beat at the keys right now, read every
   * frame. null when the lesson is waiting for the player instead.
   */
  readLive: (() => number) | null;
}

/** A long gap between frames (a hidden tab) is treated as this much time, so the glide does not jump. */
const MAX_STEP_SEC = 0.1;

/**
 * The tune as blocks falling towards the keys: each sits above the key it is
 * for, in the colour of the hand that plays it, and reaches the keys when it is
 * due. Drawn on a canvas outside React, and only while something is moving.
 */
export function NoteLane({ range, lesson, target, readLive }: NoteLaneProps) {
  const wellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const places = useMemo(() => layoutKeys(range), [range]);
  const starts = useMemo(() => stepBeats(lesson), [lesson]);

  const targetRef = useRef(target);
  const readLiveRef = useRef(readLive);
  /** Wakes the drawing loop; set by the effect that owns it. */
  const wake = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    targetRef.current = target;
    readLiveRef.current = readLive;
    wake.current();
  }, [target, readLive]);

  useEffect(() => {
    const well = wellRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!well || !canvas || !context) return;

    let width = 0;
    let height = 0;
    let ratio = 1;
    let colourRight = '';
    let colourLeft = '';
    let colourLine = '';
    let radius = 0;
    let inset = 0;
    /** The beat drawn at the keys. Starts where it should be: a new tune does not glide in. */
    let shown = readLiveRef.current ? readLiveRef.current() : targetRef.current;
    let last = performance.now();
    let frame = 0;

    const measure = () => {
      ratio = window.devicePixelRatio || 1;
      width = Math.max(1, Math.round(well.clientWidth * ratio));
      height = Math.max(1, Math.round(well.clientHeight * ratio));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const style = getComputedStyle(well);
      colourRight = style.getPropertyValue('--roll-right').trim();
      colourLeft = style.getPropertyValue('--roll-left').trim();
      colourLine = style.getPropertyValue('--roll-line').trim();
      radius = (Number.parseFloat(style.getPropertyValue('--roll-radius')) || 0) * ratio;
      inset = (Number.parseFloat(style.getPropertyValue('--roll-inset')) || 0) * ratio;
    };

    const draw = () => {
      context.clearRect(0, 0, width, height);

      // A faint line up from the left edge of every C, to carry the eye from block to key.
      context.fillStyle = colourLine;
      for (const place of places) {
        if (place.black || pitchClass(place.midi) !== 0 || place.left <= 0) continue;
        context.fillRect(Math.round(place.left * width), 0, Math.max(1, Math.round(ratio)), height);
      }

      const blocks = rollBlocks(lesson.steps, starts, places, shown, beatsInView(height / ratio));
      for (const block of blocks) {
        const x = block.left * width + inset;
        const w = Math.max(1, block.width * width - 2 * inset);
        const y = height - block.head * height;
        const h = Math.max(1, (block.head - block.foot) * height);
        context.fillStyle = block.hand === 'left' ? colourLeft : colourRight;
        context.beginPath();
        // Older browsers have no rounded rectangles on a canvas: square corners there.
        if (typeof context.roundRect === 'function') {
          context.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
        } else {
          context.rect(x, y, w, h);
        }
        context.fill();
      }
    };

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, MAX_STEP_SEC);
      last = now;
      if (window.devicePixelRatio !== ratio) measure();

      const live = readLiveRef.current;
      const before = shown;
      shown = live ? live() : glideTowards(shown, targetRef.current, dt);
      draw();
      // Asleep once the lane has arrived, unless the app is playing the tune.
      frame =
        live || shown !== before || shown !== targetRef.current ? requestAnimationFrame(tick) : 0;
    };

    wake.current = () => {
      if (frame !== 0) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(() => {
      measure();
      draw();
    });
    observer.observe(well);
    measure();
    draw();
    wake.current();

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      wake.current = () => {};
    };
  }, [lesson, places, starts]);

  return (
    <div ref={wellRef} className={styles.well} aria-hidden="true">
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}
