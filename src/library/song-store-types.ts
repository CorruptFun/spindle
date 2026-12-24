import type { SongDoc, Take } from '@/studio/tracks/types';
import type { OwnPad } from '@/studio/types';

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

/** How a sound is played, whatever it is a recording of. */
export type SoundSettings = Omit<OwnPad, 'takeId' | 'name' | 'startSec' | 'lengthSec'>;

/** A sound kept outside any song, for all of them. */
export interface KeptSound extends Omit<Take, 'startSec'> {
  /**
   * What is played of its audio. There is hardly more than that: a little on
   * either side, which one that goes round needs where its end meets its beginning.
   */
  readonly startSec: number;
  readonly lengthSec: number;
  readonly settings: SoundSettings;
}

/** Sounds and their audio, kept on the device. They belong to no song, and no song needs them. */
export interface SoundStore {
  /** Newest first. */
  sounds(): Promise<KeptSound[]>;
  /** All of it, or, when this rejects, none of it. */
  keepSound(sound: KeptSound, channels: readonly Float32Array[]): Promise<void>;
  /** Nothing happens for a sound that is not there. */
  renameSound(id: string, name: string): Promise<void>;
  deleteSound(id: string): Promise<void>;
  /** One array per channel. Null when it is not there. */
  loadSound(id: string): Promise<{ sampleRate: number; channels: Float32Array[] } | null>;
}

/**
 * Songs and their audio, kept on the device.
 *
 * A take's audio is erased when no saved song lists it in `takes`: saveSong and
 * deleteSong see to that. Unfinished takes are never erased that way.
 * Every method rejects if the device cannot do it; a full device rejects with
 * StoreFullError.
 */
export interface SongStore extends SoundStore {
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
  /**
   * Clear up after visits that ended badly: erase audio that no song lists and
   * that cannot be recovered. `spared` are takes that a song needs which is not
   * in here yet.
   */
  tidy(spared: ReadonlySet<string>): Promise<void>;
}

/** Another tab has the songs open with an older version of the app, and would not let go of them. */
export class OldCopyError extends Error {
  constructor() {
    super('An older copy of the app is holding the songs');
  }
}

export class StoreFullError extends Error {
  constructor() {
    super('The device has no room left');
  }
}
