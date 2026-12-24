import type { RidePoint } from '../fx/types';
import { lineValue, rampSteps, sameLine, softened } from './rides';
import type { Run } from './transport';

/** Going from one level to another, where a line and what came before it do not meet. */
export const JOIN_SEC = 0.005;
/** Notes and drums take this long to fade when the song is stopped. A line at silence must not lift before. */
export const STOP_HOLD_SEC = 0.035;
/** Same smoothing as the mixer's faders. */
const SMOOTHING_SECONDS = 0.008;
/**
 * Whatever is laid down for the next moment stays as it is, and changes begin
 * behind it: the audio thread can come between taking something back and
 * putting something else there.
 */
export const LEAD_SEC = 0.02;
const SAME = 1e-6;

/**
 * One thing about a track that is set by a knob, or, where it has a line and
 * the song is playing, by the line. The line is laid down on the audio clock a
 * moment ahead, like everything else in the song.
 *
 * Works in the values that knobs and lines have; `gains` says what each of
 * them is for the params.
 */
export class Ride {
  private readonly params: readonly AudioParam[];
  private readonly gains: (value: number) => readonly number[];
  /** Where the knob is. */
  private rest: number;
  private points: readonly RidePoint[] | null = null;
  private line: readonly RidePoint[] | null = null;
  /** How far the line has been laid down, on the audio clock. -Infinity while the knob has it. */
  private laidUntil = -Infinity;
  /** The value there, and whether the params must be told that it was still that at `laidAt`. */
  private laid: number;
  private laidAt = 0;
  private held = false;
  /** After a stop, or the end of a line: when the knob gets it back. */
  private backAt = 0;

  /** The params must already be where `rest` puts them. */
  constructor(
    params: readonly AudioParam[],
    gains: (value: number) => readonly number[],
    rest: number,
  ) {
    this.params = params;
    this.gains = gains;
    this.rest = rest;
    this.laid = rest;
  }

  /** The knob was turned. */
  setRest(value: number, now: number): void {
    if (value === this.rest) return;
    this.rest = value;
    if (this.laidUntil !== -Infinity) return;
    const at = Math.max(now, this.backAt);
    this.each((param, gain) => param.setTargetAtTime(gain, at, SMOOTHING_SECONDS), value);
  }

  /** `runs` is how the song is playing. Call `lay` afterwards if it is. */
  setLine(points: readonly RidePoint[] | null, now: number, runs: readonly Run[]): void {
    const wanted = points && points.length > 0 ? points : null;
    if (sameLine(wanted, this.points)) return;
    const isLaid = this.laidUntil !== -Infinity;
    const at = isLaid ? this.takeBack(now, runs) : Math.max(now + LEAD_SEC, this.backAt);
    this.points = wanted;
    this.line = wanted && softened(wanted);
    const first = runs[0];
    if (!first || (!isLaid && !this.line)) return;

    if (!this.line) {
      this.laidUntil = -Infinity;
      this.backAt = at;
      this.each((param, gain) => param.setTargetAtTime(gain, at, SMOOTHING_SECONDS), this.rest);
    } else if (first.startsAt <= at) {
      if (!isLaid) this.set(this.rest, at);
      this.laidUntil = at;
    } else {
      // The song is only about to begin. Laying the line down starts afresh.
      this.laidUntil = -Infinity;
    }
  }

  /** Lay down everything due before `horizon` that is not yet. */
  lay(runs: readonly Run[], now: number, horizon: number): void {
    const { line } = this;
    if (!line) return;
    for (const run of runs) {
      const start = Math.max(this.laidUntil, run.startsAt);
      const end = Math.min(horizon, run.endsAt);
      if (end <= start) continue;
      const clockAt = (place: number) => run.startsAt + (place - run.from);
      let place = run.from + (start - run.startsAt);
      const due = lineValue(line, place);
      if (this.laidUntil === -Infinity) {
        // The song is about to start: be there when it does.
        const from = Math.max(now, start - JOIN_SEC);
        if (from < start) {
          this.set(this.rest, from);
          this.rampTo(due, start);
        } else {
          this.set(due, start);
        }
      } else if (Math.abs(due - this.laid) > SAME) {
        this.hold();
        place += JOIN_SEC;
        this.rampTo(lineValue(line, place), clockAt(place));
      }
      for (const step of rampSteps(line, place, run.from + (end - run.startsAt))) {
        this.rampTo(step.value, clockAt(step.atSec));
      }
      this.laidUntil = Math.max(clockAt(place), end);
    }
  }

  /** Call it before the runs are forgotten. */
  stop(now: number, runs: readonly Run[]): void {
    if (this.laidUntil === -Infinity) return;
    this.takeBack(now, runs);
    this.set(this.laid, now + STOP_HOLD_SEC);
    this.backAt = now + STOP_HOLD_SEC + JOIN_SEC;
    this.rampTo(this.rest, this.backAt);
    this.laidUntil = -Infinity;
  }

  /** Take back what was laid down, but for the next moment. Returns where that ends. */
  private takeBack(now: number, runs: readonly Run[]): number {
    const at = Math.max(now, this.backAt, Math.min(now + LEAD_SEC, this.laidUntil));
    const value = this.valueAt(at, runs);
    this.each((param) => param.cancelScheduledValues(at));
    // From wherever the last step that is left ended. A level stretch comes out level.
    this.each((param, gain) => param.linearRampToValueAtTime(gain, at), value);
    this.laid = value;
    this.laidAt = at;
    this.held = false;
    return at;
  }

  private valueAt(time: number, runs: readonly Run[]): number {
    if (this.laidUntil === -Infinity || !this.line) return this.rest;
    let value = this.rest;
    for (const run of runs) {
      if (run.startsAt <= time) value = lineValue(this.line, run.from + (time - run.startsAt));
    }
    return value;
  }

  private set(value: number, at: number): void {
    this.each((param, gain) => param.setValueAtTime(gain, at), value);
    this.laid = value;
    this.laidAt = at;
    this.held = false;
  }

  private rampTo(value: number, at: number): void {
    // A level stretch needs nothing until it ends.
    if (value === this.laid) {
      this.laidAt = at;
      this.held = true;
      return;
    }
    this.hold();
    this.each((param, gain) => param.linearRampToValueAtTime(gain, at), value);
    this.laid = value;
    this.laidAt = at;
  }

  /** A ramp starts from the last thing a param was told: say how long the level stretch lasted. */
  private hold(): void {
    if (this.held) this.set(this.laid, this.laidAt);
  }

  private each(change: (param: AudioParam, gain: number) => void, value = this.rest): void {
    const gains = this.gains(value);
    this.params.forEach((param, i) => change(param, gains[i] ?? 0));
  }
}
