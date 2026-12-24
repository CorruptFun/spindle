import { describe, expect, it } from 'vitest';
import { focusAfter } from './focus-after';

const anywhere = () => true;

describe('where the focus goes when what had it is gone', () => {
  it('goes to what came in its place', () => {
    expect(
      focusAfter(['chips', 'match', 'knob'], ['chips', 'cancel', 'knob'], 'match', anywhere),
    ).toBe('cancel');
  });

  it('goes to the next one, or to the one before when it was the last', () => {
    const was = ['a', 'remove a', 'b', 'remove b'];
    expect(focusAfter(was, ['b', 'remove b'], 'remove a', anywhere)).toBe('b');
    expect(focusAfter(was, ['a', 'remove a'], 'remove b', anywhere)).toBe('remove a');
  });

  it('stays in the part of the sheet it was in while there is anything there', () => {
    const near = (item: string) => item.startsWith('voices');
    const was = ['name', 'voices third', 'voices remove', 'scale'];
    expect(focusAfter(was, ['name', 'voices third', 'scale'], 'voices remove', near)).toBe(
      'voices third',
    );
  });

  it('has nowhere to go in an empty sheet', () => {
    expect(focusAfter(['a'], [], 'a', anywhere)).toBeNull();
    // Never seen before: the first there is.
    expect(focusAfter<string>([], ['x', 'y'], 'a', anywhere)).toBe('x');
  });
});
