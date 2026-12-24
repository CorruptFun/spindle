/**
 * engine/keys: the keyboard instrument. Notes are built from oscillators as
 * keys go down (KeysSynth), from sounds described as plain data (patches), or
 * are a recording played at the pitch of each key (SampleKeys).
 */
export * from './KeysSynth';
export * from './patches';
export * from './SampleKeys';
export * from './types';
