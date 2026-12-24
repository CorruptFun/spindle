/**
 * Edits to a drum loop. Every function is pure: it returns a new pattern (or
 * the same one when nothing changes) and never touches the one passed in, so
 * the screen can compare old and new by reference and undo is just keeping
 * the old one.
 */

import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import { patternSteps, STEPS_PER_BAR } from '@/engine/sequencer/types';
import type { DrumPattern, PatternBars } from './types';

/** A normal hit. Leaves headroom above it for an accent. */
export const STEP_ON = 0.8;
/** A loud hit. */
export const STEP_ACCENT = 1;

const SILENT = {
  1: Object.freeze(new Array<number>(STEPS_PER_BAR).fill(0)),
  2: Object.freeze(new Array<number>(2 * STEPS_PER_BAR).fill(0)),
} as const;

/**
 * The lane of a pad that plays nothing: the same one everywhere, since most of
 * the thirty-two pads play nothing in most loops. Nobody can write in it.
 */
export function silentLane(bars: PatternBars): readonly number[] {
  return SILENT[bars];
}

export function isSilentLane(lane: readonly number[]): boolean {
  return lane === SILENT[1] || lane === SILENT[2] || lane.every((v) => v === 0);
}

export function emptyPattern(bars: PatternBars): DrumPattern {
  return { bars, lanes: new Array<readonly number[]>(PAD_COUNT).fill(silentLane(bars)) };
}

/** How many banks of pads a loop needs: at least the first, and those up to the last pad that plays. */
export function banksIn({ lanes }: DrumPattern): number {
  let last = lanes.length - 1;
  while (last >= BANK_SIZE && isSilentLane(lanes[last]!)) last -= 1;
  return Math.floor(Math.max(0, last) / BANK_SIZE) + 1;
}

/** The lanes that are worth writing down: a loop on the kit's pads alone is written as it always was. */
export function lanesToWrite(pattern: DrumPattern): readonly (readonly number[])[] {
  return pattern.lanes.slice(0, banksIn(pattern) * BANK_SIZE);
}

function isIndex(value: number, length: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < length;
}

function clampVelocity(value: number): number {
  // NaN is not a hit.
  if (!(value > 0)) return 0;
  return Math.min(1, value);
}

/**
 * One tap on a step: off, then on, then accented, then off again. A softer
 * hit (a ghost note from a factory loop or a recording) counts as on, so the
 * next tap accents it.
 */
export function toggleStep(pattern: DrumPattern, pad: number, step: number): DrumPattern {
  const value = pattern.lanes[pad]?.[step];
  if (value === undefined || !isIndex(step, patternSteps(pattern))) return pattern;
  const next = value <= 0 ? STEP_ON : value < STEP_ACCENT ? STEP_ACCENT : 0;
  return setStep(pattern, pad, step, next);
}

export function setStep(
  pattern: DrumPattern,
  pad: number,
  step: number,
  velocity: number,
): DrumPattern {
  if (!isIndex(pad, PAD_COUNT) || !isIndex(step, patternSteps(pattern))) return pattern;
  const lane = pattern.lanes[pad];
  if (!lane) return pattern;
  const value = clampVelocity(velocity);
  if (lane[step] === value) return pattern;
  const changed = lane.slice();
  changed[step] = value;
  return { bars: pattern.bars, lanes: pattern.lanes.map((l, i) => (i === pad ? changed : l)) };
}

export function clearLane(pattern: DrumPattern, pad: number): DrumPattern {
  if (!isIndex(pad, PAD_COUNT)) return pattern;
  const lane = pattern.lanes[pad];
  if (!lane || isSilentLane(lane)) return pattern;
  const cleared = silentLane(pattern.bars);
  return { bars: pattern.bars, lanes: pattern.lanes.map((l, i) => (i === pad ? cleared : l)) };
}

/** Going to two bars repeats bar one; going to one bar keeps bar one. */
export function withBars(pattern: DrumPattern, bars: PatternBars): DrumPattern {
  if (pattern.bars === bars) return pattern;
  const lanes =
    bars === 2
      ? pattern.lanes.map((lane) => [...lane, ...lane])
      : pattern.lanes.map((lane) => lane.slice(0, STEPS_PER_BAR));
  return { bars, lanes: lanes.map((lane) => (isSilentLane(lane) ? silentLane(bars) : lane)) };
}

export function isEmptyPattern(pattern: DrumPattern): boolean {
  return pattern.lanes.every(isSilentLane);
}

export function patternsEqual(a: DrumPattern, b: DrumPattern): boolean {
  if (a === b) return true;
  if (a.bars !== b.bars || a.lanes.length !== b.lanes.length) return false;
  return a.lanes.every((lane, pad) => {
    const other = b.lanes[pad];
    if (lane === other) return true;
    return (
      other !== undefined && lane.length === other.length && lane.every((v, i) => v === other[i])
    );
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Turns anything (a saved loop from an older version, a hand-edited file) into
 * a pattern the sequencer can play: PAD_COUNT lanes of exactly the right
 * length, every value a number in 0..1. Missing lanes and steps are silent,
 * extra ones are dropped. Returns null only when there is nothing shaped like
 * a pattern at all: not an object, or no `lanes` list.
 *
 * Reads at most PAD_COUNT lanes and at most one pattern's worth of steps from
 * each, so a huge input costs no more than a normal one.
 */
export function normalizePattern(value: unknown): DrumPattern | null {
  if (!isRecord(value)) return null;
  const rawLanes = value['lanes'];
  if (!Array.isArray(rawLanes)) return null;

  let bars: PatternBars;
  if (value['bars'] === 1 || value['bars'] === 2) {
    bars = value['bars'];
  } else {
    // No usable bar count: go by the longest lane, as that is what was written.
    let longest = 0;
    for (let pad = 0; pad < PAD_COUNT; pad++) {
      const lane: unknown = rawLanes[pad];
      if (Array.isArray(lane)) longest = Math.max(longest, lane.length);
    }
    bars = longest > STEPS_PER_BAR ? 2 : 1;
  }

  const steps = bars * STEPS_PER_BAR;
  const lanes: (readonly number[])[] = [];
  for (let pad = 0; pad < PAD_COUNT; pad++) {
    const lane: unknown = rawLanes[pad];
    if (!Array.isArray(lane)) {
      lanes.push(silentLane(bars));
      continue;
    }
    const out = new Array<number>(steps).fill(0);
    const n = Math.min(steps, lane.length);
    for (let step = 0; step < n; step++) {
      const v: unknown = lane[step];
      if (typeof v === 'number') out[step] = clampVelocity(v);
    }
    lanes.push(isSilentLane(out) ? silentLane(bars) : out);
  }
  return { bars, lanes };
}
