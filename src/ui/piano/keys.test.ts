import { describe, expect, it } from 'vitest';
import type { KeyPress } from '@/ui/studio/keys';
import { keyCapsFrom, pianoKey } from './keys';

const ALL = { listen: true, octaveShift: true };

function press(key: string, code = '', held: Partial<KeyPress> = {}): KeyPress {
  return { key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...held };
}

describe('pianoKey', () => {
  it('plays the white keys on the home row, going up from C', () => {
    const steps = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'].map((key) =>
      pianoKey(press(key), ALL),
    );
    expect(steps).toEqual(
      [0, 2, 4, 5, 7, 9, 11, 12, 14, 16].map((count) => ({ kind: 'note', steps: count })),
    );
  });

  it('plays the black keys on the row above, each between its white neighbours', () => {
    const steps = ['w', 'e', 't', 'y', 'u', 'o', 'p'].map((key) => pianoKey(press(key), ALL));
    expect(steps).toEqual(
      [1, 3, 6, 8, 10, 13, 15].map((count) => ({ kind: 'note', steps: count })),
    );
  });

  it('does not care about capitals', () => {
    expect(pianoKey(press('A', 'KeyA', { shiftKey: true }), ALL)).toEqual({
      kind: 'note',
      steps: 0,
    });
  });

  it('goes by where a key sits when it types another alphabet', () => {
    expect(pianoKey(press('ф', 'KeyA'), ALL)).toEqual({ kind: 'note', steps: 0 });
    expect(pianoKey(press('ж', 'Semicolon'), ALL)).toEqual({ kind: 'note', steps: 16 });
  });

  it('has the app play the lesson on Space, when there is one', () => {
    expect(pianoKey(press(' ', 'Space'), ALL)).toEqual({ kind: 'listen' });
    expect(pianoKey(press(' ', 'Space'), { ...ALL, listen: false })).toBeNull();
  });

  it('moves the keyboard with Z and X, where the mode shows that', () => {
    expect(pianoKey(press('z'), ALL)).toEqual({ kind: 'octave', by: -1 });
    expect(pianoKey(press('x'), ALL)).toEqual({ kind: 'octave', by: 1 });
    expect(pianoKey(press('z'), { ...ALL, octaveShift: false })).toBeNull();
  });

  it('leaves the browser its shortcuts, and other keys alone', () => {
    expect(pianoKey(press('a', 'KeyA', { ctrlKey: true }), ALL)).toBeNull();
    expect(pianoKey(press('s', 'KeyS', { metaKey: true }), ALL)).toBeNull();
    expect(pianoKey(press('d', 'KeyD', { altKey: true }), ALL)).toBeNull();
    for (const key of ['q', 'r', 'i', '1', 'Enter', 'Tab', 'ArrowLeft']) {
      expect(pianoKey(press(key), ALL), key).toBeNull();
    }
  });
});

describe('keyCapsFrom', () => {
  it('prints a letter on each key the two rows reach', () => {
    const caps = keyCapsFrom(60, 60, 72);
    expect(caps.get(60)).toBe('A');
    expect(caps.get(61)).toBe('W');
    expect(caps.get(72)).toBe('K');
    expect(caps.size).toBe(13);
  });

  it('leaves out keys that are not on screen', () => {
    const caps = keyCapsFrom(60, 55, 67);
    expect(caps.has(72)).toBe(false);
    expect(caps.get(67)).toBe('G');
    expect([...caps.keys()].every((midi) => midi >= 60 && midi <= 67)).toBe(true);
  });
});
