import { describe, expect, it } from 'vitest';
import { heldPads } from './held-pads';

function hands() {
  const calls: string[] = [];
  const held = heldPads({
    press: (pad) => calls.push(`press ${pad}`),
    release: (pad) => calls.push(`release ${pad}`),
  });
  return { calls, held };
}

describe('pads that are held down', () => {
  it('are let go by whatever pressed them, once', () => {
    const { calls, held } = hands();
    held.down('finger 1', 3);
    expect(held.has(3)).toBe(true);
    held.up('finger 1');
    held.up('finger 1');
    expect(held.has(3)).toBe(false);
    expect(calls).toEqual(['press 3', 'release 3']);
  });

  it('stay down until the last finger leaves', () => {
    const { calls, held } = hands();
    held.down('finger 1', 3);
    held.down('finger 2', 3);
    held.up('finger 1');
    expect(held.has(3)).toBe(true);
    held.up('finger 2');
    expect(calls).toEqual(['press 3', 'press 3', 'release 3']);
  });

  it('are the ones that were pressed, whatever bank is shown by then', () => {
    const { calls, held } = hands();
    held.down('key', 3);
    held.down('key', 11);
    held.up('key');
    expect(calls).toEqual(['press 3', 'release 3', 'press 11', 'release 11']);
  });

  it('are all let go when the pads leave the screen', () => {
    const { calls, held } = hands();
    held.down('finger 1', 3);
    held.down('finger 2', 9);
    held.allUp();
    held.up('finger 1');
    expect(calls).toEqual(['press 3', 'press 9', 'release 3', 'release 9']);
  });
});
