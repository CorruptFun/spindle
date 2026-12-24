import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { cutPad, soundEnd, soundStart } from './pads';
import { DEFAULT_PAD_LEVEL, PLAIN_PAD, type OwnPad } from './types';

const RATE = 48_000;
const BPM = 110;

const loop = (more: Partial<OwnPad>): OwnPad => ({
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Hum',
  startSec: 0,
  lengthSec: 1,
  level: DEFAULT_PAD_LEVEL,
  mode: 'loop',
  ...more,
});
const cut = (pad: OwnPad, channels: Float32Array[], bpm?: number): Float32Array[] =>
  cutPad(pad, { sampleRate: RATE, channels }, RATE, bpm).audio.channels as Float32Array[];

const hum = (hz: number) => (t: number) => Math.sin(2 * Math.PI * hz * t);
const rain = () => {
  const rng = createRng(8);
  return () => 0.8 * rng.bipolar();
};

/** What Sample records: a quiet room, a sound that goes on for a while, and the room again. */
function recorded(
  sound: (t: number) => number,
  { before = 0.4, sec = 1.6, after = 0.5, rise = 0.005, fall = 0.03 } = {},
): Float32Array {
  const rng = createRng(5);
  return Float32Array.from({ length: Math.round((before + sec + after) * RATE) }, (_, i) => {
    const t = i / RATE - before;
    const gain = t < 0 || t >= sec ? 0 : Math.min(1, rise && t / rise, fall && (sec - t) / fall);
    return 0.0005 * rng.bipolar() + 0.3 * (rise || fall ? gain : 1) * sound(t);
  });
}

/** How loud every 5 ms are around the place where a loop goes round, in dB against its middle: the softest and the loudest. */
function overTheSeam(samples: Float32Array): { least: number; most: number } {
  const n = samples.length;
  const power = (from: number, frames: number): number => {
    let sum = 0;
    for (let i = from; i < from + frames; i += 1) sum += samples[((i % n) + n) % n]! ** 2;
    return sum / frames;
  };
  const usual = power(Math.round(0.3 * n), Math.round(0.4 * n));
  const levels = Array.from({ length: 480 }, (_, k) => {
    return 10 * Math.log10(power((k - 240) * 24, 240) / usual + 1e-12);
  });
  return { least: Math.min(...levels), most: Math.max(...levels) };
}

/** The sharpest bend of the wave around that place, as a multiple of the sharpest elsewhere. */
function clickAt(samples: Float32Array): number {
  const n = samples.length;
  const at = (i: number): number => samples[((i % n) + n) % n]!;
  const sharpest = (from: number, to: number): number => {
    let most = 0;
    for (let i = from; i < to; i += 1) {
      most = Math.max(most, Math.abs(at(i + 1) - 2 * at(i) + at(i - 1)));
    }
    return most;
  };
  return sharpest(-3000, 3000) / sharpest(Math.round(0.3 * n), Math.round(0.7 * n));
}

function expectNoSeam(samples: Float32Array): void {
  const { least, most } = overTheSeam(samples);
  expect(least).toBeGreaterThan(-3);
  expect(most).toBeLessThan(2);
  expect(clickAt(samples)).toBeLessThan(2);
}

const sounds: readonly (readonly [string, () => (t: number) => number])[] = [
  ['a hum', () => hum(220)],
  ['a high one', () => hum(880)],
  ['rain', rain],
];

describe.each(sounds)('%s that is made to go round', (_, make) => {
  it('has no hole where nothing was heard before its beginning', () => {
    const recording = recorded(make());
    const startSec = soundStart([recording], RATE);
    for (const reverse of [false, true]) {
      const [samples] = cut(loop({ startSec, reverse }), [recording]);
      expect(Math.abs(samples!.length / RATE - 1)).toBeLessThanOrEqual(0.025);
      expectNoSeam(samples!);
    }
  });

  it('has none with the silent ends of all that was recorded either', () => {
    const recording = recorded(make());
    const startSec = soundStart([recording], RATE);
    const lengthSec = soundEnd([recording], RATE) - startSec;
    for (const reverse of [false, true]) {
      const pad = loop({ startSec, lengthSec, reverse });
      const [samples] = cut(pad, [recording]);
      expect(samples!.length / RATE).toBeGreaterThan(1.4);
      expectNoSeam(samples!);
      const [fitted] = cut({ ...pad, fitBeats: 4 }, [recording], BPM);
      expect(fitted).toHaveLength(Math.round((240 / BPM) * RATE));
      expectNoSeam(fitted!);
    }
  });

  it('has none when it went on from the first moment of the recording to the last', () => {
    const recording = recorded(make(), { before: 0, after: 0, sec: 1.6003, rise: 0, fall: 0 });
    const lengthSec = recording.length / RATE;
    for (const reverse of [false, true]) {
      expectNoSeam(cut(loop({ lengthSec, reverse }), [recording])[0]!);
      const [fitted] = cut(loop({ lengthSec, reverse, fitBeats: 2 }), [recording], 80);
      expect(fitted).toHaveLength(1.5 * RATE);
      expectNoSeam(fitted!);
    }
    // Only the end of it: the recording was stopped while it was still to be heard.
    const late = recorded(make(), { after: 0, fall: 0 });
    const startSec = soundStart([late], RATE);
    expectNoSeam(cut(loop({ startSec, lengthSec: late.length / RATE - startSec }), [late])[0]!);
  });

  it('keeps its exact length when it is fitted, and both sides together', () => {
    const recording = recorded(make());
    const startSec = soundStart([recording], RATE);
    const pad = loop({ startSec, lengthSec: 1, fitBeats: 2 });
    const [left, right] = cut(pad, [recording, recording.map((x) => -0.5 * x)], BPM);
    expect(left).toHaveLength(Math.round((120 / BPM) * RATE));
    expectNoSeam(left!);
    let off = 0;
    left!.forEach((x, i) => (off = Math.max(off, Math.abs(right![i]! + 0.5 * x))));
    expect(off).toBeLessThan(1e-4);
  });
});

/** Something hit once: it is there at once, and dies away. */
function drum(into: Float32Array, at: number, hz: number, gain: number, sec = 0.04): void {
  for (let i = 0; i < 0.4 * RATE && at + i < into.length; i += 1) {
    into[at + i]! += gain * Math.cos((2 * Math.PI * hz * i) / RATE) * Math.exp(-i / (sec * RATE));
  }
}

describe('a loop that has a rhythm', () => {
  const BEAT = RATE / 2;
  const beats = (seconds: number, firstAt: number): Float32Array => {
    const recording = new Float32Array(seconds * RATE);
    for (let at = firstAt; at < recording.length; at += BEAT) {
      drum(recording, at, 60, 0.8);
      drum(recording, at + BEAT / 2, 3000, 0.2, 0.01);
    }
    return recording;
  };

  it('keeps its length and its pauses, and does not hear the next beat twice', () => {
    const first = 0.4 * RATE;
    const recording = beats(5, first);
    const [samples] = cut(loop({ startSec: 0.397, lengthSec: 2 }), [recording]);
    expect(samples).toHaveLength(2 * RATE);
    const own = recording.subarray(first - 144, first - 144 + 2 * RATE);
    const gain = samples![BEAT + 1000]! / own[BEAT + 1000]!;
    let off = 0;
    samples!.forEach((x, i) => (off = Math.max(off, Math.abs(x / gain - own[i]!))));
    expect(off).toBeLessThan(0.02);
  });

  it('is not made shorter by the silence after its last hit', () => {
    const recording = new Float32Array(3 * RATE);
    for (const at of [0.4, 0.65, 0.9]) drum(recording, at * RATE, 200, 0.6, 0.02);
    const startSec = soundStart([recording], RATE);
    const lengthSec = soundEnd([recording], RATE) - startSec;
    const [samples] = cut(loop({ startSec, lengthSec }), [recording]);
    expect(samples).toHaveLength(Math.round(lengthSec * RATE));
  });
});

describe('a loop of one held sound', () => {
  it('keeps a pause that was left after it on purpose', () => {
    const recording = recorded(hum(330), { sec: 0.6, after: 1 });
    const [samples] = cut(loop({ startSec: 0.397, lengthSec: 0.8 }), [recording]);
    expect(samples).toHaveLength(0.8 * RATE);
  });
});

describe('a file that goes round by itself', () => {
  const frames = 1.5 * RATE;
  const noise = createRng(6);
  const files: readonly (readonly [string, Float32Array])[] = [
    [
      'chord',
      Float32Array.from({ length: frames }, (_, i) =>
        [220, 660, 1320].reduce((sum, hz) => sum + 0.15 * hum(hz)(i / RATE + 0.1), 0),
      ),
    ],
    ['noise', Float32Array.from({ length: frames }, () => 0.2 * noise.bipolar())],
  ];

  it.each(files)('stays as it is, %s', (_, file) => {
    for (const more of [{}, { fitBeats: 4 }] as const) {
      const [samples] = cut(loop({ lengthSec: 1.5, ...more }), [file], 160);
      expect(samples).toHaveLength(frames);
      const gain = samples![20_000]! / file[20_000]!;
      let off = 0;
      samples!.forEach((x, i) => (off = Math.max(off, Math.abs(x - gain * file[i]!))));
      expect(off).toBeLessThan(1e-5);
    }
  });

  it.each(files)('still does at another pitch, backwards and at another tempo, %s', (_, file) => {
    for (const more of [{ semitones: 3 }, { semitones: -5 }, { reverse: true }]) {
      expectNoSeam(cut(loop({ lengthSec: 1.5, ...more }), [file])[0]!);
    }
    const [fitted] = cut(loop({ lengthSec: 1.5, fitBeats: 4 }), [file], 130);
    expect(fitted).toHaveLength(Math.round((240 / 130) * RATE));
    expectNoSeam(fitted!);
  });

  it('has only the jump taken out when it does not quite, and no more than 2 ms changed', () => {
    const file = Float32Array.from({ length: frames }, (_, i) => {
      const isLoud = (i / RATE + 0.3) % 0.5 < 0.4;
      return (isLoud ? 0.4 : 0.02) * Math.cos((2 * Math.PI * 101.5 * i) / RATE);
    });
    const [samples] = cut(loop({ lengthSec: 1.5 }), [file]);
    expect(samples).toHaveLength(frames);
    const gain = samples![20_000]! / file[20_000]!;
    let off = 0;
    for (let i = 0; i < frames - 96; i += 1) {
      off = Math.max(off, Math.abs(samples![i]! - gain * file[i]!));
    }
    expect(off).toBeLessThan(1e-5);
    expect(Math.abs(samples![0]! - samples![frames - 1]!)).toBeLessThan(0.02 * gain);
  });
});
