/** What a person does to a recorded voice: cleans it, moves its notes, gives it company. Used by state/tracks. */
import { sungNotes } from '@/analysis/sung-notes';
import type { PitchTrack } from '@/analysis/pitch';
import {
  addBacking,
  changeBacking,
  clearPins,
  MAX_BACKING,
  MAX_PINS,
  newBacking,
  pinOf,
  removeBacking,
  removePin,
  setClean,
  setPin,
  type AudioTrack,
  type SongDoc,
  type Tracks,
} from '@/studio/tracks';
import type { SungTake, TracksState } from './tracks-types';
import type { Tuner } from './tuning';

/** What this needs from the store that holds the open song. */
export interface SongVoicesHost {
  song(): SongDoc;
  /** One edit of the song. Those of a `run`, close together, are undone as one. */
  change(tracks: Tracks, run?: string): boolean;
  notify(message: string): void;
  loadAudio(takeId: string): Promise<boolean>;
  nameOfTake(takeId: string): string;
  tuner: Pick<Tuner, 'hear'>;
}

export type VoiceActions = Pick<
  TracksState,
  | 'setClean'
  | 'addBacking'
  | 'changeBacking'
  | 'removeBacking'
  | 'pinNote'
  | 'unpin'
  | 'clearPins'
  | 'sungNotes'
>;

const FULL = `A voice can have ${MAX_BACKING} others with it. Take one away, or use another track.`;
const NO_SCALE =
  'What these sing depends on the song’s scale, and it has none yet. Choose the scale, then add them again.';
const NO_PINS_LEFT =
  'No more notes of this recording can be moved. Put some back where they were first.';

export function songVoices(host: SongVoicesHost): VoiceActions {
  const tracks = () => host.song().tracks;
  const voiceOf = (trackId: string): AudioTrack | null => {
    const track = tracks().find((each) => each.id === trackId);
    return track?.kind === 'audio' ? track : null;
  };
  /** The notes of what was heard, worked out once. */
  const takes = new WeakMap<PitchTrack, SungTake>();

  return {
    setClean(trackId, change) {
      const run = `clean ${trackId} ${Object.keys(change).join()}`;
      host.change(setClean(tracks(), trackId, change), run);
    },

    addBacking(trackId, what) {
      const { scale } = host.song();
      const track = voiceOf(trackId);
      if (!track) return false;
      const voices = newBacking(track, what, scale);
      if (typeof voices === 'string') {
        host.notify(voices === 'full' ? FULL : NO_SCALE);
        return false;
      }
      return host.change(addBacking(tracks(), trackId, what, scale));
    },

    changeBacking(trackId, voiceId, change) {
      const run = `backing ${voiceId} ${Object.keys(change).join()}`;
      host.change(changeBacking(tracks(), trackId, voiceId, change), run);
    },

    removeBacking(trackId, voiceId) {
      host.change(removeBacking(tracks(), trackId, voiceId));
    },

    pinNote(trackId, takeId, note, midi) {
      const run = `pin ${trackId} ${takeId} ${note.startSec}`;
      const track = voiceOf(trackId);
      const pins = track?.pins[takeId] ?? [];
      if (track && pins.length >= MAX_PINS && !pinOf(track, takeId, note)) {
        host.notify(NO_PINS_LEFT);
        return;
      }
      host.change(setPin(tracks(), trackId, takeId, note, midi), run);
    },

    unpin(trackId, takeId, pinId) {
      host.change(removePin(tracks(), trackId, takeId, pinId));
    },

    clearPins(trackId, takeId) {
      host.change(clearPins(tracks(), trackId, takeId));
    },

    async sungNotes(takeId) {
      const { id, takes: known } = host.song();
      if (!known.some((take) => take.id === takeId)) return null;
      const here = () => host.song().id === id;
      const name = host.nameOfTake(takeId);
      try {
        if (!(await host.loadAudio(takeId))) {
          if (here()) host.notify(`${name} could not be read from this device.`);
          return null;
        }
        const pitch = await host.tuner.hear(takeId);
        if (!pitch || !here()) return null;
        let take = takes.get(pitch);
        if (!take) {
          take = { notes: sungNotes(pitch), pitch };
          takes.set(pitch, take);
        }
        return take;
      } catch (error) {
        console.warn('A recording could not be listened to:', error);
        if (here()) {
          host.notify(
            `${name} could not be listened to. Close other tabs or apps, then try again.`,
          );
        }
        return null;
      }
    },
  };
}
