/**
 * What the pads sound like: the kit, with the person's own sounds in place of
 * some of it. The drum machine and the player of songs each have a bank of pads
 * and both ask here, so that a sound is made once, and only when something
 * about it has changed. An own sound is made aside: until it is there the pad
 * plays what it had of the same recording, or else the kit's sound.
 */
import type { PcmAudio } from '@/engine/core/types';
import type { PadSound } from '@/engine/sampler/types';
import { KITS, renderKit, type StudioProject } from '@/studio';
import { cutPadAside } from '@/studio/pad-work';
import { renderPads } from '@/studio/pads';
import type { OwnPad } from '@/studio/types';

type Beat = Pick<StudioProject, 'kitId' | 'pads'>;
type AudioOf = (takeId: string) => PcmAudio | null;

interface Cut {
  readonly pad: OwnPad;
  /** Null when it could not be made. */
  readonly sound: PadSound | null;
}

let audioOf: AudioOf = () => null;
const listeners = new Set<() => void>();

let kit: { readonly id: string; readonly rate: number; readonly sounds: PadSound[] } | null = null;
let wanted: StudioProject['pads'];
let last: readonly PadSound[] = [];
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

function soundsTheSame(a: OwnPad, b: OwnPad): boolean {
  return (
    a.takeId === b.takeId &&
    a.startSec === b.startSec &&
    a.lengthSec === b.lengthSec &&
    a.semitones === b.semitones &&
    a.level === b.level
  );
}

/** What an own sound plays as just now. Null when that is the kit's. */
function madeFor(index: number, pad: OwnPad): PadSound | null {
  const cut = cuts[index];
  return cut?.pad.takeId === pad.takeId ? cut.sound : null;
}

/** Make a pad's sound, one at a time: whoever is told of it asks again, and so sees what is newer still. */
function make(index: number, sampleRate: number): void {
  const pad = wanted?.[index];
  const audio = pad && !making.has(index) ? audioOf(pad.takeId) : null;
  if (!pad || !audio) return;
  const work = cutPadAside(pad, audio, sampleRate)
    .catch(() => null)
    .then((sound) => {
      making.delete(index);
      cuts[index] = { pad, sound: sound && { ...kit?.sounds[index], ...sound } };
      padAudioChanged();
    });
  making.set(index, work);
}

/** Every pad's sound. The very same array, and in it the same sounds, as long as nothing has changed. */
export function padSounds({ kitId, pads }: Beat, sampleRate: number): readonly PadSound[] {
  if (kit?.id !== kitId || kit.rate !== sampleRate) {
    kit = { id: kitId, rate: sampleRate, sounds: renderKit(knownKit(kitId), sampleRate) };
  }
  wanted = pads;
  const next = kit.sounds.map((sound, index) => {
    const pad = pads?.[index];
    if (!pad) {
      cuts[index] = null;
      return sound;
    }
    const cut = cuts[index];
    if (!cut || !soundsTheSame(cut.pad, pad)) make(index, sampleRate);
    return madeFor(index, pad) ?? sound;
  });
  if (next.length !== last.length || next.some((sound, index) => sound !== last[index])) {
    last = next;
  }
  return last;
}

/** Pads that play the kit's sound because their own is not there: not yet, or it cannot be read. */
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

/** Every pad's sound for a file, at the rate of the file. */
export function renderPadsAt({ kitId, pads }: Beat, sampleRate: number): PadSound[] {
  return renderPads(knownKit(kitId), pads, audioOf, sampleRate);
}

function knownKit(kitId: string): string {
  return KITS.some((known) => known.id === kitId) ? kitId : KITS[0]!.id;
}
