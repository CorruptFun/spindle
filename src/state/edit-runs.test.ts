import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editRuns, followFingers, RUN_MS } from './edit-runs';

const page = new EventTarget();
followFingers(page);
const finger = (type: string, pointerId = 1): void =>
  void page.dispatchEvent(Object.assign(new Event(type), { pointerId }));

describe('edits that are one step to undo', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('follow each other quickly', () => {
    const joins = editRuns();
    joins();
    vi.advanceTimersByTime(RUN_MS);
    expect(joins()).toBe(true);
    vi.advanceTimersByTime(RUN_MS + 1);
    expect(joins()).toBe(false);
  });

  it('are made by one finger, however long it rests', () => {
    const joins = editRuns();
    finger('pointerdown');
    joins();
    vi.advanceTimersByTime(20 * RUN_MS);
    expect(joins()).toBe(true);
    finger('pointerup');
    vi.advanceTimersByTime(20 * RUN_MS);
    expect(joins()).toBe(false);
  });

  it('are not those of a finger that has been lifted and comes back later', () => {
    const joins = editRuns();
    finger('pointerdown');
    joins();
    finger('pointercancel');
    vi.advanceTimersByTime(20 * RUN_MS);
    finger('pointerdown');
    expect(joins()).toBe(false);
    finger('pointerup');
  });
});
