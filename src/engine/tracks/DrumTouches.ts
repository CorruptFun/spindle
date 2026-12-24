import type { PadBankControl } from '../sampler/types';
import { firstAtOrAfter, type Run } from './transport';
import type { DrumHit } from './types';

/** A pad that is held down for a while. */
interface Touch extends DrumHit {
  readonly durationSec: number;
}

interface Held {
  readonly touch: Touch;
  /** The pads have been told when it ends. */
  over: boolean;
}

/** Hides rounding when a hit falls exactly on a boundary. */
const EPSILON = 1e-7;
/** Too little of a touch left to bring it in half way. */
const LEAST_REST_SEC = 0.01;

const endOf = (touch: Touch): number => touch.atSec + touch.durationSec;
const keyOf = ({ pad, atSec }: DrumHit): string => `${pad}|${atSec}`;
const isTouch = (hit: DrumHit): hit is Touch => hit.durationSec !== undefined;

/**
 * Plays the drums of a song on a bank of pads: hits, and long touches. A touch
 * is let go of only when its end is due, so that it follows edits, comes in
 * part way when the song is played from the middle of it, and ends where the
 * cycle jumps away.
 */
export class DrumTouches {
  private readonly pads: Pick<PadBankControl, 'trigger' | 'release'>;
  private hits: readonly DrumHit[] = [];
  private touches: readonly Touch[] = [];
  /** The touches of each run through the song, by where they begin. */
  private held = new WeakMap<Run, Map<string, Held>>();

  constructor(pads: Pick<PadBankControl, 'trigger' | 'release'>) {
    this.pads = pads;
  }

  /** The song's hits, in order of time. What is sounding in `runs` carries on if it is still in them. */
  setHits(hits: readonly DrumHit[], runs: readonly Run[], now: number): void {
    this.hits = hits;
    this.touches = hits.filter(isTouch);
    for (const run of runs) {
      const held = this.held.get(run);
      if (!held || held.size === 0) continue;
      const here = run.from + (now - run.startsAt);
      const kept = new Map<string, Held>();
      for (const [key, { touch, over }] of held) {
        const same = this.touches.find((each) => keyOf(each) === key) ?? this.coming(touch, here);
        if (!same) {
          // Laid down a moment ahead, it still begins, and must not go on for ever.
          const start = run.startsAt + (touch.atSec - run.from);
          if (!over) this.pads.release(touch.pad, Math.max(now, start + LEAST_REST_SEC));
        } else if (!over) {
          kept.set(keyOf(same), { touch: same, over: false });
        } else if (endOf(same) <= endOf(touch) + EPSILON) {
          kept.set(keyOf(same), { touch: same, over: true });
        }
        // Let go of already and longer now: forgotten, so that it comes in again.
      }
      this.held.set(run, kept);
    }
  }

  /** Lay down everything from `from` to `to` in the song, on the clock of `run`. */
  fill(run: Run, from: number, to: number, now: number): void {
    const clockAt = (place: number): number => run.startsAt + (place - run.from);
    let held = this.held.get(run);
    if (!held) this.held.set(run, (held = new Map()));

    const begin = (touch: Touch, place: number): void => {
      held.set(keyOf(touch), { touch, over: false });
      const into = place - touch.atSec;
      this.pads.trigger(touch.pad, touch.velocity, clockAt(place), undefined, into);
    };

    const here = Math.max(run.audibleFrom, run.from + (now - run.startsAt));
    const first = Math.max(from, run.audibleFrom) - EPSILON;
    if (here < to) {
      for (const touch of this.touches) {
        if (touch.atSec >= first) break;
        if (endOf(touch) < here + LEAST_REST_SEC || held.has(keyOf(touch))) continue;
        begin(touch, Math.max(touch.atSec, here));
      }
    }

    const { hits } = this;
    for (let i = firstAtOrAfter(hits, first, (hit) => hit.atSec); i < hits.length; i += 1) {
      const hit = hits[i]!;
      if (hit.atSec >= to - EPSILON) break;
      if (!isTouch(hit)) this.pads.trigger(hit.pad, hit.velocity, clockAt(hit.atSec));
      else if (!held.has(keyOf(hit))) begin(hit, hit.atSec);
    }

    for (const each of held.values()) {
      if (each.over) continue;
      const end = Math.min(clockAt(endOf(each.touch)), run.endsAt);
      if (end > clockAt(to) + EPSILON) continue;
      each.over = true;
      this.pads.release(each.touch.pad, end);
    }
  }

  /** The touch that has taken the place of one that is being heard: the same pad, held down now. */
  private coming(touch: Touch, here: number): Touch | undefined {
    if (touch.atSec > here || endOf(touch) <= here) return undefined;
    return this.touches.find(
      (each) => each.pad === touch.pad && each.atSec <= here && endOf(each) > here,
    );
  }
}
