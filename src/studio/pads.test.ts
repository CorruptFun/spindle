import { describe, expect, it } from 'vitest';
import { BANK_SIZE, PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { hitLoudness, renderKit } from './kits';
import {
  changePad,
  cutPad,
  guessBeats,
  MAX_PAD_SEC,
  nextFreePad,
  nextFreeRow,
  normalizePads,
  soundEnd,
  soundStart,
} from './pads';
import { defaultProject, parseProject, serializeProject } from './project';
import { DEFAULT_PAD_LEVEL, HAT_CHOKE_GROUP, PLAIN_PAD, type OwnPad } from './types';

const RATE = 48000;
const db = (gain: number) => 20 * Math.log10(gain);

const own = (more: Partial<OwnPad> = {}): OwnPad => ({
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Pan',
  startSec: 0,
  lengthSec: 0.5,
  semitones: 0,
  level: DEFAULT_PAD_LEVEL,
  ...more,
});

/** A sine, loud from `from` seconds on. */
function tone(hz: number, seconds: number, { rate = RATE, gain = 0.2, from = 0 } = {}) {
  return Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) =>
    i < from * rate ? 0 : gain * Math.sin((2 * Math.PI * hz * i) / rate),
  );
}

/** Something hit once: loud at once, then dying away. */
function hit(seconds: number, gain: number): Float32Array {
  return tone(300, seconds, { gain }).map((v, i) => v * Math.exp(-i / (0.05 * RATE)));
}

const audio = (...channels: Float32Array[]) => ({ sampleRate: RATE, channels });
const first = (sound: PadSound) => sound.audio.channels[0]!;
const peak = (samples: Float32Array) => samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

/** Pitch by counting the times it crosses zero upwards. */
function pitch(samples: Float32Array, rate: number): number {
  let ups = 0;
  for (let i = 1; i < samples.length; i += 1) if (samples[i - 1]! < 0 && samples[i]! >= 0) ups += 1;
  return (ups / samples.length) * rate;
}

describe('cutting a pad sound out of a recording', () => {
  it('takes the stretch asked for', () => {
    const recording = tone(200, 1);
    recording.fill(0, 0, RATE / 2);
    const quiet = first(cutPad(own({ startSec: 0, lengthSec: 0.4 }), audio(recording), RATE));
    expect(peak(quiet)).toBe(0);
    const loud = first(cutPad(own({ startSec: 0.5, lengthSec: 0.25 }), audio(recording), RATE));
    expect(loud).toHaveLength(RATE / 4);
    expect(peak(loud)).toBeGreaterThan(0.05);
  });

  it('plays higher and shorter, or lower and longer', () => {
    const recording = audio(tone(400, 1));
    for (const semitones of [12, 7, 0, -5, -12]) {
      const sound = first(cutPad(own({ semitones, lengthSec: 1 }), recording, RATE));
      const by = 2 ** (semitones / 12);
      expect(sound.length / RATE).toBeCloseTo(1 / by, 3);
      expect(Math.abs(pitch(sound, RATE) / (400 * by) - 1)).toBeLessThan(0.01);
    }
  });

  it('keeps pitch and length at another sample rate, and both channels', () => {
    const [left, right] = [tone(400, 1, { rate: 44100 }), tone(600, 1, { rate: 44100 })];
    const stereo = { sampleRate: 44100, channels: [left, right] };
    const { audio: sound } = cutPad(own({ lengthSec: 1 }), stereo, RATE);
    expect(sound.sampleRate).toBe(RATE);
    expect(sound.channels.map((channel) => channel.length)).toEqual([RATE, RATE]);
    expect(pitch(sound.channels[0]!, RATE)).toBeCloseTo(400, -1);
    expect(pitch(sound.channels[1]!, RATE)).toBeCloseTo(600, -1);
  });

  it('begins and ends without a click', () => {
    const steady = new Float32Array(RATE).fill(0.3);
    const sound = first(cutPad(own({ startSec: 0.2, lengthSec: 0.5 }), audio(steady), RATE));
    const middle = sound[RATE / 4]!;
    expect(sound[0]).toBe(0);
    expect(sound[sound.length - 1]).toBeCloseTo(0);
    expect(sound[Math.round(0.001 * RATE)]! / middle).toBeCloseTo(0.5, 1);
    expect(sound[Math.round(0.0021 * RATE)]! / middle).toBeCloseTo(1, 2);
    expect(sound[sound.length - 1 - Math.round(0.004 * RATE)]! / middle).toBeCloseTo(0.5, 1);
    expect(sound[sound.length - 1 - Math.round(0.0085 * RATE)]! / middle).toBeCloseTo(1, 2);
  });

  it('sits about where the sounds of the kit do, however loud it was recorded', () => {
    const kit = renderKit('club', RATE).map((sound) => db(hitLoudness(first(sound), RATE)));
    for (const gain of [0.02, 0.2, 0.9]) {
      const sound = first(cutPad(own(), audio(hit(0.5, gain)), RATE));
      const loudness = db(hitLoudness(sound, RATE));
      expect(loudness).toBeGreaterThan(Math.min(...kit));
      expect(loudness).toBeLessThan(Math.max(...kit));
      expect(peak(sound)).toBeLessThanOrEqual(0.9);
    }
    // One that swells is judged by its loudest moment, not by its beginning.
    const swell = tone(300, 1).map((v, i) => v * (i / RATE) ** 2);
    const late = first(cutPad(own({ lengthSec: 1 }), audio(swell), RATE));
    expect(db(hitLoudness(late.subarray(RATE * 0.8), RATE))).toBeLessThan(-14);
  });

  it('does not blow silence up into noise', () => {
    const hiss = Float32Array.from({ length: RATE }, (_, i) => (i % 2 ? 1e-5 : -1e-5));
    expect(peak(first(cutPad(own(), audio(hiss), RATE)))).toBeLessThan(0.002);
  });

  it('follows its level, with room to go up', () => {
    const at = (level: number) =>
      peak(first(cutPad(own({ level }), audio(tone(300, 0.5)), RATE))) || 0;
    expect(at(0)).toBe(0);
    expect(at(DEFAULT_PAD_LEVEL / 2) / at(DEFAULT_PAD_LEVEL)).toBeCloseTo(0.25);
    expect(at(1)).toBeGreaterThan(at(DEFAULT_PAD_LEVEL) * 1.5);
  });

  it('is never longer than a pad may be, and never empty', () => {
    const long = audio(new Float32Array(RATE * 14).fill(0.1));
    for (const semitones of [0, -12, 12]) {
      const sound = cutPad(own({ semitones, lengthSec: 14 }), long, RATE);
      expect(first(sound).length).toBeLessThanOrEqual(MAX_PAD_SEC * RATE);
      expect(first(sound).length).toBeGreaterThan(5 * RATE);
    }
    for (const nothing of [audio(new Float32Array(0)), audio(), audio(tone(300, 0.1))]) {
      const sound = cutPad(own({ startSec: 5 }), nothing, RATE);
      expect(first(sound).length).toBeGreaterThan(0);
      expect(peak(first(sound))).toBe(0);
    }
  });

  it('leaves the recording as it was', () => {
    const recording = tone(300, 1);
    const before = recording.slice();
    cutPad(own({ lengthSec: 1 }), audio(recording), RATE);
    expect(recording).toEqual(before);
  });
});

/** The largest step from one sample to the next, going round once and into the next round. */
function largestStep(samples: Float32Array): number {
  let most = 0;
  for (let i = 1; i <= samples.length; i += 1) {
    most = Math.max(most, Math.abs(samples[i % samples.length]! - samples[i - 1]!));
  }
  return most;
}

/** Loudness in dB of every 10 ms over the place where a loop goes round. */
function overTheSeam(samples: Float32Array): number[] {
  const window = RATE / 100;
  return Array.from({ length: 12 }, (_, n) => {
    let sum = 0;
    for (let i = 0; i < window; i += 1) {
      const at = samples.length + (n - 8) * (window / 2) + i;
      sum += samples[at % samples.length]! ** 2;
    }
    return 10 * Math.log10(sum / window);
  });
}

describe('the settings of a pad', () => {
  it('go with its sound, each group apart from the others and from the hats', () => {
    const recording = audio(tone(300, 1));
    const groups = [1, 2, 3, 4].map((group) => cutPad(own({ group }), recording, RATE).chokeGroup);
    expect(new Set([...groups, HAT_CHOKE_GROUP]).size).toBe(5);
    expect(cutPad(own({ mode: 'hold' }), recording, RATE)).toMatchObject({ held: true });
    expect(cutPad(own({ mode: 'loop', fitBeats: 1 }), recording, RATE, 90)).toMatchObject({
      loop: true,
      bpm: 90,
    });
    // Also with nothing to play.
    const none = cutPad(own({ mode: 'loop', group: 1 }), audio(), RATE);
    expect(none).toMatchObject({ loop: true, chokeGroup: groups[0] });
  });
});

describe('a sound that goes round', () => {
  const loop = (more: Partial<OwnPad> = {}) => own({ mode: 'loop', startSec: 0.3, ...more });
  const spread = (values: readonly number[]) => Math.max(...values) - Math.min(...values);

  it('goes round without a click or a gap, whatever note it holds', () => {
    for (const hz of [98, 131.3, 220, 443, 997]) {
      for (const reverse of [false, true]) {
        const sound = cutPad(loop({ reverse }), audio(tone(hz, 1.2)), RATE);
        expect(sound.loop).toBe(true);
        const samples = first(sound);
        expect(Math.abs(samples.length / RATE - 0.5)).toBeLessThanOrEqual(0.012);
        const steepest = peak(samples) * ((2 * Math.PI * hz) / RATE);
        expect(largestStep(samples)).toBeLessThan(1.5 * steepest);
        if (hz >= 200) expect(spread(overTheSeam(samples))).toBeLessThan(1);
      }
    }
  });

  it('keeps its loudness over the end in noise too', () => {
    expect(spread(overTheSeam(first(cutPad(loop(), audio(room(2, 0.5)), RATE))))).toBeLessThan(2.5);
  });

  it('begins with its first hit as it was', () => {
    const recording = tone(300, 1);
    const samples = first(cutPad(loop({ startSec: 0.25 + 1 / 1200 }), audio(recording), RATE));
    expect(Math.abs(samples[0]!)).toBeGreaterThan(0.9 * peak(samples));
  });

  it('keeps its exact length when it is fitted', () => {
    for (const [fitBeats, bpm] of [
      [1, 97],
      [2, 133.3],
      [1, 120],
    ] as const) {
      const sound = cutPad(loop({ fitBeats }), audio(tone(220, 1.5)), RATE, bpm);
      expect(first(sound)).toHaveLength(Math.round((fitBeats * 60 * RATE) / bpm));
      expect(sound.bpm).toBe(bpm);
      const steepest = peak(first(sound)) * ((2 * Math.PI * 220) / RATE);
      expect(largestStep(first(sound))).toBeLessThan(1.5 * steepest);
    }
  });
});

describe('a sound made to last some beats', () => {
  it('keeps its pitch, whatever key it is played in', () => {
    for (const semitones of [0, 5, -7]) {
      const pad = own({ fitBeats: 2, semitones, lengthSec: 0.8 });
      const samples = first(cutPad(pad, audio(tone(400, 1)), RATE, 110));
      expect(samples).toHaveLength(Math.round((120 / 110) * RATE));
      expect(Math.abs(pitch(samples, RATE) / (400 * 2 ** (semitones / 12)) - 1)).toBeLessThan(0.01);
    }
  });

  it('goes as far as it can, and then is silent or cut off', () => {
    const recording = audio(tone(400, 5));
    const short = first(cutPad(own({ fitBeats: 4, lengthSec: 0.5 }), recording, RATE, 120));
    expect(short).toHaveLength(2 * RATE);
    expect(peak(short.subarray(0.9 * RATE, RATE - 1000))).toBeGreaterThan(0.05);
    expect(peak(short.subarray(RATE))).toBe(0);
    const long = first(cutPad(own({ fitBeats: 1, lengthSec: 4 }), recording, RATE, 120));
    expect(long).toHaveLength(RATE / 2);
    expect(peak(long.subarray(RATE / 2 - 2000, RATE / 2 - 1000))).toBeGreaterThan(0.05);
    expect(Math.abs(long.at(-1)!)).toBeLessThan(0.001);
  });

  it('is left alone while the tempo is not known, and by the tempo when it does not fit', () => {
    const recording = audio(tone(400, 1));
    const plain = cutPad(own(), recording, RATE);
    expect(cutPad(own({ fitBeats: 2 }), recording, RATE)).toEqual(plain);
    expect(cutPad(own(), recording, RATE, 99)).toEqual(plain);
    expect(plain).toEqual({ audio: plain.audio });
  });

  it('is guessed to be the beats that change it the least', () => {
    expect(guessBeats(2, 120)).toBe(4);
    expect(guessBeats(1.9, 120)).toBe(4);
    expect(guessBeats(4.3, 120)).toBe(8);
    expect(guessBeats(0.05, 120)).toBe(1);
    expect(guessBeats(12, 180)).toBe(16);
  });
});

describe('a sound backwards', () => {
  it('is the very same one from its end', () => {
    const recording = audio(hit(1, 0.5));
    const pad = own({ startSec: 0.1, lengthSec: 0.6 });
    const samples = first(cutPad({ ...pad, reverse: true }, recording, RATE));
    const forwards = first(cutPad(pad, recording, RATE));
    expect(samples).toHaveLength(forwards.length);
    // The fades at the ends are not the same length, and so neither is it quite as loud.
    const middle = samples.slice().reverse().subarray(1000, -1000);
    const wanted = forwards.subarray(1000, -1000);
    const louder = peak(middle) / peak(wanted);
    expect(Math.abs(db(louder))).toBeLessThan(2);
    let off = 0;
    middle.forEach((v, n) => (off = Math.max(off, Math.abs(v - louder * wanted[n]!))));
    expect(off).toBeLessThan(1e-5);
    const fitted = first(cutPad({ ...pad, reverse: true, fitBeats: 1 }, recording, RATE, 80));
    expect(fitted).toHaveLength(0.75 * RATE);
    expect(peak(fitted.subarray(0.6 * RATE))).toBeGreaterThan(
      4 * peak(fitted.subarray(0, 0.2 * RATE)),
    );
  });
});

describe('changing a pad', () => {
  const beat = defaultProject();

  it('sets one and leaves nothing behind when all are the kit’s again', () => {
    const next = changePad(beat, 3, own());
    expect(next.pads).toHaveLength(PAD_COUNT);
    expect(next.pads!.map((pad) => pad !== null).indexOf(true)).toBe(3);
    const two = changePad(next, 5, own({ name: 'Lid' }));
    expect(changePad(two, 5, null).pads).toEqual(next.pads);
    expect(changePad(next, 3, null)).toEqual(beat);
    expect(changePad(next, 3, null)).not.toHaveProperty('pads');
  });

  it('gives the very same project back when nothing changed', () => {
    const next = changePad(beat, 3, own());
    expect(changePad(next, 3, own())).toBe(next);
    expect(changePad(beat, 3, null)).toBe(beat);
    expect(changePad(beat, PAD_COUNT, own())).toBe(beat);
    expect(changePad(beat, 0.5, own())).toBe(beat);
    expect(changePad(beat, 1, own({ lengthSec: NaN }))).toBe(beat);
  });

  it('keeps values where they can go', () => {
    const next = changePad(
      beat,
      0,
      own({ name: '  a very  long name ', semitones: 99, level: 7, startSec: -1, lengthSec: 99 }),
    );
    expect(next.pads![0]).toEqual(
      own({ name: 'a very long', semitones: 24, level: 1, startSec: 0, lengthSec: MAX_PAD_SEC }),
    );
  });
});

describe('own sounds on the device', () => {
  it('are saved with the beat and read back the same', () => {
    let beat = changePad(defaultProject(), 1, own({ semitones: -3.5, startSec: 1.25 }));
    beat = changePad(beat, 7, own({ name: 'Door' }));
    const text = serializeProject(beat);
    expect(parseProject(text)!.pads).toEqual(beat.pads);
    expect(text.length).toBeLessThan(50_000);
    const written = (JSON.parse(text) as { pads: unknown[] }).pads;
    expect(written).toHaveLength(BANK_SIZE);
    beat = changePad(beat, 20, own({ mode: 'loop', reverse: true, fitBeats: 4, group: 2 }));
    const more = serializeProject(beat);
    expect((JSON.parse(more) as { pads: unknown[] }).pads).toHaveLength(3 * BANK_SIZE);
    expect(parseProject(more)!.pads).toEqual(beat.pads);
  });

  it('last no longer than they did when they were saved, played lower', () => {
    const { mode, reverse, fitBeats, group, ...old } = own({ lengthSec: 10, semitones: -3 });
    expect([mode, reverse, fitBeats, group]).toEqual(['once', false, null, 0]);
    const seconds = (pad: object): number => {
      const [read] = normalizePads([pad])!;
      const long = audio(new Float32Array(RATE * 11).fill(0.1));
      return first(cutPad(read!, long, RATE)).length / RATE;
    };
    // Ten seconds was the most then, and it still is for them, also once they are saved again.
    expect(seconds(old)).toBeCloseTo(10, 3);
    expect(seconds(normalizePads([old])![0]!)).toBeCloseTo(10, 3);
    expect(seconds({ ...old, lengthSec: 6, semitones: -12 })).toBeCloseTo(10, 3);
    expect(seconds({ ...old, lengthSec: 6, semitones: -3 })).toBeCloseTo(6 * 2 ** 0.25, 3);
    expect(seconds({ ...old, lengthSec: 6, semitones: 12 })).toBeCloseTo(3, 3);
    // New ones may last twelve.
    expect(seconds(own({ lengthSec: 10, semitones: -3 }))).toBeCloseTo(10 * 2 ** 0.25, 3);
  });

  it('are left out when damaged', () => {
    const good = own();
    const damaged: unknown[] = [
      null,
      7,
      { ...good, takeId: '' },
      { ...good, takeId: 'x'.repeat(5000) },
      { ...good, startSec: 'now' },
      { ...good, lengthSec: 0 },
      { ...good, name: 4, semitones: null, level: undefined, secret: 1 },
      good,
      good,
      good,
    ];
    const pads = normalizePads(damaged)!;
    expect(pads.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(pads[6]).toEqual({ ...good, name: 'Sound' });
    expect(pads[7]).toEqual(good);
    expect(pads).toHaveLength(PAD_COUNT);
    for (const none of [undefined, null, 'x', [], [null, {}]]) {
      expect(normalizePads(none)).toBeUndefined();
    }
    const saved = JSON.parse(serializeProject(defaultProject())) as object;
    expect(parseProject(JSON.stringify({ ...saved, pads: 'x' }))).not.toHaveProperty('pads');
  });
});

/** Room noise, the same on every run. */
function room(length: number, gain: number): Float32Array {
  let seed = 1;
  return Float32Array.from({ length: Math.round(length * RATE) }, () => {
    seed = (seed * 16807) % 2147483647;
    return gain * ((2 * seed) / 2147483647 - 1);
  });
}

describe('where a sound ends in a recording', () => {
  it('is a little after it has died away in the noise of the room', () => {
    for (const noise of [0, 0.002, 0.01]) {
      const recording = room(2, noise);
      hit(0.5, 0.5).forEach((v, i) => (recording[i + 0.3 * RATE]! += v));
      const end = soundEnd([recording], RATE);
      // 50 ms to the e-th part: 40 dB down after 230 ms.
      expect(end).toBeGreaterThan(noise > 0.005 ? 0.4 : 0.5);
      expect(end).toBeLessThan(0.7);
    }
  });

  it('is the end of one that goes on, and of silence', () => {
    expect(soundEnd([tone(200, 1)], RATE)).toBe(1);
    expect(soundEnd([new Float32Array(RATE)], RATE)).toBe(1);
    expect(soundEnd([new Float32Array(0)], RATE)).toBe(0);
    expect(soundEnd([], RATE)).toBe(0);
  });

  it('listens to both sides', () => {
    const left = tone(300, 0.2);
    const right = new Float32Array(RATE);
    right.set(tone(300, 0.6));
    const both = [Float32Array.from({ length: RATE }, (_, i) => left[i] ?? 0), right];
    expect(soundEnd(both, RATE)).toBeCloseTo(0.66, 2);
  });
});

describe('where a sound begins in a recording', () => {
  const seconds = (...channels: Float32Array[]) => soundStart(channels, RATE);

  it('is just ahead of the first loud thing, through the noise of a room', () => {
    for (const noise of [0, 0.002, 0.02]) {
      const recording = room(2, noise);
      hit(0.5, 0.5).forEach((v, i) => (recording[i + 0.7 * RATE]! += v));
      expect(seconds(recording)).toBeGreaterThan(0.69);
      expect(seconds(recording)).toBeLessThanOrEqual(0.7);
    }
  });

  it('is the start of one that begins at once, and of silence', () => {
    expect(seconds(hit(0.5, 0.5))).toBe(0);
    expect(seconds(tone(200, 1))).toBe(0);
    expect(seconds(new Float32Array(RATE))).toBe(0);
    expect(seconds(new Float32Array(0))).toBe(0);
    expect(seconds()).toBe(0);
  });

  it('listens to both sides', () => {
    const right = tone(300, 1, { from: 0.5 });
    expect(seconds(new Float32Array(RATE), right)).toBeCloseTo(0.497, 2);
  });
});

describe('room on the pads', () => {
  const taken = (...pads: number[]) =>
    Array.from({ length: PAD_COUNT }, (_, i) => (pads.includes(i) ? own() : null));

  it('is looked for in the banks of own sounds, from the one being shown on, and round', () => {
    expect(nextFreePad(undefined, 0)).toBe(8);
    expect(nextFreePad(undefined, 2)).toBe(16);
    expect(nextFreePad(taken(8, 9), 0)).toBe(10);
    const lastBank = Array.from({ length: 8 }, (_, i) => 24 + i);
    expect(nextFreePad(taken(...lastBank), 3)).toBe(8);
    expect(nextFreePad(new Array<OwnPad>(PAD_COUNT).fill(own()), 1)).toBeNull();
  });

  it('is found for several in a row, that do not go over the last pad', () => {
    expect(nextFreeRow(undefined, 0, 16)).toBe(8);
    expect(nextFreeRow(taken(10), 0, 4)).toBe(11);
    expect(nextFreeRow(taken(24), 3, 8)).toBe(8);
    expect(nextFreeRow(undefined, 3, 16)).toBe(8);
    expect(nextFreeRow(taken(12, 20, 28), 0, 8)).toBeNull();
  });
});
