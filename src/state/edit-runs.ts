/** Edits of one thing closer together than this are one step to undo. */
export const RUN_MS = 1000;

const down = new Set<number>();
/** Counts up with every finger that comes down. */
let touches = 0;

/** Know when a finger or a mouse button is down anywhere on the page. */
export function followFingers(page: EventTarget): void {
  const lift = (event: Event): void => void down.delete((event as PointerEvent).pointerId);
  const press = (event: Event): void => {
    down.add((event as PointerEvent).pointerId);
    touches += 1;
  };
  // On their way in, so that nobody on the page can keep them.
  page.addEventListener('pointerdown', press, true);
  page.addEventListener('pointerup', lift, true);
  page.addEventListener('pointercancel', lift, true);
}

if (typeof window !== 'undefined') followFingers(window);

/**
 * For a history: says at every edit whether it may be one step with the one
 * before it. It may when it follows at once, or when the same finger is still
 * down: a knob can be held still for a while to listen.
 */
export function editRuns(): () => boolean {
  let lastAt = 0;
  let lastTouch: number | null = null;
  return () => {
    const now = Date.now();
    const touch = down.size > 0 ? touches : null;
    const joins = now - lastAt <= RUN_MS || (touch !== null && touch === lastTouch);
    lastAt = now;
    lastTouch = touch;
    return joins;
  };
}
