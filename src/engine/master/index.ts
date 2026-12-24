/**
 * engine/master: what is done to a whole song at the end. `MasterChain` is the
 * kernel, `MasterBus` runs it live, `finish-work` runs it for a file, and
 * `loudness` measures. `types.ts` says what there is to set.
 */
export * from './types';
export { measure } from './loudness';
export { finishSong, matchSong, type FinishedSong, type FinishingJob } from './finish-work';
export type { FoundGain } from './finish';
