/** Where a sung line stands in its panel, and where its notes can go. Pure, so it can be tested. */
import { clamp } from '@/lib/audio-math';
import { noteName } from '@/piano/notes';
import type { SungTake } from '@/state/tracks-types';
import { HIGHEST_NOTE, LOWEST_NOTE } from '@/studio/tracks/notes';
import { notesHeard } from '@/studio/tracks/sung';
import { secPerBeat } from '@/studio/tracks/time';
import type { AudioClip, AudioTrack, NotePin, Scale } from '@/studio/tracks/types';
import { pinOf, tunedNotes, type NoteSpan } from '@/studio/tracks/voice';
import type { PxWindow } from '../geometry';
import { middleOf, PITCH_HEIGHT, pitchTop, seeing } from '../roll/roll-geometry';

/** The notes a voice may go to, 0 (C) to 11 (B). Null for all twelve. */
export type Allowed = readonly number[] | null;

/** A sung note, as it is drawn and taken hold of. */
export interface VoiceBar {
  readonly key: string;
  readonly clipId: string;
  readonly takeId: string;
  /** Where it lies in its take: what a pin is put on. */
  readonly span: NoteSpan;
  /** The part of it that is heard, in beats from the start of the first clip. */
  readonly from: number;
  readonly to: number;
  /** Where that begins in the song. */
  readonly at: number;
  /** The pitch it was sung at. Null for one put by hand where no note is heard now. */
  readonly sung: number | null;
  /** The pitch it comes out at. */
  readonly goes: number;
  /** When it was put there by hand. */
  readonly pin: NotePin | null;
}

/** Rows to have free over the highest note, to drag it up into: as many as there is room for, and never fewer than the least. */
const MOST_ABOVE = 4.5;
const LEAST_ABOVE = 2;

/** How far down the rows the panel opens, for the notes that are in it. */
export function openingTop(pitches: readonly number[], room: number): number {
  const highest = Math.max(...pitches);
  const spare = room / PITCH_HEIGHT - (highest - Math.min(...pitches) + 1);
  const above = clamp(spare, LEAST_ABOVE, MOST_ABOVE) * PITCH_HEIGHT;
  return seeing(highest, middleOf(pitches, room), room, above);
}

const isAllowed = (midi: number, allowed: Allowed) =>
  allowed === null || allowed.length === 0 || allowed.includes(midi % 12);

/** The nearest note that is allowed, the lower of two as near. */
export function snapPitch(midi: number, allowed: Allowed): number {
  const at = clamp(midi, LOWEST_NOTE, HIGHEST_NOTE);
  let best = Math.round(at);
  let least = Infinity;
  for (let note = Math.floor(at) - 11; note <= at + 12; note += 1) {
    if (note < LOWEST_NOTE || note > HIGHEST_NOTE || !isAllowed(note, allowed)) continue;
    if (Math.abs(note - at) < least) {
      least = Math.abs(note - at);
      best = note;
    }
  }
  return best;
}

/** The next note up or down that is allowed. */
export function noteBeside(midi: number, allowed: Allowed, way: 1 | -1): number {
  // Hardly off a note is on it: the next one is a step away.
  let note = way > 0 ? Math.floor(midi + 0.05) + 1 : Math.ceil(midi - 0.05) - 1;
  for (; note >= LOWEST_NOTE && note <= HIGHEST_NOTE; note += way) {
    if (isAllowed(note, allowed)) return note;
  }
  return snapPitch(midi, allowed);
}

/** Where the tuning takes a note that nobody has moved. */
function tunedPitch(midi: number, { tuning }: AudioTrack, allowed: Allowed): number {
  if (!tuning.on) return midi;
  return midi + tuning.strength * (snapPitch(midi, allowed) - midi) + tuning.shift;
}

/** The notes sung in these clips, those that follow each other as one line. */
export function barsOf(
  clips: readonly AudioClip[],
  track: AudioTrack,
  takes: ReadonlyMap<string, SungTake>,
  scale: Scale | null,
  bpm: number,
): VoiceBar[] {
  const beatSec = secPerBeat(bpm);
  const start = clips[0]?.start ?? 0;
  const allowed = tunedNotes(track.tuning, scale);
  /** By take: the pins of its notes, wherever those are heard. */
  const known = new Map<string, ReadonlySet<NotePin | null>>();
  return clips.flatMap((clip) => {
    const take = takes.get(clip.takeId);
    if (!take) return [];
    const pins = track.pins[clip.takeId] ?? [];
    if (pins.length > 0 && !known.has(clip.takeId)) {
      known.set(clip.takeId, new Set(take.notes.map((note) => pinOf(track, clip.takeId, note))));
    }
    const bar = (span: NoteSpan, sung: number | null, pin: NotePin | null): VoiceBar => {
      const at = (sec: number) =>
        clip.start + clamp(sec - clip.offsetSec, 0, clip.lengthSec) / beatSec;
      const from = at(span.startSec);
      return {
        key: `${clip.id} ${span.startSec}`,
        clipId: clip.id,
        takeId: clip.takeId,
        span: { startSec: span.startSec, lengthSec: span.lengthSec },
        from: from - start,
        to: at(span.startSec + span.lengthSec) - start,
        at: from,
        sung,
        goes: pin?.midi ?? tunedPitch(sung ?? 0, track, allowed),
        pin,
      };
    };
    const bars = notesHeard(clip, take.notes).map((note) =>
      bar(note, note.midi, pinOf(track, clip.takeId, note)),
    );
    const lost = pins.filter((pin) => {
      const middle = pin.startSec + pin.lengthSec / 2;
      const heard = middle >= clip.offsetSec && middle < clip.offsetSec + clip.lengthSec;
      return heard && !known.get(clip.takeId)?.has(pin);
    });
    return [...bars, ...lost.map((pin) => bar(pin, null, pin))].sort((a, b) => a.from - b.from);
  });
}

/** Further than this from one moment to the next is another note, not a slide. */
const LEAP = 1.5;
/** Finer than this cannot be seen. */
const LEAST_PX = 1.5;

/**
 * The line the voice draws, wobbles and all, as the path of an SVG: `pxPerBeat`
 * across, the roll's rows down. Only what is in view, in px from the first clip.
 */
export function soundLine(
  clips: readonly AudioClip[],
  takes: ReadonlyMap<string, SungTake>,
  bpm: number,
  pxPerBeat: number,
  view: PxWindow,
): string {
  const pxPerSec = pxPerBeat / secPerBeat(bpm);
  const start = clips[0]?.start ?? 0;
  let path = '';
  for (const clip of clips) {
    const pitch = takes.get(clip.takeId)?.pitch;
    if (!pitch) continue;
    const { hz, hopSec } = pitch;
    const left = (clip.start - start) * pxPerBeat;
    const secAt = (px: number) => clip.offsetSec + (px - left) / pxPerSec;
    const from = Math.max(0, Math.ceil(Math.max(clip.offsetSec, secAt(view.from)) / hopSec));
    const end = Math.min(clip.offsetSec + clip.lengthSec, secAt(view.to));
    const to = Math.min(hz.length - 1, Math.floor(end / hopSec));
    const step = Math.max(1, Math.round(LEAST_PX / (hopSec * pxPerSec)));
    let last: number | null = null;
    // Counted from the start of the take, so that scrolling does not make the line shimmer.
    for (let f = Math.ceil(from / step) * step; f <= to; f += step) {
      const sung = hz[f]!;
      if (sung <= 0) {
        last = null;
        continue;
      }
      const midi = 69 + 12 * Math.log2(sung / 440);
      const x = left + (f * hopSec - clip.offsetSec) * pxPerSec;
      const y = pitchTop(midi) + PITCH_HEIGHT / 2;
      const joins = last !== null && Math.abs(midi - last) < LEAP;
      path += `${joins ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
      last = midi;
    }
  }
  return path;
}

/** Fewer cents than this off are nobody's business. */
const IN_TUNE_CENTS = 5;

/** "A3, 20 cents low". */
export function placeInWords(midi: number): string {
  const note = Math.round(midi);
  const cents = Math.round((midi - note) * 100);
  if (Math.abs(cents) < IN_TUNE_CENTS) return noteName(note);
  return `${noteName(note)}, ${Math.abs(cents)} cents ${cents > 0 ? 'high' : 'low'}`;
}
