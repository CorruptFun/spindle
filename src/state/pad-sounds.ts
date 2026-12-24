/**
 * What the pads sound like: the kit, with the person's own sounds in place of
 * some of it. The drum machine and the player of songs each have a bank of pads
 * and both ask here, so that a sound is made once, and only when something
 * about it has changed. An own sound is made aside: until it is there the pad
 * plays what it had of the same recording, or else the kit's sound, or nothing
 * in the banks that have none.
 *
 * A sound that fits the beat is made again for another tempo, but only once
 * that has settled: stretching takes a moment, and a tempo is found by sliding
 * past many. The banks play the one they have faster or slower until then, so
 * that it stays in time.
 */
import type { PcmAudio } from '@/engine/core/types';
import { heldOnce } from '@/engine/sampler/buffers';
import { PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { isSilentLane, KITS, mixLoop, renderKit, type StudioProject } from '@/studio';
import { catchBreath, cutPadAside } from '@/studio/pad-work';
import { padSettings } from '@/studio/pads';
import type { OwnPad, PadMode } from '@/studio/types';
import type { Job } from './song-files';

type Beat = Pick<StudioProject, 'kitId' | 'pads' | 'bpm'>;
type AudioOf = (takeId: string) => PcmAudio | null;

/** A tempo has settled when it has been the same for this long. */
const SETTLED_MS = 300;

interface Cut {
  readonly pad: OwnPad;
  readonly rate: number;
  /** The tempo it fits. Undefined for one that has nothing to do with it. */
  readonly bpm: number | undefined;
  /** Null when it could not be made. */
  readonly sound: PadSound | null;
  /** The same, with what the pad's settings have become since that need no new samples. */
  worn: { readonly mode: PadMode; readonly group: number; readonly sound: PadSound } | null;
}

let audioOf: AudioOf = () => null;
const listeners = new Set<() => void>();

let kit: { readonly id: string; readonly rate: number; readonly sounds: PadSound[] } | null = null;
let wanted: StudioProject['pads'];
let tempo: number | null = null;
/** The last tempo that settled. */
let settledTempo: number | null = null;
let settling: ReturnType<typeof setTimeout> | undefined;
let last: readonly (PadSound | null)[] = [];
const cuts: (Cut | null)[] = [];
const making = new Map<number, Promise<void>>();

/** Where the recordings are: null for one that is not in memory. */
export function readPadAudioFrom(source: AudioOf): void {
  audioOf = source;
}

/** Hear about it when the pads sound different, without the beat having changed: ask for them again then. */
export function onPadSounds(listener: () => void): void {
  listeners.add(listener);
}

/** A recording has been read into memory, or let go of. */
export function padAudioChanged(): void {
  for (const listener of listeners) listener();
}

/** Whether the same samples do for both. Being held, and the group, are only a matter of when they stop. */
function soundsTheSame(a: OwnPad, b: OwnPad): boolean {
  return (
    a.takeId === b.takeId &&
    a.startSec === b.startSec &&
    a.lengthSec === b.lengthSec &&
    a.semitones === b.semitones &&
    a.level === b.level &&
    a.reverse === b.reverse &&
    a.fitBeats === b.fitBeats &&
    (a.mode === 'loop') === (b.mode === 'loop')
  );
}

const tempoFor = (pad: OwnPad, bpm: number): number | undefined =>
  pad.fitBeats === null ? undefined : bpm;

/** Take note of the beat's tempo. Everybody asks again when it has settled. */
function watchTempo(bpm: number): void {
  if (bpm === tempo) return;
  const first = tempo === null;
  tempo = bpm;
  clearTimeout(settling);
  if (first || !wanted?.some((pad) => pad?.fitBeats)) {
    settledTempo = bpm;
    return;
  }
  settling = setTimeout(() => {
    settledTempo = bpm;
    padAudioChanged();
  }, SETTLED_MS);
}

/** What an own sound plays as just now. Null when that is the kit's. */
function madeFor(index: number, pad: OwnPad): PadSound | null {
  const cut = cuts[index];
  if (!cut?.sound || cut.pad.takeId !== pad.takeId) return null;
  if (cut.worn?.mode !== pad.mode || cut.worn.group !== pad.group) {
    cut.worn = { mode: pad.mode, group: pad.group, sound: wear(index, pad, cut.sound) };
  }
  return cut.worn.sound;
}

/** A sound with the settings of a pad. One that was not made to go round does not until it is. */
function wear(index: number, pad: OwnPad, { audio, loop, bpm }: PadSound): PadSound {
  const mode = loop ? 'loop' : pad.mode === 'loop' ? 'once' : pad.mode;
  const chokeGroup = kit?.sounds[index]?.chokeGroup;
  return {
    audio,
    ...(chokeGroup !== undefined && { chokeGroup }),
    ...padSettings({ ...pad, mode }),
    ...(bpm !== undefined && { bpm }),
  };
}

/** Make a pad's sound, one at a time: whoever is told of it asks again, and so sees what is newer still. */
function make(index: number, sampleRate: number): void {
  const pad = wanted?.[index];
  const audio = pad && !making.has(index) ? audioOf(pad.takeId) : null;
  if (!pad || !audio || tempo === null) return;
  const bpm = tempoFor(pad, tempo);
  const work = cutPadAside(pad, audio, sampleRate, bpm)
    .then(heldOnce)
    .catch(() => null)
    .then((sound) => {
      making.delete(index);
      cuts[index] = { pad, rate: sampleRate, bpm, sound, worn: null };
      padAudioChanged();
    });
  making.set(index, work);
}

/**
 * Every pad's sound, null for one that has none. The very same array, and in it
 * the same sounds, as long as nothing has changed.
 */
export function padSounds(
  { kitId, pads, bpm }: Beat,
  sampleRate: number,
): readonly (PadSound | null)[] {
  if (kit?.id !== kitId || kit.rate !== sampleRate) {
    kit = { id: kitId, rate: sampleRate, sounds: renderKit(knownKit(kitId), sampleRate) };
  }
  const { sounds } = kit;
  wanted = pads;
  watchTempo(bpm);
  const next = Array.from({ length: PAD_COUNT }, (_, index) => {
    const pad = pads?.[index];
    if (!pad) {
      cuts[index] = null;
      return sounds[index] ?? null;
    }
    const cut = cuts[index];
    const isNew = !cut || !soundsTheSame(cut.pad, pad);
    // Not made again while the tempo is on its way to another.
    const isOff = cut?.bpm !== tempoFor(pad, bpm) && bpm === settledTempo;
    if (isNew || isOff) make(index, sampleRate);
    return madeFor(index, pad) ?? sounds[index] ?? null;
  });
  if (next.length !== last.length || next.some((sound, index) => sound !== last[index])) {
    last = next;
  }
  return last;
}

/** Pads that play the kit's sound, or none, because their own is not there: not yet, or it cannot be read. */
export function missingPads({ pads }: Beat): ReadonlySet<number> {
  const missing = new Set<number>();
  pads?.forEach((pad, index) => {
    if (pad && !madeFor(index, pad)) missing.add(index);
  });
  return missing;
}

/** Resolves once a pad plays what it was last told to, as far as that can be. */
export async function padSettled(index: number): Promise<void> {
  for (let work = making.get(index); work; work = making.get(index)) await work;
}

/** The pads' sounds for a file, being made. */
export interface PadsForFile extends Job<(PadSound | null)[]> {
  /** How many of them have to be. The others are there. */
  readonly toMake: number;
}

/**
 * Every pad's sound for a file, at the rate of the file. What the pads play
 * just now is taken where it is the same, which it is unless the file has
 * another rate. The others are made aside, one after another. Own sounds that
 * are never played are left out: null. `struck` are the pads that are; without
 * it, those in any loop of the beat.
 */
export function renderPadsAt(
  beat: StudioProject,
  sampleRate: number,
  struck?: ReadonlySet<number>,
): PadsForFile {
  const { kitId, pads, bpm, slots } = beat;
  const kitSounds = renderKit(knownKit(kitId), sampleRate);
  const mixes = struck ? [] : slots.map(mixLoop);
  const isPlayed = (index: number): boolean =>
    struck?.has(index) ?? mixes.some(({ lanes }) => !isSilentLane(lanes[index]!));
  /** What a pad plays just now, when that is what the file needs. */
  const thereFor = (index: number, pad: OwnPad): PadSound | null => {
    const cut = cuts[index];
    const same =
      cut?.rate === sampleRate && cut.bpm === tempoFor(pad, bpm) && soundsTheSame(cut.pad, pad);
    return same ? madeFor(index, pad) : null;
  };
  const sounds = Array.from({ length: PAD_COUNT }, (_, index) => kitSounds[index] ?? null);
  // The recordings are taken now: they may be let go of before their turn comes.
  const missing: { readonly index: number; readonly pad: OwnPad; readonly audio: PcmAudio }[] = [];
  pads?.forEach((pad, index) => {
    if (!pad || !isPlayed(index)) return;
    const there = thereFor(index, pad);
    const audio = there ? null : audioOf(pad.takeId);
    if (there) sounds[index] = there;
    else if (audio) missing.push({ index, pad, audio });
  });
  let made = 0;
  let cancelled = false;

  const makeAll = async (): Promise<(PadSound | null)[]> => {
    for (const { index, pad, audio } of missing) {
      await catchBreath();
      // Perhaps the very same is being made for the pads.
      if (kit?.rate === sampleRate) await making.get(index);
      if (cancelled) throw new Error('Not wanted any more');
      sounds[index] = thereFor(index, pad) ?? {
        ...kitSounds[index],
        ...(await cutPadAside(pad, audio, sampleRate, tempoFor(pad, bpm))),
      };
      made += 1;
    }
    if (cancelled) throw new Error('Not wanted any more');
    return sounds;
  };

  return {
    toMake: missing.length,
    done: makeAll(),
    progress: () => (missing.length === 0 ? 1 : made / missing.length),
    cancel: () => void (cancelled = true),
  };
}

function knownKit(kitId: string): string {
  return KITS.some((known) => known.id === kitId) ? kitId : KITS[0]!.id;
}
