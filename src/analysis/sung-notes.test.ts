import { describe, expect, it } from 'vitest';
import { detectPitch, type PitchTrack } from './pitch';
import { sungNotes } from './sung-notes';
import { pitchLine } from './test-measure';
import { addNoise, AH, EE, melody, sing } from './test-voice';
import { tuneVoice, UNTUNED } from './tune';

const RATE = 24_000;

describe('sungNotes', () => {
  const tune = [
    [null, 0.3],
    [57.3, 0.4],
    [59.1, 0.35],
    [null, 0.2],
    [64.45, 0.5],
    [62.2, 0.3],
    [null, 0.3],
  ] as const;
  const starts = [0.3, 0.7, 1.25, 1.75];
  const ends = [0.7, 1.05, 1.75, 2.05];
  const sung = [57.3, 59.1, 64.45, 62.2];

  const voiceOf = (off: number, mouth = AH) => {
    const line = melody(tune, 0.05);
    const voice = sing({
      sampleRate: RATE,
      seconds: 2.35,
      midi: (sec) => {
        const note = line(sec);
        return note === null ? null : note + off + 0.35 * Math.sin(2 * Math.PI * 5.5 * sec);
      },
      mouth,
      jitter: 0.004,
      shimmer: 0.04,
      breath: 0.05,
    });
    addNoise(voice, 0.001);
    return voice;
  };

  it.each([
    [-14, AH],
    [0, AH],
    [12, EE],
  ] as const)(
    'gives every note where it is and as it was sung, %i from the middle',
    (off, mouth) => {
      const notes = sungNotes(detectPitch(voiceOf(off, mouth), RATE));
      expect(notes.length).toBe(4);
      notes.forEach(({ startSec, lengthSec, midi }, n) => {
        expect(Math.abs(startSec - starts[n]!)).toBeLessThan(0.05);
        expect(Math.abs(startSec + lengthSec - ends[n]!)).toBeLessThan(0.05);
        expect(Math.abs(midi - sung[n]! - off)).toBeLessThan(0.12);
      });
    },
  );

  it('gives notes that can be moved as they are', () => {
    const voice = voiceOf(0);
    const pitch = detectPitch(voice, RATE);
    const notes = sungNotes(pitch);
    const pins = notes.map((note, n) => ({ ...note, midi: 60 + n }));
    const [out] = tuneVoice([voice], RATE, pitch, { ...UNTUNED, pins });
    notes.forEach(({ startSec, lengthSec }, n) => {
      const middle = startSec + lengthSec / 2;
      const line = pitchLine(out!, RATE, middle - 0.09, middle + 0.09, 60 + n);
      const mean = line.reduce((sum, note) => sum + note, 0) / line.length;
      expect(Math.abs(mean - 60 - n)).toBeLessThan(0.08);
    });
  });

  it('finds none in silence', () => {
    const silence: PitchTrack = {
      hopSec: 0.005,
      hz: new Float32Array(200),
      level: new Float32Array(200),
    };
    expect(sungNotes(silence)).toEqual([]);
    expect(sungNotes(detectPitch(new Float32Array(0), RATE))).toEqual([]);
  });
});
