import { PITCH_HEIGHT, seeing } from './roll-geometry';

/** The ruler stays where it is, over the top of the rows. */
const rulerHeight = (panel: HTMLElement) =>
  panel.querySelector<HTMLElement>('[data-ruler]')?.offsetHeight ?? 0;

/** The height that a panel has for its rows. */
export const roomForRows = (panel: HTMLElement) => panel.clientHeight - rulerHeight(panel);

/** Scroll no further than it takes for a pitch to be seen, `above` px from the edge if it is at the top. */
export function bringIntoView(panel: HTMLElement, midi: number, above = 0): void {
  panel.scrollTop = seeing(midi, panel.scrollTop, roomForRows(panel), above);
}

/** A pointer cannot go on much further than this, where a panel reaches the end of the window. */
const WINDOW_EDGE_PX = 8;

/** Between which heights on the screen the rows of a panel are seen. */
export function rowsOnScreen(panel: HTMLElement): { top: number; bottom: number } {
  const box = panel.getBoundingClientRect();
  const top = box.top + rulerHeight(panel);
  return {
    top,
    bottom: Math.max(
      top + PITCH_HEIGHT,
      Math.min(box.top + panel.clientHeight, window.innerHeight - WINDOW_EDGE_PX),
    ),
  };
}
