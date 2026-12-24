/** What was measured of a song, said the way a person would say it. */
import type { Loudness, Master } from '@/engine/master/types';
import { LOUDNESS_TARGETS } from '@/studio/tracks/master';

/** The loudness last asked for, with the gain it took and what it came to. */
export interface Choice {
  readonly id: string;
  readonly gainDb: number;
  readonly result: Loudness;
}

export const MIXED = 'mixed';
/** As the store does: closer than this to what was asked for, it is what was asked for. */
const NEAR_LU = 0.3;

const signed = (value: number) =>
  `${value < 0 ? '−' : value > 0 ? '+' : ''}${Math.abs(value).toFixed(1)}`;

export const sayLufs = (lufs: number) => `${signed(Math.min(lufs, 0))} LUFS`;

function verdict(lufs: number): string {
  if (lufs < -14.5) return 'quieter than streaming';
  if (lufs <= -13.5) return 'right for streaming';
  if (lufs < -9.5) return 'louder than streaming needs';
  return lufs <= -8.5 ? 'loud' : 'very loud';
}

export function readingWords(loudness: Loudness, choice: Choice | null): string {
  const { integrated } = loudness;
  const target = LOUDNESS_TARGETS.find(({ id }) => id === choice?.id);
  if (target && choice?.result === loudness && Math.abs(integrated - target.lufs) > NEAR_LU) {
    return `${sayLufs(integrated)}, as near to ${target.name} as it gets`;
  }
  return `${sayLufs(integrated)}, ${verdict(integrated)}`;
}

export function peakWords({ truePeakDb }: Loudness, master: Master): string {
  const peaks = `Peaks at ${signed(Number(truePeakDb.toFixed(1)))} dB`;
  if (master.on) {
    return truePeakDb >= master.ceilingDb - 0.3 ? `${peaks}, touching the ceiling` : peaks;
  }
  return truePeakDb > 0 ? `${peaks}, over the top` : peaks;
}

/** Which of the loudness chips is lit: an id of LOUDNESS_TARGETS, MIXED, or none. */
export function chosenTarget(
  master: Master,
  loudness: Loudness | null,
  choice: Choice | null,
): string | null {
  if (!master.on) return MIXED;
  if (loudness) {
    const met = LOUDNESS_TARGETS.find(
      ({ lufs }) => Math.abs(loudness.integrated - lufs) <= NEAR_LU,
    );
    if (met) return met.id;
  }
  if (choice && choice.gainDb === master.gainDb) return choice.id;
  return master.gainDb === 0 ? MIXED : null;
}
