/** Undo and redo, for the timeline and for the beat: the thing as it was, most recent last. */
import { usedTakes } from './time';
import type { SongDoc } from './types';

export const HISTORY_STEPS = 50;

/** What a step on the timeline takes back. The beat has a history of its own: see state/studio. */
export type Step = Pick<SongDoc, 'tracks' | 'scale' | 'space' | 'master'>;

export interface History<S = Step> {
  readonly past: readonly S[];
  readonly future: readonly S[];
  /** What the latest step was, when more of the same should join it: a fader being dragged. */
  readonly run: string | null;
}

export const EMPTY_HISTORY: History<never> = { past: [], future: [], run: null };

/**
 * Remember `before`, the thing as it was ahead of a change. Changes in a
 * row with the same `run` are one step.
 */
export function remember<S>(history: History<S>, before: S, run: string | null = null): History<S> {
  if (run !== null && run === history.run) return { ...history, future: [] };
  return { past: [...history.past, before].slice(-HISTORY_STEPS), future: [], run };
}

export function undo<S>(history: History<S>, now: S): { history: History<S>; step: S } | null {
  const step = history.past.at(-1);
  if (!step) return null;
  return {
    step,
    history: { past: history.past.slice(0, -1), future: [...history.future, now], run: null },
  };
}

export function redo<S>(history: History<S>, now: S): { history: History<S>; step: S } | null {
  const step = history.future.at(-1);
  if (!step) return null;
  return {
    step,
    history: { past: [...history.past, now], future: history.future.slice(0, -1), run: null },
  };
}

/** Whether undoing or redoing could bring back a clip that plays this take. */
export function historyUses(history: History, takeId: string): boolean {
  return [...history.past, ...history.future].some(({ tracks }) => usedTakes(tracks).has(takeId));
}
