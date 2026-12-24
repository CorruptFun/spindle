import { clamp } from '@/lib/audio-math';
import { REVERB_SEC } from '../fx/impulse';
import { MAX_REPEATS, type SongSpace, type StripRides } from '../fx/types';
import { pcmDurationSec } from '../core/types';
import type { PadSound } from '../sampler/types';
import type { SongScore, StripSettings } from './types';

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

/** What the pads still have to say after the last clip. */
export interface PadsRing {
  /** The track they play through. */
  readonly stripId: string;
  readonly ringSec: number;
}

interface Tail {
  readonly sec: number;
  /** Something in it would go on for longer. */
  readonly cut: boolean;
}

/**
 * How long after the last clip the song goes on, for whatever is still ringing.
 * `ringSec` is for a long recording struck near the end: see SongScore. A sound
 * on a pad has an end, so it is heard out, however long that takes.
 */
export function songTail(
  space: SongSpace,
  strips: ReadonlyMap<string, StripSettings>,
  secPerBeat: number,
  rides?: ReadonlyMap<string, StripRides>,
  ringSec = 0,
  pads?: PadsRing,
): Tail {
  const wetSec = (of: typeof strips): number =>
    Math.max(
      isSentTo('reverb', of, rides) ? REVERB_SEC[space.reverb] : 0,
      isSentTo('delay', of, rides) ? echoesSec(space, secPerBeat) : 0,
    );
  const long = Math.max(ringSec, wetSec(strips));
  const sec = Math.min(MAX_TAIL_SEC, Math.max(TAIL_SEC, long));
  const strip = pads && strips.get(pads.stripId);
  if (!pads || !strip?.audible || pads.ringSec <= 0) return { sec, cut: long >= MAX_TAIL_SEC };
  // Their own reverb goes on from where they end.
  const after = wetSec(new Map([[pads.stripId, strip]]));
  return {
    sec: Math.max(sec, pads.ringSec + Math.min(MAX_TAIL_SEC, after)),
    cut: Math.max(long, after) >= MAX_TAIL_SEC,
  };
}

export function songTailSec(...song: Parameters<typeof songTail>): number {
  return songTail(...song).sec;
}

/** How long after the last clip of a song its pads are still ringing. `sounds` is by pad. */
export function padsRingSec(
  { hits, endSec, secPerBeat }: Pick<SongScore, 'hits' | 'endSec' | 'secPerBeat'>,
  sounds: readonly (PadSound | null)[],
): number {
  /** Where each group of pads that cut each other off is next heard. */
  const cutAt = new Map<number, number>();
  let until = endSec;
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    const { pad, atSec, durationSec } = hits[i]!;
    const sound = sounds[pad];
    if (!sound) continue;
    const { audio, bpm, loop, held, chokeGroup } = sound;
    // Made for another tempo, it is played that much faster or slower.
    const whole = pcmDurationSec(audio) * (bpm ? (bpm * secPerBeat) / 60 : 1);
    const down = durationSec ?? whole;
    let end = atSec + (loop ? down : held ? Math.min(down, whole) : whole);
    if (chokeGroup !== undefined) {
      end = Math.min(end, cutAt.get(chokeGroup) ?? Infinity);
      cutAt.set(chokeGroup, atSec);
    }
    until = Math.max(until, end);
  }
  return until - endSec;
}

function echoesSec({ delayBeats, delayRepeats }: SongSpace, secPerBeat: number): number {
  const lossDb = -20 * Math.log10(clamp(delayRepeats, 1e-3, MAX_REPEATS));
  return delayBeats * secPerBeat * (1 + GONE_DB / lossDb);
}
