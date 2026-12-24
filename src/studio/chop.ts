/**
 * Cutting a recording into parts, one to a pad: a drum loop at its hits, a
 * phrase at its words, or anything into equal pieces. Cuts are places in the
 * recording in seconds, one more than there are parts: the last is the end.
 */
import type { PcmAudio } from '@/engine/core/types';
import { evenGain, MAX_PAD_NAME, MAX_PAD_SEC, MIN_PAD_SEC } from './pads';
import { DEFAULT_PAD_LEVEL, PAD_GROUPS, PLAIN_PAD, type OwnPad, type StudioProject } from './types';

/** A part shorter than this is no sound of its own. */
export const LEAST_PART_SEC = 0.03;
/** The quietest a part is made against the loudest, in fader travel, so that every pad is heard. */
const LEAST_LEVEL = 0.15;

/** The cuts for `parts` equal pieces of a stretch. */
export function evenCuts(startSec: number, endSec: number, parts: number): number[] {
  const count = Math.max(1, Math.round(parts));
  return Array.from({ length: count + 1 }, (_, i) =>
    i === count ? endSec : startSec + (i * (endSec - startSec)) / count,
  );
}

/** The cuts for a stretch where sounds begin in it. `hits` are counted from its start, as findHits has them. */
export function hitCuts(startSec: number, endSec: number, hits: readonly number[]): number[] {
  return tidyCuts([...hits.map((sec) => startSec + sec).filter((sec) => sec < endSec), endSec]);
}

/** In order, with nothing between two of them too short to be a part. Moved close to another, a cut is gone. */
export function tidyCuts(cuts: readonly number[]): number[] {
  const sorted = cuts.filter(Number.isFinite).sort((a, b) => a - b);
  const end = sorted.pop();
  if (end === undefined) return [];
  const kept: number[] = [];
  for (const cut of sorted) {
    if (cut < 0 || end - cut < LEAST_PART_SEC) continue;
    if (kept.length === 0 || cut - kept[kept.length - 1]! >= LEAST_PART_SEC) kept.push(cut);
  }
  return kept.length > 0 ? [...kept, end] : [];
}

/** "Loop 1", "Loop 2", the word cut short rather than the number. */
export function partName(name: string, index: number): string {
  const number = ` ${index + 1}`;
  return (name.trim() || 'Part').slice(0, MAX_PAD_NAME - number.length).trim() + number;
}

/** What of a pad's sound its parts take over. */
export type ChopSource = Pick<
  OwnPad,
  'takeId' | 'name' | 'lengthSec' | 'semitones' | 'reverse' | 'fitBeats'
>;

/** This near to a quarter of a beat a part was meant to last that long. */
const NEARLY = 0.03;

/** The beats a part has to last, for all of them together to go on fitting the tempo as the whole does. */
function shareOf({ fitBeats, lengthSec }: ChopSource, partSec: number): number | null {
  if (fitBeats === null) return null;
  const beats = (fitBeats * partSec) / lengthSec;
  const even = Math.round(beats * 4) / 4;
  return Math.abs(beats - even) <= NEARLY * even ? even : Math.round(beats * 1000) / 1000;
}

/** A group that no pad is in yet, so that the parts of one recording leave those of another alone. The one with the fewest when all are taken. */
export function freeGroup(pads: StudioProject['pads']): number {
  let best = 1;
  let fewest = Infinity;
  for (let group = 1; group <= PAD_GROUPS; group += 1) {
    const count = pads?.filter((pad) => pad?.group === group).length ?? 0;
    if (count < fewest) [best, fewest] = [group, count];
  }
  return best;
}

/**
 * The parts between the cuts as pads, all in one group, so that each cuts off
 * the one before. With the recording at hand they are as loud against each
 * other as they were in it: a quiet hat stays one, though alone on a pad it
 * would be brought up to the drum beside it. They are in the order they are
 * heard: of a sound that plays backwards the end comes first.
 */
export function chop(
  source: ChopSource,
  cuts: readonly number[],
  group: number,
  audio?: PcmAudio | null,
): OwnPad[] {
  const tidy = tidyCuts(cuts);
  const parts = tidy.slice(0, -1).map((startSec, i) => ({
    startSec,
    lengthSec: Math.min(MAX_PAD_SEC, Math.max(MIN_PAD_SEC, tidy[i + 1]! - startSec)),
  }));
  const { takeId, name, semitones, reverse } = source;
  if (reverse) parts.reverse();
  const gains = parts.map(({ startSec, lengthSec }) => {
    if (!audio) return 1;
    const [from, to] = [startSec, startSec + lengthSec].map((sec) =>
      Math.round(sec * audio.sampleRate),
    );
    const part = audio.channels.map((samples) => samples.subarray(from, to));
    return evenGain(part, audio.sampleRate);
  });
  // The loudest part needs the least to be as loud as the kit.
  const least = Math.min(...gains);
  return parts.map((part, i) => ({
    ...PLAIN_PAD,
    ...part,
    takeId,
    name: partName(name, i),
    semitones,
    level: Math.max(LEAST_LEVEL, DEFAULT_PAD_LEVEL * Math.sqrt(least / gains[i]!)),
    reverse,
    fitBeats: shareOf(source, part.lengthSec),
    group,
  }));
}
