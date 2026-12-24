import { create } from 'zustand';
import { computeDetailPeaks, type DetailPeaks } from '@/analysis/peaks';
import { BRAND } from '@/config/brand';
import type { AudioEngine } from '@/engine/AudioEngine';
import { DEFAULT_VELOCITY } from '@/engine/keys/types';
import { LIMITER_DELAY_SEC } from '@/engine/mixer/mix-law';
import {
  MicrophoneError,
  type CaptureChunk,
  type MicrophoneControl,
  type MicrophoneProblem,
} from '@/engine/recorder/types';
import { renderSong, type RenderingSong } from '@/engine/tracks/render';
import { clamp } from '@/lib/audio-math';
import { encodeWav } from '@/lib/wav';
import { MemoryStore } from '@/library/memory-store';
import { openSongStore } from '@/library/open-store';
import {
  StoreFullError,
  type SongStore,
  type TakePlace,
  type UnfinishedTake,
} from '@/library/song-store-types';
import { decodeAudioFile, isAudioFile, pickAudioFiles } from '@/sources/local';
import { TrackLoadError } from '@/sources/types';
import { renderKit } from '@/studio';
import {
  addPoint,
  changeEffects,
  clearLine,
  EFFECT_PRESETS,
  movePoint,
  removePoint,
  setTuning,
  addNote,
  addNoteClip,
  addNoteTrack,
  changeNotes,
  clipEnd,
  isNoteClip,
  layNotes,
  MIN_NOTE_BEATS,
  NEW_CLIP_BARS,
  removeNotes,
  setVoice,
  tidyNotes,
  type Note,
  audibleTracks,
  addAudioTrack,
  addLoopClip,
  audioSeconds,
  BEATS_PER_BAR,
  buildScore,
  changeTrack,
  copySong,
  deleteClip,
  duplicateClip,
  EMPTY_HISTORY,
  fadeClip,
  findClip,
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
  parseSong,
  placeClip,
  redo,
  remember,
  removeTrack,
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
  type Clip,
  type EditContext,
  type History,
  type SongDoc,
  type Take,
  type Tracks,
} from '@/studio/tracks';
import { useBooth } from './booth';
import { beatOwner, setBeatOwner, stopKeepingBeat, useStudio } from './studio';
import type { ClipEdit, TracksState } from './tracks-types';

export type { ClipEdit, RecordingPhase, TracksState } from './tracks-types';

const OPEN_SONG_KEY = `${BRAND.storagePrefix}.studio.song`;
/** The open song, when the app was put away with changes that may not have reached the library. */
const UNSAVED_KEY = `${BRAND.storagePrefix}.studio.unsaved`;
const TIMING_KEY = `${BRAND.storagePrefix}.studio.timing`;
const SAVE_DELAY_MS = 400;
/** A tempo being dragged settles for this long before a playing song starts again at the new one. */
const TEMPO_SETTLE_MS = 150;
/** Fader moves closer together than this are one step to undo. */
const RUN_MS = 1000;
/** Audio is handed to the device in pieces of this many frames, so that no single write is huge. */
const WRITE_FRAMES = 480_000;
const LOCK_WAIT_MS = 2000;
/** A note this much before the first beat was meant for it: hands run a little ahead. */
const EARLY_BEATS = 0.5;
const COUNT_IN_BEATS = BEATS_PER_BAR;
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
const TOO_MUCH_AUDIO = `A song can hold ${MAX_SONG_AUDIO_SEC / 60} minutes of recordings (stereo files count double). Remove a clip to make room.`;

const NO_TRACK = 'This song has no room for another track. The sound is in Recordings.';
const NOT_CONNECTED =
  'The input you chose is not connected, so the usual one is used. Plug yours in and choose it again to go back to it.';
const NOT_MONITORED =
  '“Hear yourself” is off, because the headphones or speakers have changed. Switch it on again once you wear headphones.';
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
  /** How long sound takes to go out and come back in: what the start was corrected by. */
  readonly roundTripSec: number;
}

interface Wiring {
  attach: (engine: AudioEngine, microphone: MicrophoneControl) => void;
  load: (store: SongStore) => Promise<void>;
  rest: () => Promise<boolean>;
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
let lastRunAt = 0;
/** The browser is asking about the microphone. */
let opening: Promise<boolean> | null = null;
let session: Session | null = null;
/** Notes being recorded: no microphone, and nothing to wait for. */
interface NoteSession {
  readonly trackId: string;
  readonly from: number;
  readonly held: Map<number, { start: number; velocity: number }>;
  readonly played: Omit<Note, 'id'>[];
  readonly limit: ReturnType<typeof setTimeout>;
}
let noteSession: NoteSession | null = null;
/** Keys that are down, and the track each one sounds on. */
const keysDown = new Map<number, string>();
let finishing: Promise<void> | null = null;
/** Counts up whenever a recording that is still starting should be given up. */
let startToken = 0;
let audition: AudioBufferSourceNode | null = null;
let rendering: RenderingSong | null = null;
let renderToken = 0;
/** Seconds per beat of the score the player has, which trails the tempo while it is being dragged. */
let playerBeatSec = secPerBeat(120);
let kitInPlayer: string | null = null;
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

/**
 * A song with a take in its list, and a clip of it where it was recorded. A
 * track that has gone is made again. A take with nothing after the count-in is
 * listed but gets no clip.
 */
function withRecording(
  song: SongDoc,
  made: Take,
  place: Omit<TakePlace, 'songId'>,
  bpm: number,
): { takes: readonly Take[]; tracks: Tracks; clipId: string; noTrack: boolean } {
  const take: Take = place.offsetSec > 0 ? { ...made, startSec: place.offsetSec } : made;
  const takes = [...song.takes.filter((known) => known.id !== take.id), take];
  const clipId = newId();
  const lengthSec = takeSeconds(take) - place.offsetSec;
  if (lengthSec < MIN_AUDIO_CLIP_SEC) return { takes, tracks: song.tracks, clipId, noTrack: false };
  const known = song.tracks.some((track) => track.id === place.trackId && track.kind === 'audio');
  const tracks = known ? song.tracks : addAudioTrack(song.tracks);
  // Full of tracks: what is on the last one is not this take's to replace.
  if (!known && tracks === song.tracks) return { takes, tracks, clipId, noTrack: true };
  const clip = {
    id: clipId,
    start: place.startBeat,
    takeId: take.id,
    offsetSec: place.offsetSec,
    lengthSec,
    fadeInSec: 0,
    fadeOutSec: 0,
  };
  const trackId = known ? place.trackId : tracks.at(-1)!.id;
  return {
    takes,
    tracks: placeClip(tracks, trackId, clip, { bpm, takes }),
    clipId,
    noTrack: false,
  };
}

/** Whether nothing is there yet where a recording would go. */
function isFree(song: SongDoc, take: Take, place: TakePlace, bpm: number): boolean {
  const from = place.startBeat;
  const to = from + (takeSeconds(take) - place.offsetSec) / secPerBeat(bpm);
  const track = song.tracks.find((each) => each.id === place.trackId);
  // Sixteenths are the shortest clips there are: less than a thousandth is only rounding.
  return !track?.clips.some((clip) => clip.start < to - 1e-3 && clipEnd(clip, bpm) > from + 1e-3);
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

function importProblem(error: unknown): string {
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

/** Hand a file to the browser to save. */
function save(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  // Characters that some systems do not allow in a file name.
  link.download = `${name.replace(/[\\/:*?"<>|]/g, '-')}.wav`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Long enough for the slowest browser to have taken it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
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

  // ---- Playing -------------------------------------------------------------

  let tempoTimer: ReturnType<typeof setTimeout> | undefined;

  /** Hand the player the song as it is now. */
  const sync = (): void => {
    if (!engine) return;
    clearTimeout(tempoTimer);
    const { song } = get();
    const project = beat();
    // The player counts in seconds. At another tempo the same beat is elsewhere, so it starts again from there.
    const moved = get().playing && !recordingNow() && secPerBeat(project.bpm) !== playerBeatSec;
    const at = get().readPosition();
    if (moved) engine.song.stop();
    if (kitInPlayer !== project.kitId) {
      kitInPlayer = project.kitId;
      engine.song.setKit(renderKit(project.kitId, engine.context.sampleRate));
    }
    playerBeatSec = secPerBeat(project.bpm);
    engine.song.setSpace(song.space);
    engine.song.setStrips(stripSettings(song.tracks));
    engine.song.setScore(buildScore(song.tracks, project, { takes: song.takes }));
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

  const saveFailed = (error: unknown): void => {
    if (toldAboutSaving) return;
    toldAboutSaving = true;
    notify(
      error instanceof StoreFullError
        ? `${FULL} The latest changes to this song are not saved.`
        : 'This song could not be saved on this device.',
    );
  };

  /** Write a song after whatever is being written already. Resolves to whether it worked. */
  const saveDoc = (song: SongDoc): Promise<boolean> => {
    const result = saving.then(async () => {
      if (!store) return false;
      try {
        await store.saveSong(song);
        toldAboutSaving = false;
        leavingUnsaved = null;
        if (jotted && (jotted === song || jotted.updatedAt < song.updatedAt)) forgetJotted();
        if (hasOwnMusic(song)) askToLast();
        for (const { id } of song.takes) {
          if (!unlisted.delete(id)) continue;
          // Saved is saved: this is tried again with the next one.
          await store.finishTake(id).catch(() => unlisted.add(id));
        }
        set({ songs: await store.songs() });
        return true;
      } catch (error) {
        saveFailed(error);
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
      return saved;
    });
  };

  /** Save until there is nothing left to save: the song can be changed while it is being written. */
  const saveAll = async (): Promise<boolean> => {
    do {
      if (!(await saveNow())) return false;
    } while (unsaved);
    return true;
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
    write(UNSAVED_KEY, JSON.stringify(jotted));
  };

  const saveSoon = (): void => {
    if (!get().ready) return;
    unsaved = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  };

  // ---- Editing -------------------------------------------------------------

  const showHistory = (): void =>
    set({ canUndo: history.past.length > 0, canRedo: history.future.length > 0 });

  const showTracks = (tracks: Tracks): void => {
    const { song, selectedClipId, selectedTrackId, armedTrackId, openClipId, noteIds } = get();
    const open = findClip(tracks, openClipId)?.clip;
    const notes = open && isNoteClip(open) ? open.notes : [];
    set({
      song: { ...song, tracks },
      selectedClipId: findClip(tracks, selectedClipId) ? selectedClipId : null,
      openClipId: open ? openClipId : null,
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

  /** Make an edit. Edits in quick succession with the same `run` are one step to undo. */
  const change = (tracks: Tracks, run: string | null = null): boolean => {
    const { song } = get();
    if (tracks === song.tracks) return false;
    const now = Date.now();
    if (now - lastRunAt > RUN_MS) history = { ...history, run: null };
    lastRunAt = now;
    history = remember(history, song.tracks, run);
    showTracks(tracks);
    showHistory();
    return true;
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
      case 'move':
        return moveClip(tracks, clipId, edit.start, edit.trackId, context());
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
  };

  const holdAudio = (id: string, channels: Audio, sampleRate: number): void => {
    keepAudio(id, toBuffer(channels, sampleRate), computeDetailPeaks({ sampleRate, channels }));
  };

  /** Drawn as having no sound, so that a clip does not say it is loading for ever. */
  const unreadable = (id: string): false => {
    const none: DetailPeaks = { peaks: new Float32Array(0), perSecond: 1, durationSec: 0 };
    set({ peaks: new Map(get().peaks).set(id, none) });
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

  const loadUsedAudio = async (): Promise<void> => {
    const songId = get().song.id;
    let missing = false;
    // One at a time: a long song's worth of reading at once is more than a tablet likes.
    for (const id of usedTakes(get().song.tracks)) {
      const there = await loadAudio(id);
      if (get().song.id !== songId) return;
      if (!there) missing = true;
    }
    if (missing) notify('Some of this song’s recordings could not be read from this device.');
  };

  const forgetAudio = (): void => {
    for (const id of audio.keys()) engine?.song.setBuffer(id, null);
    audio.clear();
    loadingAudio.clear();
    set({ peaks: new Map() });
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

  /** What is recorded or added now is gone when the app closes. */
  const remindNotKept = (): void => {
    if (!store || store.lasting || remindedNotKept) return;
    // Whatever else is being said comes first. There is always the next recording.
    if (useBooth.getState().notice !== null) return;
    remindedNotKept = true;
    notify(NOT_KEPT);
  };

  const roomFor = (monoSeconds: number): boolean => {
    const { tracks, takes } = get().song;
    return audioSeconds(tracks, takes) + monoSeconds <= MAX_SONG_AUDIO_SEC;
  };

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
      notify('That is as long as this recording can be. It has been kept.');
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
    const { cursor } = get();
    const beatSec = secPerBeat(beat().bpm);
    const roomSec = MAX_SONG_SEC - cursor * beatSec;
    if (roomSec < 1) {
      notify('The song is full: there is no time left here to record in.');
      return;
    }
    closeMicrophone();
    void engine.resume();
    sync();
    const soundsAt = engine.song.play({
      fromSec: cursor * playerBeatSec,
      countInBeats: COUNT_IN_BEATS,
      recording: true,
    });
    const waitSec = Math.max(0, soundsAt - engine.context.currentTime);
    const current: NoteSession = {
      trackId,
      from: cursor,
      held: new Map(),
      played: [],
      limit: setTimeout(() => finishNotes(), (waitSec + roomSec) * 1000),
    };
    noteSession = current;
    set({
      recording: 'count-in',
      recordingTrackId: trackId,
      recordingStart: cursor,
      armedTrackId: trackId,
      selectedTrackId: trackId,
      playing: true,
    });
    setTimeout(() => {
      if (noteSession === current) set({ recording: 'on' });
    }, waitSec * 1000);
  };

  /** A key that was down in a recording has come up. */
  const endHeld = (current: NoteSession, midi: number, at: number): void => {
    const held = current.held.get(midi);
    if (!held) return;
    current.held.delete(midi);
    current.played.push({
      midi,
      start: held.start,
      length: Math.max(MIN_NOTE_BEATS, at - held.start),
      velocity: held.velocity,
    });
  };

  const finishNotes = (): void => {
    const current = noteSession;
    if (!current) return;
    const at = get().readPosition();
    for (const midi of [...current.held.keys()]) endHeld(current, midi, at);
    noteSession = null;
    clearTimeout(current.limit);
    engine?.song.stop();
    set({ recording: 'off', recordingTrackId: null, playing: false });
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
    const first = Math.min(...current.played.map((note) => note.start));
    const clip = laid
      .find((track) => track.id === current.trackId)
      ?.clips.find((each) => clipEnd(each, beat().bpm) > first);
    if (!clip) return;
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

    const { song, cursor } = get();
    const beatSec = secPerBeat(beat().bpm);
    const room = MAX_SONG_AUDIO_SEC - audioSeconds(song.tracks, song.takes);
    const maxSec = Math.min(MAX_TAKE_SEC, room, MAX_SONG_SEC - cursor * beatSec);
    if (maxSec < 1) {
      notify(
        room < 1 ? TOO_MUCH_AUDIO : 'The song is full: there is no time left here to record in.',
      );
      return giveUp();
    }

    // The one that was meant when Record was pressed, unless it has gone since.
    let trackId = trackOf(target?.id ?? null)?.id;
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
      startBeat: cursor,
      startsAtSec: Infinity,
      sampleRate: engine.context.sampleRate,
      offsetSec: null,
      chunks: [],
      frames: 0,
      storedFrames: 0,
      writing: Promise.resolve(),
      failed: null,
      maxSec,
      roundTripSec: roundTrip,
    };
    session = current;
    sync();
    const soundsAt = engine.song.play({
      fromSec: cursor * playerBeatSec,
      countInBeats: COUNT_IN_BEATS,
      recording: true,
    });
    // What is sung with the first beat arrives this much after the player let it go.
    current.startsAtSec = soundsAt + LIMITER_DELAY_SEC + roundTrip;
    microphone.startCapture((chunk) => receive(current, chunk));
    set({
      recording: 'count-in',
      recordingTrackId: trackId,
      recordingStart: cursor,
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
  const addRecording = (take: Take, place: Omit<TakePlace, 'songId'>): void => {
    const { song } = get();
    const next = withRecording(song, take, place, beat().bpm);
    set({ song: { ...song, takes: next.takes } });
    if (change(next.tracks)) get().selectClip(next.clipId);
    if (next.noTrack) notify(NO_TRACK);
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
      isFree(song, whole, place, bpm) ? place : { ...place, trackId: '' };
    const other =
      place.songId === get().song.id ? null : parseSong(await store.loadSong(place.songId));
    if (other) {
      const next = withRecording(other, whole, room(other, other.beat.bpm), other.beat.bpm);
      unlisted.add(take.id);
      if (!(await saveDoc({ ...other, takes: next.takes, tracks: next.tracks }))) return;
      notify(next.noTrack ? NO_TRACK : `The recording is back in “${other.name}”.`);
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
        set({ recording: 'off', recordingTrackId: null });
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
    forgetAudio();
    unstored.clear();
    leavingUnsaved = null;
    unsaved = false;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    history = EMPTY_HISTORY;
    closeMicrophone();
    set({
      song,
      ready: true,
      cursor: 0,
      openClipId: null,
      noteIds: new Set(),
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

  /**
   * Finish with the open song before another is shown. False when that would
   * lose something, which the person has been told and has not yet accepted.
   */
  const finishWithSong = async (): Promise<boolean> => {
    await settle();
    const told = leavingUnsaved === get().song.id;
    const saved = await saveAll();
    const { song } = get();
    if (told || (saved && !song.takes.some((take) => unstored.has(take.id)))) return true;
    leavingUnsaved = song.id;
    notify(
      `“${song.name}” is not all saved on this device. Export it first, or choose again to leave it as it is.`,
    );
    return false;
  };

  const songNames = () => get().songs.map((song) => song.name);

  const state: TracksState = {
    ready: false,
    view: 'beat',
    song: newSong(FIRST_SONG),
    songs: [],
    lasting: true,
    peaks: new Map(),
    playing: false,
    recording: 'off',
    recordingTrackId: null,
    recordingStart: 0,
    cursor: 0,
    click: false,
    selectedTrackId: null,
    selectedClipId: null,
    snap: 'beat',
    canUndo: false,
    canRedo: false,
    openClipId: null,
    noteIds: new Set(),
    keyboardOpen: false,
    automation: null,
    selectedPoint: null,
    tuningTracks: new Set(),
    armedTrackId: null,
    microphone: 'closed',
    monitor: false,
    inputs: [],
    inputId: '',
    timingMs: null,
    reportedTimingMs: 0,
    checkingTiming: false,
    exporting: false,
    unfinished: [],
    auditioning: null,

    setView(view) {
      if (view === get().view) return;
      if (view === 'beat') get().leave();
      else useStudio.getState().stop();
      set({ view });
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
      // A closed roll does not come back by itself.
      set({ openClipId: null, noteIds: new Set() });
      if (session || finishing) void over.then(closeMicrophone);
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
      if (usedTakes(song.tracks).size === 0) return;
      toldAboutTempo.add(song.id);
      notify('Recordings keep the speed they were made at, so they may no longer fit the beat.');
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
      const { eq = {}, compressor = {}, ...sends } = edit;
      const knobs = Object.keys({ ...eq, ...compressor, ...sends }).join();
      change(changeEffects(get().song.tracks, trackId, edit), `effects ${trackId} ${knobs}`);
    },

    choosePreset(trackId, presetId) {
      const preset = EFFECT_PRESETS.find((each) => each.id === presetId);
      if (preset) change(changeEffects(get().song.tracks, trackId, preset.effects));
    },

    setTuning(trackId, edit) {
      const run = `tuning ${trackId} ${Object.keys(edit).join()}`;
      change(setTuning(get().song.tracks, trackId, edit), run);
    },

    setSpace(edit) {
      const { song } = get();
      set({ song: { ...song, space: { ...song.space, ...edit } } });
      sync();
      saveSoon();
    },

    showAutomation(param) {
      if (param !== null) get().selectClip(null);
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
      const step = editable() ? undo(history, get().song.tracks) : null;
      if (!step) return;
      history = step.history;
      showTracks(step.tracks);
      showHistory();
    },

    redo() {
      const step = editable() ? redo(history, get().song.tracks) : null;
      if (!step) return;
      history = step.history;
      showTracks(step.tracks);
      showHistory();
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
      set({ song: { ...get().song, scale } });
      saveSoon();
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
        noteSession.held.set(midi, { start: Math.max(noteSession.from, at), velocity });
      }
      return true;
    },

    releaseNote(midi) {
      const trackId = keysDown.get(midi);
      if (trackId === undefined) return false;
      keysDown.delete(midi);
      engine?.song.noteOff(trackId, midi);
      if (noteSession) endHeld(noteSession, midi, get().readPosition());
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
          if (!isAudioFile(file)) throw new TrackLoadError('unsupported', file.name);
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
      if (!usedTakes(song.tracks).has(takeId) && !roomFor(takeSeconds(take) * take.channels)) {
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

    deleteTake(takeId) {
      const { song } = get();
      if (!editable()) return;
      if (usedTakes(song.tracks).has(takeId)) {
        notify('A clip in this song uses that recording. Delete the clip first.');
        return;
      }
      if (historyUses(history, takeId)) {
        notify(
          'Undo could still bring back a clip that uses that recording. It can be deleted once the app has been closed and opened again.',
        );
        return;
      }
      if (get().auditioning === takeId) stopAudition();
      audio.delete(takeId);
      engine?.song.setBuffer(takeId, null);
      const peaks = new Map(get().peaks);
      peaks.delete(takeId);
      set({ peaks, song: { ...song, takes: song.takes.filter((take) => take.id !== takeId) } });
      void saveNow();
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

    async newSong() {
      if (!(await finishWithSong())) return;
      show(newSong(freeName(NEW_SONG, songNames())));
      await saveNow();
    },

    async openSong(id) {
      if (id === get().song.id) return;
      const song = parseSong(await store?.loadSong(id).catch(() => null));
      if (!song) {
        notify('That song could not be opened. It has been left as it is.');
        return;
      }
      // Last, so that nothing can be changed between saving this one and showing the other.
      if ((await finishWithSong()) && id !== get().song.id) show(song);
    },

    renameSong(name) {
      const tidy = tidyName(name);
      if (tidy === null) return;
      set({ song: { ...get().song, name: tidy } });
      void saveNow();
    },

    async duplicateSong() {
      if (!(await finishWithSong())) return;
      const { song } = get();
      show(copySong({ ...song, beat: beat() }, freeName(song.name, songNames())));
      await saveNow();
    },

    async deleteSong(id) {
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
        await saveNow();
      }
      if (jotted?.id === id) forgetJotted();
      try {
        await saving;
        await store?.deleteSong(id);
        if (store) set({ songs: await store.songs() });
      } catch {
        notify('That song could not be deleted.');
      }
    },

    async keepUnfinished() {
      const found = get().unfinished;
      set({ unfinished: [] });
      for (const each of found) {
        try {
          await recover(each);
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

    async exportSong({ sampleRate, bits }) {
      const { song } = get();
      if (!engine || get().exporting || recordingNow()) return false;
      if (songEnd(song.tracks, beat().bpm) === 0) {
        notify('There is nothing in the song to export yet.');
        return false;
      }
      stopPlaying();
      const token = (renderToken += 1);
      set({ exporting: true });
      try {
        // A render that was cancelled cannot be stopped, only ignored. Two at once would need twice the memory.
        await rendering?.done.catch(() => undefined);
        // A track that is not heard holds nothing up.
        const heard = audibleTracks(song.tracks);
        const used = usedTakes(song.tracks.filter((track) => heard.has(track.id)));
        for (const id of used) {
          if (await loadAudio(id)) continue;
          if (token !== renderToken) return false;
          const name = song.takes.find((take) => take.id === id)?.name ?? 'A recording';
          notify(
            `“${name}” could not be read from this device. Mute its track or delete its clip to export without it.`,
          );
          return false;
        }
        if (token !== renderToken) return false;
        const project = beat();
        const job = renderSong({
          score: buildScore(song.tracks, project),
          strips: stripSettings(song.tracks),
          space: song.space,
          buffers: new Map([...audio].filter(([id]) => used.has(id))),
          kit: renderKit(project.kitId, sampleRate),
          sampleRate,
        });
        rendering = job;
        const channels = await job.done.finally(() => {
          if (rendering === job) rendering = null;
        });
        if (token !== renderToken) return false;
        save(new Blob([encodeWav(channels, sampleRate, bits)], { type: 'audio/wav' }), song.name);
        return true;
      } catch {
        if (token === renderToken) {
          notify(
            'The song could not be exported. It may need more memory than this device has free.',
          );
        }
        return false;
      } finally {
        if (token === renderToken) set({ exporting: false });
      }
    },

    cancelExport() {
      renderToken += 1;
      rendering?.cancel();
      set({ exporting: false });
    },

    readPosition() {
      return engine && get().playing ? engine.song.positionSec() / playerBeatSec : get().cursor;
    },
    readTrackLevel: (id) => engine?.song.stripLevel(id) ?? 0,
    readTrackSqueeze: (id) => engine?.song.stripSqueeze(id) ?? 0,
    readMasterLevel: () => engine?.mixer.masterLevel() ?? 0,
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
    for (const [id, buffer] of audio) engine.song.setBuffer(id, buffer);
    // A phone call or another app can take the sound away. Keep what was recorded up to then.
    let interrupted = false;
    engine.context.addEventListener('statechange', () => {
      if (!(session || noteSession) || nextEngine.context.state === 'running') return;
      interrupted = session !== null;
      void finishRecording();
    });
    microphone.onOutputsChange = () => {
      if (!get().monitor) return;
      get().setMonitor(false);
      notify(NOT_MONITORED);
    };
    microphone.onLost = () => {
      // The browser can take a second to say so, and by then the take may be put away already.
      const recordingThen = session !== null || finishing !== null || interrupted;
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
    if (store.lasting) await takeUpJotted(store);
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
    const unfinished = await store.unfinishedTakes();
    if (unfinished.length > 0) set({ unfinished });
  }

  /** Put what was written down when the app was last left in the library, if it never got there. */
  async function takeUpJotted(library: SongStore): Promise<void> {
    const text = read(UNSAVED_KEY);
    if (text === null) return;
    try {
      const song = parseSong(JSON.parse(text));
      const known = song && (await library.loadSong(song.id));
      const kept = parseSong(known);
      // One that cannot be read was made by a newer version of the app: not to be written over.
      const older = known === null || (kept !== null && kept.updatedAt <= (song?.updatedAt ?? 0));
      if (song && older) await library.saveSong(song);
      forget(UNSAVED_KEY);
    } catch (error) {
      // Left where it is, for the next time.
      console.warn('The latest changes to a song could not be saved:', error);
    }
  }

  /**
   * Resolves once nothing is being recorded or made into a file, and all of the
   * song is on the device: then the page may be loaded again. To false when it
   * could not be saved.
   */
  async function rest(): Promise<boolean> {
    const busy = () => recordingNow() || get().exporting;
    while (busy()) {
      await new Promise<void>((resolve) => {
        const stop = self.subscribe(() => {
          stop();
          resolve();
        });
      });
    }
    if (!get().ready || !unsaved) return true;
    return (await saveAll()) && (!busy() || rest());
  }

  self.subscribe((now, before) => {
    if (now.selectedTrackId === before.selectedTrackId && now.recording === before.recording)
      return;
    moveArm();
  });

  useStudio.subscribe((now, before) => {
    if (now.project === before.project) return;
    saveSoon();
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

  wiring = { attach, load, rest };
  return state;
});

export const attachTracks: Wiring['attach'] = (nextEngine, nextMicrophone) =>
  wiring.attach(nextEngine, nextMicrophone);
export const loadSongs: Wiring['load'] = (nextStore) => wiring.load(nextStore);
export const restSongs: Wiring['rest'] = () => wiring.rest();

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
      notify('The songs on this device could not be read. Songs made now are not kept.');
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
