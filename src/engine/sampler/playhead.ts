interface Stretch {
  /** On the audio clock. */
  readonly at: number;
  /** In the sound, in seconds. */
  readonly place: number;
  readonly rate: number;
}

/** Follows where in its sound a voice is while its speed changes. No Web Audio, so tests run without a browser. */
export class Playhead {
  private stretches: Stretch[];

  constructor(at: number, place: number, rate: number) {
    this.stretches = [{ at, place, rate }];
  }

  /** In seconds of the sound, not brought back to its beginning when it goes round. */
  placeAt(time: number): number {
    let last = this.stretches[0]!;
    for (const each of this.stretches) if (each.at <= time) last = each;
    return last.place + Math.max(0, time - last.at) * last.rate;
  }

  /** Another speed from `at` on, in place of any that was to come later. */
  setRate(rate: number, at: number): void {
    const place = this.placeAt(at);
    const [first] = this.stretches;
    const from = Math.max(at, first!.at);
    this.stretches = [
      ...this.stretches.filter((each) => each.at < from),
      { at: from, place, rate },
    ];
  }
}
