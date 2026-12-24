import { clamp } from '@/lib/audio-math';
import { isKey, NoteKeeper, type Release } from './note-keeper';
import { DEFAULT_VELOCITY } from './types';
import type { KeysControl, SampleVoice, StruckNote } from './types';

/** Most notes that may ring at once; the oldest is faded out to make room. */
export const MAX_SAMPLE_NOTES = 40;
/** How much a soft touch takes away: about as much as it does from the piano. */
const TOUCH = 1.3;
/** Where a recording is come into part way, or begins in the middle of going round. */
const JOIN_SEC = 0.003;

const DAMPED: Release = { damped: true, releaseSec: 0.06, minHoldSec: 0.03 };
const RINGING: Release = { ...DAMPED, damped: false };

/**
 * One recording as an instrument: every key plays it at its own pitch, faster
 * for higher and slower for lower. It has no room of its own, since the
 * recording has brought one along.
 */
export class SampleKeys implements KeysControl<SampleVoice | null> {
  readonly output: GainNode;

  private readonly context: BaseAudioContext;
  private readonly notes: NoteKeeper;
  private sound: SampleVoice | null = null;

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.notes = new NoteKeeper(context, MAX_SAMPLE_NOTES);
    this.output = context.createGain();
    this.output.channelCount = 2;
    this.output.channelCountMode = 'explicit';
    this.output.channelInterpretation = 'speakers';
  }

  /** Null while there is no sound to play: then the keys are silent. */
  get voice(): SampleVoice | null {
    return this.sound;
  }

  setVoice(voice: SampleVoice | null): void {
    this.sound = voice;
  }

  noteOn(midi: number, velocity = DEFAULT_VELOCITY, when?: number, intoSec = 0): StruckNote | null {
    const { context, notes, sound } = this;
    if (!sound || !isKey(midi) || !(velocity > 0)) return null;
    const { buffer, loop } = sound;
    const rate = 2 ** ((midi - sound.rootMidi) / 12);
    const into = Math.max(0, intoSec) * rate;
    if (!loop && into >= buffer.duration) return null;
    const start = notes.timeOf(when);
    notes.makeRoom(midi, start);

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    const level = clamp(velocity, 0, 1) ** TOUCH;
    const gate = context.createGain();
    const riseSec = loop || into > 0 ? JOIN_SEC : 0;
    if (riseSec > 0) {
      gate.gain.value = 0;
      gate.gain.setValueAtTime(0, start);
      gate.gain.linearRampToValueAtTime(level, start + riseSec);
    } else {
      gate.gain.value = level;
    }
    source.connect(gate);
    gate.connect(this.output);

    const note = {
      midi,
      // One that goes round has no end of its own: something has to stop it.
      release: sound.held || loop ? DAMPED : RINGING,
      start,
      releaseAt: Infinity,
      endsAt: loop ? Infinity : start + (buffer.duration - into) / rate,
      pedalHeld: false,
      gate,
      level,
      riseSec,
      sources: [source],
      nodes: [source, gate],
    };
    source.start(start, loop ? into % buffer.duration : into);
    notes.keep(note);
    return note;
  }

  noteOff(midi: number, when?: number): void {
    this.notes.keyUp(midi, when);
  }

  setSustain(on: boolean): void {
    this.notes.setSustain(on);
  }

  endNote(note: StruckNote, when: number): void {
    this.notes.endNote(note, when);
  }

  silence(): void {
    this.notes.silence();
  }

  dispose(): void {
    this.notes.dispose();
    this.output.disconnect();
  }
}
