import type { WaveformPeaks, DetailPeaks } from '@/analysis/peaks';
import type { RideParam, SongSpace } from '@/engine/fx/types';
import type { InstrumentId } from '@/engine/keys/types';
import type { InputDevice } from '@/engine/recorder/types';
import type { SongSummary, UnfinishedTake } from '@/library/song-store-types';
import type { EffectsChange } from '@/studio/tracks/effects';
import type { NoteChange } from '@/studio/tracks/notes';
import type { Cycle, Note, Scale, SnapUnit, SongDoc, Tracks, Tuning } from '@/studio/tracks/types';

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

export interface PointPlace {
  readonly beat: number;
  readonly value: number;
}

export type RecordingPhase = 'off' | 'starting' | 'count-in' | 'on' | 'finishing';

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

  exporting: boolean;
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
  setVoice: (trackId: string, voice: InstrumentId) => void;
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
  /** Tracks whose tuned sound is being made. The plain one is heard until then. */
  tuningTracks: ReadonlySet<string>;
  /** The song's reverb and delay. */
  setSpace: (change: Partial<SongSpace>) => void;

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

  /** Resolves to true once the file has been handed to the browser. */
  exportSong: (options: { sampleRate: 44100 | 48000; bits: 16 | 24 }) => Promise<boolean>;
  cancelExport: () => void;

  /** Frame-loop readers: never put these in React state. All cheap. */
  /** Where the song is, in beats: the playhead. The cursor when stopped. */
  readPosition: () => number;
  readTrackLevel: (id: string) => number;
  /** How much a track's compressor is turning it down, in dB. */
  readTrackSqueeze: (id: string) => number;
  readMasterLevel: () => number;
  readInputLevel: () => number;
  /** 0..1 */
  readExportProgress: () => number;
}
