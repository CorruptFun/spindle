/** Choosing how a recording is cut up: the cuts as they are moved about, and the pads the parts go to. */
import type { Hits } from '@/analysis/hits';
import { BANK_COUNT, BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import { clamp } from '@/lib/audio-math';
import { hitCuts, LEAST_PART_SEC } from '@/studio/chop';
import { nextFreeRow } from '@/studio/pads';
import type { StudioProject } from '@/studio/types';

/** As many as the banks of own sounds have pads. */
export const MAX_PARTS = PAD_COUNT - BANK_SIZE;
/** How finely the sensitivity is gone through for every number of parts there can be. */
const SENSITIVITIES = 60;

/**
 * The cuts at the hits, once for each number of parts, from the fewest: a
 * slider over them changes something at every step. `hits` counts from the
 * start of the stretch.
 */
export function choicesOfHits(
  hits: Hits,
  startSec: number,
  endSec: number,
): readonly (readonly number[])[] {
  const choices = new Map<number, readonly number[]>();
  for (let i = 0; i <= SENSITIVITIES; i += 1) {
    const cuts = hitCuts(startSec, endSec, hits(i / SENSITIVITIES));
    const parts = cuts.length - 1;
    if (parts >= 1 && parts <= MAX_PARTS && !choices.has(parts)) choices.set(parts, cuts);
  }
  if (choices.size === 0) return [[startSec, endSec]];
  return [...choices].sort(([a], [b]) => a - b).map(([, cuts]) => cuts);
}

/** Hits this close to the quietest are as quiet as it. */
const AS_QUIET = 1.15;
/** What of a sound tells how loud its hit is. */
const HIT_SEC = 0.08;

/** The loudest there is just after a cut. */
export function loudAfter(
  channels: readonly Float32Array[],
  sampleRate: number,
  sec: number,
): number {
  let loudest = 0;
  const from = Math.max(0, Math.round(sec * sampleRate));
  for (const samples of channels) {
    const to = Math.min(samples.length, from + Math.round(HIT_SEC * sampleRate));
    for (let i = from; i < to; i += 1) loudest = Math.max(loudest, Math.abs(samples[i]!));
  }
  return loudest;
}

/**
 * The choices, and before them those with fewer parts than there are clear
 * hits, down to two: the quietest hit goes into the part before it, then the
 * next. Of hits as quiet as each other it is the one that leaves the shorter
 * part, so that eight in a row become four pairs.
 */
export function withFewerParts(
  choices: readonly (readonly number[])[],
  loudAt: (sec: number) => number,
): readonly (readonly number[])[] {
  const all = [...choices];
  let cuts = all[0] ?? [];
  while (cuts.length > 3) {
    const inner = cuts.slice(1, -1).map((sec, i) => ({
      index: i + 1,
      loud: loudAt(sec),
      left: cuts[i + 2]! - cuts[i]!,
    }));
    const limit = Math.min(...inner.map(({ loud }) => loud)) * AS_QUIET;
    const quiet = inner.filter(({ loud }) => loud <= limit);
    // The end of a recording is rarely on the beat to the hair.
    const least = Math.min(...quiet.map(({ left }) => left)) * 1.01;
    const { index } = quiet.find(({ left }) => left <= least)!;
    cuts = cuts.filter((_, i) => i !== index);
    all.unshift(cuts);
  }
  return all;
}

/** A cut at another place, as far as the ones beside it and the ends of the recording leave room. */
export function moveCut(
  cuts: readonly number[],
  index: number,
  toSec: number,
  leastSec: number,
  mostSec: number,
): number[] {
  const before = cuts[index - 1];
  const after = cuts[index + 1];
  const least = before === undefined ? leastSec : before + LEAST_PART_SEC;
  const most = after === undefined ? mostSec : after - LEAST_PART_SEC;
  return cuts.map((cut, i) => (i === index ? clamp(toSec, least, Math.max(least, most)) : cut));
}

/** One part made two. The same cuts when it is too short for that. */
export function addCut(cuts: readonly number[], part: number): readonly number[] {
  const [from, to] = [cuts[part], cuts[part + 1]];
  if (from === undefined || to === undefined || to - from < 2 * LEAST_PART_SEC) return cuts;
  return [...cuts.slice(0, part + 1), (from + to) / 2, ...cuts.slice(part + 1)];
}

/** Two parts made one, or at either end the outer part left out. */
export function removeCut(cuts: readonly number[], index: number): readonly number[] {
  return cuts.length <= 2 ? cuts : cuts.filter((_, i) => i !== index);
}

export function nearestCut(cuts: readonly number[], sec: number): number {
  let nearest = 0;
  cuts.forEach((cut, i) => {
    if (Math.abs(cut - sec) < Math.abs(cuts[nearest]! - sec)) nearest = i;
  });
  return nearest;
}

export function partAt(cuts: readonly number[], sec: number): number | null {
  const next = cuts.findIndex((cut) => cut > sec);
  return next <= 0 ? null : next - 1;
}

/**
 * The first pad for this many parts. Best is a place in one bank where nothing
 * is, so that they are all under the hand at once; more than a bank holds begin
 * with one. With no room left it is where the fewest sounds would have to go,
 * which has to be asked about, and not that of the sound being cut up (`source`)
 * unless there is no other.
 */
export function rowFor(
  pads: StudioProject['pads'],
  bank: number,
  count: number,
  source: number | null = null,
): number {
  const isFree = (first: number): boolean => namesOnPads(pads, first, count).length === 0;
  const shown = Math.max(1, bank);
  const banks = Array.from(
    { length: BANK_COUNT - 1 },
    (_, i) => ((shown - 1 + i) % (BANK_COUNT - 1)) + 1,
  );
  for (const each of banks) {
    const places = Math.max(1, BANK_SIZE - count + 1);
    for (let place = 0; place < places; place += 1) {
      const first = each * BANK_SIZE + place;
      if (first + count <= PAD_COUNT && isFree(first)) return first;
    }
  }
  const free = nextFreeRow(pads, bank, count);
  if (free !== null) return free;

  /** What speaks against a place, the worst first. */
  const against = (first: number): readonly number[] => {
    const last = first + count - 1;
    const isSplit =
      count > BANK_SIZE
        ? first % BANK_SIZE !== 0
        : Math.floor(first / BANK_SIZE) !== Math.floor(last / BANK_SIZE);
    return [
      source !== null && source >= first && source <= last ? 1 : 0,
      namesOnPads(pads, first, count).length,
      isSplit ? 1 : 0,
      Math.abs(first - shown * BANK_SIZE),
    ];
  };
  let [best, least] = [BANK_SIZE, against(BANK_SIZE)];
  for (let first = BANK_SIZE + 1; first + count <= PAD_COUNT; first += 1) {
    const each = against(first);
    const differs = each.findIndex((much, i) => much !== least[i]);
    if (differs >= 0 && each[differs]! < least[differs]!) [best, least] = [first, each];
  }
  return best;
}

/** What the person has on these pads now. */
export function namesOnPads(pads: StudioProject['pads'], first: number, count: number): string[] {
  return (pads ?? []).slice(first, first + count).flatMap((own) => (own ? [own.name] : []));
}
