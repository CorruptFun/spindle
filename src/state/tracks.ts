import { create } from 'zustand';
import { melodyNotes } from '@/analysis/melody';
import { computeDetailPeaks, type DetailPeaks } from '@/analysis/peaks';
import { listenForPitch } from '@/analysis/voice-work';
import { BRAND } from '@/config/brand';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { PcmAudio } from '@/engine/core/types';
import { DEFAULT_VELOCITY } from '@/engine/keys/types';
import { LIMITER_DELAY_SEC } from '@/engine/mixer/mix-law';
import {
  MicrophoneError,
  type CaptureChunk,
  type MicrophoneControl,
  type MicrophoneProblem,
} from '@/engine/recorder/types';
import type { PadSound } from '@/engine/sampler/types';
import { renderFinished } from '@/engine/tracks/render-finished';
import { playTone } from '@/engine/tracks/tone';
import type { SongScore } from '@/engine/tracks/types';
import { clamp } from '@/lib/audio-math';
import { encodeWav } from '@/lib/wav';
import { MemoryStore } from '@/library/memory-store';
import { openSongStore } from '@/library/open-store';
import {
  OldCopyError,
  StoreFullError,
  type SongStore,
  type TakePlace,
  type UnfinishedTake,
} from '@/library/song-store-types';
import { decodeAudioFile, isAudioFile, pickAudioFiles } from '@/sources/local';
import { TrackLoadError } from '@/sources/types';
import {
  addPoint,
  changeEffects,
  clearLine,
  movePoint,
  removePoint,
  setPreset,
  setTuning,
  addNote,
  addNoteClip,
  addNoteTrack,
  changeNotes,
  chooseLayer,
  clipEnd,
  clipTakes,
  isAudioClip,
  isNoteClip,
  keepChosen,
  layNotes,
  MIN_NOTE_BEATS,
  MAX_LAYERS,
  NEW_CLIP_BARS,
  removeNotes,
  setSample,
  setVoice,
  tidyNotes,
  type Note,
  audibleTracks,
  addAudioTrack,
  addLoopClip,
  audioSeconds,
  BEATS_PER_BAR,
  buildScore,
  carryPins,
  changeTrack,
  copySong,
  deleteClip,
  duplicateClip,
  EMPTY_HISTORY,
  fadeClip,
  findClip,
  findVoice,
  followVoice,
  freeName,
  historyUses,
  maxBeat,
  MAX_SONG_AUDIO_SEC,
  MAX_SONG_SEC,
  MAX_TAKE_SEC,
  MIN_AUDIO_CLIP_SEC,
  moveClip,
  newId,
  newSong,
  padTakes,
  parseSong,
  placeClip,
  redo,
  remember,
  removeTrack,
  sameScale,
  sampleBufferId,
  secPerBeat,
  shiftTrack,
  songEnd,
  songFromBeat,
  splitClip,
  stripSettings,
  takeSeconds,
  tidyName,
  trimClipEnd,
  trimClipStart,
  undo,
  usedTakes,
  voicesRoomSec,
  type Clip,
  type EditContext,
  type History,
  type SongDoc,
  type Step,
  type Take,
  type Tracks,
} from '@/studio/tracks';
import { beatToWrite } from '@/studio/project';
import type { OwnPad } from '@/studio/types';
import { useBooth } from './booth';
import { editRuns } from './edit-runs';
import { createInstruments } from './instruments';
import { renderWith, songMaster } from './master';
import { onPadSounds, padAudioChanged, padSounds, readPadAudioFrom } from './pad-sounds';
import type { PadDesk } from './pads';
import {
  download,
  fileName,
  renderStems,
  songFiles,
  stemTracks,
  type Job,
  type SoundForRender,
} from './song-files';
import { useSettings } from './settings';
import { songSounds, type SoundDesk } from './song-sounds';
import { beatHistoryUses, beatOwner, setBeatOwner, stopKeepingBeat, useStudio } from './studio';
import {
  followTakes,
  hasTakes,
  isTaken,
  roundOf,
  takesOfTune,
  takesThere,
  tuneOf,
  withoutTake,
  withRecording,
  withTune,
  type Place,
} from './takes';
import type { ClipEdit, TracksState } from './tracks-types';
import { createTuner, sayNoRoom } from './tuning';
import { songVoices } from './voices';

export type { ClipEdit, RecordingPhase, TracksState } from './tracks-types';

const OPEN_SONG_KEY = `${BRAND.storagePrefix}.studio.song`;
/** The open song, when the app was put away with changes that may not have reached the library. */
const UNSAVED_KEY = `${BRAND.storagePrefix}.studio.unsaved`;
const TIMING_KEY = `${BRAND.storagePrefix}.studio.timing`;
const SAVE_DELAY_MS = 400;
/** A tempo being dragged settles for this long before a playing song starts again at the new one. */
const TEMPO_SETTLE_MS = 150;
/** Audio is handed to the device in pieces of this many frames, so that no single write is huge. */
const WRITE_FRAMES = 480_000;
const LOCK_WAIT_MS = 2000;
/** A note this much before the first beat was meant for it: hands run a little ahead. */
const EARLY_BEATS = 0.5;
const COUNT_IN_BEATS = BEATS_PER_BAR;
/** Struck this close before the end of a round and held on, it was meant for the beginning of the next. */
const EARLY_TURN_BEATS = 1 / 8;
/** The furthest a timing correction can reasonably be. */
const MAX_TIMING_MS = 1000;

const FIRST_SONG = 'My song';
const NEW_SONG = 'New song';

const MICROPHONE_PROBLEMS: Record<MicrophoneProblem, string> = {
  refused:
    'The microphone is not allowed. Allow it for this site in the browser’s settings, then try again.',
  missing: 'No microphone was found on this device.',
  busy: 'Another app is using the microphone. Close it, then try again.',
  unsupported:
    'This browser cannot record. Try a current version of Chrome, Edge, Safari or Firefox.',
  lost: 'The microphone was disconnected.',
};

const FULL = 'There is no room left on this device.';
export const TOO_MUCH_AUDIO = `A song can hold ${MAX_SONG_AUDIO_SEC / 60} minutes of recordings (stereo files count double). Remove a clip to make room.`;

const LONG_ENOUGH = 'That is as long as this recording can be. It has been kept.';
const SONG_FULL = 'The song is full: there is no time left here to record in.';
const ALL_TAKES = `That is ${MAX_LAYERS} takes, the most one part can hold. They are all kept.`;
const TAKES_FULL = `There are ${MAX_LAYERS} takes here already, the most one part can hold. Remove some, or keep only what is chosen, then record again.`;
const TAKES_CROWDED = `One part can hold ${MAX_LAYERS} takes, so the oldest ones here are now only in Recordings.`;
const NO_TUNE =
  'No tune was heard in that recording. Hum or sing one note at a time, close to the microphone, and try again.';
const NO_ROOM_FOR_NOTES =
  'The notes need a track of their own, and this song has as many as it can hold. Remove one, then try again.';

const NO_TRACK = 'This song has no room for another track. The sound is in Recordings.';
const NOT_CONNECTED =
  'The input you chose is not connected, so the usual one is used. Plug yours in and choose it again to go back to it.';
const NOT_MONITORED =
  '“Hear yourself” is off, because the headphones or speakers have changed. Switch it on again once you wear headphones.';
/** What to do about a song that is not on the device. */
const AS_A_FILE = 'Save it as a file, in Songs, before you close the app.';
const MAKE_ROOM = 'Delete a song you do not need, or save this one as a file, in Songs.';
const NOT_KEPT =
  'This browser is not keeping songs on this device. Export what you want to keep before you close the app.';

type Audio = readonly Float32Array[];

/** A recording in progress. */
interface Session {
  readonly id: string;
  readonly trackId: string;
  readonly startBeat: number;
  /** When the song's `startBeat` sounded, plus the way to the ear and back: on the audio clock. */
  startsAtSec: number;
  /** How long once round takes, when it goes round the cycle. */
  readonly loopSec: number | undefined;
  readonly sampleRate: number;
  /** Where in the audio the song's start is. Known once the first chunk is here. */
  offsetSec: number | null;
  readonly chunks: Float32Array[];
  frames: number;
  storedFrames: number;
  /** Every write waits for the one before it. */
  writing: Promise<void>;
  /** The device refused a write: what is recorded from here on lives in memory only. */
  failed: unknown;
  readonly maxSec: number;
  /** What to say when it has to stop there. */
  readonly whyMax: string;
  /** How long sound takes to go out and come back in: what the start was corrected by. */
  readonly roundTripSec: number;
}

interface Wiring {
  attach: (engine: AudioEngine, microphone: MicrophoneControl) => void;
  load: (store: SongStore) => Promise<void>;
  rest: () => Promise<boolean>;
  padDesk: PadDesk;
  soundDesk: SoundDesk;
}

/** The things only the app itself does, kept out of what the screens can see. */
let wiring: Wiring;
let engine: AudioEngine | null = null;
let microphone: MicrophoneControl | null = null;
let store: SongStore | null = null;
/** Decoded takes of the open song, ready to play. */
const audio = new Map<string, AudioBuffer>();
const loadingAudio = new Map<string, Promise<boolean>>();
let history: History = EMPTY_HISTORY;
const joinsRun = editRuns();
/** The browser is asking about the microphone. */
let opening: Promise<boolean> | null = null;
let session: Session | null = null;
/** Notes being recorded: no microphone, and nothing to wait for. */
interface NoteSession {
  readonly trackId: string;
  readonly from: number;
  /** The stretch it goes round, in beats. */
  readonly round: { start: number; end: number } | null;
  /** `since` is when the start of the note was heard, on the audio clock. */
  readonly held: Map<number, { start: number; velocity: number; since: number }>;
  readonly played: Omit<Note, 'id'>[];
  readonly limit: ReturnType<typeof setTimeout>;
}
let noteSession: NoteSession | null = null;
/** A recording goes round: when the first round began on the audio clock, and how long each takes. */
let turns: { readonly fromSec: number; readonly sec: number } | null = null;
/** Counts up when what is being listened to for its tune is not wanted any more. */
let listenToken = 0;
/** Counts up whenever the timeline is left. */
let visit = 0;
/** Keys that are down, and the track each one sounds on. */
const keysDown = new Map<number, string>();
/** Ends the recording of a sound for a pad, and keeps it. Null when there is none: see state/pads. */
let finishPad: (() => Promise<void>) | null = null;
let finishing: Promise<void> | null = null;
/** Counts up whenever a recording that is still starting should be given up. */
let startToken = 0;
let audition: AudioBufferSourceNode | null = null;
/** Ends the tone that was given to hear a pitch by. */
let hushTone: () => void = () => undefined;
let rendering: Job<unknown> | null = null;
let renderToken = 0;
/** Seconds per beat of the score the player has, which trails the tempo while it is being dragged. */
let playerBeatSec = secPerBeat(120);
let kitInPlayer: readonly (PadSound | null)[] | null = null;
const toldAboutTempo = new Set<string>();
let toldAboutSaving = false;
let remindedNotKept = false;
/** The song that was asked to be left although it is not all saved. Asking again leaves it. */
let leavingUnsaved: string | null = null;
/** Takes the device refused: in memory until the app closes, or another song is opened. */
const unstored = new Set<string>();
/** Takes whose audio is whole on the device, waiting for a song that lists them to be saved. */
const unlisted = new Set<string>();
let askedToLast = false;

function notify(message: string): void {
  useBooth.getState().notify(message);
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be switched off; it then simply is not remembered.
  }
}

function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // See write.
  }
}

/**
 * Ask the browser not to clear the songs away when it needs room. Some browsers
 * put this to the person, so it is asked once, and only with something to keep.
 */
function askToLast(): void {
  if (askedToLast || !store?.lasting) return;
  askedToLast = true;
  void navigator.storage?.persist?.().catch(() => false);
}

function readTimings(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(read(TIMING_KEY) ?? '{}');
    if (typeof saved !== 'object' || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === 'number' && Number.isFinite(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

const beat = () => useStudio.getState().project;

function toBuffer(channels: Audio, sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({
    length: channels[0]!.length,
    numberOfChannels: channels.length,
    sampleRate,
  });
  channels.forEach((samples, channel) => buffer.getChannelData(channel).set(samples));
  return buffer;
}

function join(chunks: readonly Float32Array[], frames: number): Float32Array {
  const whole = new Float32Array(frames);
  let at = 0;
  for (const chunk of chunks) {
    if (at >= frames) break;
    whole.set(chunk.subarray(0, frames - at), at);
    at += chunk.length;
  }
  return whole;
}

/** Something the person played, sang or brought in: worth asking to keep for good. */
function hasOwnMusic(song: SongDoc): boolean {
  return (
    song.takes.length > 0 ||
    song.tracks.some(({ clips }) =>
      clips.some((clip: Clip) => isNoteClip(clip) && clip.notes.length > 0),
    )
  );
}

export function importProblem(error: unknown): string {
  if (error instanceof StoreFullError) return `${FULL} That file was not added.`;
  switch (error instanceof TrackLoadError ? error.reason : 'failed') {
    case 'unsupported':
      return 'That is not a kind of sound file this app can use.';
    case 'protected':
      return 'That file is copy-protected, so it cannot be used in a song.';
    case 'too-long':
      return 'That file is too long to hold in a song.';
    default:
      return 'Something went wrong reading that file.';
  }
}

/**
 * The song on the timeline. The engine plays it and the library keeps it; this
 * store holds the open song, turns what the person does into edits, and runs a
 * recording from the count-in to the clip.
 *
 * The song's beat (kit, tempo, loops) belongs to useStudio while the song is
 * open, and is put back into the song each time it is saved.
 */
export const useTracks = create<TracksState>()((set, get, self) => {
  const context = (): EditContext => ({ bpm: beat().bpm, takes: get().song.takes });
  const recordingNow = () => get().recording !== 'off';

  /** Resolves once something in this store is so. */
  const until = async (so: () => boolean): Promise<void> => {
    while (!so()) {
      await new Promise<void>((resolve) => {
        const stop = self.subscribe(() => {
          stop();
          resolve();
        });
      });
    }
  };

  /** What is under way, and would be lost if the app went away now. */
  const deeds = new Set<Promise<unknown>>();
  const hold = <T>(work: Promise<T>): Promise<T> => {
    const over = (): void => void deeds.delete(work);
    deeds.add(work);
    work.then(over, over);
    return work;
  };

  // ---- Playing -------------------------------------------------------------

  let tempoTimer: ReturnType<typeof setTimeout> | undefined;

  const tuner = createTuner({
    audioOf: (takeId) => audio.get(takeId),
    give: (id, buffer) => engine?.song.setBuffer(id, buffer),
    onChange: () => sync(),
    onWorking: (tuningTracks) => set({ tuningTracks }),
    onFailed: ({ takeId, work }) =>
      notify(
        `${nameOfTake(takeId)} could not be ${work}, so it plays as it was recorded. Change one of those settings to try again.`,
      ),
    roomSec: () => voicesRoomSec(get().song.tracks, get().song.takes, beat()),
    onNoRoom: (takeIds) => notify(sayNoRoom(takeIds.map(nameOfTake))),
  });

  const instruments = createInstruments({
    sampleRate: () => engine?.context.sampleRate ?? null,
    // One that cannot be read is known by its empty picture: see unreadable.
    audioOf: (takeId) =>
      takeInMemory(takeId) ?? (get().peaks.get(takeId)?.durationSec === 0 ? null : undefined),
    give: (id, buffer) => engine?.song.setBuffer(id, buffer),
    onChange: () => sync(),
    onMissing: (missingSounds) => set({ missingSounds }),
  });

  const nameOfTake = (takeId: string): string => {
    const take = get().song.takes.find((each) => each.id === takeId);
    return take ? `“${take.name}”` : 'A recording';
  };

  /** The song as things that happen at times, its voices made as far as that has been done. */
  const scoreOfSong = ({ tracks, takes, scale }: SongDoc) =>
    buildScore(tracks, beat(), { takes, scale, ready: tuner.ready });

  /** The song's pads sound like the ones in the Beat view. */
  const syncKit = (): void => {
    if (!engine) return;
    const sounds = padSounds(beat(), engine.context.sampleRate);
    if (sounds === kitInPlayer) return;
    kitInPlayer = sounds;
    engine.song.setKit(sounds);
  };

  /**
   * What is heard while recording. The clips on the track that is sung on are
   * silent: the new one takes their place. And notes played in one round are
   * there in the next, before they are a clip.
   */
  const whileRecording = (score: SongScore): SongScore => {
    if (session) {
      const { trackId } = session;
      return { ...score, events: score.events.filter(({ stripId }) => stripId !== trackId) };
    }
    if (!noteSession?.round) return score;
    const { trackId, played } = noteSession;
    const fresh = played.map(({ midi, velocity, start, length }) => ({
      stripId: trackId,
      midi,
      velocity,
      atSec: start * score.secPerBeat,
      durationSec: length * score.secPerBeat,
    }));
    return { ...score, notes: [...score.notes, ...fresh].sort((a, b) => a.atSec - b.atSec) };
  };

  /** Hand the player the song as it is now. */
  const sync = (): void => {
    if (!engine) return;
    clearTimeout(tempoTimer);
    const { song } = get();
    tuner.update(song);
    instruments.update(song.tracks);
    mastering.songChanged();
    const project = beat();
    // The player counts in seconds. At another tempo the same beat is elsewhere, so it starts again from there.
    const moved = get().playing && !recordingNow() && secPerBeat(project.bpm) !== playerBeatSec;
    const at = get().readPosition();
    if (moved) engine.song.stop();
    syncKit();
    playerBeatSec = secPerBeat(project.bpm);
    engine.song.setSpace(song.space);
    engine.song.setMaster(song.master);
    engine.song.setStrips(stripSettings(song.tracks));
    const score = instruments.standIn(tuner.standIn(scoreOfSong(song)), song.tracks);
    engine.song.setScore(whileRecording(score));
    const { on, start, end } = song.cycle;
    engine.song.setCycle(
      on ? { startSec: start * playerBeatSec, endSec: end * playerBeatSec } : null,
    );
    if (moved) playFrom(at);
  };

  const stopAudition = (): void => {
    if (audition) {
      audition.onended = null;
      audition.stop();
      audition.disconnect();
      audition = null;
    }
    if (get().auditioning !== null) set({ auditioning: null });
  };

  const playFrom = (at: number): void => {
    if (!engine) return;
    stopAudition();
    void engine.resume();
    engine.song.play({ fromSec: at * playerBeatSec });
    set({ playing: true });
  };

  const stopPlaying = (): void => {
    clearTimeout(tempoTimer);
    engine?.song.stop();
    if (get().playing) set({ playing: false });
  };

  /** The beat changed under the song: a loop, the kit, the swing or the tempo. */
  const beatChanged = (): void => {
    if (!get().playing || secPerBeat(beat().bpm) === playerBeatSec) {
      sync();
      return;
    }
    clearTimeout(tempoTimer);
    tempoTimer = setTimeout(() => {
      if (!recordingNow()) sync();
    }, TEMPO_SETTLE_MS);
  };

  // ---- Saving --------------------------------------------------------------

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  /** The open song, or its beat, has changed since the device last had all of it. */
  let unsaved = false;
  /** What was written down when the app was put away, until the library has it. */
  let jotted: SongDoc | null = null;

  /** The open song could not be saved. That is said once, not at every edit. */
  const saveFailed = (error: unknown, { id, name }: SongDoc): void => {
    if (toldAboutSaving) return;
    toldAboutSaving = true;
    const isThere = get().songs.some((song) => song.id === id);
    const what = isThere
      ? `The latest changes to “${name}” are not saved.`
      : `“${name}” is not kept.`;
    notify(
      error instanceof StoreFullError
        ? `${FULL} ${what} ${MAKE_ROOM}`
        : `“${name}” could not be saved on this device${isThere ? '' : ', so it is not kept'}. ${AS_A_FILE}`,
    );
  };

  /** Without the banks of pads that nothing is in. */
  const asWritten = (song: SongDoc): SongDoc => ({ ...song, beat: beatToWrite(song.beat) });

  /** Write a song after whatever is being written already. Resolves to whether it worked. */
  const saveDoc = (
    song: SongDoc,
    failed: (error: unknown, song: SongDoc) => void = saveFailed,
  ): Promise<boolean> => {
    const result = saving.then(async () => {
      if (!store) return false;
      try {
        await store.saveSong(asWritten(song));
        toldAboutSaving = false;
        leavingUnsaved = null;
        if (jotted?.id === song.id && (jotted === song || jotted.updatedAt < song.updatedAt)) {
          forgetJotted();
        }
        if (hasOwnMusic(song)) askToLast();
        for (const { id } of song.takes) {
          if (!unlisted.delete(id)) continue;
          // Saved is saved: this is tried again with the next one.
          await store.finishTake(id).catch(() => unlisted.add(id));
        }
        set({ songs: await store.songs() });
        return true;
      } catch (error) {
        failed(error, song);
        return false;
      }
    });
    saving = result.then(() => undefined);
    return result;
  };

  const forgetJotted = (): void => {
    jotted = null;
    forget(UNSAVED_KEY);
  };

  const saveNow = (): Promise<boolean> => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!get().ready) return Promise.resolve(false);
    const song: SongDoc = { ...get().song, beat: beat(), updatedAt: Date.now() };
    set({ song });
    unsaved = true;
    return saveDoc(song).then((saved) => {
      // Unless it has been changed again while it was being written.
      if (saved && get().song === song && saveTimer === undefined) unsaved = false;
      if (saved) letGoOfTheRest();
      return saved;
    });
  };

  let savingAll: Promise<boolean> | null = null;
  /**
   * Save until there is nothing left to save: the song can be changed while it
   * is being written. Everybody who asks meanwhile waits for the same: each save
   * makes the song a new one, so two of these would never see the end of it.
   */
  const saveAll = (): Promise<boolean> => {
    savingAll ??= (async () => {
      do {
        if (!(await saveNow())) return false;
      } while (unsaved);
      return true;
    })().finally(() => (savingAll = null));
    return savingAll;
  };

  /**
   * The app is being put away or closed, and may never get to finish a save. So
   * the song is also written where that is done at once. Too slow for every
   * edit, but this happens once.
   */
  const putAway = (): void => {
    if (!unsaved || !get().ready) return;
    if (jotted !== null && jotted === get().song && saveTimer === undefined) return;
    void saveNow();
    if (!store?.lasting) return;
    jotted = get().song;
    write(UNSAVED_KEY, JSON.stringify(asWritten(jotted)));
  };

  const saveSoon = (): void => {
    if (!get().ready) return;
    unsaved = true;
    // What was accepted was to lose what there was then, and not this.
    leavingUnsaved = null;
    agreed = null;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  };

  // ---- Editing -------------------------------------------------------------

  const showHistory = (): void =>
    set({ canUndo: history.past.length > 0, canRedo: history.future.length > 0 });

  const showTracks = (tracks: Tracks): void => {
    const { song, selectedClipId, selectedTrackId, armedTrackId, openClipId, noteIds } = get();
    const { takesClipId } = get();
    const open = findClip(tracks, openClipId)?.clip;
    const notes = open && isNoteClip(open) ? open.notes : [];
    set({
      song: { ...song, tracks },
      selectedClipId: findClip(tracks, selectedClipId) ? selectedClipId : null,
      openClipId: open ? openClipId : null,
      takesClipId: followTakes(song.tracks, tracks, takesClipId, beat().bpm),
      voiceClipId: followVoice(song.tracks, tracks, get().voiceClipId, beat().bpm),
      noteIds: new Set(notes.filter((note) => noteIds.has(note.id)).map((note) => note.id)),
      selectedTrackId: tracks.some((track) => track.id === selectedTrackId)
        ? selectedTrackId
        : null,
    });
    const { automation, selectedPoint } = get();
    if (selectedPoint && automation) {
      const line = tracks.find((track) => track.id === selectedPoint.trackId)?.automation[
        automation
      ];
      if (!line?.some((point) => point.id === selectedPoint.pointId)) set({ selectedPoint: null });
    }
    if (armedTrackId !== null && !tracks.some((track) => track.id === armedTrackId)) disarm();
    // An undo can bring back a clip whose take was never needed in this visit.
    for (const id of usedTakes(tracks)) if (!audio.has(id)) void loadAudio(id);
    sync();
    saveSoon();
  };

  const stepNow = (): Step => {
    const { tracks, scale, space, master } = get().song;
    return { tracks, scale, space, master };
  };

  /** Edits in quick succession with the same `run` are one step to undo. */
  const rememberNow = (run: string | null): void => {
    if (!joinsRun()) history = { ...history, run: null };
    history = remember(history, stepNow(), run);
    showHistory();
  };

  const change = (tracks: Tracks, run: string | null = null): boolean => {
    if (tracks === get().song.tracks) return false;
    rememberNow(run);
    showTracks(tracks);
    return true;
  };

  /** What belongs to the whole song: its scale, its master, and the reverb and delay all tracks share. */
  const changeSong = (
    to: Partial<Pick<Step, 'scale' | 'space' | 'master'>>,
    run: string | null,
  ): void => {
    rememberNow(run);
    set({ song: { ...get().song, ...to } });
    sync();
    saveSoon();
  };

  const goBackTo = ({ tracks, scale, space, master }: Step): void => {
    set({ song: { ...get().song, scale, space, master } });
    showTracks(tracks);
    showHistory();
  };

  /** Clips stay as they are while recording: the take in progress has its place among them. */
  const editable = (): boolean => !recordingNow();

  /** Lay an empty clip in the bar at a beat, as long as there is room for, and open it. */
  const makeClip = (tracks: Tracks, trackId: string, atBeat: number): void => {
    const { bpm } = beat();
    const track = tracks.find((each) => each.id === trackId);
    if (!track) return;
    const bar = Math.floor(atBeat / BEATS_PER_BAR) * BEATS_PER_BAR;
    const before = track.clips.filter((clip) => clip.start <= atBeat);
    const after = track.clips.find((clip) => clip.start > atBeat);
    // Between its neighbours: making a clip never cuts another.
    const start = Math.max(0, bar, ...before.map((clip) => clipEnd(clip, bpm)));
    const end = Math.min(
      bar + NEW_CLIP_BARS * BEATS_PER_BAR,
      after?.start ?? Infinity,
      maxBeat(bpm),
    );
    const id = newId();
    const made = addNoteClip(tracks, trackId, start, end - start, context(), id);
    if (made === tracks || !change(made)) {
      notify('There is no room for a clip there.');
      return;
    }
    set({ openClipId: id, noteIds: new Set(), selectedClipId: id, selectedTrackId: trackId });
  };

  const applyEdit = (clipId: string, edit: ClipEdit): Tracks => {
    const { tracks } = get().song;
    switch (edit.type) {
      case 'move': {
        const moved = moveClip(tracks, clipId, edit.start, edit.trackId, context());
        return carryPins(moved, tracks, clipId);
      }
      case 'trim-start':
        return trimClipStart(tracks, clipId, edit.start, context());
      case 'trim-end':
        return trimClipEnd(tracks, clipId, edit.end, context());
      case 'fade':
        return fadeClip(tracks, clipId, edit);
    }
  };

  // ---- Audio ---------------------------------------------------------------

  const keepAudio = (id: string, buffer: AudioBuffer, peaks: DetailPeaks): void => {
    audio.set(id, buffer);
    engine?.song.setBuffer(id, buffer);
    set({ peaks: new Map(get().peaks).set(id, peaks) });
    tuner.update(get().song);
    instruments.update(get().song.tracks);
  };

  const holdAudio = (id: string, channels: Audio, sampleRate: number): void => {
    keepAudio(id, toBuffer(channels, sampleRate), computeDetailPeaks({ sampleRate, channels }));
  };

  const takeInMemory = (id: string): PcmAudio | null => {
    const buffer = audio.get(id);
    if (!buffer) return null;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel),
    );
    return { sampleRate: buffer.sampleRate, channels };
  };

  /** An instrument track that has this take for its sound. */
  const playerOf = (takeId: string) =>
    get().song.tracks.find(
      (track) => track.kind === 'notes' && track.sample?.sound.takeId === takeId,
    );

  /** Drawn as having no sound, so that a clip does not say it is loading for ever. */
  const unreadable = (id: string): false => {
    const none: DetailPeaks = { peaks: new Float32Array(0), perSecond: 1, durationSec: 0 };
    set({ peaks: new Map(get().peaks).set(id, none) });
    // An instrument that was waiting for it goes back to its voice.
    if (playerOf(id)) sync();
    return false;
  };

  /** Bring a take in from the device. Resolves to whether it is there to be played. */
  const loadAudio = (id: string): Promise<boolean> => {
    if (audio.has(id)) return Promise.resolve(true);
    let loading = loadingAudio.get(id);
    if (!loading) {
      const songId = get().song.id;
      loading = (async () => {
        try {
          const found = await store?.loadTake(id);
          // The song was changed while this was being read: not wanted any more.
          if (get().song.id !== songId) return false;
          if (!found?.channels[0]?.length) return unreadable(id);
          holdAudio(id, found.channels, found.sampleRate);
          holdOneSpare(id);
          return true;
        } catch {
          return get().song.id === songId && unreadable(id);
        } finally {
          if (loadingAudio.get(id) === loading) loadingAudio.delete(id);
        }
      })();
      loadingAudio.set(id, loading);
    }
    return loading;
  };

  /** The takes that are held in memory: on the pads, which are played first, and on the timeline. */
  const takesInUse = (): Set<string> =>
    new Set([...padTakes(beat()), ...usedTakes(get().song.tracks)]);

  /** Recordings being read for a pad, an instrument or the sounds that are kept. */
  const onTheWay: string[] = [];
  /** The last recording that was read although nothing plays it. */
  let spare: string | null = null;

  const letGoOf = (takeId: string): void => {
    audio.delete(takeId);
    engine?.song.setBuffer(takeId, null);
    const peaks = new Map(get().peaks);
    peaks.delete(takeId);
    set({ peaks });
  };

  /** Of the recordings that are only listened to, one is held: they can be long, and there can be many. */
  const holdOneSpare = (takeId: string): void => {
    const inUse = takesInUse();
    if (inUse.has(takeId) || takeId === spare) return;
    const isWanted = (id: string): boolean =>
      inUse.has(id) || onTheWay.includes(id) || unstored.has(id) || beatHistoryUses(id);
    if (spare !== null && !isWanted(spare)) letGoOf(spare);
    spare = takeId;
  };

  /**
   * Whoever sings a verse twenty times would fill a tablet's memory with takes
   * that nothing plays. What is on the device is read again when it is wanted;
   * only what the next Undo or Redo brings back stays, so that it is heard at once.
   */
  const letGoOfTheRest = (): void => {
    if (!store || atDesk > 0 || recordingNow() || get().exporting) return;
    const kept = takesInUse();
    for (const step of [history.past.at(-1), history.future.at(-1)]) {
      if (step) for (const id of usedTakes(step.tracks)) kept.add(id);
    }
    for (const id of [...audio.keys()]) {
      if (kept.has(id) || id === spare || onTheWay.includes(id) || beatHistoryUses(id)) continue;
      // Not on the device, or not yet as something that stays there.
      if (unstored.has(id) || unlisted.has(id)) continue;
      letGoOf(id);
    }
  };

  const loadUsedAudio = async (): Promise<void> => {
    const songId = get().song.id;
    let missing = false;
    // One at a time: a long song's worth of reading at once is more than a tablet likes.
    for (const id of takesInUse()) {
      const there = await loadAudio(id);
      if (get().song.id !== songId) return;
      if (!there) missing = true;
    }
    if (missing) notify('Some of this song’s recordings could not be read from this device.');
  };

  const forgetAudio = (): void => {
    tuner.clear();
    instruments.clear();
    for (const id of audio.keys()) engine?.song.setBuffer(id, null);
    audio.clear();
    spare = null;
    loadingAudio.clear();
    set({ peaks: new Map() });
  };

  /** A sound file as a take of its own, not kept anywhere yet. */
  const readFile = async (file: File): Promise<{ take: Take; channels: Audio }> => {
    if (!engine || !isAudioFile(file)) throw new TrackLoadError('unsupported', file.name);
    const { audio: pcm, meta } = await decodeAudioFile(engine.context, file);
    const channels = pcm.channels.slice(0, 2);
    const frames = channels[0]?.length ?? 0;
    if (frames === 0) throw new TrackLoadError('unsupported', file.name);
    const take: Take = {
      id: newId(),
      name: tidyName(meta.title) ?? 'Imported',
      kind: 'import',
      sampleRate: pcm.sampleRate,
      frames,
      channels: channels.length === 2 ? 2 : 1,
      createdAt: Date.now(),
    };
    return { take, channels };
  };

  /** Write a take that is already whole. */
  const storeTake = async (take: Take, channels: Audio): Promise<void> => {
    if (!store) return;
    await store.beginTake(take);
    try {
      for (let at = 0; at < take.frames; at += WRITE_FRAMES) {
        await store.appendTake(
          take.id,
          channels.map((samples) => samples.slice(at, at + WRITE_FRAMES)),
        );
      }
    } catch (error) {
      await store.discardTake(take.id).catch(() => undefined);
      throw error;
    }
  };

  /**
   * Try once more to keep the recordings that the device refused, now that there
   * may be room. Whether that worked for one: it is kept once the song is saved.
   */
  const storeRefused = async (): Promise<boolean> => {
    let some = false;
    for (const id of [...unstored]) {
      const take = get().song.takes.find((each) => each.id === id);
      const sound = takeInMemory(id);
      if (!take || !sound) continue;
      try {
        // The beginning of it may have been kept, before there was no more room.
        await store?.discardTake(id);
        await storeTake(take, sound.channels);
      } catch {
        // A shorter one may still fit.
        continue;
      }
      unstored.delete(id);
      unlisted.add(id);
      some = true;
    }
    return some;
  };

  /** What is recorded or added now is gone when the app closes. */
  const remindNotKept = (): void => {
    if (!store || store.lasting || remindedNotKept) return;
    // Whatever else is being said comes first. There is always the next recording.
    if (useBooth.getState().notice !== null) return;
    remindedNotKept = true;
    notify(NOT_KEPT);
  };

  /** How much more audio the song can hold, in seconds of mono. */
  const roomSec = (): number => {
    const { tracks, takes } = get().song;
    return MAX_SONG_AUDIO_SEC - audioSeconds(tracks, takes, beat());
  };
  const roomFor = (monoSeconds: number): boolean => monoSeconds <= roomSec();

  // ---- Recording -----------------------------------------------------------

  const showTiming = (): void => {
    if (!microphone) return;
    set({
      timingMs: readTimings()[microphone.deviceId] ?? null,
      reportedTimingMs: Math.round(microphone.reportedRoundTripSec() * 1000),
    });
  };

  const closeMicrophone = (): void => {
    opening = null;
    microphone?.close();
    set({ microphone: 'closed', armedTrackId: null });
  };

  function disarm(): void {
    if (recordingNow()) return;
    closeMicrophone();
  }

  const trackOf = (id: string | null) => get().song.tracks.find((track) => track.id === id);

  /**
   * The lit record key is where the next recording goes, and that is the chosen
   * track. So it goes along when another is chosen, unless the microphone would
   * have to be switched on for it: then it goes out, and Record lights it again.
   */
  const moveArm = (): void => {
    const { armedTrackId, selectedTrackId } = get();
    if (armedTrackId === null || armedTrackId === selectedTrackId || recordingNow()) return;
    const chosen = trackOf(selectedTrackId)?.kind;
    if (chosen === undefined || chosen === 'drums') return;
    if (chosen === 'notes' || trackOf(armedTrackId)?.kind === 'notes') closeMicrophone();
    if (chosen === 'notes' || get().armedTrackId !== null) set({ armedTrackId: selectedTrackId });
  };

  /** Open the microphone if it is not. False, and the person has been told why, when it cannot be. */
  const openMicrophone = (): Promise<boolean> => {
    const input = microphone;
    if (!input) return Promise.resolve(false);
    if (opening) return opening;
    if (input.isOpen) return Promise.resolve(true);
    set({ microphone: 'asking' });
    const { inputId } = get();
    let instead = false;
    const opened = input.open(inputId || undefined).catch((error: unknown) => {
      const gone = error instanceof MicrophoneError && error.problem === 'missing';
      if (opening !== attempt || !inputId || !gone) throw error;
      instead = true;
      return input.open();
    });
    const attempt: Promise<boolean> = opened.then(
      () => {
        if (opening !== attempt) return false;
        opening = null;
        if (instead) {
          set({ inputId: '' });
          notify(NOT_CONNECTED);
        }
        input.setMonitor(get().monitor ? 1 : 0);
        set({ microphone: 'open' });
        showTiming();
        void input.devices().then((inputs) => set({ inputs }));
        return true;
      },
      (error: unknown) => {
        // Closed again before it had opened: nobody is waiting to hear about it.
        if (opening !== attempt) return false;
        opening = null;
        set({ microphone: 'closed', armedTrackId: null });
        notify(
          MICROPHONE_PROBLEMS[error instanceof MicrophoneError ? error.problem : 'unsupported'],
        );
        return false;
      },
    );
    opening = attempt;
    return attempt;
  };

  const takeName = (trackId: string): string => {
    const { tracks, takes } = get().song;
    const track = tracks.find((each) => each.id === trackId)?.name ?? 'Recording';
    const names = takes.map((take) => take.name);
    let number = 1;
    while (names.includes(`${track} ${number}`)) number += 1;
    return `${track} ${number}`;
  };

  const receive = (current: Session, chunk: CaptureChunk): void => {
    if (session !== current) return;
    if (current.offsetSec === null) {
      const offsetSec = Math.max(0, current.startsAtSec - chunk.startFrame / current.sampleRate);
      current.offsetSec = offsetSec;
      const place = {
        songId: get().song.id,
        trackId: current.trackId,
        startBeat: current.startBeat,
        offsetSec,
        ...(current.loopSec !== undefined && { loopSec: current.loopSec }),
      };
      const take = describeTake(current, takeName(current.trackId), 0);
      current.writing = (store?.beginTake(take, place) ?? Promise.resolve()).catch(
        (error: unknown) => {
          current.failed = error;
          if (session === current) void finishRecording();
        },
      );
    }
    current.chunks.push(chunk.samples);
    current.frames += chunk.samples.length;
    current.writing = current.writing.then(async () => {
      if (current.failed !== null || !store) return;
      try {
        await store.appendTake(current.id, [chunk.samples]);
        current.storedFrames += chunk.samples.length;
      } catch (error) {
        current.failed = error;
        if (session === current) void finishRecording();
      }
    });
    const length = current.frames / current.sampleRate - current.offsetSec;
    if (length >= current.maxSec) {
      notify(current.whyMax);
      void finishRecording();
    }
  };

  const describeTake = (current: Session, name: string, frames: number): Take => ({
    id: current.id,
    name,
    kind: 'recording',
    sampleRate: current.sampleRate,
    frames,
    channels: 1,
    createdAt: Date.now(),
  });

  /** Record what is played on an instrument track. */
  const startNotes = (trackId: string): void => {
    if (!engine) return;
    const { bpm } = beat();
    const round = roundOf(get().song.cycle, bpm);
    const from = round?.start ?? get().cursor;
    const songRoomSec = MAX_SONG_SEC - (round?.end ?? from) * secPerBeat(bpm);
    if (songRoomSec < (round ? 0 : 1)) {
      notify(SONG_FULL);
      return;
    }
    // Round and round it could go on for ever.
    const roomSec = round ? MAX_TAKE_SEC : songRoomSec;
    closeMicrophone();
    void engine.resume();
    sync();
    const soundsAt = engine.song.play({
      fromSec: from * playerBeatSec,
      countInBeats: COUNT_IN_BEATS,
      recording: true,
      round: round !== null,
    });
    const waitSec = Math.max(0, soundsAt - engine.context.currentTime);
    const stopAtLimit = () => {
      if (round) notify(LONG_ENOUGH);
      finishNotes();
    };
    const current: NoteSession = {
      trackId,
      from,
      round,
      held: new Map(),
      played: [],
      limit: setTimeout(stopAtLimit, (waitSec + roomSec) * 1000),
    };
    noteSession = current;
    turns = round && { fromSec: soundsAt, sec: (round.end - round.start) * playerBeatSec };
    set({
      recording: 'count-in',
      recordingTrackId: trackId,
      recordingStart: from,
      recordingRound: round && { ...round, before: 0 },
      cursor: from,
      armedTrackId: trackId,
      selectedTrackId: trackId,
      playing: true,
    });
    setTimeout(() => {
      if (noteSession === current) set({ recording: 'on' });
    }, waitSec * 1000);
  };

  /** What a key that is down in a recording has become, were it to come up now. */
  const heldNote = (current: NoteSession, midi: number, at: number): Omit<Note, 'id'> | null => {
    const held = current.held.get(midi);
    if (!held || !engine) return null;
    const { round } = current;
    let { start } = held;
    let end = at;
    if (round) {
      end = start + (engine.context.currentTime - held.since) / playerBeatSec;
      if (end > round.end && round.end - start < EARLY_TURN_BEATS) {
        start = round.start;
        end -= round.end - round.start;
      }
      // It ends at the turn, however long the key was held.
      end = Math.min(end, round.end);
    }
    const length = Math.max(MIN_NOTE_BEATS, end - start);
    return { midi, start, length, velocity: held.velocity };
  };

  /** A key that was down in a recording has come up. */
  const endHeld = (current: NoteSession, midi: number, at: number): void => {
    const note = heldNote(current, midi, at);
    current.held.delete(midi);
    if (note) current.played.push(note);
  };

  const finishNotes = (): void => {
    const current = noteSession;
    if (!current) return;
    const at = get().readPosition();
    for (const midi of [...current.held.keys()]) endHeld(current, midi, at);
    noteSession = null;
    turns = null;
    clearTimeout(current.limit);
    engine?.song.stop();
    set({ recording: 'off', recordingTrackId: null, recordingRound: null, playing: false });
    const { openClipId } = get();
    const laid = layNotes(
      get().song.tracks,
      current.trackId,
      current.from,
      current.played,
      context(),
    );
    if (!change(laid)) return;
    // Every clip the notes fell on is now one: the clip with the first of them.
    const first = current.played.reduce((a, b) => (b.start < a.start ? b : a));
    const clip = laid
      .find((track) => track.id === current.trackId)
      ?.clips.find((each) => clipEnd(each, beat().bpm) > first.start);
    if (!clip) return;
    set({ recorded: { trackId: current.trackId, midi: first.midi, start: first.start } });
    get().selectClip(clip.id);
    // The clip whose notes were open may have been joined to the one before it.
    if (openClipId !== null && get().openClipId === null) get().openNotes(clip.id);
  };

  const startRecording = async (): Promise<void> => {
    if (!engine || !microphone || !get().ready) return;
    stopPlaying();
    stopAudition();
    const chosen = trackOf(get().selectedTrackId);
    // The drums cannot be recorded on.
    const target = chosen && chosen.kind !== 'drums' ? chosen : trackOf(get().armedTrackId);
    if (target?.kind === 'notes') {
      startNotes(target.id);
      return;
    }
    const token = (startToken += 1);
    set({ recording: 'starting' });
    // Every way out of here before the song starts goes through this.
    const giveUp = () => {
      if (token === startToken) set({ recording: 'off', recordingTrackId: null });
    };

    void engine.resume();
    if (!(await openMicrophone())) return giveUp();
    if (token !== startToken) {
      // Record was pressed again while the browser was asking. Do not sit there listening.
      if (get().armedTrackId === null && get().recording === 'off') closeMicrophone();
      return;
    }
    await engine.resume();
    if (token !== startToken) return;

    const { song } = get();
    const { bpm } = beat();
    const beatSec = secPerBeat(bpm);
    const round = roundOf(song.cycle, bpm);
    const startBeat = round?.start ?? get().cursor;
    const room = roomSec();
    const songRoom = MAX_SONG_SEC - (round?.end ?? startBeat) * beatSec;
    if (room < 1 || songRoom < (round ? 0 : 1)) {
      notify(room < 1 ? TOO_MUCH_AUDIO : SONG_FULL);
      return giveUp();
    }
    let maxSec = Math.min(MAX_TAKE_SEC, room, round ? Infinity : songRoom);
    let whyMax = LONG_ENOUGH;

    // The one that was meant when Record was pressed, unless it has gone since.
    let trackId = trackOf(target?.id ?? null)?.id;
    const loopSec = round ? (round.end - round.start) * beatSec : undefined;
    let before = 0;
    if (trackId && loopSec !== undefined) {
      before = takesThere(song.tracks, trackId, startBeat, loopSec, context());
      if (before >= MAX_LAYERS) {
        notify(TAKES_FULL);
        return giveUp();
      }
    }
    if (loopSec !== undefined && (MAX_LAYERS - before) * loopSec < maxSec) {
      maxSec = (MAX_LAYERS - before) * loopSec;
      whyMax = ALL_TAKES;
    }
    if (!trackId) {
      const added = addAudioTrack(song.tracks);
      if (added === song.tracks) {
        notify('Choose an audio track to record on: this song has as many as it can hold.');
        return giveUp();
      }
      change(added);
      trackId = added.at(-1)!.id;
    }

    askToLast();
    const { timingMs } = get();
    const roundTrip = timingMs === null ? microphone.reportedRoundTripSec() : timingMs / 1000;
    const current: Session = {
      id: newId(),
      trackId,
      startBeat,
      startsAtSec: Infinity,
      loopSec,
      sampleRate: engine.context.sampleRate,
      offsetSec: null,
      chunks: [],
      frames: 0,
      storedFrames: 0,
      writing: Promise.resolve(),
      failed: null,
      maxSec,
      whyMax,
      roundTripSec: roundTrip,
    };
    session = current;
    sync();
    const soundsAt = engine.song.play({
      fromSec: startBeat * playerBeatSec,
      countInBeats: COUNT_IN_BEATS,
      recording: true,
      round: round !== null,
    });
    turns = loopSec === undefined ? null : { fromSec: soundsAt, sec: loopSec };
    // What is sung with the first beat arrives this much after the player let it go.
    current.startsAtSec = soundsAt + LIMITER_DELAY_SEC + roundTrip;
    microphone.startCapture((chunk) => receive(current, chunk));
    set({
      recording: 'count-in',
      recordingTrackId: trackId,
      recordingStart: startBeat,
      recordingRound: round && { ...round, before },
      cursor: startBeat,
      armedTrackId: trackId,
      selectedTrackId: trackId,
      playing: true,
    });
    setTimeout(
      () => {
        if (session === current && get().recording === 'count-in') set({ recording: 'on' });
      },
      Math.max(0, soundsAt - engine.context.currentTime) * 1000,
    );
  };

  /** Put a finished take in the open song. */
  const addRecording = (take: Take, place: Place): void => {
    const { song } = get();
    const next = withRecording(song, take, place, beat().bpm);
    set({ song: { ...song, takes: next.takes } });
    if (change(next.tracks)) get().selectClip(next.clipId);
    if (next.noTrack) notify(NO_TRACK);
    else if (next.crowded) notify(TAKES_CROWDED);
  };

  /** A recording cut short by the app closing goes where it was being made, or else into the open song. */
  const recover = async ({ take, place }: UnfinishedTake): Promise<void> => {
    const found = await store?.loadTake(take.id);
    const frames = found?.channels[0]?.length ?? 0;
    if (!store || !found || frames === 0) {
      await store?.discardTake(take.id);
      return;
    }
    const whole: Take = { ...take, sampleRate: found.sampleRate, frames };
    // Perhaps it was sung again since: then this one goes on a track of its own.
    const room = (song: SongDoc, bpm: number): TakePlace =>
      isTaken(song, whole, place, bpm) ? { ...place, trackId: '' } : place;
    const other =
      place.songId === get().song.id ? null : parseSong(await store.loadSong(place.songId));
    if (other) {
      const next = withRecording(other, whole, room(other, other.beat.bpm), other.beat.bpm);
      unlisted.add(take.id);
      const back = await saveDoc({ ...other, takes: next.takes, tracks: next.tracks }, (error) =>
        notify(
          `${error instanceof StoreFullError ? `${FULL} ` : ''}The recording could not be put back in “${other.name}”. It will be offered again next time.`,
        ),
      );
      if (!back) unlisted.delete(take.id);
      else notify(next.noTrack ? NO_TRACK : `The recording is back in “${other.name}”.`);
      return;
    }
    holdAudio(take.id, found.channels, found.sampleRate);
    addRecording(whole, room(get().song, beat().bpm));
    unlisted.add(take.id);
    await saveNow();
  };

  /** Stop recording and turn what there is into a clip. Safe to call at any moment. */
  function finishRecording(): Promise<void> {
    if (finishing) return finishing;
    if (finishPad) return finishPad();
    if (noteSession) {
      finishNotes();
      return Promise.resolve();
    }
    const current = session;
    if (!current) {
      // Still waiting for the microphone, or for nothing at all.
      startToken += 1;
      if (get().recording === 'starting') set({ recording: 'off', recordingTrackId: null });
      return Promise.resolve();
    }
    finishing = (async () => {
      set({ recording: 'finishing', playing: false });
      engine?.song.stop();
      // The last note played is still on its way in from the microphone.
      if (microphone?.isOpen && engine?.context.state === 'running') {
        await new Promise((resolve) => setTimeout(resolve, current.roundTripSec * 1000));
      }
      await microphone?.stopCapture();
      session = null;
      await current.writing;

      const offsetSec = current.offsetSec ?? 0;
      const seconds = current.frames / current.sampleRate - offsetSec;
      if (current.offsetSec === null || seconds < MIN_AUDIO_CLIP_SEC) {
        // Stopped during the count-in: nothing was recorded, so nothing is left behind.
        await store?.discardTake(current.id).catch(() => undefined);
        if (current.failed !== null) {
          notify(
            `${current.failed instanceof StoreFullError ? FULL : 'Recordings cannot be saved on this device.'} Nothing was recorded.`,
          );
        }
        return;
      }

      const samples = join(current.chunks, current.frames);
      // Only what reached the device will be there next time, so that is what the take is.
      const kept = current.storedFrames / current.sampleRate - offsetSec >= MIN_AUDIO_CLIP_SEC;
      const frames = current.failed !== null && kept ? current.storedFrames : current.frames;
      const take = describeTake(current, takeName(current.trackId), frames);
      holdAudio(take.id, [samples.subarray(0, frames)], take.sampleRate);
      addRecording(take, {
        trackId: current.trackId,
        startBeat: current.startBeat,
        offsetSec,
        ...(current.loopSec !== undefined && { loopSec: current.loopSec }),
      });
      if (current.failed === null || kept) unlisted.add(take.id);
      else unstored.add(take.id);
      const saved = await saveNow();
      if (saved && current.failed === null) remindNotKept();
      if (current.failed !== null) {
        notify(
          `${current.failed instanceof StoreFullError ? FULL : 'The recording could not be saved.'} ${
            kept
              ? 'Recording has stopped, and what fitted is kept.'
              : 'It will be gone when the app closes.'
          }`,
        );
      }
    })()
      .catch(() => notify('Something went wrong finishing that recording.'))
      .finally(() => {
        session = null;
        finishing = null;
        turns = null;
        set({ recording: 'off', recordingTrackId: null, recordingRound: null });
        // The clips that were silent for it are heard again, whatever came of it.
        sync();
      });
    return finishing;
  }

  /** Everything that must be over before the song can be put away. */
  const settle = async (): Promise<void> => {
    get().releaseNotes();
    await finishRecording();
    stopPlaying();
    stopAudition();
  };

  // ---- Songs ---------------------------------------------------------------

  /** Make a song the open one. Its beat goes to the Beat view, unless that is where it came from. */
  const show = (song: SongDoc, beatIsLive = false): void => {
    engine?.song.clear();
    forgetAudio();
    unstored.clear();
    leavingUnsaved = null;
    // What was said was about the other one.
    toldAboutSaving = false;
    unsaved = false;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    history = EMPTY_HISTORY;
    listenToken += 1;
    closeMicrophone();
    set({
      song,
      ready: true,
      exported: null,
      cursor: 0,
      takesClipId: null,
      voiceClipId: null,
      listening: false,
      openClipId: null,
      noteIds: new Set(),
      automation: null,
      selectedPoint: null,
      selectedClipId: null,
      selectedTrackId: null,
      canUndo: false,
      canRedo: false,
    });
    setBeatOwner(song.id);
    if (!beatIsLive) useStudio.getState().openBeat(song.beat);
    if (store?.lasting) write(OPEN_SONG_KEY, song.id);
    sync();
    void loadUsedAudio();
  };

  /** The last of the wishes below that are waiting or being carried out. */
  let lastWish: { readonly what: string; readonly done: Promise<unknown> } | null = null;
  /** The song that the person had agreed to leave unsaved when they made the wish that is being carried out. */
  let agreed: string | null = null;

  /**
   * Songs are opened, made, copied and deleted one after another: each of these
   * saves the open song and puts another in its place, and would not know what
   * to think if that was done to it at the same time. The last wish once more is
   * a finger that came down twice, and is one wish.
   */
  const inTurn = <T>(what: string, work: () => Promise<T>): Promise<T> => {
    if (lastWish?.what === what) return lastWish.done as Promise<T>;
    const had = leavingUnsaved;
    const begin = (): Promise<T> => {
      agreed = had;
      return work();
    };
    const done = hold(lastWish ? lastWish.done.then(begin, begin) : begin());
    const wish = { what, done };
    const over = (): void => {
      if (lastWish === wish) lastWish = null;
    };
    lastWish = wish;
    done.then(over, over);
    return done;
  };

  /** Stop recording and playing, and save the open song. Whether all of it is on the device then. */
  const putOnDevice = async (): Promise<boolean> => {
    let saved: boolean;
    do {
      await settle();
      saved = await saveAll();
      // Record can be pressed while that is being written.
    } while (recordingNow());
    return saved && !get().song.takes.some((take) => unstored.has(take.id));
  };

  /**
   * Finish with the open song before another is shown. False when that would
   * lose something, which the person has been told and has not yet accepted.
   */
  const finishWithSong = async (): Promise<boolean> => {
    if (await putOnDevice()) return true;
    const { song } = get();
    if (agreed === song.id) return true;
    leavingUnsaved = song.id;
    notify(
      `“${song.name}” is not all saved on this device. Export it first, or choose again to leave it as it is.`,
    );
    return false;
  };

  const songNames = () => get().songs.map((song) => song.name);

  /** Whether another song lists a recording of the open one. One that cannot be read may. */
  const sharesTakes = async (id: string): Promise<boolean> => {
    const own = get().song.takes.map((take) => take.id);
    if (own.length === 0) return false;
    const other = parseSong(await store?.loadSong(id).catch(() => null));
    return !other || other.takes.some((take) => own.includes(take.id));
  };

  // ---- Making files ----------------------------------------------------------

  /** Show what is being made. The result says whether it is still wanted: Cancel says no. */
  const begin = (what: Exclude<TracksState['exporting'], false>): (() => boolean) => {
    const token = (renderToken += 1);
    set({ exporting: what });
    return () => token === renderToken;
  };

  const end = (wanted: () => boolean): void => {
    if (wanted()) set({ exporting: false });
  };

  /** The one whose progress is shown, and which Cancel calls off. */
  const follow = <T>(job: Job<T>): Promise<T> => {
    rendering = job;
    return job.done.finally(() => {
      if (rendering === job) rendering = null;
    });
  };

  /** The person's own sounds among those the drums of the song play. */
  const ownPadsHeard = (song: SongDoc, heard: ReadonlySet<string>): OwnPad[] => {
    const { hits, drumStripId } = scoreOfSong(song);
    if (!heard.has(drumStripId)) return [];
    const struck = new Set(hits.map((hit) => hit.pad));
    return (beat().pads ?? []).flatMap((own, pad) => (own && struck.has(pad) ? [own] : []));
  };

  /**
   * Everything a render of the song needs. Null when it cannot be had, which the
   * person has been told, or when it is not wanted any more.
   */
  const soundForRender = async (
    wanted: () => boolean,
    { id: songId, name: songName } = get().song,
  ): Promise<SoundForRender | null> => {
    const { song } = get();
    /** Cancelled, or the song has been put away meanwhile. */
    const over = (): boolean => {
      if (!wanted()) return true;
      if (get().song.id === songId) return false;
      notify(
        `“${songName}” was not finished, because another song was opened. Open it to try again.`,
      );
      return true;
    };
    // A render that was cancelled cannot be stopped, only ignored. Two at once would need twice the memory.
    await rendering?.done.catch(() => undefined);
    if (over()) return null;
    // A track that is not heard holds nothing up.
    const heard = audibleTracks(song.tracks);
    // Nor does a take that was not chosen.
    const used = new Set(
      song.tracks.flatMap((track) =>
        track.kind === 'audio' && heard.has(track.id) ? track.clips.map((clip) => clip.takeId) : [],
      ),
    );
    for (const id of used) {
      const loaded = await loadAudio(id);
      if (over()) return null;
      if (loaded) continue;
      const name = song.takes.find((take) => take.id === id)?.name ?? 'A recording';
      notify(
        `“${name}” could not be read from this device. Mute its track or delete its clip to export without it.`,
      );
      return null;
    }
    for (const pad of ownPadsHeard(song, heard)) {
      const loaded = await loadAudio(pad.takeId);
      if (over()) return null;
      if (loaded) continue;
      notify(
        `The sound of the pad “${pad.name}” could not be read from this device. Give it the kit’s sound back to export without it: Sounds, in Beat.`,
      );
      return null;
    }
    const playing = new Set(scoreOfSong(song).notes.map(({ stripId }) => stripId));
    const played = song.tracks.flatMap((track) =>
      track.kind === 'notes' && track.sample && heard.has(track.id) && playing.has(track.id)
        ? [{ id: track.id, sound: track.sample.sound }]
        : [],
    );
    for (const { sound } of played) {
      await loadAudio(sound.takeId);
      if (over()) return null;
    }
    const silent = await instruments.settled(played.map(({ id }) => id));
    if (over()) return null;
    const unmade = await tuner.settled(heard);
    if (over()) return null;
    // Changed while its voices were being made: it is the song as it is now that is wanted.
    if (get().song.tracks !== song.tracks || get().song.scale !== song.scale) {
      return soundForRender(wanted, song);
    }
    if (unmade !== null) {
      notify(
        `${nameOfTake(unmade.takeId)} could not be ${unmade.work}. Switch that off on its track, or mute it, to export without it.`,
      );
      return null;
    }
    if (silent !== null) {
      const name = song.tracks.find((track) => track.id === silent)?.name ?? 'An instrument';
      notify(
        `The recording that “${name}” plays could not be read from this device. Give that track another sound, or mute it, to export without it.`,
      );
      return null;
    }
    const score = scoreOfSong(song);
    const needed = new Set([
      ...score.events.filter(({ stripId }) => heard.has(stripId)).map(({ bufferId }) => bufferId),
      ...played.map(({ sound }) => sampleBufferId(sound)),
    ]);
    const without = tuner.withoutRoom(heard);
    return {
      ...(without.length > 0 && { note: sayNoRoom(without.map(nameOfTake)) }),
      song: get().song,
      project: beat(),
      score,
      strips: stripSettings(song.tracks),
      buffers: new Map(
        [...audio, ...tuner.buffers, ...instruments.buffers].filter(([id]) => needed.has(id)),
      ),
    };
  };

  const mastering = songMaster({
    engine: () => engine,
    song: () => get().song,
    beat,
    notify,
    recording: recordingNow,
    free: () => get().ready && !get().exporting && !recordingNow(),
    change: (master, run) => changeSong({ master }, run),
    show: (loudness) => set({ loudness }),
    begin,
    end,
    follow,
    soundForRender,
  });

  const voices = songVoices({
    song: () => get().song,
    change: (tracks, run) => change(tracks, run),
    changeInScale: (scale, tracks) => {
      const { song } = get();
      if (tracks === song.tracks && sameScale(scale, song.scale)) return;
      rememberNow(null);
      set({ song: { ...song, scale } });
      showTracks(tracks);
    },
    finding: (now) => {
      if (now !== undefined) set({ findingScale: now });
      return get().findingScale;
    },
    notify,
    loadAudio,
    nameOfTake,
    tuner,
  });

  const files = songFiles({
    engine: () => engine,
    store: () => store,
    song: () => get().song,
    songNames,
    beat,
    notify,
    free: () => get().ready && !get().exporting && !recordingNow(),
    stopPlaying,
    begin,
    end,
    follow,
    soundForRender,
    takeInMemory,
    notStored: (id) => unstored.has(id),
    storeTake,
    // Each is a wish of its own.
    inTurn: (work) => inTurn(`file ${newId()}`, work),
    finishWithSong,
    settle,
    saveAll,
    addSong: async (song) => {
      for (const { id } of song.takes) unlisted.add(id);
      // It is said there why the file was not opened.
      const saved = await saveDoc(song, () => undefined);
      if (!saved) for (const { id } of song.takes) unlisted.delete(id);
      return saved;
    },
    show: (song) => show(song),
  });

  // ---- Sounds for the pads ---------------------------------------------------

  /** The microphone was on already, for a track that is armed: it stays on. */
  let lineWasOpen = false;
  /** How many sounds are being read or stored at the desk. */
  let atDesk = 0;
  const atTheDesk = <T>(work: Promise<T>): Promise<T> => {
    atDesk += 1;
    return hold(work).finally(() => (atDesk -= 1));
  };

  const padDesk: PadDesk = {
    audioOf: takeInMemory,
    loadAudio(takeId) {
      onTheWay.push(takeId);
      return atTheDesk(loadAudio(takeId)).finally(
        () => void onTheWay.splice(onTheWay.indexOf(takeId), 1),
      );
    },
    roomSec,
    readFile: (file) => atTheDesk(readFile(file)),

    holds: (takeId) => takesInUse().has(takeId),

    async addTake(take, channels) {
      const songId = get().song.id;
      await atTheDesk(storeTake(take, channels));
      if (get().song.id !== songId) {
        await store?.discardTake(take.id);
        return false;
      }
      holdAudio(take.id, channels, take.sampleRate);
      set({ song: { ...get().song, takes: [...get().song.takes, take] } });
      unlisted.add(take.id);
      return true;
    },

    holdTake(take, channels) {
      holdAudio(take.id, channels, take.sampleRate);
      set({ song: { ...get().song, takes: [...get().song.takes, take] } });
      unstored.add(take.id);
    },

    async save() {
      if (await saveNow()) remindNotKept();
    },

    async openLine(finish) {
      if (!engine || !microphone || recordingNow()) return null;
      stopPlaying();
      stopAudition();
      finishPad = finish;
      lineWasOpen = microphone.isOpen;
      set({ recording: 'pad' });
      void engine.resume();
      if (!(await openMicrophone())) return null;
      await engine.resume();
      return finishPad === finish ? engine.context.sampleRate : null;
    },

    startCapture: (onChunk) => microphone?.startCapture(onChunk),

    async closeLine() {
      await microphone?.stopCapture();
      if (!lineWasOpen) closeMicrophone();
    },

    release() {
      finishPad = null;
      if (get().recording === 'pad') set({ recording: 'off' });
    },
  };

  // ---- Sounds as instruments, and kept for every song --------------------------

  /** Take a recording that nothing plays, or could play again, out of the song. */
  const dropTake = (takeId: string): void => {
    if (get().auditioning === takeId) stopAudition();
    letGoOf(takeId);
    const { song } = get();
    set({ song: { ...song, takes: song.takes.filter((take) => take.id !== takeId) } });
    // One that no saved song lists yet would not go away with the next save.
    const listed = !unlisted.delete(takeId);
    void saveNow().then(() => {
      if (!listed) return store?.discardTake(takeId).catch(() => undefined);
    });
  };

  const ownSounds = songSounds({
    engine: () => engine,
    store: () => store,
    song: () => get().song,
    beat,
    notify,
    ready: () => get().ready,
    recording: recordingNow,
    desk: padDesk,
    deskBusy: () => atDesk > 0,
    hold,
    dropTake,
    change: (tracks) => change(tracks),
    selectTrack: (id) => get().selectTrack(id),
    tooMuchAudio: TOO_MUCH_AUDIO,
  });

  const state: TracksState = {
    ready: false,
    view: useSettings.getState().studioView,
    song: newSong(FIRST_SONG),
    songs: [],
    lasting: true,
    peaks: new Map(),
    playing: false,
    recording: 'off',
    recordingTrackId: null,
    recordingStart: 0,
    recordingRound: null,
    recorded: null,
    cursor: 0,
    click: false,
    selectedTrackId: null,
    selectedClipId: null,
    snap: 'beat',
    canUndo: false,
    canRedo: false,
    takesClipId: null,
    voiceClipId: null,
    findingScale: false,
    listening: false,
    openClipId: null,
    noteIds: new Set(),
    keyboardOpen: false,
    automation: null,
    selectedPoint: null,
    tuningTracks: new Set(),
    missingSounds: new Set(),
    armedTrackId: null,
    microphone: 'closed',
    monitor: false,
    inputs: [],
    inputId: '',
    timingMs: null,
    reportedTimingMs: 0,
    checkingTiming: false,
    exporting: false,
    exported: null,
    loudness: null,
    unfinished: [],
    auditioning: null,

    setView(view) {
      if (view === get().view) return;
      if (view === 'beat') get().leave();
      else useStudio.getState().stop();
      set({ view });
      useSettings.getState().setStudioView(view);
      if (view === 'tracks') sync();
    },

    togglePlay() {
      if (recordingNow()) {
        void finishRecording();
        return;
      }
      if (get().playing) {
        stopPlaying();
        return;
      }
      sync();
      const { song, cursor } = get();
      // Nothing is left to hear from here: play it from the top.
      const end = songEnd(song.tracks, beat().bpm);
      playFrom(cursor >= end && end > 0 ? 0 : cursor);
    },

    stop() {
      if (recordingNow()) void finishRecording();
      else stopPlaying();
    },

    leave() {
      const over = settle();
      visit += 1;
      // A closed roll does not come back by itself, nor do the takes.
      set({
        openClipId: null,
        takesClipId: null,
        voiceClipId: null,
        noteIds: new Set(),
        automation: null,
        selectedPoint: null,
      });
      if (session || finishing || finishPad) void over.then(closeMicrophone);
      else closeMicrophone();
      if (saveTimer !== undefined) void saveNow();
    },

    setCursor(at) {
      if (recordingNow() || !Number.isFinite(at)) return;
      const cursor = clamp(at, 0, maxBeat(beat().bpm));
      set({ cursor });
      if (get().playing) playFrom(cursor);
    },

    setClick(on) {
      engine?.song.setClick(on);
      set({ click: on });
    },

    setCycle(cycle) {
      // A recording that goes round it keeps to the bars it began with.
      if (get().recordingRound) return;
      const start = Math.max(0, cycle.start);
      const end = Math.min(maxBeat(beat().bpm), cycle.end);
      if (!(end > start)) return;
      set({ song: { ...get().song, cycle: { on: cycle.on, start, end } } });
      sync();
      saveSoon();
    },

    setTempo(bpm) {
      if (recordingNow()) return;
      const before = beat().bpm;
      useStudio.getState().setTempo(bpm);
      const { song } = get();
      if (beat().bpm === before || toldAboutTempo.has(song.id)) return;
      if (clipTakes(song.tracks).size === 0) return;
      toldAboutTempo.add(song.id);
      const joined = song.tracks.some(
        (track) => track.kind === 'audio' && track.clips.some((clip) => clip.layers),
      );
      notify(
        joined
          ? `Recordings keep the speed they were made at, so parts chosen from takes come apart. ${before} BPM puts them back together.`
          : 'Recordings keep the speed they were made at, so they may no longer fit the beat.',
      );
    },

    toggleRecord() {
      const { recording } = get();
      if (recording === 'finishing') return;
      if (recording === 'off') void startRecording();
      else void finishRecording();
    },

    selectTrack(id) {
      set({ selectedTrackId: id });
    },

    selectClip(id) {
      const found = findClip(get().song.tracks, id);
      set({
        selectedClipId: found ? id : null,
        selectedTrackId: found ? found.track.id : get().selectedTrackId,
      });
      // With the roll open, choosing another clip of notes turns to that one.
      if (found && get().openClipId !== null && id !== get().openClipId && isNoteClip(found.clip)) {
        set({ openClipId: id, noteIds: new Set() });
      }
      // And with the takes open, one that has takes of its own.
      const { takesClipId, song } = get();
      if (takesClipId !== null && hasTakes(song.tracks, id, beat().bpm)) set({ takesClipId: id });
      // And with a voice open, another recording.
      if (get().voiceClipId !== null && findVoice(song.tracks, id)) set({ voiceClipId: id });
    },

    setSnap(snap) {
      set({ snap });
    },

    addTrack(voice) {
      if (!editable()) return;
      const { tracks } = get().song;
      const next = voice ? addNoteTrack(tracks, voice) : addAudioTrack(tracks);
      if (change(next)) set({ selectedTrackId: next.at(-1)!.id });
      else notify('That is as many tracks as a song can have.');
    },

    setVoice(trackId, voice) {
      change(setVoice(get().song.tracks, trackId, voice));
    },

    setSample(trackId, sample) {
      const { tracks, takes } = get().song;
      const next = setSample(tracks, trackId, sample, takes);
      if (next === tracks) return;
      const take = takes.find(({ id }) => id === sample?.sound.takeId);
      if (take && !takesInUse().has(take.id) && !roomFor(takeSeconds(take) * take.channels)) {
        notify(TOO_MUCH_AUDIO);
        return;
      }
      const before = tracks.find(({ id }) => id === trackId);
      const same = before?.kind === 'notes' && before.sample?.sound.takeId === take?.id;
      change(next, same ? `sample ${trackId}` : null);
    },

    padToInstrument: (pad) => ownSounds.padToInstrument(pad),
    soundToInstrument: (soundId) => ownSounds.soundToInstrument(soundId),
    takeToInstrument: (...what) => ownSounds.takeToInstrument(...what),

    renameTrack(id, name) {
      change(changeTrack(get().song.tracks, id, { name }));
    },

    removeTrack(id) {
      if (editable()) change(removeTrack(get().song.tracks, id));
    },

    shiftTrack(id, by) {
      if (editable()) change(shiftTrack(get().song.tracks, id, by));
    },

    setVolume(id, volume) {
      change(changeTrack(get().song.tracks, id, { volume }), `volume ${id}`);
    },

    setPan(id, pan) {
      change(changeTrack(get().song.tracks, id, { pan }), `pan ${id}`);
    },

    toggleMute(id) {
      const track = get().song.tracks.find((each) => each.id === id);
      if (track) change(changeTrack(get().song.tracks, id, { muted: !track.muted }));
    },

    toggleSolo(id) {
      const track = get().song.tracks.find((each) => each.id === id);
      if (track) change(changeTrack(get().song.tracks, id, { soloed: !track.soloed }));
    },

    changeEffects(trackId, edit) {
      const knobs = Object.entries(edit).map(([name, to]) =>
        typeof to === 'object' ? `${name} ${Object.keys(to).join()}` : name,
      );
      change(changeEffects(get().song.tracks, trackId, edit), `effects ${trackId} ${knobs}`);
    },

    choosePreset(trackId, presetId) {
      change(setPreset(get().song.tracks, trackId, presetId));
    },

    setTuning(trackId, edit) {
      const run = `tuning ${trackId} ${Object.keys(edit).join()}`;
      change(setTuning(get().song.tracks, trackId, edit), run);
    },

    ...voices,

    openVoice(clipId) {
      const { song, selectedClipId } = get();
      const id = clipId ?? selectedClipId;
      if (!findVoice(song.tracks, id)) {
        notify(
          id === null
            ? 'Choose a recording first, then open its notes.'
            : 'That clip has no voice in it. Choose a recording to move the notes that were sung.',
        );
        return;
      }
      if (get().openClipId !== null) get().closeNotes();
      get().selectClip(id);
      set({ voiceClipId: id, takesClipId: null, automation: null, selectedPoint: null });
    },

    closeVoice() {
      set({ voiceClipId: null });
    },

    hearPitch(midi) {
      if (!engine || recordingNow()) return;
      void engine.resume();
      hushTone();
      hushTone = playTone(engine.context, engine.mixer.songInput, midi);
    },

    setSpace(edit) {
      const { space } = get().song;
      const keys = Object.keys(edit) as (keyof typeof edit)[];
      if (keys.every((key) => edit[key] === space[key])) return;
      changeSong({ space: { ...space, ...edit } }, `space ${keys.join(' ')}`);
    },

    showAutomation(param) {
      if (param !== null) {
        get().selectClip(null);
        if (get().openClipId) get().closeNotes();
        if (get().takesClipId) get().closeTakes();
        get().closeVoice();
      }
      set({ automation: param, selectedPoint: null });
    },

    selectPoint(point) {
      set({ selectedPoint: point });
    },

    addPoint(trackId, atBeat, value) {
      const { song, automation } = get();
      if (automation === null || !editable()) return false;
      const id = newId();
      const place = { beat: atBeat, value };
      if (!change(addPoint(song.tracks, trackId, automation, place, id))) return false;
      set({ selectedPoint: { trackId, pointId: id } });
      return true;
    },

    previewPoint(trackId, pointId, to) {
      const { song, automation } = get();
      if (automation === null || !editable()) return song.tracks;
      return movePoint(song.tracks, trackId, automation, pointId, to);
    },

    movePoint(trackId, pointId, to) {
      change(get().previewPoint(trackId, pointId, to), `point ${pointId}`);
    },

    removePoint() {
      const { song, automation, selectedPoint } = get();
      if (automation === null || selectedPoint === null || !editable()) return;
      const { trackId, pointId } = selectedPoint;
      change(removePoint(song.tracks, trackId, automation, pointId));
    },

    clearLine(trackId) {
      const { song, automation } = get();
      if (automation !== null && editable()) change(clearLine(song.tracks, trackId, automation));
    },

    previewEdit(clipId, edit) {
      return editable() ? applyEdit(clipId, edit) : get().song.tracks;
    },

    editClip(clipId, edit) {
      if (editable()) change(applyEdit(clipId, edit));
    },

    splitSelected() {
      const { song, selectedClipId } = get();
      if (!editable() || selectedClipId === null) return;
      if (!change(splitClip(song.tracks, selectedClipId, get().readPosition(), context()))) {
        notify('Move the playhead over the selected clip to split it there.');
      }
    },

    duplicateSelected() {
      const { song, selectedClipId } = get();
      if (!editable() || selectedClipId === null) return;
      const id = newId();
      if (change(duplicateClip(song.tracks, selectedClipId, context(), id))) {
        set({ selectedClipId: id });
      }
    },

    deleteSelected() {
      const { song, selectedClipId } = get();
      if (editable() && selectedClipId !== null) change(deleteClip(song.tracks, selectedClipId));
    },

    addLoop(slot, atBeat) {
      const loop = beat().slots[slot];
      if (!editable() || !loop) return false;
      const id = newId();
      const { tracks } = get().song;
      if (change(addLoopClip(tracks, slot, loop.bars, context(), atBeat, id))) {
        set({ selectedClipId: id, selectedTrackId: tracks[0]!.id });
        return true;
      }
      notify('The song is full: there is no room for another loop there.');
      return false;
    },

    undo() {
      const back = editable() ? undo(history, stepNow()) : null;
      if (!back) return;
      history = back.history;
      goBackTo(back.step);
    },

    redo() {
      const forward = editable() ? redo(history, stepNow()) : null;
      if (!forward) return;
      history = forward.history;
      goBackTo(forward.step);
    },

    openTakes(clipId) {
      const { song, selectedClipId, openClipId } = get();
      const id = clipId ?? selectedClipId;
      if (!hasTakes(song.tracks, id, beat().bpm)) return;
      if (openClipId !== null) get().closeNotes();
      get().selectClip(id);
      set({ takesClipId: id });
    },

    closeTakes() {
      set({ takesClipId: null });
    },

    chooseLayer(layerId, from, to) {
      const { song, takesClipId } = get();
      if (!editable() || takesClipId === null) return;
      if (!change(chooseLayer(song.tracks, takesClipId, layerId, from, to, context()))) return;
      // The chosen clip may have become part of its neighbour.
      if (get().selectedClipId === null) get().selectClip(get().takesClipId);
    },

    removeLayer(layerId) {
      const { song, takesClipId } = get();
      if (!editable() || takesClipId === null) return;
      const without = withoutTake(song.tracks, takesClipId, layerId, context());
      if (without) change(without);
      else notify('That take is being heard. Choose another one in its place, then remove it.');
    },

    keepChosen() {
      const { song, takesClipId } = get();
      if (!editable() || takesClipId === null) return;
      change(keepChosen(song.tracks, takesClipId, beat().bpm));
      set({ takesClipId: null });
    },

    async clipToNotes(clipId, inScale = false) {
      const id = clipId ?? get().selectedClipId;
      const asked = findClip(get().song.tracks, id)?.clip;
      if (!asked || !isAudioClip(asked) || get().listening || !editable()) return;
      if (addNoteTrack(get().song.tracks) === get().song.tracks) {
        notify(NO_ROOM_FOR_NOTES);
        return;
      }
      const before = { openClipId: get().openClipId, takesClipId: get().takesClipId, visit };
      const token = (listenToken += 1);
      const wanted = () => token === listenToken;
      set({ listening: true });
      try {
        for (const takeId of takesOfTune(get().song.tracks, asked.id, beat().bpm)) {
          if ((await loadAudio(takeId)) || !wanted()) continue;
          notify(`${nameOfTake(takeId)} could not be read from this device.`);
          return;
        }
        const { tracks } = get().song;
        const tune = wanted() && tuneOf(tracks, asked.id, (each) => audio.get(each), beat().bpm);
        const heard = tune ? melodyNotes(await listenForPitch(tune.samples, tune.sampleRate)) : [];
        // Clips stay as they are while recording. The notes can wait.
        await until(() => !recordingNow() || !wanted());
        if (!wanted()) {
          notify('The notes were not made, because another song was opened in the meantime.');
          return;
        }
        if (tune && heard.length === 0) {
          notify(NO_TUNE);
          return;
        }
        const { song } = get();
        const made =
          tune && withTune(song.tracks, tune, heard, inScale ? song.scale : null, context());
        if (!made || !change(made.tracks)) {
          const full = addNoteTrack(song.tracks) === song.tracks;
          notify(
            full
              ? NO_ROOM_FOR_NOTES
              : 'The notes were not made, because that recording has gone from the song.',
          );
          return;
        }
        const { openClipId, takesClipId } = get();
        const undisturbed =
          before.visit === visit &&
          before.openClipId === openClipId &&
          before.takesClipId === takesClipId;
        if (undisturbed) get().openNotes(made.clipId);
        else notify(`The notes are on a new track, “${trackOf(made.trackId)!.name}”.`);
      } catch {
        if (wanted()) {
          notify('Something went wrong listening to that recording. Try a shorter piece of it.');
        }
      } finally {
        if (wanted()) set({ listening: false });
      }
    },

    openNotes(clipId) {
      const { song, selectedClipId, selectedTrackId } = get();
      const chosen = findClip(song.tracks, clipId ?? selectedClipId);
      if (chosen && isNoteClip(chosen.clip)) {
        get().selectClip(chosen.clip.id);
        set({ openClipId: chosen.clip.id, noteIds: new Set() });
        return;
      }
      if (!editable()) return;
      const at = get().readPosition();
      const own = song.tracks.find((track) => track.id === selectedTrackId);
      if (own?.kind !== 'notes') {
        const added = addNoteTrack(song.tracks);
        if (added === song.tracks) {
          notify('That is as many tracks as a song can have.');
          return;
        }
        makeClip(added, added.at(-1)!.id, at);
        return;
      }
      const { bpm } = beat();
      const under = own.clips.find((clip) => clip.start <= at && clipEnd(clip, bpm) > at);
      if (under) get().openNotes(under.id);
      else makeClip(song.tracks, own.id, at);
    },

    closeNotes() {
      get().releaseNotes();
      set({ openClipId: null, noteIds: new Set() });
    },

    setKeyboardOpen(open) {
      if (!open) get().releaseNotes();
      set({ keyboardOpen: open });
    },

    newNoteClip(trackId, atBeat) {
      if (editable()) makeClip(get().song.tracks, trackId, atBeat);
    },

    selectNotes(ids) {
      set({ noteIds: new Set(ids) });
    },

    addNote(note) {
      const { song, openClipId } = get();
      if (!editable() || openClipId === null) return false;
      const id = newId();
      if (!change(addNote(song.tracks, openClipId, note, id))) return false;
      set({ noteIds: new Set([id]) });
      return true;
    },

    previewNotes(edit) {
      const { song, openClipId, noteIds } = get();
      if (!editable() || openClipId === null) return song.tracks;
      return changeNotes(song.tracks, openClipId, noteIds, edit, song.scale);
    },

    changeNotes(edit) {
      if (!editable()) return;
      const run = edit.type === 'velocity' ? `velocity ${[...get().noteIds].join()}` : null;
      change(get().previewNotes(edit), run);
    },

    removeNotes() {
      const { song, openClipId, noteIds } = get();
      if (editable() && openClipId !== null) {
        change(removeNotes(song.tracks, openClipId, noteIds));
      }
    },

    tidyNotes(grid) {
      const { song, openClipId, noteIds } = get();
      if (editable() && openClipId !== null) {
        change(tidyNotes(song.tracks, openClipId, noteIds, grid));
      }
    },

    setScale(scale) {
      if (!sameScale(scale, get().song.scale)) changeSong({ scale }, null);
    },

    playNote(midi, velocity = DEFAULT_VELOCITY) {
      const { song, openClipId, armedTrackId, selectedTrackId } = get();
      const isInstrument = (id: string | null | undefined) =>
        song.tracks.some((track) => track.id === id && track.kind === 'notes');
      const trackId =
        noteSession?.trackId ??
        [findClip(song.tracks, openClipId)?.track.id, armedTrackId, selectedTrackId].find(
          isInstrument,
        );
      if (!engine || !trackId) return false;
      if (keysDown.has(midi)) get().releaseNote(midi);
      void engine.resume();
      engine.song.noteOn(trackId, midi, velocity);
      keysDown.set(midi, trackId);
      if (!noteSession) return true;
      const at = get().readPosition();
      if (at >= noteSession.from - EARLY_BEATS) {
        const start = Math.max(noteSession.from, at);
        const since = engine.context.currentTime + (start - at) * playerBeatSec;
        noteSession.held.set(midi, { start, velocity, since });
      }
      return true;
    },

    releaseNote(midi) {
      const trackId = keysDown.get(midi);
      if (trackId === undefined) return false;
      keysDown.delete(midi);
      engine?.song.noteOff(trackId, midi);
      if (noteSession) {
        endHeld(noteSession, midi, get().readPosition());
        if (noteSession.round) sync();
      }
      return true;
    },

    releaseNotes() {
      for (const midi of [...keysDown.keys()]) get().releaseNote(midi);
    },

    toggleArm(trackId) {
      if (recordingNow()) return;
      const { armedTrackId, song } = get();
      if (armedTrackId === trackId) {
        disarm();
        return;
      }
      const track = song.tracks.find((each) => each.id === trackId);
      if (!track || track.kind === 'drums') return;
      if (track.kind === 'notes') {
        closeMicrophone();
        set({ armedTrackId: trackId, selectedTrackId: trackId });
        return;
      }
      set({ armedTrackId: trackId, selectedTrackId: trackId });
      void engine?.resume();
      void openMicrophone();
    },

    setMonitor(on) {
      microphone?.setMonitor(on ? 1 : 0);
      set({ monitor: on });
    },

    chooseInput(id) {
      if (recordingNow()) return;
      set({ inputId: id });
      if (!microphone?.isOpen) return;
      opening = null;
      microphone.close();
      void openMicrophone();
    },

    setTimingMs(ms) {
      if (!microphone?.isOpen || recordingNow()) return;
      const timings = readTimings();
      if (ms === null || !Number.isFinite(ms)) delete timings[microphone.deviceId];
      else timings[microphone.deviceId] = clamp(Math.round(ms), 0, MAX_TIMING_MS);
      write(TIMING_KEY, JSON.stringify(timings));
      set({ timingMs: timings[microphone.deviceId] ?? null });
    },

    async checkTiming() {
      if (recordingNow() || get().checkingTiming || !engine) return;
      stopPlaying();
      stopAudition();
      set({ checkingTiming: true });
      try {
        await engine.resume();
        if (!(await openMicrophone())) return;
        const measured = await microphone?.measureRoundTripSec();
        if (measured === null || measured === undefined) {
          notify(
            'The clicks could not be heard clearly. Turn the sound up, take headphones out, and try again.',
          );
        } else {
          get().setTimingMs(measured * 1000);
        }
      } catch {
        notify('The timing could not be checked.');
      } finally {
        set({ checkingTiming: false });
      }
    },

    async importFiles(files, trackId, atBeat) {
      const chosen = files ?? (await pickAudioFiles());
      if (!engine || !get().ready || !editable()) return;
      const songId = get().song.id;
      const at = clamp(atBeat ?? get().cursor, 0, maxBeat(beat().bpm));
      let target = trackId;
      for (const file of chosen) {
        try {
          const { take, channels } = await readFile(file);
          if (!roomFor(takeSeconds(take) * take.channels)) {
            notify(TOO_MUCH_AUDIO);
            return;
          }
          if (at * secPerBeat(beat().bpm) + takeSeconds(take) > MAX_SONG_SEC) {
            notify(
              `A song can be ${MAX_SONG_SEC / 60} minutes long, and that file would run past the end.`,
            );
            return;
          }
          await storeTake(take, channels);
          if (get().song.id !== songId) {
            await store?.discardTake(take.id);
            notify(
              'The file was not added, because another song was opened while it was being read.',
            );
            return;
          }
          holdAudio(take.id, channels, take.sampleRate);
          if (!editable()) {
            // Clips stay as they are while recording. It can be placed afterwards.
            set({ song: { ...get().song, takes: [...get().song.takes, take] } });
            unlisted.add(take.id);
            await saveNow();
            notify(
              `“${take.name}” is in Recordings, to be placed when you have finished recording.`,
            );
            continue;
          }
          addRecording(take, { trackId: target ?? '', startBeat: at, offsetSec: 0 });
          unlisted.add(take.id);
          if (await saveNow()) remindNotKept();
          // Each file after the first gets a track of its own.
          target = undefined;
        } catch (error) {
          notify(importProblem(error));
          return;
        }
      }
    },

    placeTake(takeId) {
      const { song, selectedTrackId, cursor } = get();
      const take = song.takes.find((each) => each.id === takeId);
      if (!take || !editable()) return;
      if (!takesInUse().has(takeId) && !roomFor(takeSeconds(take) * take.channels)) {
        notify(TOO_MUCH_AUDIO);
        return;
      }
      // As it was first heard: from where the song began, not from the count-in.
      const startSec = take.startSec ?? 0;
      const offsetSec = takeSeconds(take) - startSec < MIN_AUDIO_CLIP_SEC ? 0 : startSec;
      const lengthSec = takeSeconds(take) - offsetSec;
      if (cursor * secPerBeat(beat().bpm) + lengthSec > MAX_SONG_SEC) {
        notify('That would run past the longest a song can be. Move the playhead back first.');
        return;
      }
      const audioTracks = song.tracks.filter((track) => track.kind === 'audio');
      const target = audioTracks.find((track) => track.id === selectedTrackId) ?? audioTracks[0];
      const tracks = target ? song.tracks : addAudioTrack(song.tracks);
      const clip = {
        id: newId(),
        start: cursor,
        takeId,
        offsetSec,
        lengthSec,
        fadeInSec: 0,
        fadeOutSec: 0,
      };
      change(placeClip(tracks, target?.id ?? tracks.at(-1)!.id, clip, context()));
      get().selectClip(clip.id);
    },

    renameTake(takeId, name) {
      const { song } = get();
      const tidy = tidyName(name);
      if (tidy === null) return;
      const takes = song.takes.map((take) => (take.id === takeId ? { ...take, name: tidy } : take));
      set({ song: { ...song, takes } });
      saveSoon();
    },

    deleteTake(takeId) {
      const { song } = get();
      if (!editable()) return;
      const player = playerOf(takeId);
      if (player) {
        notify(
          `The track “${player.name}” plays that recording as its sound. Give the track another sound, or delete it, first.`,
        );
        return;
      }
      if (clipTakes(song.tracks).has(takeId)) {
        notify(
          'A clip in this song uses that recording, or keeps it among its takes. Delete the clip, or remove the take from it, first.',
        );
        return;
      }
      const pad = beat().pads?.find((own) => own?.takeId === takeId);
      if (pad) {
        notify(
          `The pad “${pad.name}” plays that recording. Give it the kit’s sound back first: Sounds, in Beat.`,
        );
        return;
      }
      if (onTheWay.includes(takeId)) {
        notify('That recording is being used just now. Wait a moment, then try again.');
        return;
      }
      if (beatHistoryUses(takeId)) {
        notify(
          'Undo in Beat could still bring back a pad that plays that recording. It can be deleted once the app has been closed and opened again.',
        );
        return;
      }
      if (historyUses(history, takeId)) {
        notify(
          'Undo could still bring back a clip or a track that uses that recording. It can be deleted once the app has been closed and opened again.',
        );
        return;
      }
      dropTake(takeId);
    },

    auditionTake(takeId) {
      const again = get().auditioning === takeId;
      stopAudition();
      if (again || recordingNow()) return;
      stopPlaying();
      set({ auditioning: takeId });
      void engine?.resume();
      void loadAudio(takeId).then((there) => {
        // Something else was chosen, or the list closed, while it was being read.
        if (get().auditioning !== takeId || audition) return;
        const buffer = audio.get(takeId);
        if (!there || !buffer || !engine) {
          set({ auditioning: null });
          notify('That recording could not be read from this device.');
          return;
        }
        const source = engine.context.createBufferSource();
        source.buffer = buffer;
        source.connect(engine.mixer.songInput);
        source.onended = stopAudition;
        source.start();
        audition = source;
      });
    },

    newSong: () =>
      inTurn('new', async () => {
        if (!(await finishWithSong())) return;
        show(newSong(freeName(NEW_SONG, songNames())));
        // There is nothing in it to lose: it can be begun, and is said not to be kept if it is not.
        await saveNow();
      }),

    openSong: (id) =>
      inTurn(`open ${id}`, async () => {
        if (id === get().song.id) return;
        const found = await store?.loadSong(id).catch(() => undefined);
        const song = parseSong(found);
        if (!song) {
          notify(
            found === null
              ? 'That song is not there any more. Choose another one.'
              : 'That song could not be opened. It has been left as it is.',
          );
          return;
        }
        // Last, so that nothing can be changed between saving this one and showing the other.
        if (await finishWithSong()) show(song);
      }),

    renameSong(name) {
      const tidy = tidyName(name);
      if (tidy === null) return;
      set({ song: { ...get().song, name: tidy } });
      // Done on purpose, and not often: when it is not kept, that is worth saying again.
      toldAboutSaving = false;
      void saveNow();
    },

    duplicateSong: () =>
      inTurn('duplicate', async () => {
        // A copy has its recordings from the device, so they have to be there.
        const isWhole = await putOnDevice();
        const { song } = get();
        if (!isWhole) {
          notify(
            `“${song.name}” was not duplicated: it is not all saved on this device. Save it as a file, in Songs, and open that instead.`,
          );
          return;
        }
        const copy = copySong({ ...song, beat: beat() }, freeName(song.name, songNames()));
        // In the library before it is shown. A copy that is only on the screen would lose its
        // recordings with the song it has them from.
        const kept = await saveDoc(copy, (error) =>
          notify(
            error instanceof StoreFullError
              ? `${FULL} “${song.name}” was not duplicated. ${MAKE_ROOM}`
              : `“${song.name}” could not be duplicated on this device. Try again.`,
          ),
        );
        // The open one may have been touched since.
        if (!kept) return;
        if (await putOnDevice()) show(copy);
        else
          notify(
            `“${copy.name}” is in your songs. “${song.name}” is not saved, so it is still open.`,
          );
      }),

    deleteSong: (id) =>
      inTurn(`delete ${id}`, async () => {
        /** There was no other song, so the one that is open now is not in the library yet. */
        let isNew = false;
        let wasSaved = true;
        if (id === get().song.id) {
          await settle();
          clearTimeout(saveTimer);
          saveTimer = undefined;
          // Open another one first, so that there is always a song. One that cannot be read is passed over.
          let next: SongDoc | null = null;
          for (const other of get().songs) {
            if (other.id === id || next) continue;
            next = parseSong(await store?.loadSong(other.id).catch(() => null));
          }
          show(next ?? newSong(FIRST_SONG));
          isNew = next === null;
        } else if (unsaved) {
          // The library erases what no song in it lists, and does not know what is on the screen.
          wasSaved = await saveAll();
          if (!wasSaved && (await sharesTakes(id))) {
            const name = get().songs.find((song) => song.id === id)?.name ?? 'That song';
            notify(
              `“${name}” was not deleted: “${get().song.name}” plays its recordings and could not be saved. Save “${get().song.name}” as a file, or delete another song, first.`,
            );
            return;
          }
        }
        if (jotted?.id === id) forgetJotted();
        try {
          await saving;
          await store?.deleteSong(id);
          if (store) set({ songs: await store.songs() });
        } catch {
          notify('That song could not be deleted. Try again.');
        }
        // There may be room for it now.
        const kept = await storeRefused();
        if (isNew) await saveNow();
        else if ((!wasSaved || kept) && (await saveAll()))
          notify(`There is room again: “${get().song.name}” is saved.`);
      }),

    async keepUnfinished() {
      const found = get().unfinished;
      set({ unfinished: [] });
      for (const each of found) {
        try {
          await inTurn(`recover ${each.take.id}`, () => recover(each));
        } catch {
          notify('A recording could not be recovered. It will be offered again next time.');
        }
      }
    },

    async discardUnfinished() {
      const found = get().unfinished;
      set({ unfinished: [] });
      for (const { take } of found) await store?.discardTake(take.id).catch(() => undefined);
    },

    async exportSong({ sampleRate, bits, what = 'song' }) {
      const { song } = get();
      if (!engine || get().exporting || recordingNow()) return false;
      if (songEnd(song.tracks, beat().bpm) === 0) {
        notify('There is nothing in the song to export yet.');
        return false;
      }
      stopPlaying();
      set({ exported: null });
      const wanted = begin(what);
      try {
        const sound = await soundForRender(wanted);
        if (!sound) return false;
        const name = fileName(sound.song.name);
        if (what === 'tracks') {
          const tracks = stemTracks(sound.song.tracks, sound.score);
          if (tracks.length === 0) {
            notify('No track that is heard has anything in it. Unmute one and try again.');
            return false;
          }
          const zip = await follow(
            renderWith(sound, sampleRate, (whole) => renderStems({ ...whole, tracks })),
          );
          if (!wanted()) return false;
          download(zip, `${name}.zip`);
          if (sound.note) notify(`The files are saved. In them, ${sound.note}`);
          return true;
        }
        const { channels, loudness } = await follow(renderWith(sound, sampleRate, renderFinished));
        if (!wanted()) return false;
        download(
          new Blob([encodeWav(channels, sampleRate, bits)], { type: 'audio/wav' }),
          `${name}.wav`,
        );
        set({ exported: loudness });
        mastering.measuredAs(loudness, sound);
        if (sound.note) notify(`The file is saved. In it, ${sound.note}`);
        return true;
      } catch {
        if (wanted()) {
          notify(
            'The song could not be exported. It may need more memory than this device has free.',
          );
        }
        return false;
      } finally {
        end(wanted);
      }
    },

    setMaster: mastering.setMaster,
    chooseMasterStyle: mastering.chooseMasterStyle,
    measureLoudness: mastering.measureLoudness,
    matchLoudness: mastering.matchLoudness,
    readMasterMeter: mastering.readMasterMeter,

    saveProject: () => files.saveProject(),
    openProject: (file) => files.openProject(file),
    sendToDeck: (deck) => files.sendToDeck(deck),

    cancelExport() {
      renderToken += 1;
      rendering?.cancel();
      set({ exporting: false });
    },

    readPosition() {
      return engine && get().playing ? engine.song.positionSec() / playerBeatSec : get().cursor;
    },
    readRound() {
      if (!engine || !turns) return 1;
      const { currentTime, outputLatency = 0 } = engine.context;
      // What is heard trails the clock, as it does for the playhead.
      const heard = currentTime - (Number.isFinite(outputLatency) ? outputLatency : 0);
      return Math.max(0, Math.floor((heard - turns.fromSec) / turns.sec)) + 1;
    },
    readTrackLevel: (id) => engine?.song.stripLevel(id) ?? 0,
    readTrackSqueeze: (id) => engine?.song.stripSqueeze(id) ?? 0,
    readMasterLevel: () => engine?.mixer.masterLevel() ?? 0,
    readNewNotes(trackId) {
      if (!noteSession || noteSession.trackId !== trackId) return [];
      const { held, played } = noteSession;
      const at = get().readPosition();
      const down = [...held.keys()].flatMap((midi) => heldNote(noteSession!, midi, at) ?? []);
      return [...played, ...down];
    },
    readInputLevel: () => (microphone?.isOpen ? microphone.level() : 0),
    readExportProgress: () => rendering?.progress() ?? 0,
  };

  /** Connect to the engine and the microphone once they exist. Nothing is asked of the person yet. */
  function attach(nextEngine: AudioEngine, nextMicrophone: MicrophoneControl): void {
    if (engine === nextEngine) return;
    engine = nextEngine;
    microphone = nextMicrophone;
    kitInPlayer = null;
    engine.song.onEnded = () => set({ playing: false });
    engine.song.setClick(get().click);
    for (const [id, buffer] of [...audio, ...tuner.buffers, ...instruments.buffers]) {
      engine.song.setBuffer(id, buffer);
    }
    // A phone call or another app can take the sound away. Keep what was recorded up to then.
    let interrupted = false;
    engine.context.addEventListener('statechange', () => {
      const busy = session || noteSession || finishPad;
      if (!busy || nextEngine.context.state === 'running') return;
      interrupted = session !== null || finishPad !== null;
      void finishRecording();
    });
    microphone.onOutputsChange = () => {
      if (!get().monitor) return;
      get().setMonitor(false);
      notify(NOT_MONITORED);
    };
    microphone.onLost = () => {
      // The browser can take a second to say so, and by then the take may be put away already.
      const recordingThen =
        session !== null || finishing !== null || finishPad !== null || interrupted;
      interrupted = false;
      void finishRecording().then(() => {
        closeMicrophone();
        notify(
          recordingThen
            ? `${MICROPHONE_PROBLEMS.lost} What was recorded is kept.`
            : MICROPHONE_PROBLEMS.lost,
        );
      });
    };
    sync();
  }

  /** Read the songs from the device and open the one that was open last. */
  async function load(nextStore: SongStore): Promise<void> {
    store = nextStore;
    set({ lasting: store.lasting });
    await takeUpJotted(store);
    const songs = await store.songs();
    set({ songs });
    const lastId = read(OPEN_SONG_KEY);
    const known = lastId !== null && songs.some((song) => song.id === lastId);
    const last = known ? parseSong(await store.loadSong(lastId)) : null;
    if (last) {
      // The beat on the device is the newer, when it is this song's: it is written at once.
      show(last, beatOwner() === last.id);
    } else {
      // Either there were no songs before, or the last one cannot be read. Both ways the beat on
      // the device is worth keeping, and becomes a song. A song with no beat of its own is opened.
      const newest = lastId === null && songs[0] ? await store.loadSong(songs[0].id) : null;
      const names = songs.map((song) => song.name);
      const song = parseSong(newest) ?? songFromBeat(beat(), freeName(FIRST_SONG, names));
      show(song);
      await saveNow();
    }
    ownSounds.storeChanged();
    const unfinished = await store.unfinishedTakes();
    if (unfinished.length > 0) set({ unfinished });
  }

  /** Null for what is damaged, or is no song. */
  function songIn(text: string): SongDoc | null {
    try {
      return parseSong(JSON.parse(text));
    } catch {
      return null;
    }
  }

  /**
   * Put what was written down when the app was last left in the library, if it
   * never got there. What nothing needs is cleared away first, to make room.
   */
  async function takeUpJotted(library: SongStore): Promise<void> {
    const text = library.lasting ? read(UNSAVED_KEY) : null;
    const song = text === null ? null : songIn(text);
    // That can wait for another day.
    await library.tidy(new Set(song?.takes.map(({ id }) => id))).catch(() => undefined);
    if (text === null) return;
    try {
      const known = song && (await library.loadSong(song.id));
      const kept = parseSong(known);
      // One that cannot be read was made by a newer version of the app: not to be written over.
      const older = known === null || (kept !== null && kept.updatedAt <= (song?.updatedAt ?? 0));
      if (song && older) {
        await library.saveSong(song);
        // Its recordings are the song's now, and not what is left of one that was cut short.
        for (const { id } of song.takes) await library.finishTake(id).catch(() => undefined);
      }
      forget(UNSAVED_KEY);
    } catch (error) {
      // Left where it is, for the next time.
      console.warn('The latest changes to a song could not be saved:', error);
    }
  }

  /**
   * Resolves once nothing is being recorded, read or made into a file, and all
   * of the song is on the device: then the page may be loaded again. To false
   * when it could not be saved.
   */
  async function rest(): Promise<boolean> {
    const busy = () => recordingNow() || get().exporting || get().listening || get().findingScale;
    await until(() => !busy());
    if (deeds.size > 0) {
      await Promise.allSettled([...deeds]);
      // Whoever was waiting for it goes first: a sound that has been read is put on its pad.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return rest();
    }
    if (!get().ready || !unsaved) return true;
    return (await saveAll()) && ((!busy() && deeds.size === 0) || rest());
  }

  self.subscribe((now, before) => {
    if (now.selectedTrackId === before.selectedTrackId && now.recording === before.recording)
      return;
    moveArm();
  });

  // Either the lines or the inside of a clip: opening its notes or its takes puts the lines away.
  self.subscribe((now, before) => {
    if (now.automation === null) return;
    const notes = now.openClipId && now.openClipId !== before.openClipId;
    const takes = now.takesClipId && now.takesClipId !== before.takesClipId;
    if (notes || takes) set({ automation: null, selectedPoint: null });
  });

  // The notes and the takes have the same place on the screen.
  self.subscribe((now, before) => {
    if (now.openClipId === null || now.openClipId === before.openClipId) return;
    if (now.takesClipId !== null) set({ takesClipId: null });
  });

  // And so has a voice whose notes are being moved: whatever is opened after it takes its place.
  self.subscribe((now, before) => {
    if (now.voiceClipId === null || now.voiceClipId !== before.voiceClipId) return;
    const notes = now.openClipId !== null && now.openClipId !== before.openClipId;
    const takes = now.takesClipId !== null && now.takesClipId !== before.takesClipId;
    if (notes || takes) set({ voiceClipId: null });
  });

  useStudio.subscribe((now, before) => {
    if (now.project === before.project) return;
    const { song, takesClipId } = get();
    // At another tempo the pieces of a part no longer touch.
    if (takesClipId !== null && !hasTakes(song.tracks, takesClipId, now.project.bpm)) {
      set({ takesClipId: null });
    }
    saveSoon();
    if (now.project.pads !== before.project.pads) {
      // One that nothing has played for a while is only on the device.
      for (const id of padTakes(now.project)) if (!audio.has(id)) void loadAudio(id);
    }
    if (get().view === 'tracks' || get().playing) beatChanged();
  });

  // An app on a tablet is put away, not closed: keep the last edit when that happens.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') putAway();
    });
    window.addEventListener('pagehide', () => {
      // Notes are nowhere but in memory until they are a clip.
      finishNotes();
      putAway();
    });
  }

  readPadAudioFrom(takeInMemory);
  onPadSounds(() => {
    if (get().view === 'tracks' || get().playing) syncKit();
  });
  self.subscribe((now, before) => {
    if (now.peaks !== before.peaks) padAudioChanged();
  });

  wiring = { attach, load, rest, padDesk, soundDesk: ownSounds.desk };
  return state;
});

export const attachTracks: Wiring['attach'] = (nextEngine, nextMicrophone) =>
  wiring.attach(nextEngine, nextMicrophone);
export const loadSongs: Wiring['load'] = (nextStore) => wiring.load(nextStore);
export const restSongs: Wiring['rest'] = () => wiring.rest();
export const padDesk = (): PadDesk => wiring.padDesk;
export const soundDesk = (): SoundDesk => wiring.soundDesk;

/** Resolves to whether this copy of the app is the only one open. It then stays so until it is closed. */
function onlyCopy(): Promise<boolean> {
  // Without locks (an old browser, or a page not served securely) there is no way to tell.
  if (typeof navigator === 'undefined' || !navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    // A copy being reloaded takes a moment to let go.
    const patience = new AbortController();
    const timer = setTimeout(() => patience.abort(), LOCK_WAIT_MS);
    navigator.locks
      .request(`${BRAND.storagePrefix}.songs`, { signal: patience.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise<void>(() => undefined);
      })
      .catch(() => resolve(false));
  });
}

/**
 * Open the songs on this device. Two copies of the app writing the same song
 * would undo each other's work, so a second one keeps its songs to itself.
 */
export async function openSongs(): Promise<void> {
  if (await onlyCopy()) {
    try {
      const opened = await openSongStore();
      await wiring.load(opened);
      if (!opened.lasting) notify(NOT_KEPT);
      return;
    } catch (error) {
      console.warn('The songs on this device could not be read:', error);
      notify(
        error instanceof OldCopyError
          ? `An older copy of ${BRAND.name} has your songs open in another tab. Close that tab, then load this page again. Songs made before that are not kept.`
          : 'The songs on this device could not be read. Songs made now are not kept.',
      );
    }
  } else {
    stopKeepingBeat();
    notify(`${BRAND.name} is already open in another tab. Songs made in this one are not kept.`);
  }
  await wiring.load(new MemoryStore());
}

// Development only: reach the live song from the browser console as `__tracks`.
if (import.meta.env.DEV) {
  Object.assign(globalThis, { __tracks: useTracks });
}
