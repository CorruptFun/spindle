import { describe, expect, it } from 'vitest';
import { parseMidi } from './midi';

describe('parseMidi', () => {
  it('reads a key going down, with how hard', () => {
    expect(parseMidi([0x90, 60, 127])).toEqual({ kind: 'on', midi: 60, velocity: 1 });
    const soft = parseMidi([0x90, 72, 32]);
    expect(soft).toMatchObject({ kind: 'on', midi: 72 });
    expect(soft && 'velocity' in soft && soft.velocity).toBeCloseTo(32 / 127, 9);
  });

  it('reads a key coming up, said either way', () => {
    expect(parseMidi([0x80, 60, 64])).toEqual({ kind: 'off', midi: 60 });
    expect(parseMidi([0x80, 60])).toEqual({ kind: 'off', midi: 60 });
    // A note-on at strength nothing.
    expect(parseMidi([0x90, 60, 0])).toEqual({ kind: 'off', midi: 60 });
  });

  it('hears every channel', () => {
    expect(parseMidi([0x95, 64, 100])).toMatchObject({ kind: 'on', midi: 64 });
    expect(parseMidi([0x8f, 64, 0])).toEqual({ kind: 'off', midi: 64 });
  });

  it('reads the sustain pedal, down from half way', () => {
    expect(parseMidi([0xb0, 64, 127])).toEqual({ kind: 'sustain', on: true });
    expect(parseMidi([0xb0, 64, 64])).toEqual({ kind: 'sustain', on: true });
    expect(parseMidi([0xb0, 64, 63])).toEqual({ kind: 'sustain', on: false });
    expect(parseMidi([0xb3, 64, 0])).toEqual({ kind: 'sustain', on: false });
  });

  it('takes a typed array, as the browser hands it over', () => {
    expect(parseMidi(new Uint8Array([0x90, 60, 127]))).toEqual({
      kind: 'on',
      midi: 60,
      velocity: 1,
    });
  });

  it('ignores everything a piano does not care about', () => {
    // Clock, active sensing, pitch wheel, another controller, a programme change, nothing at all.
    for (const message of [[0xf8], [0xfe], [0xe0, 0, 64], [0xb0, 1, 90], [0xc0, 5], [], [60, 60]]) {
      expect(parseMidi(message), message.join(' ')).toBeNull();
    }
  });
});
