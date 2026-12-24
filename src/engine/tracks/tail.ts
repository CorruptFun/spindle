import { clamp } from '@/lib/audio-math';
import { REVERB_SEC } from '../fx/impulse';
import { MAX_REPEATS, type SongSpace, type StripRides } from '../fx/types';
import type { StripSettings } from './types';

/** For notes and drums that are still ringing. */
const TAIL_SEC = 2;
/** A long echo goes on for minutes if it is let. */
export const MAX_TAIL_SEC = 8;
/** An echo this much quieter than the first is over. */
const GONE_DB = 60;

/**
 * Whether anything that is heard goes to the reverb, or the delay. `rides` are
 * the lines along the song, which stand in for the knobs.
 */
export function isSentTo(
  send: 'reverb' | 'delay',
  strips: ReadonlyMap<string, StripSettings>,
  rides?: ReadonlyMap<string, StripRides>,
): boolean {
  for (const [id, { audible, effects }] of strips) {
    if (!audible) continue;
    const line = rides?.get(id)?.[send];
    if (line?.length ? line.some((point) => point.value > 0) : effects[send] > 0) return true;
  }
  return false;
}

/**
 * How long after the last clip the song goes on, for whatever is still ringing.
 * `ringSec` is for a long recording struck near the end: see SongScore.
 */
export function songTailSec(
  space: SongSpace,
  strips: ReadonlyMap<string, StripSettings>,
  secPerBeat: number,
  rides?: ReadonlyMap<string, StripRides>,
  ringSec = 0,
): number {
  const reverbSec = isSentTo('reverb', strips, rides) ? REVERB_SEC[space.reverb] : 0;
  const delaySec = isSentTo('delay', strips, rides) ? echoesSec(space, secPerBeat) : 0;
  return Math.min(MAX_TAIL_SEC, Math.max(TAIL_SEC, ringSec, reverbSec, delaySec));
}

function echoesSec({ delayBeats, delayRepeats }: SongSpace, secPerBeat: number): number {
  const lossDb = -20 * Math.log10(clamp(delayRepeats, 1e-3, MAX_REPEATS));
  return delayBeats * secPerBeat * (1 + GONE_DB / lossDb);
}
