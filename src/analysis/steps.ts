/**
 * Long work cut into short steps, so that whoever runs it can let go of the
 * thread in between, or give it up halfway. A step takes a few milliseconds.
 * What becomes known along the way can be handed over with a step.
 */
export type Steps<T, Found = never> = Generator<Found | undefined, T, undefined>;

/** All of it at once. */
export function finish<T>(steps: Steps<T, unknown>): T {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
