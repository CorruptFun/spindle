/** What every kernel here guards itself against, so that one bad sample or setting is not heard for good. */

/** A sample this large is a fault somewhere, not sound. */
export const NOT_SOUND = 1e6;

/** The sample, or silence where it is none. */
export function sound(x: number): number {
  return Math.abs(x) < NOT_SOUND ? x : 0;
}

/** Below this a filter's memory is as good as empty. */
const EMPTY = 1e-15;

/** Clear what is as good as nothing out of a filter's memory: numbers that small are very slow to work with. */
export function tidy(memory: Float64Array): void {
  for (let i = 0; i < memory.length; i += 1) if (Math.abs(memory[i]!) < EMPTY) memory[i] = 0;
}

/** A setting, kept where it can go. Not a number counts as too small. */
export function within(
  value: number,
  { min, max }: { readonly min: number; readonly max: number },
): number {
  return value > min ? Math.min(value, max) : min;
}
