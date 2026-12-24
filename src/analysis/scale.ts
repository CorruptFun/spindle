import type { SungNote } from './sung-notes';

/** A major or a minor key. */
export interface SungKey {
  /** 0 is C, up to 11 for B. */
  readonly root: number;
  readonly mode: 'major' | 'minor';
}

/**
 * How much of a tune in a key falls on each semitone above its first note, as
 * shares of a hundred. Drawn after what folk songs do: they rest on the first,
 * third and fifth, and pass the notes in between. Those from outside are slips,
 * but for the sharp sixth and seventh of a minor tune on its way up.
 */
const SHARES: Readonly<Record<SungKey['mode'], readonly number[]>> = {
  major: [20, 0.8, 14, 0.8, 17, 12, 0.8, 19, 0.8, 10, 0.8, 7],
  minor: [20, 0.8, 13, 16, 0.8, 12, 0.8, 19, 7, 2, 8, 3],
};
/** A tune comes to rest on its first note, and nearly always ends there. In notes' worth of evidence. */
const HOME = 0.05;

/** Less than this has not been a tune yet. */
const LEAST_NOTES = 4;
const LEAST_PITCHES = 3;
const LEAST_SEC = 1.5;
/** What a pitch has to have of the whole to be more than a slip. */
const HEARD_SHARE = 0.04;
/** However long a note is held, it says no more than this. */
const LONGEST_SEC = 1.5;
/** How much of a tune has to be in its key. */
const FITS = 0.86;

const STEPS: Readonly<Record<SungKey['mode'], readonly number[]>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  // With the sharp seventh, which minor tunes use beside the other.
  minor: [0, 2, 3, 5, 7, 8, 10, 11],
};

const wrap = (note: number) => ((note % 12) + 12) % 12;

/**
 * The key a melody is in, from the notes that were sung and how long each was.
 * Somebody alone is hardly ever at concert pitch: how far off they are all
 * along is worked out first, and the notes are named from there. Null when
 * there is too little to go by, or when they fit no key.
 */
export function guessScale(notes: readonly Pick<SungNote, 'midi' | 'lengthSec'>[]): SungKey | null {
  const sung = notes
    .filter(({ midi, lengthSec }) => Number.isFinite(midi) && lengthSec > 0)
    .map(({ midi, lengthSec }) => ({ midi, sec: Math.min(LONGEST_SEC, lengthSec) }));
  const total = sung.reduce((sum, { sec }) => sum + sec, 0);
  if (sung.length < LEAST_NOTES || total < LEAST_SEC) return null;

  // Goes round, as 0.9 and 0.1 of a semitone are next to each other.
  let x = 0;
  let y = 0;
  for (const { midi, sec } of sung) {
    x += sec * Math.cos(2 * Math.PI * midi);
    y += sec * Math.sin(2 * Math.PI * midi);
  }
  const off = Math.atan2(y, x) / (2 * Math.PI);

  /** How much of the time was spent on each note of the octave. */
  const heard = new Array<number>(12).fill(0);
  for (const { midi, sec } of sung) {
    // Between two notes it is a little of each.
    const place = wrap(midi - off);
    const low = Math.floor(place);
    const past = Math.min(1, Math.max(0, (place - low - 0.3) / 0.4));
    heard[low % 12]! += ((1 - past) * sec) / total;
    heard[(low + 1) % 12]! += (past * sec) / total;
  }
  if (heard.filter((share) => share >= HEARD_SHARE).length < LEAST_PITCHES) return null;

  const last = wrap(Math.round(sung[sung.length - 1]!.midi - off));
  let best: SungKey | null = null;
  let most = -Infinity;
  for (const mode of ['major', 'minor'] as const) {
    const shares = SHARES[mode];
    for (let root = 0; root < 12; root += 1) {
      let score = root === last ? HOME : 0;
      for (let step = 0; step < 12; step += 1) {
        score += heard[(root + step) % 12]! * Math.log(shares[step]!);
      }
      if (score > most) {
        most = score;
        best = { root, mode };
      }
    }
  }
  if (!best) return null;
  const { root, mode } = best;
  const inside = STEPS[mode].reduce((sum, step) => sum + heard[(root + step) % 12]!, 0);
  return inside >= FITS ? best : null;
}
