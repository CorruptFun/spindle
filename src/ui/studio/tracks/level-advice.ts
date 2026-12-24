/** What to make of the microphone's level: whether a singer has to come closer or stand back. */
import { gainToDb } from '@/lib/audio-math';

/** `clipped` is too high as well, and part of it was lost. */
export type LevelWord = 'waiting' | 'low' | 'good' | 'high' | 'clipped';

export const ADVICE: Readonly<Record<LevelWord, { word: string; advice: string }>> = {
  waiting: {
    word: 'Listening',
    advice: 'Sing the loudest part, from where you will stand.',
  },
  low: {
    word: 'Too low',
    advice: 'Come closer, or turn the microphone up where your device or interface lets you.',
  },
  good: { word: 'Good', advice: 'Stay about this far from the microphone.' },
  high: {
    word: 'Too high',
    advice: 'Stand back a little, or turn the microphone down.',
  },
  clipped: {
    word: 'Too high',
    advice: 'The top was cut off just now. Stand back, or turn the microphone down.',
  },
};

/** As loud as an input goes, or as good as: there the sound is cut off. */
export const CLIP_LEVEL = 0.99;
/** Softer than this is the room, not somebody singing. */
const HEARD_DB = -42;
export const LOW_DB = -24;
/** So near the top that the next loud note will not fit. */
export const HIGH_DB = -3;

const BUCKET_MS = 250;
/** The loudest of the last few seconds is what counts. */
const BUCKETS = 12;
/** Every loud note begins softly: it takes this long of nothing louder to be too low. */
const LOW_FOR_MS = 1000;
const HOLD_CLIP_MS = 5000;
/** The verdict on what was sung stays there to be read once it is over. */
const HOLD_WORD_MS = 12_000;

export interface LevelJudge {
  /** The level of now, 1 for full scale, asked for every frame. Allocates nothing. */
  hear: (level: number, nowMs: number) => LevelWord;
}

export function createLevelJudge(): LevelJudge {
  const peaks = new Float32Array(BUCKETS);
  let bucket = 0;
  let bucketAt = -Infinity;
  let clippedAt = -Infinity;
  let lowSince: number | null = null;
  let word: LevelWord = 'waiting';
  let wordAt = -Infinity;

  return {
    hear(level, nowMs) {
      if (nowMs - bucketAt > BUCKET_MS * BUCKETS) {
        peaks.fill(0);
        bucketAt = nowMs;
      }
      while (nowMs - bucketAt >= BUCKET_MS) {
        bucket = (bucket + 1) % BUCKETS;
        peaks[bucket] = 0;
        bucketAt += BUCKET_MS;
      }
      peaks[bucket] = Math.max(peaks[bucket]!, level);
      if (level >= CLIP_LEVEL) clippedAt = nowMs;
      if (nowMs - clippedAt < HOLD_CLIP_MS) {
        word = 'clipped';
        wordAt = nowMs;
        return word;
      }
      let loudest = 0;
      for (const peak of peaks) loudest = Math.max(loudest, peak);
      const db = gainToDb(loudest);
      if (db >= HEARD_DB) {
        if (db >= LOW_DB) {
          lowSince = null;
          word = db < HIGH_DB ? 'good' : 'high';
        } else {
          lowSince ??= nowMs;
          if (nowMs - lowSince >= LOW_FOR_MS) word = 'low';
        }
        wordAt = nowMs;
        return word;
      }
      lowSince = null;
      if (nowMs - wordAt > HOLD_WORD_MS) {
        word = 'waiting';
      }
      return word;
    },
  };
}
