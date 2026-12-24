import { useSyncExternalStore } from 'react';

/** How much room the Tracks view has: a phone, a tablet, or a screen where everything has its word. */
export type ScreenSize = 'phone' | 'tablet' | 'wide';

/**
 * Either way up. On its side a phone is as wide as a tablet, but with half the
 * height. Stylesheets write the same words out in full, so change them together.
 */
const PHONE = '(max-width: 719px), (max-height: 480px)';
const WIDE = '(min-width: 1200px)';

function subscribe(onChange: () => void): () => void {
  const lists = [window.matchMedia(PHONE), window.matchMedia(WIDE)];
  for (const list of lists) list.addEventListener('change', onChange);
  return () => {
    for (const list of lists) list.removeEventListener('change', onChange);
  };
}

function read(): ScreenSize {
  if (window.matchMedia(PHONE).matches) return 'phone';
  return window.matchMedia(WIDE).matches ? 'wide' : 'tablet';
}

export function useScreenSize(): ScreenSize {
  return useSyncExternalStore(subscribe, read, () => 'tablet');
}

const TALL = '(min-height: 860px)';

function subscribeTall(onChange: () => void): () => void {
  const list = window.matchMedia(TALL);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

const ROOMY = '(min-width: 900px)';

function subscribeRoomy(onChange: () => void): () => void {
  const list = window.matchMedia(ROOMY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** A tablet on its side: the tools have room for their words. */
export function useRoomy(): boolean {
  return useSyncExternalStore(
    subscribeRoomy,
    () => window.matchMedia(ROOMY).matches,
    () => false,
  );
}

/** There is room for the timeline and the piano roll, one above the other. */
export function useTall(): boolean {
  return useSyncExternalStore(
    subscribeTall,
    () => window.matchMedia(TALL).matches,
    () => false,
  );
}
