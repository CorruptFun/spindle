import { describe, expect, it } from 'vitest';
import { defaultProject, KITS } from '@/studio';
import { changePad } from '@/studio/pads';
import { PLAIN_PAD } from '@/studio/types';
import { padsOn, spokenPad } from './pad-names';

const kit = KITS[0]!;
const none: ReadonlySet<number> = new Set();
const own = { ...PLAIN_PAD, takeId: 'a', name: 'Pot', startSec: 0, lengthSec: 1 };

describe('what stands on the pads', () => {
  it('is what the kit says, without a mark', () => {
    expect(padsOn(kit, undefined, none)).toEqual(kit.pads);
    expect(spokenPad(kit.pads[0]!)).toBe('Kick');
  });

  it('is the person’s own name on their own sound, in the colour of the pad', () => {
    const { pads } = changePad(defaultProject(), 1, own);
    const shown = padsOn(kit, pads, none);
    expect(shown[1]).toEqual({ ...kit.pads[1], name: 'Pot', own: 'ready' });
    expect(shown[0]).toBe(kit.pads[0]);
    expect(spokenPad(shown[1]!)).toBe('Pot, your own sound');
  });

  it('says when that sound is not there', () => {
    const { pads } = changePad(defaultProject(), 1, own);
    const [, pot] = padsOn(kit, pads, new Set([1]));
    expect(pot!.own).toBe('missing');
    expect(spokenPad(pot!)).toBe('Pot, not there: the kit’s sound plays');
  });
});
