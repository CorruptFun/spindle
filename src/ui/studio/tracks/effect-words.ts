/** A few words for each effect: what it is for while it is off, and what it is set to once it is on. */
import type { Compressor, DeEsser, Drive, Equaliser, Gate } from '@/engine/fx/types';
import type { Tuning } from '@/studio/tracks/types';
import { sayDb, sayHz, sayMs, sayPercent, sayRatio } from './tapers';

export function gateWords({ on, thresholdDb }: Gate): string {
  return on ? `Shuts below ${sayDb(thresholdDb)}` : 'Silence between the words';
}

export function eqWords(eq: Equaliser): string {
  if (!eq.on) return 'Lows, middle and highs';
  const bands = (
    [
      ['low', eq.lowDb],
      ['body', eq.bodyDb],
      ['mid', eq.midDb],
      ['high', eq.highDb],
    ] as const
  )
    .filter(([, db]) => db !== 0)
    .map(([name, db]) => `${name} ${sayDb(db)}`);
  // The unit once is enough.
  const short = bands.map((band, n) => (n < bands.length - 1 ? band.replace(' dB', '') : band));
  const words = [...(eq.lowCutHz > 0 ? [`low cut ${sayHz(eq.lowCutHz)}`] : []), ...short].join(
    ', ',
  );
  return words === '' ? 'Changes nothing yet' : words[0]!.toUpperCase() + words.slice(1);
}

export function deEsserWords({ on, amount, hz }: DeEsser): string {
  return on ? `${sayPercent(amount)}, above ${sayHz(hz)}` : 'Softer s and t sounds';
}

export function compressorWords({ on, ratio, thresholdDb, mix }: Compressor): string {
  if (!on) return 'Loud and quiet closer together';
  const part = mix < 1 ? `, ${sayPercent(mix)} of it` : '';
  return `${sayRatio(ratio)} above ${sayDb(thresholdDb)}${part}`;
}

export function driveWords({ on, amount }: Drive): string {
  return on ? sayPercent(amount) : 'Warmth, then grit';
}

export function spaceWords(reverb: number, delay: number): string {
  const parts = [
    ...(reverb > 0 ? [`reverb ${sayPercent(reverb)}`] : []),
    ...(delay > 0 ? [`delay ${sayPercent(delay)}`] : []),
  ].join(', ');
  return parts === '' ? 'None' : parts[0]!.toUpperCase() + parts.slice(1);
}

export function tuningWords({ strength, speedMs, shift, formant, notes }: Tuning): string {
  return [
    `Strength ${sayPercent(strength)}, ${sayMs(speedMs)}`,
    ...(shift === 0 ? [] : [sayMove(shift)]),
    ...(formant === 0 ? [] : [`${formant < 0 ? 'bigger' : 'smaller'} singer`]),
    ...(notes ? ['own notes'] : []),
  ].join(', ');
}

/** Semitones that everything sung is moved by. */
export function sayMove(semitones: number): string {
  if (semitones === 0) return 'As sung';
  return `${Math.abs(semitones)} ${semitones > 0 ? 'up' : 'down'}`;
}

/** Semitones that the ring of the mouth is moved by. */
export function saySinger(semitones: number): string {
  if (semitones === 0) return 'As sung';
  return `${Math.abs(semitones)} ${semitones > 0 ? 'smaller' : 'bigger'}`;
}
