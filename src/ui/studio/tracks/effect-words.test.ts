import { describe, expect, it } from 'vitest';
import { NO_EFFECTS } from '@/engine/fx/types';
import {
  compressorWords,
  deEsserWords,
  driveWords,
  eqWords,
  gateWords,
  sayMove,
  saySinger,
  spaceWords,
  tuningWords,
} from './effect-words';

describe('what an effect says of itself', () => {
  it('says what it is for while it is off, and what it does once it is on', () => {
    const { gate, deEsser, compressor, drive } = NO_EFFECTS;
    expect(gateWords(gate)).toBe('Silence between the words');
    expect(gateWords({ ...gate, on: true })).toBe('Shuts below −45 dB');
    expect(deEsserWords(deEsser)).toBe('Softer s and t sounds');
    expect(deEsserWords({ ...deEsser, on: true })).toBe('50%, above 6 kHz');
    expect(compressorWords(compressor)).toBe('Loud and quiet closer together');
    expect(compressorWords({ ...compressor, on: true })).toBe('4 : 1 above −24 dB');
    expect(compressorWords({ ...compressor, on: true, mix: 0.7 })).toBe(
      '4 : 1 above −24 dB, 70% of it',
    );
    expect(driveWords(drive)).toBe('Warmth, then grit');
    expect(driveWords({ ...drive, on: true })).toBe('30%');
  });

  it('names what an equaliser changes, and no more', () => {
    const { eq } = NO_EFFECTS;
    expect(eqWords(eq)).toBe('Lows, middle and highs');
    expect(eqWords({ ...eq, on: true })).toBe('Changes nothing yet');
    expect(eqWords({ ...eq, on: true, lowCutHz: 85, bodyDb: -3, highDb: 2 })).toBe(
      'Low cut 85 Hz, body −3, high +2 dB',
    );
    expect(eqWords({ ...eq, on: true, midDb: 5 })).toBe('Mid +5 dB');
  });

  it('says how much of the reverb and the delay there is', () => {
    expect(spaceWords(0, 0)).toBe('None');
    expect(spaceWords(0.25, 0)).toBe('Reverb 25%');
    expect(spaceWords(0.25, 0.5)).toBe('Reverb 25%, delay 50%');
  });

  it('sums up a tuning', () => {
    const tuning = { on: true, strength: 1, speedMs: 20, vibrato: 0.5 };
    const rest = { notes: null, shift: 0, formant: 0 };
    expect(tuningWords({ ...tuning, ...rest })).toBe('Strength 100%, 20 ms');
    expect(tuningWords({ ...tuning, ...rest, shift: -5, notes: [0] })).toBe(
      'Strength 100%, 20 ms, 5 down, own notes',
    );
    expect(tuningWords({ ...tuning, ...rest, formant: 3 })).toBe(
      'Strength 100%, 20 ms, smaller singer',
    );
  });

  it('says moves in semitones', () => {
    expect(sayMove(0)).toBe('As sung');
    expect(sayMove(1)).toBe('1 up');
    expect(sayMove(-12)).toBe('12 down');
    expect(saySinger(0)).toBe('As sung');
    expect(saySinger(-4)).toBe('4 bigger');
    expect(saySinger(4)).toBe('4 smaller');
  });
});
