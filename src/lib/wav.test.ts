import { describe, expect, it } from 'vitest';
import { encodeWav } from './wav';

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
    expect([...new Int16Array(file, 44)]).toEqual([16384, -16384, 32767, -32768, 0, 0]);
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
