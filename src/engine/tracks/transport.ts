import type { SongCycle } from './types';

/**
 * One unbroken run through the song: song time and the audio clock go forward
 * together from here until the cycle jumps back, which begins the next run.
 */
export interface Run {
  /** On the audio clock. */
  readonly startsAt: number;
  /** Where in the song it starts. */
  readonly from: number;
  /** The song is silent before this place: a count-in runs ahead of it. */
  readonly audibleFrom: number;
  /** When the cycle jumps away, on the audio clock. Infinity while that is not known. */
  endsAt: number;
}

/**
 * Keeps the song's time against the audio clock, through a count-in and round
 * a cycle. No sound and no timers: SongPlayer asks it what is due.
 */
export class Transport {
  /** Oldest first. Runs that are over are dropped once a later one has begun. */
  runs: Run[] = [];
  private cycle: SongCycle | null = null;

  get playing(): boolean {
    return this.runs.length > 0;
  }

  /** `fromSec` sounds at `at` + `countInSec`. */
  start(at: number, fromSec: number, countInSec = 0): void {
    this.runs = [
      { startsAt: at, from: fromSec - countInSec, audibleFrom: fromSec, endsAt: Infinity },
    ];
  }

  stop(): void {
    this.runs = [];
  }

  setCycle(cycle: SongCycle | null): void {
    this.cycle = cycle && cycle.endSec - cycle.startSec > 0.01 ? cycle : null;
  }

  /** Whether the cycle will catch the song: then it does not end, however soon the music does. */
  get comesRound(): boolean {
    const run = this.runs.at(-1);
    return !!run && !!this.cycle && run.audibleFrom < this.cycle.endSec;
  }

  /**
   * Work out every jump that falls before `horizon`. A cycle only catches a
   * song that comes to its end from before it: starting beyond the cycle plays on.
   */
  extend(horizon: number): void {
    const { cycle } = this;
    if (!cycle) return;
    for (;;) {
      const run = this.runs.at(-1);
      if (!run || run.endsAt !== Infinity || run.audibleFrom >= cycle.endSec) return;
      const jumpAt = run.startsAt + (cycle.endSec - run.from);
      if (jumpAt > horizon) return;
      run.endsAt = jumpAt;
      this.runs.push({
        startsAt: jumpAt,
        from: cycle.startSec,
        audibleFrom: cycle.startSec,
        endsAt: Infinity,
      });
    }
  }

  /** Forget the runs that were over before `time`. */
  drop(time: number): void {
    while (this.runs.length > 1 && this.runs[0]!.endsAt < time) this.runs.shift();
  }

  /** The place in the song at a time on the audio clock. */
  position(time: number): number {
    let run = this.runs[0];
    for (const each of this.runs) if (each.startsAt <= time) run = each;
    return run ? run.from + Math.max(0, time - run.startsAt) : 0;
  }
}

/** The first index in a list sorted by `at` whose place is `from` or later. */
export function firstAtOrAfter<T>(
  list: readonly T[],
  from: number,
  at: (item: T) => number,
): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at(list[middle]!) < from) low = middle + 1;
    else high = middle;
  }
  return low;
}
