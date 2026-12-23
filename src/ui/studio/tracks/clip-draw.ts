/**
 * The pictures inside clips. A clip can be thousands of pixels long, so only
 * the stretch in view is drawn: `from` is where the canvas begins, in pixels
 * from the clip's left edge. Sizes are in CSS pixels; the caller scales the
 * canvas for the screen.
 */
import type { DetailPeaks } from '@/analysis/peaks';
import { STEPS_PER_BEAT, patternSteps, type DrumPattern } from '@/engine/sequencer/types';

export interface DrawArea {
  readonly from: number;
  readonly width: number;
  readonly height: number;
  /** Device pixels in a CSS pixel: a waveform has one line for each. */
  readonly ratio: number;
  readonly color: string;
}

export interface WaveShape {
  readonly offsetSec: number;
  readonly lengthSec: number;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
}

/** How loud a fade leaves the sound at a moment of the clip, 0..1. */
export function fadeGain(atSec: number, shape: WaveShape): number {
  let gain = 1;
  if (shape.fadeInSec > 0) gain = Math.min(gain, atSec / shape.fadeInSec);
  if (shape.fadeOutSec > 0) gain = Math.min(gain, (shape.lengthSec - atSec) / shape.fadeOutSec);
  return Math.max(0, gain);
}

/** The loudest sample between two moments of a take, 0..1. A stretch shorter than a slice shows the slice it is in. */
export function loudestBetween(peaks: DetailPeaks, fromSec: number, toSec: number): number {
  const first = Math.max(0, Math.floor(fromSec * peaks.perSecond));
  const last = Math.min(
    peaks.peaks.length,
    Math.max(first + 1, Math.ceil(toSec * peaks.perSecond)),
  );
  let loudest = 0;
  for (let i = first; i < last; i++) {
    const level = peaks.peaks[i]!;
    if (level > loudest) loudest = level;
  }
  return loudest;
}

export function drawWave(
  ctx: CanvasRenderingContext2D,
  area: DrawArea,
  peaks: DetailPeaks,
  shape: WaveShape,
  pxPerSec: number,
): void {
  const { from, width, height, ratio, color } = area;
  const line = 1 / ratio;
  const middle = height / 2;
  ctx.fillStyle = color;
  for (let x = 0; x < width; x += line) {
    const at = (from + x) / pxPerSec;
    const level =
      loudestBetween(peaks, shape.offsetSec + at, shape.offsetSec + at + line / pxPerSec) *
      fadeGain(at, shape);
    // Silence still shows the centre line: it is the zero line, not a level.
    const half = Math.max(line / 2, level * middle);
    ctx.fillRect(x, middle - half, line, half * 2);
  }
}

/** Below this a hit is drawn softer, as on the loops' own pictures. */
const SOFT_HIT = 0.6;
/** Hits stop getting wider here: past it they read as notes that last. */
const HIT_MAX_PX = 14;

/** A loop's hits, going round for as long as the clip lasts: the kick at the bottom, each pad above it. */
export function drawHits(
  ctx: CanvasRenderingContext2D,
  area: DrawArea,
  pattern: DrumPattern,
  offsetBeats: number,
  pxPerBeat: number,
): void {
  const { from, width, height, color } = area;
  const steps = patternSteps(pattern);
  const stepPx = pxPerBeat / STEPS_PER_BEAT;
  const rows = pattern.lanes.length;
  if (rows === 0 || steps === 0) return;
  const rowPx = height / rows;
  const hitHeight = Math.max(1, rowPx - 2);
  const hitWidth = Math.min(HIT_MAX_PX, Math.max(1, stepPx - Math.min(2, stepPx * 0.3)));
  const offset = Math.round(offsetBeats * STEPS_PER_BEAT);
  const first = Math.max(0, Math.floor(from / stepPx) - 1);
  const last = Math.ceil((from + width) / stepPx);

  ctx.fillStyle = color;
  for (let step = first; step <= last; step++) {
    const x = step * stepPx - from;
    const inLoop = (((offset + step) % steps) + steps) % steps;
    if (inLoop === 0 && step > 0) {
      // Where the loop comes round again.
      ctx.globalAlpha = 0.35;
      ctx.fillRect(Math.round(x), 0, 1, height);
    }
    for (let pad = 0; pad < rows; pad++) {
      const value = pattern.lanes[pad]![inLoop] ?? 0;
      if (value <= 0) continue;
      ctx.globalAlpha = value < SOFT_HIT ? 0.5 : 1;
      ctx.fillRect(x + 1, height - (pad + 1) * rowPx + 1, hitWidth, hitHeight);
    }
  }
  ctx.globalAlpha = 1;
}
