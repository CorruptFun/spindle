/**
 * engine/recorder: listening to a microphone or an instrument.
 *
 * The `Microphone` opens an input only when asked, hands over what it hears in
 * chunks stamped with the audio clock, and measures how late sound comes back
 * in (`timing.ts`), so that a recording can be put where it was played. The
 * capture itself runs on the audio thread (`worklets/capture.worklet.ts`).
 *
 * Milestone 6 adds recording a mix of the decks, from the master bus. Only
 * decks whose capabilities allow `record` may feed it (protected streams never do).
 */
export * from './types';
export { Microphone } from './Microphone';
