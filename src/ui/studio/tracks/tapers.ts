/** How far a slider has to go for a value, and how the value is said. */
import { clamp } from '@/lib/audio-math';

/** Between a slider's travel, 0..1, and what it is set to. */
export interface Taper {
  readonly travelOf: (value: number) => number;
  readonly valueAt: (travel: number) => number;
}

/** No finer than anyone can hear or read, and finer than the smallest step of a slider. */
const tidy = (value: number) => Number(value.toPrecision(3));

/** Equal steps are equal ratios, as pitches, times and ratios are heard. */
export function ratios({ min, max }: { readonly min: number; readonly max: number }): Taper {
  const whole = Math.log(max / min);
  return {
    travelOf: (value) => clamp(Math.log(value / min) / whole, 0, 1),
    valueAt: (travel) => clamp(tidy(min * Math.exp(whole * travel)), min, max),
  };
}

/** The first step of the slider is taken up by Off, which is 0. */
const OFF_SHARE = 0.01;
export function startingAtOff(taper: Taper): Taper {
  return {
    travelOf: (value) => (value <= 0 ? 0 : OFF_SHARE + (1 - OFF_SHARE) * taper.travelOf(value)),
    valueAt: (travel) =>
      travel < OFF_SHARE / 2 ? 0 : taper.valueAt((travel - OFF_SHARE) / (1 - OFF_SHARE)),
  };
}

/** From nothing at all, in small steps first and larger ones later. */
export function slowing(max: number): Taper {
  return {
    travelOf: (value) => Math.cbrt(clamp(value / max, 0, 1)),
    valueAt: (travel) => Math.round(max * travel ** 3),
  };
}

const short = (value: number, digits: number) => String(Number(value.toFixed(digits)));

export function sayDb(db: number): string {
  const size = short(Math.abs(db), 1);
  if (size === '0') return '0 dB';
  return `${db > 0 ? '+' : '−'}${size} dB`;
}

export function sayHz(hz: number): string {
  if (hz <= 0) return 'Off';
  return hz < 1000 ? `${Math.round(hz)} Hz` : `${short(hz / 1000, 1)} kHz`;
}

export function sayMs(ms: number): string {
  return `${short(ms, ms < 10 ? 1 : 0)} ms`;
}

export function sayRatio(ratio: number): string {
  return `${short(ratio, ratio < 10 ? 1 : 0)} : 1`;
}

export function sayPercent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function sayPan(pan: number): string {
  const share = Math.round(Math.abs(pan) * 100);
  if (share === 0) return 'Centre';
  return `${share}% ${pan < 0 ? 'left' : 'right'}`;
}

const NOTE_LENGTHS: readonly (readonly [beats: number, name: string])[] = [
  [0.25, '1/16'],
  [1 / 3, '1/8 triplet'],
  [0.5, '1/8'],
  [2 / 3, '1/4 triplet'],
  [0.75, '1/8 dotted'],
  [1, '1/4'],
  [1.5, '1/4 dotted'],
  [2, '1/2'],
  [3, '1/2 dotted'],
  [4, '1 bar'],
];

/** The time between echoes as musicians say it. */
export function delayName(beats: number): string {
  const known = NOTE_LENGTHS.find(([length]) => Math.abs(length - beats) < 1e-3);
  return known?.[1] ?? `${short(beats, 2)} beats`;
}

/** What a list of delay times offers, shortest first, the one in use among them. */
export function delayTimes(inUse: number): { value: string; name: string }[] {
  const known = NOTE_LENGTHS.map(([beats]) => beats);
  const all = known.some((beats) => Math.abs(beats - inUse) < 1e-3) ? known : [...known, inUse];
  return all
    .sort((a, b) => a - b)
    .map((beats) => ({ value: String(beats), name: delayName(beats) }));
}
