/** What a person does to a recorded voice: cleans it, moves its notes, gives it company. Used by state/tracks. */
import { guessScale } from '@/analysis/scale';
import { sungNotes } from '@/analysis/sung-notes';
import type { PitchTrack } from '@/analysis/pitch';
import {
  addBacking,
  changeBacking,
  clearPins,
  MAX_BACKING,
  MAX_PINS,
  newBacking,
  notesHeard,
  pinOf,
  removeBacking,
  removePin,
  sameScale,
  scaleName,
  setClean,
  setPin,
  type AudioTrack,
  type Scale,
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
  /** The same with another scale, as one step. */
  changeInScale(scale: Scale, tracks: Tracks): void;
  /** Whether the singing is being listened to for its scale. */
  finding(now?: boolean): boolean;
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
  | 'unpinAll'
  | 'sungNotes'
  | 'findScale'
>;

const FULL = `A voice can have ${MAX_BACKING} others with it. Take one away, or use another track.`;
const NO_SCALE =
  'What these sing depends on the song’s scale, and it has none yet. Choose the scale, then add them again.';
const NO_KEY =
  'The scale could not be told from the singing. It takes a few different notes, sung clearly. You can choose the scale yourself.';
const NOT_SUNG =
  'Nothing has been sung in this song yet. Record or import a voice, then try again.';
const FOUND_WHERE = 'You can change it under Scale.';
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

  /** What is sung in a take. Null when the song was put away, or when it cannot be had and the person was told. */
  const listenTo = async (takeId: string): Promise<SungTake | null> => {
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
        host.notify(`${name} could not be listened to. Close other tabs or apps, then try again.`);
      }
      return null;
    }
  };

  /**
   * The key of what is heard on these tracks. 'told' when a recording could not
   * be listened to and the person knows, or when they have gone to another song.
   */
  const keyOf = async (sung: readonly AudioTrack[]): Promise<Scale | 'told' | null> => {
    const notes = [];
    for (const { clips } of sung) {
      for (const clip of clips) {
        const take = await listenTo(clip.takeId);
        if (!take) return 'told';
        notes.push(...notesHeard(clip, take.notes));
      }
    }
    return guessScale(notes);
  };

  /** One search at a time: `work` is not begun while another is still listening. */
  const search = async (work: () => Promise<boolean>): Promise<boolean> => {
    if (host.finding()) return false;
    host.finding(true);
    try {
      return await work();
    } finally {
      host.finding(false);
    }
  };

  const allVoices = () => tracks().filter((track): track is AudioTrack => track.kind === 'audio');

  /** For voices that need a scale: the song's by now, or the one that was sung, on this track before any other. */
  const addInFoundScale = async (trackId: string, what: string | number): Promise<boolean> => {
    const { id } = host.song();
    const own = voiceOf(trackId);
    let found = own && (await keyOf([own]));
    if (!found) found = await keyOf(allVoices());
    if (host.song().id !== id || found === 'told') return false;
    const track = voiceOf(trackId);
    if (!track) return false;
    const chosen = host.song().scale;
    const scale = chosen ?? found;
    const voices = newBacking(track, what, scale);
    if (typeof voices === 'string') {
      host.notify(voices === 'full' ? FULL : NO_SCALE);
      return false;
    }
    const next = addBacking(tracks(), trackId, what, scale);
    if (chosen || !scale) return host.change(next);
    host.changeInScale(scale, next);
    host.notify(`The song is in ${scaleName(scale)} now, from what you sang. ${FOUND_WHERE}`);
    return true;
  };

  return {
    setClean(trackId, change) {
      const run = `clean ${trackId} ${Object.keys(change).join()}`;
      host.change(setClean(tracks(), trackId, change), run);
    },

    async addBacking(trackId, what) {
      const { scale } = host.song();
      const track = voiceOf(trackId);
      if (!track) return false;
      const voices = newBacking(track, what, scale);
      if (voices === 'scale') return search(() => addInFoundScale(trackId, what));
      if (voices === 'full') {
        host.notify(FULL);
        return false;
      }
      return host.change(addBacking(tracks(), trackId, what, scale));
    },

    async findScale(trackId) {
      const sung = allVoices().filter(({ id }) => trackId === undefined || id === trackId);
      if (sung.every(({ clips }) => clips.length === 0)) {
        host.notify(NOT_SUNG);
        return false;
      }
      return search(async () => {
        const { id } = host.song();
        const scale = await keyOf(sung);
        if (host.song().id !== id || scale === 'told') return false;
        if (!scale) {
          host.notify(NO_KEY);
          return false;
        }
        const already = sameScale(scale, host.song().scale);
        if (!already) host.changeInScale(scale, tracks());
        host.notify(
          already
            ? `What you sang is in ${scaleName(scale)}, which is the song’s scale already.`
            : `The song is in ${scaleName(scale)} now, from what you sang.`,
        );
        return true;
      });
    },

    changeBacking(trackId, voiceId, change) {
      const run = `backing ${voiceId} ${Object.keys(change).join()}`;
      host.change(changeBacking(tracks(), trackId, voiceId, change), run);
    },

    removeBacking(trackId, voiceId) {
      const gone = typeof voiceId === 'string' ? [voiceId] : voiceId;
      host.change(gone.reduce((now, id) => removeBacking(now, trackId, id), tracks()));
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

    unpinAll(trackId, pinIds) {
      let next = tracks();
      for (const [takeId, pins] of Object.entries(voiceOf(trackId)?.pins ?? {})) {
        for (const { id } of pins) {
          if (pinIds.includes(id)) next = removePin(next, trackId, takeId, id);
        }
      }
      host.change(next);
    },

    sungNotes: listenTo,
  };
}
