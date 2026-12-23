/** Undo and redo for the timeline: the tracks as they were, most recent last. */
import { usedTakes } from './time';
import type { Tracks } from './types';

export const HISTORY_STEPS = 50;

export interface History {
  readonly past: readonly Tracks[];
  readonly future: readonly Tracks[];
  /** What the latest step was, when more of the same should join it: a fader being dragged. */
  readonly run: string | null;
}

export const EMPTY_HISTORY: History = { past: [], future: [], run: null };

/**
 * Remember `before`, the tracks as they were ahead of a change. Changes in a
 * row with the same `run` are one step.
 */
export function remember(history: History, before: Tracks, run: string | null = null): History {
  if (run !== null && run === history.run) return { ...history, future: [] };
  return { past: [...history.past, before].slice(-HISTORY_STEPS), future: [], run };
}

export function undo(history: History, now: Tracks): { history: History; tracks: Tracks } | null {
  const tracks = history.past.at(-1);
  if (!tracks) return null;
  return {
    tracks,
    history: { past: history.past.slice(0, -1), future: [...history.future, now], run: null },
  };
}

export function redo(history: History, now: Tracks): { history: History; tracks: Tracks } | null {
  const tracks = history.future.at(-1);
  if (!tracks) return null;
  return {
    tracks,
    history: { past: [...history.past, now], future: history.future.slice(0, -1), run: null },
  };
}

/** Whether undoing or redoing could bring back a clip that plays this take. */
export function historyUses(history: History, takeId: string): boolean {
  return [...history.past, ...history.future].some((tracks) => usedTakes(tracks).has(takeId));
}
