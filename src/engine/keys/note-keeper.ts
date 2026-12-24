import type { StruckNote } from './types';

/** A stolen note, a note struck again, or silence() fades this fast: short, but not a click. */
const CUT_SEC = 0.03;
/** The lowest and highest notes a piano has. Anything outside is not a key. */
const LOWEST_NOTE = 21;
const HIGHEST_NOTE = 108;

export function isKey(midi: number): boolean {
  return Number.isInteger(midi) && midi >= LOWEST_NOTE && midi <= HIGHEST_NOTE;
}

/** What becomes of a note when its key comes up. */
export interface Release {
  /** Lifting the key stops the note. False for sounds that ring until they are over. */
  readonly damped: boolean;
  /** How long a damped note takes to fall silent. */
  readonly releaseSec: number;
  /** A note lasts at least this long, however short the tap. */
  readonly minHoldSec: number;
}

export interface SoundingNote extends StruckNote {
  readonly release: Release;
  /** When the note starts on the audio clock. */
  readonly start: number;
  /** When a fade-out begins; Infinity while none is planned. */
  releaseAt: number;
  /** When the note is silent by itself or by its fade. Infinity for a held, sustaining one. */
  endsAt: number;
  /** Its key is up, and only the pedal is keeping it. */
  pedalHeld: boolean;
  /** At `level` while the note lives; faded to 0 to end it. */
  readonly gate: GainNode;
  readonly level: number;
  /** How long the gate takes to open, in a straight line from the start. 0 when it stands open. */
  readonly riseSec: number;
  readonly sources: readonly AudioScheduledSourceNode[];
  readonly nodes: readonly AudioNode[];
}

/**
 * Which notes are sounding, and how each one ends: its key comes up, the same
 * key is struck again, or there are too many. The same for every instrument,
 * whatever its notes are made of.
 */
export class NoteKeeper {
  private readonly context: BaseAudioContext;
  private readonly most: number;
  /** Oldest first. Notes leave the list when they end. */
  private readonly notes: SoundingNote[] = [];
  private sustain = false;

  /** With `most` notes ringing, the oldest is faded out to make room for another. */
  constructor(context: BaseAudioContext, most: number) {
    this.context = context;
    this.most = most;
  }

  /** The time asked for, or now when that is over or was not said. */
  timeOf(when: number | undefined): number {
    const now = this.context.currentTime;
    return when !== undefined && Number.isFinite(when) ? Math.max(when, now) : now;
  }

  /** A key is about to be struck. */
  makeRoom(midi: number, start: number): void {
    // The same key struck again: the string is hit afresh, not doubled.
    for (const note of this.notes) {
      if (note.midi === midi && note.start <= start && note.endsAt > start) this.cut(note, start);
    }
    let ringing = 0;
    let oldest: SoundingNote | null = null;
    for (const note of this.notes) {
      if (note.start > start || note.endsAt <= start || note.releaseAt <= start) continue;
      ringing += 1;
      if (!oldest || note.start < oldest.start) oldest = note;
    }
    if (oldest && ringing >= this.most) this.cut(oldest, start);
  }

  /** Look after a note whose sources have been told to start. */
  keep(note: SoundingNote): void {
    this.notes.push(note);
    const [first] = note.sources;
    if (first) {
      first.onended = () => {
        for (const node of note.nodes) node.disconnect();
        const index = this.notes.indexOf(note);
        if (index >= 0) this.notes.splice(index, 1);
      };
    }
    // A sound that ends by itself does so; nothing has to remember to stop it.
    if (note.endsAt !== Infinity) stop(note, note.endsAt);
  }

  keyUp(midi: number, when?: number): void {
    const at = this.timeOf(when);
    for (const note of this.notes) {
      if (note.midi !== midi || note.start > at) continue;
      if (note.releaseAt !== Infinity || note.pedalHeld) continue;
      if (this.sustain) note.pedalHeld = true;
      else this.letGo(note, at);
    }
  }

  setSustain(on: boolean): void {
    if (this.sustain === on) return;
    this.sustain = on;
    if (on) return;
    // The pedal comes up: every note it alone was holding is damped.
    const now = this.context.currentTime;
    for (const note of this.notes) {
      if (!note.pedalHeld) continue;
      note.pedalHeld = false;
      this.letGo(note, now);
    }
  }

  endNote(struck: StruckNote, when: number): void {
    const note = this.notes.find((each) => each === struck);
    if (!note || note.endsAt <= when) return;
    if (note.start >= when) this.cut(note, when);
    else if (note.release.damped && note.releaseAt > when) {
      note.pedalHeld = false;
      this.fade(note, when, note.release.releaseSec);
    }
  }

  silence(): void {
    const now = this.context.currentTime;
    for (const note of [...this.notes]) this.cut(note, now);
  }

  dispose(): void {
    for (const note of this.notes) {
      for (const source of note.sources) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // Already stopped.
        }
      }
      for (const node of note.nodes) node.disconnect();
    }
    this.notes.length = 0;
  }

  /** The key came up: damp the note, though never before it has had time to be heard. */
  private letGo(note: SoundingNote, at: number): void {
    const { damped, minHoldSec, releaseSec } = note.release;
    if (!damped || note.releaseAt !== Infinity) return;
    const from = Math.max(at, note.start + minHoldSec);
    if (from >= note.endsAt) return;
    this.fade(note, from, releaseSec);
  }

  /** End a note quickly from `at`. One that would only start then never sounds. */
  private cut(note: SoundingNote, at: number): void {
    if (note.start >= at) {
      note.releaseAt = at;
      note.endsAt = at;
      stop(note, at);
      return;
    }
    // Already on its way out sooner than this would manage: leave it.
    if (note.endsAt <= at + CUT_SEC) return;
    this.fade(note, at, CUT_SEC);
  }

  private fade(note: SoundingNote, at: number, overSec: number): void {
    const { gain } = note.gate;
    if (note.releaseAt !== Infinity) {
      // A fade is already drawn on the gate. Where it has begun, its level is unknown and it is
      // on its way out anyway; where it is still to come, this one replaces it.
      if (note.releaseAt <= at) return;
      gain.cancelScheduledValues(at);
    }
    note.releaseAt = at;
    note.endsAt = at + overSec;
    if (at < note.start + note.riseSec) {
      // Still on its way in: that ends here.
      gain.cancelScheduledValues(at);
      gain.linearRampToValueAtTime((note.level * (at - note.start)) / note.riseSec, at);
    } else {
      gain.setValueAtTime(note.level, at);
    }
    gain.linearRampToValueAtTime(0, at + overSec);
    stop(note, at + overSec);
  }
}

function stop(note: SoundingNote, at: number): void {
  for (const source of note.sources) {
    try {
      source.stop(at);
    } catch {
      // Already stopped.
    }
  }
}
