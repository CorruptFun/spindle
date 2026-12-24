import type { SongDoc, Take } from '@/studio/tracks/types';

export interface SongSummary {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
}

/** Where a recording belongs, kept with it so that it can be put back after a crash. */
export interface TakePlace {
  readonly songId: string;
  readonly trackId: string;
  /** The beat the recording was started from. */
  readonly startBeat: number;
  /** Seconds into the audio at which that beat is. */
  readonly offsetSec: number;
  /** For a recording that went round a stretch of the song: how long once round takes, in seconds. */
  readonly loopSec?: number;
}

export interface UnfinishedTake {
  /** `frames` counts what reached the device. */
  readonly take: Take;
  readonly place: TakePlace;
}

/**
 * Songs and their audio, kept on the device.
 *
 * A take's audio is erased when no saved song lists it in `takes`: saveSong and
 * deleteSong see to that. Unfinished takes are never erased that way.
 * Every method rejects if the device cannot do it; a full device rejects with
 * StoreFullError.
 */
export interface SongStore {
  /** False when things are only remembered until the app is closed. */
  readonly lasting: boolean;
  /** Newest first. */
  songs(): Promise<SongSummary[]>;
  /** As saved, not checked: pass it through parseSong. Null when there is none. */
  loadSong(id: string): Promise<unknown>;
  saveSong(song: SongDoc): Promise<void>;
  deleteSong(id: string): Promise<void>;

  /** Start a take whose audio arrives in pieces. With a place it is a recording that can be recovered. */
  beginTake(take: Take, place?: TakePlace): Promise<void>;
  /** One Float32Array per channel, following on from the last piece. */
  appendTake(id: string, channels: readonly Float32Array[]): Promise<void>;
  /** The take is whole and a saved song lists it (save the song first): it no longer needs recovering. */
  finishTake(id: string): Promise<void>;
  /** Erase a take that no song lists. */
  discardTake(id: string): Promise<void>;
  /** The whole take, one array per channel. Null when it is not there. */
  loadTake(id: string): Promise<{ sampleRate: number; channels: Float32Array[] } | null>;
  /** Recordings that were cut short by the app closing. Ones that began since this store opened are not listed. */
  unfinishedTakes(): Promise<UnfinishedTake[]>;
}

export class StoreFullError extends Error {
  constructor() {
    super('The device has no room left');
  }
}
