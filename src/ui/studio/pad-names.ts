import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import { padFamily } from '@/studio';
import type { KitMeta, PadInfo, StudioProject } from '@/studio/types';

export interface NamedPad extends PadInfo {
  /** The person's own sound is on it: there to be played, or not (yet). Left out for the kit's. */
  readonly own?: 'ready' | 'missing';
  /** A pad for a sound of one's own, with nothing on it. */
  readonly empty?: true;
  /** There is no sound of the kit's behind it. */
  readonly bare?: true;
}

/**
 * What stands on every pad of every bank: its name in the kit, or the one of
 * the person's own sound. The kit has the first bank; the others are empty
 * until something is put on them.
 */
export function padsOn(
  kit: KitMeta,
  own: StudioProject['pads'],
  missing: ReadonlySet<number>,
): readonly NamedPad[] {
  return Array.from({ length: PAD_COUNT }, (_, index): NamedPad => {
    const place = kit.pads[index % BANK_SIZE]!;
    const sound = own?.[index];
    const pad: NamedPad =
      index < BANK_SIZE
        ? place
        : {
            role: place.role,
            family: padFamily(index),
            name: `Pad ${(index % BANK_SIZE) + 1}`,
            bare: true,
          };
    if (sound) return { ...pad, name: sound.name, own: missing.has(index) ? 'missing' : 'ready' };
    return pad.bare ? { ...pad, empty: true } : pad;
  });
}

export function spokenPad({ name, own, empty, bare }: NamedPad): string {
  if (empty) return `${name}, empty`;
  if (own === 'missing') {
    return `${name}, not there: ${bare ? 'the pad is silent' : 'the kit’s sound plays'}`;
  }
  return own ? `${name}, your own sound` : name;
}

/** "Break 12" as its word and its number, which is what tells the parts of one sound apart. */
export function numberApart(name: string): readonly [word: string, number: string | null] {
  const [, word, number] = /^(.*\D)\s+(\d{1,3})$/.exec(name) ?? [];
  return word !== undefined && number !== undefined ? [word, number] : [name, null];
}

export function bankOf(pad: number): number {
  return Math.floor(pad / BANK_SIZE);
}

/** Which places of a bank have a sound. */
export function soundsIn(pads: readonly NamedPad[], bank: number): readonly boolean[] {
  return pads.slice(bank * BANK_SIZE, (bank + 1) * BANK_SIZE).map((pad) => !pad.empty);
}

/** Where a pad is, or a row of them: "bank 2, pads 1 to 4". */
export function placeName(pad: number, count = 1): string {
  const last = pad + count - 1;
  const at = (which: number): string => `bank ${bankOf(which) + 1}, pad ${(which % BANK_SIZE) + 1}`;
  if (count <= 1) return at(pad);
  if (bankOf(pad) !== bankOf(last)) return `${at(pad)} to ${at(last)}`;
  const from = (pad % BANK_SIZE) + 1;
  return `bank ${bankOf(pad) + 1}, pads ${from} ${count === 2 ? 'and' : 'to'} ${(last % BANK_SIZE) + 1}`;
}

/** Screen-reader name of a bank: "Bank 1, all pads have a sound", "Bank 2, 3 sounds". */
export function bankLabel(pads: readonly NamedPad[], bank: number): string {
  const count = soundsIn(pads, bank).filter(Boolean).length;
  const what =
    count === 0
      ? 'empty'
      : count === BANK_SIZE
        ? 'all pads have a sound'
        : `${count} ${count === 1 ? 'sound' : 'sounds'}`;
  return `Bank ${bank + 1}, ${what}`;
}
