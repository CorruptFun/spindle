import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { DEFAULT_VELOCITY, type KeysVoiceId } from '@/engine/keys/types';
import { findLesson, noteCount, timelineOf, waitingNotes } from '@/piano';
import { readKept, usePiano } from './piano';

/**
 * A stand-in for the audio engine: it writes down what the keyboard was asked
 * to play, on a clock the test sets, and makes no sound.
 */
function standIn() {
  const heard = {
    on: [] as { midi: number; velocity: number; when: number | undefined }[],
    off: [] as { midi: number; when: number | undefined }[],
    sustain: false,
    silenced: 0,
    voice: 'piano' as KeysVoiceId,
    level: -1,
    now: 10,
  };
  const engine = {
    context: {
      get currentTime() {
        return heard.now;
      },
    },
    mixer: {
      setKeysLevel(level: number) {
        heard.level = level;
      },
    },
    keys: {
      get voice() {
        return heard.voice;
      },
      setVoice(voice: KeysVoiceId) {
        heard.voice = voice;
      },
      noteOn(midi: number, velocity: number, when?: number) {
        heard.on.push({ midi, velocity, when });
      },
      noteOff(midi: number, when?: number) {
        heard.off.push({ midi, when });
      },
      setSustain(on: boolean) {
        heard.sustain = on;
      },
      silence() {
        heard.silenced += 1;
      },
    },
    resume: () => Promise.resolve(),
  } as unknown as AudioEngine;
  return { engine, heard };
}

const { engine, heard } = standIn();
const piano = () => usePiano.getState();

/** Play a lesson's lit keys one after another, right to the end. */
function playThrough(): void {
  for (let guard = 0; guard < 500; guard += 1) {
    const { lessonId, follow } = piano();
    const lesson = findLesson(lessonId);
    if (!lesson || !follow || follow.done) return;
    const [next] = waitingNotes(lesson, follow);
    if (!next) return;
    piano().keyDown(next.midi);
    piano().keyUp(next.midi);
  }
}

beforeAll(() => {
  piano().attach(engine);
});

beforeEach(() => {
  piano().stop();
  usePiano.setState({
    voice: 'piano',
    sustain: false,
    noteNames: true,
    shift: 0,
    stars: {},
    lessonId: null,
    follow: null,
    listenStart: null,
    finished: null,
  });
  engine.keys.setVoice('piano');
  engine.keys.setSustain(false);
  heard.on.length = 0;
  heard.off.length = 0;
  heard.silenced = 0;
  heard.now = 10;
});

describe('just playing', () => {
  it('sets the keyboard up when the engine arrives', () => {
    expect(heard.level).toBeGreaterThan(0);
    expect(heard.level).toBeLessThanOrEqual(1);
  });

  it('sounds a key at once when it goes down, and lets it go when it comes up', () => {
    piano().keyDown(60);
    piano().keyUp(60);
    expect(heard.on).toEqual([{ midi: 60, velocity: DEFAULT_VELOCITY, when: undefined }]);
    expect(heard.off).toEqual([{ midi: 60, when: undefined }]);
  });

  it('passes on how hard a MIDI key was struck', () => {
    piano().keyDown(64, 0.3);
    expect(heard.on[0]).toMatchObject({ midi: 64, velocity: 0.3 });
  });

  it('changes the sound, and ignores one it has never heard of', () => {
    piano().setVoice('bells');
    expect(piano().voice).toBe('bells');
    expect(heard.voice).toBe('bells');
    piano().setVoice('kazoo' as KeysVoiceId);
    expect(piano().voice).toBe('bells');
  });

  it('holds notes with the sustain switch, and lets go of it when the switch leaves the screen', () => {
    piano().toggleSustain();
    expect(piano().sustain).toBe(true);
    expect(heard.sustain).toBe(true);
    piano().dropSustain();
    expect(piano().sustain).toBe(false);
    expect(heard.sustain).toBe(false);
  });

  it('moves the keyboard by octaves, within its limits', () => {
    piano().shiftOctave(1);
    piano().shiftOctave(1);
    piano().shiftOctave(1);
    expect(piano().shift).toBe(2);
    for (let press = 0; press < 6; press += 1) piano().shiftOctave(-1);
    expect(piano().shift).toBe(-2);
  });

  it('silences the keys when the room leaves the screen', () => {
    piano().stop();
    expect(heard.silenced).toBe(1);
  });
});

describe('following a lesson', () => {
  it('starts at the first key, and goes back to just playing when asked', () => {
    piano().pickLesson('twinkle-twinkle');
    expect(piano().lessonId).toBe('twinkle-twinkle');
    expect(piano().follow).toMatchObject({ step: 0, mistakes: 0, done: false });
    piano().pickLesson(null);
    expect(piano().lessonId).toBeNull();
    expect(piano().follow).toBeNull();
  });

  it('treats a lesson it does not know as no lesson', () => {
    piano().pickLesson('nothing-of-the-kind');
    expect(piano().lessonId).toBeNull();
    expect(piano().follow).toBeNull();
  });

  it('moves on for the lit key and counts any other, sounding both', () => {
    piano().pickLesson('twinkle-twinkle');
    piano().keyDown(61);
    expect(piano().follow).toMatchObject({ step: 0, mistakes: 1 });
    piano().keyDown(60);
    expect(piano().follow).toMatchObject({ step: 1, mistakes: 1 });
    expect(heard.on.map((note) => note.midi)).toEqual([61, 60]);
  });

  it('gives stars at the end, keeps them, and plays a few notes to say so', () => {
    piano().pickLesson('hot-cross-buns');
    playThrough();
    expect(piano().follow?.done).toBe(true);
    expect(piano().finished).toEqual({ stars: 3 });
    expect(piano().stars['hot-cross-buns']).toBe(3);
    // The run of notes after the last key is placed in time, a little later.
    const flourish = heard.on.filter((note) => note.when !== undefined);
    expect(flourish.length).toBeGreaterThan(2);
    for (const note of flourish) expect(note.when).toBeGreaterThan(heard.now);
  });

  it('never lowers the best stars a lesson has earned', () => {
    piano().pickLesson('hot-cross-buns');
    playThrough();
    piano().restart();
    expect(piano().finished).toBeNull();
    expect(piano().follow).toMatchObject({ step: 0, mistakes: 0, done: false });
    for (let slip = 0; slip < 12; slip += 1) piano().keyDown(72);
    playThrough();
    expect(piano().finished).toEqual({ stars: 1 });
    expect(piano().stars['hot-cross-buns']).toBe(3);
  });

  it('just plays the keys once the lesson is finished', () => {
    piano().pickLesson('hot-cross-buns');
    playThrough();
    const finished = piano().follow;
    piano().keyDown(61);
    expect(piano().follow).toBe(finished);
  });
});

describe('hearing a lesson', () => {
  const lesson = findLesson('mary-had-a-little-lamb')!;

  it('places every note of the tune in time, after a short lead', () => {
    piano().pickLesson(lesson.id);
    heard.on.length = 0;
    piano().toggleListen();

    const start = piano().listenStart!;
    expect(start).toBeGreaterThan(heard.now);
    // Whatever was ringing is cleared out first.
    expect(heard.silenced).toBeGreaterThan(0);
    const { notes } = timelineOf(lesson, lesson.bpm);
    expect(heard.on).toHaveLength(noteCount(lesson));
    heard.on.forEach((note, index) => {
      expect(note.midi).toBe(notes[index]!.midi);
      expect(note.when).toBeCloseTo(start + notes[index]!.atSec, 9);
    });
    // Every key that goes down comes up again, later.
    expect(heard.off).toHaveLength(heard.on.length);
    heard.off.forEach((note, index) => {
      expect(note.when).toBeGreaterThan(heard.on[index]!.when!);
    });
  });

  it('does not count playing along as following', () => {
    piano().pickLesson(lesson.id);
    piano().toggleListen();
    piano().keyDown(61);
    piano().keyDown(64);
    expect(piano().follow).toMatchObject({ step: 0, mistakes: 0 });
  });

  it('stops when asked, and silences what was still to come', () => {
    piano().pickLesson(lesson.id);
    piano().toggleListen();
    const before = heard.silenced;
    piano().toggleListen();
    expect(piano().listenStart).toBeNull();
    expect(heard.silenced).toBe(before + 1);
  });

  it('goes back to waiting at the first key when the tune has run its course', () => {
    piano().pickLesson(lesson.id);
    piano().keyDown(64);
    expect(piano().follow?.step).toBe(1);
    piano().toggleListen();
    piano().endListen();
    expect(piano().listenStart).toBeNull();
    expect(piano().follow).toMatchObject({ step: 0, done: false });
  });

  it('has nothing to play without a lesson', () => {
    piano().toggleListen();
    expect(piano().listenStart).toBeNull();
    expect(heard.on).toEqual([]);
  });

  it('stops for another lesson, a restart, or leaving the room', () => {
    piano().pickLesson(lesson.id);
    piano().toggleListen();
    piano().pickLesson('twinkle-twinkle');
    expect(piano().listenStart).toBeNull();

    piano().toggleListen();
    piano().restart();
    expect(piano().listenStart).toBeNull();

    piano().toggleListen();
    piano().stop();
    expect(piano().listenStart).toBeNull();
  });
});

describe('what is kept between visits', () => {
  it('reads back what it saved', () => {
    const saved = {
      voice: 'organ',
      sustain: true,
      noteNames: false,
      shift: -1,
      stars: { 'twinkle-twinkle': 2 },
      midiWanted: true,
    };
    expect(readKept(saved)).toEqual(saved);
  });

  it('leaves out anything that is not what it should be', () => {
    expect(readKept(null)).toEqual({});
    expect(readKept('piano')).toEqual({});
    expect(
      readKept({
        voice: 'kazoo',
        sustain: 'yes',
        noteNames: 1,
        shift: 'up',
        midiWanted: null,
        stars: 'lots',
      }),
    ).toEqual({});
  });

  it('keeps the keyboard on the piano and the stars to lessons that exist', () => {
    expect(readKept({ shift: 40 }).shift).toBe(2);
    expect(
      readKept({ stars: { 'twinkle-twinkle': 3, 'a-lesson-long-gone': 3, 'find-c': 7 } }).stars,
    ).toEqual({ 'twinkle-twinkle': 3 });
  });
});
