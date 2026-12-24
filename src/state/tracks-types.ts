import type { WaveformPeaks, DetailPeaks } from '@/analysis/peaks';
import type { PitchTrack } from '@/analysis/pitch';
import type { SungNote } from '@/analysis/sung-notes';
import type { DeckId } from '@/engine/core/types';
import type { RideParam, SongSpace } from '@/engine/fx/types';
import type { InstrumentId } from '@/engine/keys/types';
import type { Loudness, MasterMeter } from '@/engine/master/types';
import type { InputDevice } from '@/engine/recorder/types';
import type { SongSummary, UnfinishedTake } from '@/library/song-store-types';
import type { EffectsChange } from '@/studio/tracks/effects';
import type { MasterChange } from '@/studio/tracks/master';
import type { NoteChange } from '@/studio/tracks/notes';
import type { NewVoice, NoteSpan } from '@/studio/tracks/voice';
import type {
  Clean,
  Cycle,
  Note,
  Scale,
  SnapUnit,
  SongDoc,
  Tracks,
  TrackSample,
  Tuning,
} from '@/studio/tracks/types';

export type { WaveformPeaks, DetailPeaks };

/** Where a drag or a trim leaves a clip. Beats for places, seconds for fades. */
export type ClipEdit =
  | { type: 'move'; start: number; trackId: string }
  | { type: 'trim-start'; start: number }
  | { type: 'trim-end'; end: number }
  | { type: 'fade'; fadeInSec?: number; fadeOutSec?: number };

/** A point of the automation line being shown. */
export interface LinePoint {
  readonly trackId: string;
  readonly pointId: string;
}

/** What is sung in a take. */
export interface SungTake {
  readonly notes: readonly SungNote[];
  /** The line the voice draws, wobbles and all. */
  readonly pitch: PitchTrack;
}

export interface PointPlace {
  readonly beat: number;
  readonly value: number;
}

export interface RecordingRound {
  readonly start: number;
  readonly end: number;
  readonly before: number;
}

/** 'pad': not the song, but a sound for one of the pads. See state/pads. */
export type RecordingPhase = 'off' | 'starting' | 'count-in' | 'on' | 'finishing' | 'pad';

export interface TracksState {
  /** The songs have been read from the device and one is open. */
  ready: boolean;
  /** Which face of the Studio is showing (Mix and Pro). */
  view: 'beat' | 'tracks';
  /** The open song. Its `beat` is only up to date when it is saved: read the beat from useStudio. */
  song: SongDoc;
  songs: readonly SongSummary[];
  /** False when songs cannot be kept on this device (a private window). */
  lasting: boolean;
  /** Takes whose audio is ready to play and draw. */
  peaks: ReadonlyMap<string, DetailPeaks>;

  playing: boolean;
  recording: RecordingPhase;
  /** What is being recorded: where its clip is growing. Its length is read with readRecording. */
  recordingTrackId: string | null;
  recordingStart: number;
  /** While it goes round the marked bars: that stretch, and how many takes there were before it. */
  recordingRound: RecordingRound | null;
  /** The first of the notes that were recorded last, by its place in the song: what to look at after it. */
  recorded: { readonly trackId: string; readonly midi: number; readonly start: number } | null;
  /** Where play begins, in beats. */
  cursor: number;
  click: boolean;

  selectedTrackId: string | null;
  selectedClipId: string | null;
  snap: SnapUnit;
  canUndo: boolean;
  canRedo: boolean;

  armedTrackId: string | null;
  /** 'asking' while the browser's question is up. */
  microphone: 'closed' | 'asking' | 'open';
  monitor: boolean;
  inputs: readonly InputDevice[];
  /** The chosen input, '' for the browser's own choice. */
  inputId: string;
  /** Correction in ms for the input in use, or null for the browser's own figure. */
  timingMs: number | null;
  /** The browser's own figure, in ms. 0 until the microphone is open. */
  reportedTimingMs: number;
  checkingTiming: boolean;

  /** What is being made into a file, or read from one. 'loudness' while the song is being measured. */
  exporting: false | 'song' | 'tracks' | 'project' | 'deck' | 'loudness';
  unfinished: readonly UnfinishedTake[];

  setView: (view: 'beat' | 'tracks') => void;
  togglePlay: () => void;
  stop: () => void;
  /** Stop, keep what was recorded, and let go of the microphone. For leaving the room or the view. */
  leave: () => void;
  setCursor: (beat: number) => void;
  setClick: (on: boolean) => void;
  setCycle: (cycle: Cycle) => void;
  setTempo: (bpm: number) => void;
  toggleRecord: () => void;

  selectTrack: (id: string | null) => void;
  selectClip: (id: string | null) => void;
  setSnap: (snap: SnapUnit) => void;
  /** A track for recordings, or for an instrument with this sound. */
  addTrack: (voice?: InstrumentId) => void;
  /** One of the built sounds, also in place of a recording. */
  setVoice: (trackId: string, voice: InstrumentId) => void;
  /**
   * A recording of the song for an instrument track to play, or another way to
   * play the one it has. Null gives it back its voice.
   */
  setSample: (trackId: string, sample: TrackSample | null) => void;
  /**
   * An instrument track that plays a sound: of a pad, one of the sounds kept for
   * every song (see state/sounds), or a stretch of a recording, all of it when
   * none is given. The key it is at is heard from it. Resolves to true when the
   * track is there, and chosen; when it is not, the person has been told why.
   */
  padToInstrument: (pad: number) => Promise<boolean>;
  soundToInstrument: (soundId: string) => Promise<boolean>;
  takeToInstrument: (
    takeId: string,
    startSec?: number,
    lengthSec?: number,
    name?: string,
  ) => Promise<boolean>;
  /**
   * Instrument tracks whose own sound is not there to be played. It is being
   * made, and they are silent until then; or it cannot be, and they have their voice.
   */
  missingSounds: ReadonlySet<string>;
  renameTrack: (id: string, name: string) => void;
  removeTrack: (id: string) => void;
  /** Up (-1) or down (1) one place. */
  shiftTrack: (id: string, by: -1 | 1) => void;
  setVolume: (id: string, volume: number) => void;
  setPan: (id: string, pan: number) => void;
  toggleMute: (id: string) => void;
  toggleSolo: (id: string) => void;

  changeEffects: (trackId: string, change: EffectsChange) => void;
  /** One of EFFECT_PRESETS, by id. */
  choosePreset: (trackId: string, presetId: string) => void;
  setTuning: (trackId: string, change: Partial<Tuning>) => void;
  /**
   * Tracks whose voices are being made: cleaned, tuned, given others beside
   * them. Until then they are heard as they were before.
   */
  tuningTracks: ReadonlySet<string>;
  setClean: (trackId: string, change: Partial<Clean>) => void;
  /**
   * Voices beside a recorded one: one of BACKING_PRESETS, by id, or a single one
   * this many steps of the scale away. They are there at once, unless they need
   * a scale and the song has none: then it is worked out from what was sung, which
   * takes a moment, and set in the same step. Resolves to false when there can be
   * none, which the person has been told.
   */
  addBacking: (trackId: string, what: string | number) => Promise<boolean>;
  changeBacking: (trackId: string, voiceId: string, change: Partial<NewVoice>) => void;
  /** One of them, or several in one step. */
  removeBacking: (trackId: string, voiceId: string | readonly string[]) => void;
  /** Put a sung note of a take on a pitch by hand, or move it on. `note` as sungNotes gives it. */
  pinNote: (trackId: string, takeId: string, note: NoteSpan, midi: number) => void;
  unpin: (trackId: string, takeId: string, pinId: string) => void;
  clearPins: (trackId: string, takeId: string) => void;
  /** Several notes of a track back to where they were, whichever takes they are in, in one step. */
  unpinAll: (trackId: string, pinIds: readonly string[]) => void;
  /** The clip whose sung notes are open to be moved. Never together with the piano roll, the takes or the lines. */
  voiceClipId: string | null;
  /** Of the chosen clip when none is given. One that is not of a voice says so. */
  openVoice: (clipId?: string) => void;
  closeVoice: () => void;
  /** A short, soft tone of a pitch, to hear where a sung note is going. */
  hearPitch: (midi: number) => void;
  /**
   * The notes sung in a take. Takes a second or two the first time, then none
   * while the song is open. Null when they cannot be had, which the person has
   * been told.
   */
  sungNotes: (takeId: string) => Promise<SungTake | null>;
  /** The song's reverb and delay. */
  setSpace: (change: Partial<SongSpace>) => void;

  /** What is done to the whole song at the end: `song.master`. */
  setMaster: (change: MasterChange) => void;
  /** One of MASTER_STYLES, by id: switches the master on, as loud as it was set. */
  chooseMasterStyle: (id: string) => void;
  /** How loud the song is, as a file would have it. Null until measured, and again once the song changes. */
  loudness: Loudness | null;
  /**
   * Measure the song, without stopping it. Takes about as long as an export, with
   * its progress in readExportProgress, and cancelExport calls it off. Not during
   * a recording. Null when it could not be, which the person has been told.
   */
  measureLoudness: () => Promise<Loudness | null>;
  /**
   * Switch the master on and turn its gain until the song is this loud, or as near
   * to it as it gets, which the person is told. Otherwise as measureLoudness.
   */
  matchLoudness: (lufs: number) => Promise<Loudness | null>;
  /** How loud the last song exported from here is, as it is in its file. */
  exported: Loudness | null;

  /** The line shown over the tracks, or null while the clips are being worked on. */
  automation: RideParam | null;
  showAutomation: (param: RideParam | null) => void;
  selectedPoint: LinePoint | null;
  selectPoint: (point: LinePoint | null) => void;
  /** On the line being shown. The new point is chosen. False when there can be none. */
  addPoint: (trackId: string, beat: number, value: number) => boolean;
  previewPoint: (trackId: string, pointId: string, to: PointPlace) => Tracks;
  movePoint: (trackId: string, pointId: string, to: PointPlace) => void;
  /** Take the chosen point away. */
  removePoint: () => void;
  /** Take the whole line being shown off a track. */
  clearLine: (trackId: string) => void;

  /** What the tracks would be after an edit, for drawing it while the finger is still down. */
  previewEdit: (clipId: string, edit: ClipEdit) => SongDoc['tracks'];
  editClip: (clipId: string, edit: ClipEdit) => void;
  /** Split the selected clip at the playhead. */
  splitSelected: () => void;
  duplicateSelected: () => void;
  deleteSelected: () => void;
  /** Put a loop at the end of the drum track, or at a beat. False when it could not be. */
  addLoop: (slot: number, atBeat?: number) => boolean;
  undo: () => void;
  redo: () => void;

  /** The clip whose takes are open, or another of the same part. Never open together with notes. */
  takesClipId: string | null;
  /** Of the chosen clip when none is given. Nothing happens for one without a choice of takes. */
  openTakes: (clipId?: string) => void;
  closeTakes: () => void;
  /** Hear a take between two beats of the timeline. */
  chooseLayer: (layerId: string, from: number, to: number) => void;
  removeLayer: (layerId: string) => void;
  /** Let go of the takes that are not heard. Closes the panel. */
  keepChosen: () => void;
  /**
   * Write the tune of a recording, the chosen one when none is given, out on a
   * new instrument track, and open the notes. `inScale` moves them to the song's scale.
   */
  clipToNotes: (clipId?: string, inScale?: boolean) => Promise<void>;
  /** A recording is being listened to for that. */
  listening: boolean;

  /** The clip whose notes are open in the piano roll. */
  openClipId: string | null;
  /** The chosen notes in it. */
  noteIds: ReadonlySet<string>;
  /** The keyboard under the roll is out, and the computer's letter keys play it. */
  keyboardOpen: boolean;
  /**
   * Open the chosen clip's notes, or the ones under the playhead on the chosen
   * instrument track, making a clip or even a track when there is none.
   */
  openNotes: (clipId?: string) => void;
  closeNotes: () => void;
  setKeyboardOpen: (open: boolean) => void;
  /** An empty clip in the bar at a beat, opened at once. */
  newNoteClip: (trackId: string, atBeat: number) => void;
  selectNotes: (ids: Iterable<string>) => void;
  /** Add a note to the open clip and choose it. `start` is in beats from the start of the clip. */
  addNote: (note: Omit<Note, 'id'>) => boolean;
  previewNotes: (change: NoteChange) => SongDoc['tracks'];
  /** Change the chosen notes. */
  changeNotes: (change: NoteChange) => void;
  removeNotes: () => void;
  /** Move the chosen notes, or all of them, to the nearest line of a grid in beats. */
  tidyNotes: (grid: number) => void;
  setScale: (scale: Scale | null) => void;
  /**
   * Set the scale to the key of what was sung on a track, or on all of them when
   * none is given. Resolves to false when it cannot be told, which the person has been.
   */
  findScale: (trackId?: string) => Promise<boolean>;
  /** The singing is being listened to for that. */
  findingScale: boolean;

  /** A key goes down on the instrument in hand. It is recorded if notes are being recorded. */
  /** False when no instrument track is chosen to play on. */
  playNote: (midi: number, velocity?: number) => boolean;
  /** False when that key was not down here. */
  releaseNote: (midi: number) => boolean;
  releaseNotes: () => void;

  toggleArm: (trackId: string) => void;
  setMonitor: (on: boolean) => void;
  chooseInput: (id: string) => void;
  setTimingMs: (ms: number | null) => void;
  checkTiming: () => Promise<void>;

  /** Ask for a file, or take ones that were dropped. */
  importFiles: (files?: readonly File[], trackId?: string, atBeat?: number) => Promise<void>;
  placeTake: (takeId: string) => void;
  renameTake: (takeId: string, name: string) => void;
  deleteTake: (takeId: string) => void;
  /** Play a take on its own, or stop it. */
  auditionTake: (takeId: string) => void;
  auditioning: string | null;

  newSong: () => Promise<void>;
  openSong: (id: string) => Promise<void>;
  renameSong: (name: string) => void;
  duplicateSong: () => Promise<void>;
  deleteSong: (id: string) => Promise<void>;
  keepUnfinished: () => Promise<void>;
  discardUnfinished: () => Promise<void>;

  /**
   * Resolves to true once the file has been handed to the browser. 'tracks' is a
   * zip of 32-bit float WAVs, one for each track that is heard.
   */
  exportSong: (options: {
    sampleRate: 44100 | 48000;
    bits: 16 | 24;
    what?: 'song' | 'tracks';
  }) => Promise<boolean>;
  /** The whole song, recordings included, as one .spindle file. */
  saveProject: () => Promise<boolean>;
  /** Asks for a file when none is given. Opens it as a new song. */
  openProject: (file?: File) => Promise<boolean>;
  /** The song as it sounds, on a turntable. Resolves to true when it is there. */
  sendToDeck: (deck: DeckId) => Promise<boolean>;
  cancelExport: () => void;

  /** Frame-loop readers: never put these in React state. All cheap. */
  /** Where the song is, in beats: the playhead. The cursor when stopped. */
  readPosition: () => number;
  /** Which time round a recording is on, from 1. */
  readRound: () => number;
  readTrackLevel: (id: string) => number;
  /** How much a track's compressor is turning it down, in dB. */
  readTrackSqueeze: (id: string) => number;
  readMasterLevel: () => number;
  /** How loud the song is just now, and how much its limiter takes off. Nothing with the master off. */
  readMasterMeter: () => MasterMeter;
  readInputLevel: () => number;
  /** The notes that are being recorded onto a track, by their place in the song, held ones as long as they are so far. */
  readNewNotes: (trackId: string) => readonly Omit<Note, 'id'>[];
  /** 0..1 */
  readExportProgress: () => number;
}
