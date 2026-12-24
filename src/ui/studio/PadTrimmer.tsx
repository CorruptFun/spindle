import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { DetailPeaks } from '@/analysis/peaks';
import type { OwnPad } from '@/studio/types';
import { fitView, moveGrip, showStretch, sizeOf, zoomView } from './pad-trim';
import type { Grip, Stretch } from './pad-trim';
import styles from './PadTrimmer.module.css';
import { drawWave } from './tracks/clip-draw';
import { Cap } from './tracks/controls';
import { ZoomCaps } from './tracks/ToolRow';

interface PadTrimmerProps {
  own: OwnPad;
  /** The recording it is cut from. */
  peaks: DetailPeaks;
  onChange: (stretch: Stretch) => void;
  onHear: () => void;
}

interface Drag {
  readonly grip: Grip;
  readonly pointerId: number;
  readonly startX: number;
  readonly from: Stretch;
  readonly secPerPx: number;
}

const STEP_SEC = 0.01;
const BIG_STEP_SEC = 0.1;
const KEYS: Readonly<Record<string, number>> = {
  ArrowLeft: -STEP_SEC,
  ArrowDown: -STEP_SEC,
  ArrowRight: STEP_SEC,
  ArrowUp: STEP_SEC,
  PageDown: -BIG_STEP_SEC,
  PageUp: BIG_STEP_SEC,
  Home: -Infinity,
  End: Infinity,
};

const seconds = (value: number): string => `${value.toFixed(2)} s`;

/**
 * The recording a pad's sound is cut from, with a handle at each end of what is
 * played. Between them the whole stretch can be pushed along. While a finger is
 * down it is only drawn; letting go cuts the sound anew.
 */
export function PadTrimmer({ own, peaks, onChange, onHear }: PadTrimmerProps) {
  const total = peaks.durationSec;
  const [view, setView] = useState(() => fitView(own, total));
  /** The stretch as it would be if the handle were let go now. */
  const [dragged, setDragged] = useState<{ grip: Grip; to: Stretch } | null>(null);
  const drag = useRef<Drag | null>(null);
  const wave = useRef<HTMLDivElement>(null);
  const stretch: Stretch = dragged?.to ?? own;
  const end = stretch.startSec + stretch.lengthSec;

  const place = (at: number): string => `${((at - view.fromSec) / sizeOf(view)) * 100}%`;

  const settle = (next: Stretch): void => {
    onChange(next);
    setView((now) => showStretch(now, next, total));
  };

  const letGo = (keep: boolean): void => {
    if (!drag.current) return;
    drag.current = null;
    if (keep && dragged) settle(dragged.to);
    setDragged(null);
  };

  const onPointerDown = (grip: Grip, event: PointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || drag.current || !wave.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      grip,
      pointerId: event.pointerId,
      startX: event.clientX,
      from: { startSec: own.startSec, lengthSec: own.lengthSec },
      secPerPx: sizeOf(view) / wave.current.clientWidth,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>): void => {
    const held = drag.current;
    if (held?.pointerId !== event.pointerId) return;
    const by = (event.clientX - held.startX) * held.secPerPx;
    if (by !== 0 || dragged) {
      setDragged({ grip: held.grip, to: moveGrip(held.from, held.grip, by, total) });
    }
  };

  const onKeyDown = (grip: Grip, event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && drag.current) {
      // The sheet stays: Escape is for what the finger was doing.
      event.preventDefault();
      event.stopPropagation();
      letGo(false);
      return;
    }
    const by = KEYS[event.key];
    if (by === undefined || drag.current) return;
    event.preventDefault();
    const far = Number.isFinite(by) ? by * (event.shiftKey ? BIG_STEP_SEC / STEP_SEC : 1) : by;
    settle(moveGrip(own, grip, clampFar(far, total), total));
  };

  const grip = (which: Grip, label: string, value: number, text: string) => ({
    role: 'slider',
    tabIndex: 0,
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': Number(total.toFixed(2)),
    'aria-valuenow': Number(value.toFixed(2)),
    'aria-valuetext': text,
    'data-held': dragged?.grip === which,
    onPointerDown: (event: PointerEvent<HTMLElement>) => onPointerDown(which, event),
    onPointerMove,
    onPointerUp: () => letGo(true),
    onPointerCancel: () => letGo(false),
    onLostPointerCapture: () => letGo(false),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => onKeyDown(which, event),
  });

  return (
    <div>
      <div className={styles.frame}>
        <div ref={wave} className={styles.wave}>
          <Wave peaks={peaks} fromSec={view.fromSec} toSec={view.toSec} />
          <span className={styles.shade} style={{ left: 0, width: place(stretch.startSec) }} />
          <span className={styles.shade} style={{ left: place(end), right: 0 }} />
          <div
            className={styles.whole}
            style={{ left: place(stretch.startSec), right: `calc(100% - ${place(end)})` }}
            {...grip(
              'whole',
              'Place in the recording',
              stretch.startSec,
              `From ${seconds(stretch.startSec)} to ${seconds(end)}`,
            )}
          />
          <div
            className={styles.handle}
            data-end="start"
            style={{ left: place(stretch.startSec) }}
            {...grip('start', 'Start', stretch.startSec, seconds(stretch.startSec))}
          />
          <div
            className={styles.handle}
            data-end="end"
            style={{ left: place(end) }}
            {...grip('end', 'End', end, seconds(end))}
          />
        </div>
      </div>
      <div className={styles.line}>
        <Cap icon="play" label="Hear it" onPress={onHear} />
        <span className={styles.length}>{seconds(stretch.lengthSec)}</span>
        <ZoomCaps onZoom={(closer) => setView(zoomView(view, own, total, closer))} />
      </div>
    </div>
  );
}

/** Home and End go all the way, which is no further than the recording is long. */
function clampFar(by: number, total: number): number {
  return Math.max(-total, Math.min(total, by));
}

/** The picture is filled by the loudest moment: the pad plays a quiet recording as loud as any other. */
function Wave({ peaks, fromSec, toSec }: { peaks: DetailPeaks; fromSec: number; toSec: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const shown = useMemo(() => {
    const loudest = peaks.peaks.reduce((max, level) => Math.max(max, level), 0);
    return loudest > 0 ? { ...peaks, peaks: peaks.peaks.map((level) => level / loudest) } : peaks;
  }, [peaks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const { width, height } = size;
    if (!canvas || !ctx || width === 0) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const color = getComputedStyle(canvas).color;
    const lengthSec = toSec - fromSec;
    drawWave(
      ctx,
      { from: 0, width, height, ratio, color },
      shown,
      { offsetSec: fromSec, lengthSec, fadeInSec: 0, fadeOutSec: 0 },
      width / lengthSec,
    );
  }, [size, shown, fromSec, toSec]);

  return <canvas ref={canvasRef} className={styles.picture} aria-hidden="true" />;
}
