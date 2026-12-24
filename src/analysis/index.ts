/**
 * analysis: everything we learn about a track by listening to it. Pure
 * functions on decoded audio, so they can move into a Web Worker unchanged.
 *
 * Today: waveform peaks for the whole-track overview (computePeaks) and for the
 * close-up, scrolling waveform (computeDetailPeaks).
 * For the studio: the pitch of a voice (detectPitch), the notes it sang, written
 * down (melodyNotes) or as they were (sungNotes), and the voice made to a recipe
 * (makeVoice): without the noise behind it, in tune, with others singing along.
 * That takes a while: voice-work.ts does it in a worker.
 * Also the key a melody is in (guessScale).
 * And the key that a recorded sound is at, to play it as an instrument (guessRoot).
 * For the pads: where sounds begin (findHits), and longer or shorter at the same
 * pitch (stretch).
 * Milestone 2: the close-up in three frequency bands, run off the main thread.
 * Milestone 3: BPM, beat grid, musical key, loudness for auto-gain.
 *
 * Results are plain data, cached by the library so a track is analysed once.
 */
export * from './peaks';
export * from './pitch';
export { tuneVoice, UNTUNED, type PinnedNote, type TuneSettings } from './tune';
export { melodyNotes, type MelodyNote } from './melody';
export * from './sung-notes';
export * from './scale';
export { cleanVoice } from './clean';
export type { BackingPart, BackingSettings } from './backing';
export { makeVoice, oneOf, type Learned, type VoiceRecipe } from './voice-recipe';
export * from './root';
export * from './hits';
export * from './stretch';
export { listenForPitch, makeInBackground, type WorkOptions } from './voice-work';
