/** What was measured of a song, said the way a person would say it. */
import type { Loudness, Master } from '@/engine/master/types';
import { LOUDNESS_TARGETS, type LoudnessTarget } from '@/studio/tracks/master';

/** A loudness that was asked for, with the gain it took and what it came to. */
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

/** From here on it is loud enough for streaming, give or take what nobody hears. */
const ENOUGH_LUFS = -14.5;

function verdict(lufs: number): string {
  if (lufs < ENOUGH_LUFS) return 'quieter than streaming';
  if (lufs <= -13.5) return 'right for streaming';
  if (lufs < -9.5) return 'louder than streaming needs';
  return lufs <= -8.5 ? 'loud' : 'very loud';
}

/** `match` is the one this reading came of: see heldMatch. */
export function readingWords(loudness: Loudness, match: Choice | null): string {
  const { integrated } = loudness;
  const target = LOUDNESS_TARGETS.find(({ id }) => id === match?.id);
  if (target && Math.abs(integrated - target.lufs) > NEAR_LU) {
    return `${sayLufs(integrated)}, as near to ${target.name} as it gets`;
  }
  return `${sayLufs(integrated)}, ${verdict(integrated)}`;
}

export function peakWords({ truePeakDb }: Loudness, master: Master): string {
  const peaks = `Peaks at ${signed(Number(truePeakDb.toFixed(1)))} dB`;
  if (master.on) {
    // As it is printed: what stands below the ceiling does not touch it.
    return truePeakDb >= master.ceilingDb - 0.05 ? `${peaks}, touching the ceiling` : peaks;
  }
  return truePeakDb > 0 ? `${peaks}, over the top` : peaks;
}

/** The match that the song's reading came of. The store gives a new reading to a song that has changed. */
export function heldMatch(loudness: Loudness | null, choices: readonly Choice[]): Choice | null {
  return choices.find(({ result }) => result === loudness) ?? null;
}

/** Which of the loudness chips is lit: an id of LOUDNESS_TARGETS, MIXED, or none. `choices` has the latest first. */
export function chosenTarget(
  master: Master,
  loudness: Loudness | null,
  choices: readonly Choice[],
): string | null {
  if (!master.on) return MIXED;
  if (loudness) {
    const met = LOUDNESS_TARGETS.find(
      ({ lufs }) => Math.abs(loudness.integrated - lufs) <= NEAR_LU,
    );
    const held = met ?? heldMatch(loudness, choices);
    if (held) return held.id;
  }
  // What was asked for is not said to be reached when nobody knows whether it still is.
  return master.gainDb === 0 && !choiceAt(master, choices) ? MIXED : null;
}

/** The match that left the gain where it is. One that was undone, or turned away from by hand, is none. */
const choiceAt = ({ gainDb }: Master, choices: readonly Choice[]) =>
  choices.find((choice) => choice.gainDb === gainDb);

/** The loudness the song was made to have, when it has changed since and is not known to have it still. */
export function matchAgain(
  master: Master,
  loudness: Loudness | null,
  choices: readonly Choice[],
): LoudnessTarget | null {
  const last = master.on ? choiceAt(master, choices) : undefined;
  if (!last || chosenTarget(master, loudness, choices) === last.id) return null;
  return LOUDNESS_TARGETS.find(({ id }) => id === last.id) ?? null;
}

/** Of a song whose loudness is not known: why that is. */
export function sinceWords(again: LoudnessTarget | null, before: boolean): string {
  if (again) return `The song has changed since it was matched to ${again.name}.`;
  return before ? 'The song has changed since it was measured.' : 'Not measured yet.';
}

interface ForExport {
  readonly master: Master;
  readonly loudness: Loudness | null;
  /** How loud the file is that has just been made. */
  readonly file: Loudness | null;
  readonly choices: readonly Choice[];
}

/** What the export sheet says of the master and of loudness, and what it offers to do about it. */
export function exportWords({ master, loudness, file, choices }: ForExport): {
  words: string[];
  offer: { readonly id: string; readonly label: string } | null;
} {
  const again = matchAgain(master, loudness, choices);
  const held = heldMatch(loudness, choices);
  const known = file ?? (master.on ? loudness : null);
  const words: string[] = [];
  if (master.on && !file) words.push('The master is on: the file is made with it.');
  if (known) {
    const is = file ? 'The file is' : 'The song is';
    words.push(`${is} ${readingWords(known, held)}. ${peakWords(known, master)}.`);
  }
  if (again) words.push(sinceWords(again, true));
  else if (master.on && !known) words.push('How loud the song is now is not known.');

  if (again) return { words, offer: { id: again.id, label: 'Match again' } };
  // Without a master it is always offered: near enough by chance, the peaks are still not held.
  const enough = master.on && known !== null && (held !== null || known.integrated >= ENOUGH_LUFS);
  return {
    words,
    offer: enough ? null : { id: 'streaming', label: 'Make it loud enough for streaming' },
  };
}
