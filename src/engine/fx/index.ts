/**
 * engine/fx: what a track's sound goes through in Studio, and the reverb and
 * delay that a song's tracks share. `types.ts` says what there is to set.
 *
 * Gate, de-esser, compressor and drive are our own kernels (`gate.ts`,
 * `de-esser.ts`, `compressor.ts` and `drive.ts`, put together in `dynamics.ts`
 * and run by `worklets/dynamics.worklet.ts`); the rest is built from the
 * browser's nodes. Everything can be switched, changed or taken out while it
 * sounds.
 *
 * To come: one-knob colour effects per channel for the decks (filter, noise,
 * crush, dub echo, space) and beat-timed ones (flanger, phaser, roll, gate).
 */
export * from './types';
