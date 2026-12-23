/**
 * Where things are on the timeline's screen, kept apart from the components so
 * it can be tested: beats to pixels and back, snapping, zooming in place, what
 * is in view, and how a place in the song is written and spoken.
 */
import { clamp } from '@/lib/audio-math';
import type { ClipEdit } from '@/state/tracks-types';
import { clipEnd, isAudioClip, maxBeat, secPerBeat } from '@/studio/tracks/time';
import {
  BEATS_PER_BAR,
  MIN_AUDIO_CLIP_SEC,
  MIN_DRUM_CLIP_BEATS,
  type Clip,
  type SnapUnit,
} from '@/studio/tracks/types';

/** One track, top to bottom: two rows of controls a finger can hit. */
export const ROW_HEIGHT = 100;
/** Space between a clip and the edges of its lane, and how tall that leaves it (the lane's own line takes one). */
export const LANE_INSET = 4;
export const CLIP_HEIGHT = ROW_HEIGHT - 2 * LANE_INSET - 1;

/** How close the timeline can be looked at, in pixels a beat. */
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 240;
/** One press of a zoom button. */
export const ZOOM_STEP = 1.5;

const SNAP_BEATS: Record<SnapUnit, number> = {
  bar: BEATS_PER_BAR,
  beat: 1,
  step: MIN_DRUM_CLIP_BEATS,
  off: 0,
};
/** How far an arrow key moves a recording when snapping is off, in seconds. */
const FINE_NUDGE_SEC = 0.01;

/** The grid a clip lands on, in beats. 0 is no grid; drums are never finer than a sixteenth. */
export function snapBeats(unit: SnapUnit, drums: boolean, free = false): number {
  const beats = free ? 0 : SNAP_BEATS[unit];
  return drums ? Math.max(beats, MIN_DRUM_CLIP_BEATS) : beats;
}

export function snapTo(beat: number, grid: number): number {
  return grid > 0 ? Math.round(beat / grid) * grid : beat;
}

/** What an arrow key moves a clip by, in beats. */
export function nudgeBeats(unit: SnapUnit, drums: boolean, bpm: number): number {
  return snapBeats(unit, drums) || FINE_NUDGE_SEC / secPerBeat(bpm);
}

/** The part of a clip that is held. */
export type ClipPart = 'body' | 'start' | 'end' | 'fade-in' | 'fade-out';

export interface EditSettings {
  readonly bpm: number;
  readonly snap: SnapUnit;
  /** Alt or Option is down: no snapping, except that drums stay on their sixteenths. */
  readonly free: boolean;
}

/**
 * What dragging a part of a clip by `delta` beats asks for. An edge that would
 * be snapped onto or past the other one stops at the nearest line that still
 * leaves a clip.
 */
export function editForDrag(
  clip: Clip,
  part: ClipPart,
  delta: number,
  trackId: string,
  { bpm, snap, free }: EditSettings,
): ClipEdit {
  const drums = !isAudioClip(clip);
  const grid = snapBeats(snap, drums, free);
  const end = clipEnd(clip, bpm);
  const least = drums ? MIN_DRUM_CLIP_BEATS : MIN_AUDIO_CLIP_SEC / secPerBeat(bpm);

  switch (part) {
    case 'body':
      return { type: 'move', start: Math.max(0, snapTo(clip.start + delta, grid)), trackId };
    case 'start': {
      let start = snapTo(clip.start + delta, grid);
      if (start > end - least) start = grid > 0 ? (Math.ceil(end / grid) - 1) * grid : end - least;
      if (start > end - least || start < 0) start = Math.max(0, Math.min(start, end - least));
      return { type: 'trim-start', start };
    }
    case 'end': {
      let to = snapTo(end + delta, grid);
      if (to < clip.start + least) {
        to = grid > 0 ? (Math.floor(clip.start / grid) + 1) * grid : clip.start + least;
      }
      return { type: 'trim-end', end: Math.max(to, clip.start + least) };
    }
    case 'fade-in':
    case 'fade-out': {
      if (!isAudioClip(clip)) return { type: 'fade' };
      const deltaSec = delta * secPerBeat(bpm);
      return part === 'fade-in'
        ? {
            type: 'fade',
            fadeInSec: clamp(clip.fadeInSec + deltaSec, 0, clip.lengthSec - clip.fadeOutSec),
          }
        : {
            type: 'fade',
            fadeOutSec: clamp(clip.fadeOutSec - deltaSec, 0, clip.lengthSec - clip.fadeInSec),
          };
    }
  }
}

export function clampZoom(pxPerBeat: number): number {
  return clamp(pxPerBeat, MIN_ZOOM, MAX_ZOOM);
}

/**
 * How far to scroll after a zoom so that the beat under a point stays under it.
 * `at` is the point, in pixels from the left edge of the lanes in view.
 */
export function scrollForZoom(scrollLeft: number, at: number, from: number, to: number): number {
  return Math.max(0, ((scrollLeft + at) / from) * to - at);
}

/** What is drawn is worked out for a stretch this much larger than the view, so scrolling a little redraws nothing. */
const WINDOW_CHUNK = 400;

export interface PxWindow {
  readonly from: number;
  readonly to: number;
}

/** The stretch of the lanes worth drawing, in pixels from bar 1. It only changes now and then while scrolling. */
export function windowFor(scrollLeft: number, width: number): PxWindow {
  const from = Math.floor(scrollLeft / WINDOW_CHUNK) * WINDOW_CHUNK - WINDOW_CHUNK;
  const to = Math.ceil((scrollLeft + width) / WINDOW_CHUNK) * WINDOW_CHUNK + WINDOW_CHUNK;
  return { from: Math.max(0, from), to };
}

/** Empty bars after the last clip, and the fewest a song shows. */
const SPARE_BARS = 16;
const LEAST_BARS = 32;

/** How long the timeline is, in beats: room after the song, whole bars, never past the longest song. */
export function timelineBeats(end: number, bpm: number, viewBeats: number): number {
  const wanted = Math.max(
    (Math.ceil(end / BEATS_PER_BAR) + SPARE_BARS) * BEATS_PER_BAR,
    LEAST_BARS * BEATS_PER_BAR,
  );
  return Math.max(Math.min(wanted, Math.ceil(maxBeat(bpm))), Math.ceil(viewBeats));
}

/** The least room a bar number and the space after it need. */
const LABEL_PX = 44;

/** Number every bar, or every 2nd, 4th, 8th… so that the numbers never touch. */
export function barsPerLabel(pxPerBeat: number): number {
  let every = 1;
  while (every * BEATS_PER_BAR * pxPerBeat < LABEL_PX) every *= 2;
  return every;
}

/** Which row a height in the lanes is in, kept among the rows there are. */
export function rowAt(y: number, rows: number): number {
  return clamp(Math.floor(y / ROW_HEIGHT), 0, Math.max(0, rows - 1));
}

/** Hides rounding, so that beat 4.9999999 is not shown as the one before. */
const EPSILON = 1e-6;

function barAndBeat(beat: number): { bar: number; beat: number } {
  const whole = Math.floor(beat + EPSILON);
  const bar = Math.floor(whole / BEATS_PER_BAR);
  return { bar: bar + 1, beat: whole - bar * BEATS_PER_BAR + 1 };
}

/** "5.1": bar 5, beat 1. The count-in before bar 1 is bar 0. */
export function formatPosition(beat: number): string {
  const place = barAndBeat(beat);
  return `${place.bar}.${place.beat}`;
}

/** The same place for a screen reader: "bar 5 beat 1". */
export function spokenPosition(beat: number): string {
  const place = barAndBeat(beat);
  return `bar ${place.bar} beat ${place.beat}`;
}

/** A length for a screen reader: "2 bars", "1 beat", "2.5 beats". */
export function spokenLength(beats: number): string {
  const bars = beats / BEATS_PER_BAR;
  if (bars >= 1 && Math.abs(bars - Math.round(bars)) < 0.01) {
    return Math.round(bars) === 1 ? '1 bar' : `${Math.round(bars)} bars`;
  }
  const rounded = Math.round(beats * 100) / 100;
  return rounded === 1 ? '1 beat' : `${rounded} beats`;
}
