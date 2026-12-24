import { describe, expect, it } from 'vitest';
import { planSingers } from './backing';
import { layVoices } from './lay-voices';
import { detectPitch } from './pitch';
import { finish } from './steps';
import { takeApart } from './sung-voice';
import { addBurst, addNoise, AH, sing } from './test-voice';
import { planLead, UNTUNED } from './tune';

const RATE = 24_000;

/** Breaths of every length, some with hardly a pause between them, and consonants. */
const voice = sing({
  sampleRate: RATE,
  seconds: 9,
  midi: (sec) => {
    const breath = [0.3, 1.7, 1.76, 2.4, 2.46, 4.9, 5.5, 5.7, 6.4, 8.1];
    const n = breath.findIndex((end) => sec < end);
    return n % 2 === 1 ? 56.4 + n / 2 + 0.3 * Math.sin(33 * sec) : null;
  },
  mouth: AH,
  breath: 0.05,
});
addNoise(voice, 0.003);
for (const sec of [1.72, 5.1, 6.0, 8.3]) addBurst(voice, RATE, sec, 0.05, 0.1);

const pitch = detectPitch(voice, RATE);
const settings = { ...UNTUNED, strength: 1, speedMs: 20, formant: 2 };
const parts = [
  { steps: 2, gain: 0.6, pan: -0.6, seed: 1 },
  { steps: 0, gain: 0.5, pan: 0.5, seed: 2 },
];

/** The voice with two others, worked through in pieces of this length. */
function laid(channels: readonly Float32Array[], pieceSec: number): Float32Array[] {
  const sides = channels.map((channel) => channel.slice());
  const taken = finish(takeApart(sides, RATE, pitch))!;
  const plans = finish(planLead(taken, settings, true));
  const singers = finish(planSingers(taken, plans, { parts, notes: null }));
  return finish(layVoices(sides, taken, plans, settings.formant, singers, { pieceSec }));
}

describe('layVoices', () => {
  it.each([
    ['one channel', [voice]],
    ['two', [voice, voice.map((x, i) => 0.6 * x + 0.1 * (voice[i - 90] ?? 0))]],
  ])('gives the same however long the pieces are, %s', (_, channels) => {
    const whole = laid(channels, 60);
    expect(whole).toHaveLength(2);
    const loudest = whole[0]!.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    for (const pieceSec of [0.02, 0.7, 2.5]) {
      laid(channels, pieceSec).forEach((side, c) => {
        let off = 0;
        side.forEach((x, i) => (off = Math.max(off, Math.abs(x - whole[c]![i]!))));
        expect(off).toBeLessThan(loudest * 10 ** (-120 / 20));
      });
    }
  });

  it('works in the arrays it is given, and leaves alone what is not sung', () => {
    const own = voice.slice();
    const taken = finish(takeApart([own], RATE, pitch))!;
    const plans = finish(planLead(taken, settings));
    const [made, ...others] = finish(layVoices([own], taken, plans, settings.formant));
    expect(others).toEqual([]);
    expect(made).toBe(own);
    const firstMark = Math.floor(taken.runs[0]!.marks.at[0]!);
    expect(made!.subarray(0, firstMark)).toEqual(voice.subarray(0, firstMark));
    expect(made!.subarray(firstMark, 3 * RATE)).not.toEqual(voice.subarray(firstMark, 3 * RATE));
  });
});
