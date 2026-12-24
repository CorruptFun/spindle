/** What backing voices are called, and which of the one-tap choices they make up. */
import { MAX_BACKING_STEPS, type BackingVoice } from '@/studio/tracks/types';
import { BACKING_PRESETS } from '@/studio/tracks/voice';

const INTERVALS = ['Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];

/** `octave` is how many steps of the scale make one: twelve when there is no scale. */
export function backingName(steps: number, octave: number): string {
  if (steps === 0) return 'Double';
  const way = steps > 0 ? 'above' : 'below';
  const far = Math.abs(steps);
  if (far === octave) return `Octave ${way}`;
  if (octave === 7) return `${INTERVALS[far - 1]} ${way}`;
  const unit = octave === 12 ? 'semitone' : 'step';
  return `${far} ${unit}${far === 1 ? '' : 's'} ${way}`;
}

/** Everything a voice can sing beside another, highest first. */
export function stepChoices(octave: number): readonly { value: number; name: string }[] {
  return Array.from({ length: 2 * MAX_BACKING_STEPS + 1 }, (_, n) => {
    const value = MAX_BACKING_STEPS - n;
    return { value, name: backingName(value, octave) };
  });
}

/**
 * The presets that are there, by id, each with the ids of its voices. Those made
 * of the most voices come first, and no voice counts twice. How loud a voice is
 * and where it stands is the person's own business.
 */
export function presetVoices(
  backing: readonly BackingVoice[],
  octave: number,
): ReadonlyMap<string, readonly string[]> {
  const left = [...backing];
  const found = new Map<string, readonly string[]>();
  const sized = BACKING_PRESETS.map(({ id, voices }) => ({ id, voices: voices(octave) }));
  for (const { id, voices } of sized.sort((a, b) => b.voices.length - a.voices.length)) {
    const own: BackingVoice[] = [];
    for (const { steps } of voices) {
      const voice = left.find((each) => each.steps === steps && !own.includes(each));
      if (voice) own.push(voice);
    }
    if (own.length < voices.length) continue;
    for (const voice of own) left.splice(left.indexOf(voice), 1);
    found.set(
      id,
      own.map((voice) => voice.id),
    );
  }
  return found;
}
