import { findStretches, sungNote } from './melody';
import type { PitchTrack } from './pitch';

/** A note as it was sung, in and out of tune. */
export interface SungNote {
  /** Where it lies in the recording. */
  readonly startSec: number;
  readonly lengthSec: number;
  /** 60 is middle C, with fractions: the middle of whatever the voice did in it. */
  readonly midi: number;
}

/**
 * The notes of a voice, one after the other, for somebody to take hold of and
 * move. Unlike `melodyNotes` it leaves them where they were sung.
 */
export function sungNotes(pitch: PitchTrack): SungNote[] {
  const { hopSec } = pitch;
  const { notes, voice } = findStretches(pitch);
  return notes.map((note) => ({
    startSec: note.from * hopSec,
    lengthSec: (note.to - note.from) * hopSec,
    midi: sungNote(voice, note),
  }));
}
