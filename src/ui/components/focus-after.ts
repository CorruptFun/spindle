/**
 * Where the focus goes when the control that had it is gone from the page: to
 * what came in its place, or else to its neighbour in the same part of the
 * sheet, the next one before the last. `was` and `now` are in the order of the page.
 */
export function focusAfter<T>(
  was: readonly T[],
  now: readonly T[],
  lost: T,
  isNear: (item: T) => boolean,
): T | null {
  const at = was.indexOf(lost);
  const known = new Set(was);
  const there = new Set(now.filter(isNear));
  return (
    now.find((item) => !known.has(item)) ??
    was.slice(at + 1).find((item) => there.has(item)) ??
    was
      .slice(0, Math.max(0, at))
      .reverse()
      .find((item) => there.has(item)) ??
    null
  );
}
