import { describe, expect, it } from 'vitest';
import { decodeWav, encodeWav } from './wav';

const text = (view: DataView, at: number, n: number) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => view.getUint8(at + i)));

describe('encodeWav', () => {
  it('writes a header other programs can read', () => {
    const view = new DataView(encodeWav([new Float32Array(10), new Float32Array(10)], 48000, 24));
    expect([text(view, 0, 4), text(view, 8, 8), text(view, 36, 4)]).toEqual([
      'RIFF',
      'WAVEfmt ',
      'data',
    ]);
    expect(view.getUint32(4, true)).toBe(view.byteLength - 8);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(48000 * 6);
    expect(view.getUint16(34, true)).toBe(24);
    expect(view.getUint32(40, true)).toBe(60);
  });

  it('interleaves 16-bit samples and holds what is too loud at full scale', () => {
    const file = encodeWav([Float32Array.of(0.5, 2, NaN), Float32Array.of(-0.5, -2, 0)], 44100, 16);
    const [l, r, ...rest] = new Int16Array(file, 44);
    expect(Math.abs(l! - 16384)).toBeLessThan(2);
    expect(Math.abs(r! + 16384)).toBeLessThan(2);
    expect(rest).toEqual([32767, -32768, 0, 0]);
  });

  it('writes 24-bit samples low byte first', () => {
    const bytes = new Uint8Array(
      encodeWav([Float32Array.of(1, -1, 2 ** -23, -(2 ** -23))], 44100, 24),
      44,
    );
    expect([...bytes]).toEqual([255, 255, 127, 0, 0, 128, 1, 0, 0, 255, 255, 255]);
  });

  it('keeps the file an even length', () => {
    expect(encodeWav([new Float32Array(1)], 44100, 24).byteLength).toBe(48);
  });
});

describe('the dither in 16 bits', () => {
  const FRAMES = 40000;
  /** How far off each sample is, in steps of the file. */
  const errors = (samples: Float32Array) =>
    [...new Int16Array(encodeWav([samples], 44100, 16), 44)].map(
      (value, i) => value - samples[i]! * 0x8000,
    );
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

  it('leaves the same faint, even hiss whatever is under it', () => {
    // Between two steps, and the hiss is still as loud and still says nothing about where.
    for (const steps of [0.1, 0.25, 0.5, 0.9, 100.3]) {
      const error = errors(new Float32Array(FRAMES).fill(steps / 0x8000));
      expect(Math.abs(mean(error))).toBeLessThan(0.02);
      expect(Math.abs(mean(error.map((e) => e * e)) - 0.25)).toBeLessThan(0.02);
      const next = mean(error.slice(1).map((e, i) => e * error[i]!));
      expect(Math.abs(next)).toBeLessThan(0.01);
    }
  });

  it('keeps a tone that is softer than one step', () => {
    const tone = Float32Array.from(
      { length: FRAMES },
      (_, i) => (0.3 * Math.sin((2 * Math.PI * 441 * i) / 44100)) / 0x8000,
    );
    const heard = new Int16Array(encodeWav([tone], 44100, 16), 44);
    const level = 2 * mean([...heard].map((v, i) => v * Math.sin((2 * Math.PI * i) / 100)));
    expect(Math.abs(level - 0.3)).toBeLessThan(0.02);
  });

  it('is not put on silence, and is the same every time', () => {
    const samples = new Float32Array(1000);
    expect(new Int16Array(encodeWav([samples], 44100, 16), 44).every((v) => v === 0)).toBe(true);
    samples.fill(0.1);
    expect(encodeWav([samples], 44100, 16)).toEqual(encodeWav([samples], 44100, 16));
  });

  it('is a different one in every channel', () => {
    const samples = new Float32Array(1000).fill(0.1);
    const pairs = new Int16Array(encodeWav([samples, samples], 44100, 16), 44);
    const unlike = samples.filter((_, i) => pairs[2 * i] !== pairs[2 * i + 1]).length;
    expect(unlike).toBeGreaterThan(300);
  });
});

describe('32-bit float', () => {
  it('writes the samples as they are, with a fact chunk', () => {
    const file = encodeWav([Float32Array.of(2, -3), Float32Array.of(0.25, 0)], 48000, 32);
    const view = new DataView(file);
    expect(view.getUint16(20, true)).toBe(3);
    expect(view.getUint16(34, true)).toBe(32);
    expect([text(view, 38, 4), view.getUint32(46, true), text(view, 50, 4)]).toEqual([
      'fact',
      2,
      'data',
    ]);
    expect(view.getUint32(4, true)).toBe(file.byteLength - 8);
    expect(view.getUint32(54, true)).toBe(16);
    expect(file.byteLength).toBe(58 + 16);
    expect(view.getFloat32(58, true)).toBe(2);
    expect(view.getFloat32(62, true)).toBe(0.25);
  });
});

/** A WAV file built chunk by chunk, to try what other programs write. */
function riff(...chunks: [string, number[]][]): Uint8Array {
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const body = chunks.flatMap(([id, data]) => [
    ...ascii(id),
    ...u32(data.length),
    ...data,
    ...(data.length % 2 ? [0] : []),
  ]);
  return Uint8Array.from([...ascii('RIFF'), ...u32(body.length + 4), ...ascii('WAVE'), ...body]);
}

// mono, 8000 Hz, 16-bit
const FMT = [1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0, 2, 0, 16, 0];
const extensible = (sub: number) => [
  ...[0xfe, 0xff, ...FMT.slice(2)],
  ...[22, 0, 16, 0, 4, 0, 0, 0, sub, 0],
  ...[0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113],
];

describe('decodeWav', () => {
  const left = Float32Array.of(0, 0.5, -0.5, -1, 0.25);
  const right = Float32Array.of(0.125, -0.25, 0.75, 0, -0.75);

  it.each([24, 32] as const)('reads back what was written in %s bits', (bits) => {
    for (const channels of [[left], [left, right]]) {
      const read = decodeWav(new Uint8Array(encodeWav(channels, 44100, bits)));
      expect(read).toEqual({ sampleRate: 44100, channels });
    }
  });

  it('reads back what was written in 16 bits, but for the dither', () => {
    const read = decodeWav(new Uint8Array(encodeWav([left, right], 44100, 16)))!;
    for (const [c, samples] of [left, right].entries()) {
      for (const [i, sample] of samples.entries()) {
        expect(Math.abs(read.channels[c]![i]! - sample)).toBeLessThan(2 / 0x8000);
      }
    }
  });

  it('keeps float samples beyond full scale', () => {
    const loud = Float32Array.of(3.5, -2);
    expect(decodeWav(new Uint8Array(encodeWav([loud], 48000, 32)))?.channels).toEqual([loud]);
  });

  it('reads bytes that do not start on an even address', () => {
    for (const bits of [16, 32] as const) {
      const file = new Uint8Array(encodeWav([left], 44100, bits));
      const shifted = new Uint8Array(file.length + 1);
      shifted.set(file, 1);
      expect(decodeWav(shifted.subarray(1))).toEqual(decodeWav(file));
    }
  });

  it('skips chunks it does not know, odd lengths included', () => {
    const file = riff(['JUNK', [1, 2, 3]], ['fmt ', FMT], ['LIST', [9]], ['data', [0, 64]]);
    expect(decodeWav(file)).toEqual({ sampleRate: 8000, channels: [Float32Array.of(0.5)] });
  });

  it('reads the extensible form', () => {
    const file = riff(['fmt ', extensible(1)], ['data', [0, 192]]);
    expect(decodeWav(file)?.channels).toEqual([Float32Array.of(-0.5)]);
  });

  it('gives null for anything else', () => {
    const eightBit = [...FMT.slice(0, 14), 8, 0];
    const cases = [
      new Uint8Array(0),
      new TextEncoder().encode('not a wav file at all, only words'),
      riff(['data', [0, 0]]),
      riff(['fmt ', FMT]),
      riff(['fmt ', eightBit], ['data', [0, 0]]),
      riff(['fmt ', [6, ...FMT.slice(1)]], ['data', [0, 0]]),
      riff(['fmt ', extensible(6)], ['data', [0, 0]]),
      riff(['fmt ', FMT.slice(0, 10)], ['data', [0, 0]]),
      riff(['fmt ', FMT], ['data', [0, 0, 0]]),
    ];
    for (const bytes of cases) expect(decodeWav(bytes)).toBeNull();
  });

  it('gives null for a file cut short', () => {
    const file = new Uint8Array(encodeWav([left, right], 44100, 24));
    for (let n = 0; n < file.length; n += 1) expect(decodeWav(file.subarray(0, n))).toBeNull();
  });
});
