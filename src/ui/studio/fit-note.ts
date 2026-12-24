import { LEAST_STRETCH, MOST_STRETCH } from '@/analysis/stretch';
import { guessBeats } from '@/studio/pads';
import type { OwnPad } from '@/studio/types';

type Fitted = Pick<OwnPad, 'lengthSec' | 'semitones' | 'fitBeats'>;

/** As it is heard: higher is shorter. */
const heardSec = ({ lengthSec, semitones }: Fitted): number => lengthSec * 2 ** (-semitones / 12);
const beats = (count: number): string => `${count} ${count === 1 ? 'beat' : 'beats'}`;

/** The number of beats a sound was most likely meant to last. */
export function likelyBeats(sound: Fitted, bpm: number): number {
  return guessBeats(heardSec(sound), bpm);
}

/** How long a sound is against the beat, or what is done to it to make it last. */
export function fitNote(sound: Fitted, bpm: number): string {
  const now = (heardSec(sound) * bpm) / 60;
  const { fitBeats } = sound;
  if (fitBeats === null) {
    const near = Math.round(now * 10) / 10;
    const likely = likelyBeats(sound, bpm);
    return `Now ${beats(near)} long.${near === likely ? '' : ` ${likely} is the closest.`}`;
  }
  if (fitBeats / now > MOST_STRETCH) {
    return `Too short for ${beats(fitBeats)}: the rest of them stays silent.`;
  }
  if (fitBeats / now < LEAST_STRETCH) {
    return `Too long for ${beats(fitBeats)}: its end is cut off.`;
  }
  return `Lasts ${beats(fitBeats)} at any tempo, at the same pitch.`;
}
