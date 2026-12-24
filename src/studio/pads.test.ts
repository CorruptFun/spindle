import { describe, expect, it } from 'vitest';
import { PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { hitLoudness, renderKit } from './kits';
import { changePad, cutPad, MAX_PAD_SEC, normalizePads, renderPads, soundStart } from './pads';
import { defaultProject, parseProject, serializeProject } from './project';
import { DEFAULT_PAD_LEVEL, HAT_CHOKE_GROUP, PAD_ROLES, PLAIN_PAD, type OwnPad } from './types';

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
    const long = audio(new Float32Array(RATE * 12).fill(0.1));
    for (const semitones of [0, -12, 12]) {
      const sound = cutPad(own({ semitones, lengthSec: 12 }), long, RATE);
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

describe('the pads of a beat', () => {
  const recording = audio(tone(300, 1));
  const audioOf = (takeId: string) => (takeId === 'take' ? recording : null);
  const [snare, hat] = ['snare', 'closed-hat'].map((role) =>
    PAD_ROLES.findIndex((pad) => pad.role === role),
  ) as [number, number];

  it('are the kit with own sounds over it, hats still cutting each other off', () => {
    const pads = Array.from({ length: PAD_COUNT }, (_, i) =>
      i === snare || i === hat ? own() : null,
    );
    const kit = renderKit('dusty', RATE);
    const sounds = renderPads('dusty', pads, audioOf, RATE);
    sounds.forEach((sound, i) => {
      if (i === snare || i === hat) expect(first(sound)).toHaveLength(RATE / 2);
      else expect(sound).toEqual(kit[i]);
      expect(sound.chokeGroup).toBe(kit[i]!.chokeGroup);
    });
    expect(sounds[hat]!.chokeGroup).toBe(HAT_CHOKE_GROUP);
    expect(sounds[snare]).not.toHaveProperty('chokeGroup');
    expect(first(sounds[snare]!)).not.toBe(first(sounds[hat]!));
  });

  it('are only the kit while a recording is missing, or when none is set', () => {
    const kit = renderKit('club', RATE);
    expect(renderPads('club', [own({ takeId: 'gone' })], audioOf, RATE)).toEqual(kit);
    expect(renderPads('club', undefined, audioOf, RATE)).toEqual(kit);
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
    expect(changePad(beat, 8, own())).toBe(beat);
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

describe('where a sound begins in a recording', () => {
  const seconds = (...channels: Float32Array[]) => soundStart(channels, RATE);
  /** Room noise, the same on every run. */
  const room = (length: number, gain: number) => {
    let seed = 1;
    return Float32Array.from({ length: Math.round(length * RATE) }, () => {
      seed = (seed * 16807) % 2147483647;
      return gain * ((2 * seed) / 2147483647 - 1);
    });
  };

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
