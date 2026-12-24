import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import { STEPS_PER_BAR } from '@/engine/sequencer/types';
import { padFamily } from '@/studio';
import { PAD_ROLES } from '@/studio/types';
import type { DrumPattern, PadFamily, PadRole } from '@/studio/types';

export interface PictureRow {
  readonly family: PadFamily;
  /** Sixteen steps of the first bar: 0 is silent, up to 1 is the loudest hit on any pad in the row. */
  readonly steps: readonly number[];
  /** The colour of each step: that of the pad which is loudest there. */
  readonly colours: readonly PadFamily[];
}

/**
 * The rows of a loop's picture, top to bottom: hats, snare and clap, kick,
 * as they sit on a drum machine's grid and in most drum notation. The pads in
 * one row are merged, so a clap on the backbeat shows the same as a snare.
 * The person's own sounds are all in it, whatever they are: each in the row of
 * its pad's colour, and percussion, which has none, in the top one.
 */
const ROWS: readonly { family: PadFamily; roles: readonly PadRole[] }[] = [
  { family: 'hat', roles: ['closed-hat', 'open-hat'] },
  { family: 'snare', roles: ['snare', 'clap'] },
  { family: 'low', roles: ['kick'] },
];

function padsFor(roles: readonly PadRole[]): number[] {
  return PAD_ROLES.flatMap((pad, index) => (roles.includes(pad.role) ? [index] : []));
}

const OWN_PADS = Array.from({ length: PAD_COUNT - BANK_SIZE }, (_, index) => BANK_SIZE + index);

function rowOf(pad: number): PadFamily {
  const family = padFamily(pad);
  return family === 'perc' ? 'hat' : family;
}

const ROW_PADS = ROWS.map(({ family, roles }) => ({
  family,
  pads: [...padsFor(roles), ...OWN_PADS.filter((pad) => rowOf(pad) === family)],
}));

/** A small picture of a loop, drawn from its real first bar. */
export function loopPicture(pattern: DrumPattern): PictureRow[] {
  return ROW_PADS.map(({ family, pads }) => {
    const steps = new Array<number>(STEPS_PER_BAR).fill(0);
    const colours = new Array<PadFamily>(STEPS_PER_BAR).fill(family);
    for (const pad of pads) {
      for (let step = 0; step < STEPS_PER_BAR; step += 1) {
        const value = Math.min(1, pattern.lanes[pad]?.[step] ?? 0);
        if (value <= steps[step]!) continue;
        steps[step] = value;
        colours[step] = padFamily(pad);
      }
    }
    return { family, steps, colours };
  });
}

export interface SlotStatus {
  active: boolean;
  queued: boolean;
  playing: boolean;
  edited: boolean;
}

/** Screen-reader name of a loop tile: "Loop 3, Boom Bap, playing". */
export function loopSlotLabel(slot: number, name: string, status: SlotStatus): string {
  const parts = [`Loop ${slot + 1}`, name];
  if (status.active) parts.push(status.playing ? 'playing' : 'chosen');
  else if (status.queued) parts.push('plays next');
  if (status.edited) parts.push('changed');
  return parts.join(', ');
}
