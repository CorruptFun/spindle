import { describe, expect, it } from 'vitest';
import { defaultProject, KITS } from '@/studio';
import { changePad } from '@/studio/pads';
import { PLAIN_PAD } from '@/studio/types';
import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import {
  bankLabel,
  bankOf,
  numberApart,
  padsOn,
  placeName,
  soundsIn,
  spokenPad,
} from './pad-names';

const kit = KITS[0]!;
const none: ReadonlySet<number> = new Set();
const own = { ...PLAIN_PAD, takeId: 'a', name: 'Pot', startSec: 0, lengthSec: 1 };

describe('what stands on the pads', () => {
  it('is what the kit says, without a mark', () => {
    expect(padsOn(kit, undefined, none).slice(0, BANK_SIZE)).toEqual(kit.pads);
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

  it('goes on with the banks of the person’s own, empty until something is on them', () => {
    const { pads } = changePad(defaultProject(), 9, own);
    const shown = padsOn(kit, pads, none);
    expect(shown).toHaveLength(PAD_COUNT);
    expect(shown[8]).toMatchObject({ name: 'Pad 1', family: kit.pads[0]!.family, empty: true });
    expect(spokenPad(shown[8]!)).toBe('Pad 1, empty');
    expect(shown[9]).toMatchObject({ name: 'Pot', own: 'ready' });
    expect(shown[9]).not.toHaveProperty('empty');
    // There is no sound of the kit's to stand in for this one.
    expect(spokenPad(padsOn(kit, pads, new Set([9]))[9]!)).toBe(
      'Pot, not there: the pad is silent',
    );
  });

  it('keeps its number when there is no room for the word', () => {
    expect(numberApart('Something 12')).toEqual(['Something', '12']);
    expect(numberApart('My kick 2')).toEqual(['My kick', '2']);
    // A name that is a number, or has one in it, is one word.
    for (const name of ['808', 'Kick', 'Take2', '7 up', '12 34567']) {
      expect(numberApart(name)).toEqual([name, null]);
    }
  });

  it('is said with its bank where the pads of all banks are meant', () => {
    expect([0, 7, 8, 31].map(bankOf)).toEqual([0, 0, 1, 3]);
    expect(placeName(8)).toBe('bank 2, pad 1');
    expect(placeName(8, 8)).toBe('bank 2, pads 1 to 8');
    expect(placeName(6, 2)).toBe('bank 1, pads 7 and 8');
    expect(placeName(14, 4)).toBe('bank 2, pad 7 to bank 3, pad 2');
  });

  it('is counted by bank: which places have a sound', () => {
    const { pads } = changePad(defaultProject(), 9, own);
    const shown = padsOn(kit, pads, none);
    expect(soundsIn(shown, 0)).toEqual([true, true, true, true, true, true, true, true]);
    expect(soundsIn(shown, 1)).toEqual([false, true, false, false, false, false, false, false]);
  });

  it('is said for each bank', () => {
    const { pads } = changePad(defaultProject(), 9, own);
    const shown = padsOn(kit, pads, none);
    expect([0, 1, 2].map((bank) => bankLabel(shown, bank))).toEqual([
      'Bank 1, all pads have a sound',
      'Bank 2, 1 sound',
      'Bank 3, empty',
    ]);
  });
});
