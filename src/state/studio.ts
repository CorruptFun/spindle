import { create } from 'zustand';
import { BRAND } from '@/config/brand';
import type { AudioEngine } from '@/engine/AudioEngine';
import { pcmFrames } from '@/engine/core/types';
import { BANK_COUNT, BANK_SIZE, PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { STEPS_PER_BAR } from '@/engine/sequencer/types';
import {
  clearLayer,
  clearLoop,
  defaultProject,
  factoryLoop,
  isLayerEmpty,
  isLoopEmpty,
  LAYER_COUNT,
  loopsEqual,
  mixLoop,
  parseProject,
  recordIntoLayer,
  serializeProject,
  setLayerMuted,
  toggleLayerStep,
  type StudioLoop,
  type StudioProject,
} from '@/studio';
import { changePad } from '@/studio/pads';
import { EMPTY_HISTORY, redo, remember, undo, type History } from '@/studio/tracks/history';
import type { OwnPad, PadMode } from '@/studio/types';
import { editRuns } from './edit-runs';
import { onPadSounds, padSounds } from './pad-sounds';

/** The beat of the song that is open. The song itself is kept with the others: see state/tracks. */
const STORAGE_KEY = `${BRAND.storagePrefix}.studio.v2`;
/** Where the beat was kept before there were songs. Read once, never written, so an older version still finds it. */
const OWNER_KEY = `${STORAGE_KEY}.song`;
const OLD_STORAGE_KEY = `${BRAND.storagePrefix}.studio.v1`;
/** Wait for a pause in the edits before writing the beat to the device. */
const SAVE_DELAY_MS = 400;
/** Where the drums sit in the mix. A busy loop at full level peaks above full scale and would lean on the limiter. */
const PADS_LEVEL = 0.85;
/** How hard a recorded hit lands in the loop. */
const RECORDED_VELOCITY = 0.9;

function loadProject(): StudioProject {
  try {
    return (
      parseProject(localStorage.getItem(STORAGE_KEY)) ??
      parseProject(localStorage.getItem(OLD_STORAGE_KEY)) ??
      defaultProject()
    );
  } catch {
    // Storage can be switched off (private browsing); the beat then simply is not kept.
    return defaultProject();
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let keeping = true;
/** The song the beat on the device belongs to. */
let owner = readOwner();

function readOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function beatOwner(): string | null {
  return owner;
}

/**
 * Say which song the beat belongs to from here on. It is written with the
 * beat, so that a beat is never taken for the newest of another song.
 */
export function setBeatOwner(songId: string): void {
  owner = songId;
}

/**
 * Do not write the beat to the device from here on. For a second copy of the
 * app: the beat kept there belongs to the song that is open in the first.
 */
export function stopKeepingBeat(): void {
  keeping = false;
  clearTimeout(saveTimer);
}

function saveSoon(project: StudioProject): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNow(project), SAVE_DELAY_MS);
}

/** Write the beat now, without waiting. */
function saveNow(project: StudioProject): void {
  clearTimeout(saveTimer);
  if (!keeping) return;
  try {
    localStorage.setItem(STORAGE_KEY, serializeProject(project));
    if (owner !== null) localStorage.setItem(OWNER_KEY, owner);
  } catch {
    // Nothing to do: see loadProject.
  }
}

/** The beat as it was at some moment, and where in it the person was. */
interface BeatStep {
  readonly project: StudioProject;
  readonly pad: number;
  readonly layer: number;
  readonly bar: number;
}

/** What Undo and Redo can bring back. Of the song that is open, and only until the app is closed. */
let history: History<BeatStep> = EMPTY_HISTORY;
const joinsRun = editRuns();

/** Whether undoing or redoing could bring back a pad that plays this recording. */
export function beatHistoryUses(takeId: string): boolean {
  return [...history.past, ...history.future].some(({ project }) =>
    project.pads?.some((pad) => pad?.takeId === takeId),
  );
}

interface StudioState {
  /** The beat: kit, tempo, swing and the eight loops. Kept on the device between visits. */
  project: StudioProject;
  /** The kit's sounds are on the pads. */
  kitReady: boolean;
  playing: boolean;
  recording: boolean;
  /** A loop waiting for the next bar line. */
  queuedSlot: number | null;
  /** The bank of pads being shown, 0..BANK_COUNT-1. The first is the kit's. Not saved. */
  bank: number;
  /** The pad whose steps are shown for editing. */
  selectedPad: number;
  /** The layer that recording and step edits go into, 0..LAYER_COUNT-1. Not saved. */
  selectedLayer: number;
  /** Which bar of the loop the step editor shows. */
  bar: number;
  /** The beat as it was before the last change, for Undo. Null when there is nothing to take back. */
  undo: StudioProject | null;
  /** Something was taken back and can be put on again. */
  canRedo: boolean;
  /** Connect to the audio engine once it exists: load the kit and hand over the beat. */
  attach: (engine: AudioEngine) => void;
  /** Show another bank. The pad in the same place there becomes the selected one. */
  setBank: (bank: number) => void;
  /** Show a pad: its bank, and its steps for editing. */
  selectPad: (pad: number) => void;
  /**
   * A finger or a key goes down on a pad. One that plays its sound through is
   * hit; one that is held sounds until releasePad; one that goes round starts,
   * or stops if it is going. While recording it is written down, long touches
   * with every step they last.
   */
  pressPad: (pad: number) => void;
  /** The finger or key comes up. Has to follow every pressPad, also when the finger is lost. */
  releasePad: (pad: number) => void;
  /** A tap, with nothing to tell when it ends: a pad that is held plays through. */
  hitPad: (pad: number) => void;
  togglePlay: () => void;
  /** Stop the loop. Used when the Studio leaves the screen. */
  stop: () => void;
  toggleRecord: () => void;
  /** Recording off. Used when the record button leaves the screen. */
  stopRecording: () => void;
  selectSlot: (slot: number) => void;
  /** Choose the layer to record into. Choosing the one already chosen switches it off, or back on. */
  selectLayer: (layer: number) => void;
  /** Toggle a step of the selected pad, in the selected layer and the bar being shown. */
  toggleStep: (step: number) => void;
  /**
   * Toggle a step of any pad, in the selected layer; `step` counts from the start of the
   * loop. For the grid that shows the whole beat at once. The pad becomes the selected one.
   */
  toggleStepAt: (pad: number, step: number) => void;
  setBar: (bar: number) => void;
  setTempo: (bpm: number) => void;
  setSwing: (swing: number) => void;
  /** The person's own sounds stay on their pads. */
  pickKit: (kitId: string) => void;
  /**
   * Put a sound of the person's own on a pad, or give it back the kit's with null.
   * Quick changes in a row with the same `run` are one step for Undo: a knob being turned.
   */
  setPad: (pad: number, sound: OwnPad | null, run?: string) => void;
  /** The same for several pads at once. */
  setPads: (sounds: ReadonlyMap<number, OwnPad | null>, run?: string) => void;
  /** Hear a pad, without it being a hit: nothing is recorded or chosen. A sound that goes round is heard once. */
  soundPad: (pad: number) => void;
  /** Put the current loop back the way it shipped. */
  resetLoop: () => void;
  /** Empty the current loop, every layer, to build one from nothing. */
  clearLoop: () => void;
  /** Empty the selected layer of the current loop, to record it again. */
  clearLayer: () => void;
  /** Take back the last change of the beat, whatever it was; again for the one before it. */
  undoLoop: () => void;
  /** Put back on what Undo took off. */
  redoLoop: () => void;
  /** Another song's beat takes the place of this one. */
  openBeat: (project: StudioProject) => void;
}

let engine: AudioEngine | null = null;
/** What the engine has on its pads. */
let onPads: readonly (PadSound | null)[] = [];
/** What the sequencer was last told a touch does on each pad. */
let modesKnown: readonly PadMode[] = [];
/** Pads that a finger has started and that sound until they are let go of. */
const started = new Set<number>();
/** Pads with a long touch being recorded. */
const touched = new Set<number>();
/** Counts the recordings. All the hits of one are one thing to undo. */
let takes = 0;
const takeRun = (): string => `recording ${takes}`;

/**
 * The Studio at human speed. The sequencer in the engine keeps the beat; this
 * store holds the beat's data, mirrors what the screen needs, and saves it.
 */
export const useStudio = create<StudioState>()((set, get) => {
  const activeLoop = (project: StudioProject): StudioLoop =>
    project.slots[project.activeSlot] ?? defaultProject().slots[0]!;

  const keep = (project: StudioProject): void => {
    set({ project });
    saveSoon(project);
  };

  /** The beat as it is, for the history. */
  const now = (): BeatStep => {
    const { project, selectedPad, selectedLayer, bar } = get();
    return { project, pad: selectedPad, layer: selectedLayer, bar };
  };

  const setHistory = (next: History<BeatStep>): void => {
    history = next;
    set({ undo: next.past.at(-1)?.project ?? null, canRedo: next.future.length > 0 });
  };

  /** Change the beat, keep it saved, and remember it as it was. See setPad for `run`. */
  const changeBeat = (project: StudioProject, run: string | null = null): void => {
    // A recording is one step however long it goes on. Anything else in between ends it.
    const joins = joinsRun() || run === takeRun();
    setHistory(remember(joins ? history : { ...history, run: null }, now(), run));
    keep(project);
  };

  const update = (change: Partial<StudioProject>, run?: string): void =>
    changeBeat({ ...get().project, ...change }, run);

  /** Replace the loop in the active slot and let the sequencer carry on with its mix. */
  const replaceActiveLoop = (loop: StudioLoop, run?: string): void => {
    const { project } = get();
    const slots = project.slots.map((slot, index) => (index === project.activeSlot ? loop : slot));
    update({ slots }, run);
    engine?.sequencer.setPattern(mixLoop(loop), 'now');
    // Applying an edit drops any change that was waiting for the bar line: queue it again.
    const { queuedSlot } = get();
    const queued = queuedSlot === null ? undefined : slots[queuedSlot];
    if (queued) engine?.sequencer.setPattern(mixLoop(queued), 'next-bar');
  };

  const modeOf = (pad: number): PadMode => get().project.pads?.[pad]?.mode ?? 'once';

  /** Tell the sequencer which pads are held or go round. */
  const syncModes = (): void => {
    const modes = Array.from({ length: PAD_COUNT }, (_, pad) => modeOf(pad));
    if (modes.every((mode, pad) => mode === (modesKnown[pad] ?? 'once'))) return;
    modesKnown = modes;
    engine?.sequencer.setPadModes(modes);
  };

  const select = (pad: number): void => {
    set({ selectedPad: pad, bank: Math.floor(pad / BANK_SIZE) });
  };

  /** Write a hit down in the chosen layer, if one is being recorded. */
  const recordHit = (pad: number): boolean => {
    const { recording, playing, queuedSlot } = get();
    // While a loop change is waiting, the sequencer may already be on the new loop while
    // this store still points at the old one. A hit then would be written into the wrong
    // loop, so it is played but not recorded.
    if (!engine || !recording || !playing || queuedSlot !== null) return false;
    const recorded = engine.sequencer.recordHit(pad, RECORDED_VELOCITY);
    const { project, selectedLayer } = get();
    const before = project.slots[project.activeSlot];
    if (!recorded || !before) return false;
    // The hit goes into the chosen layer only; the sequencer carries on with the new mix.
    const after = recordIntoLayer(before, selectedLayer, pad, recorded.step, RECORDED_VELOCITY);
    // On top of the same hit it changes nothing, and so there is nothing to undo.
    if (!loopsEqual(before, after)) replaceActiveLoop(after, takeRun());
    return true;
  };

  /** A long touch that is being recorded ends here: write down every step it lasted. */
  const endTouch = (pad: number): void => {
    if (!touched.delete(pad)) return;
    const touch = engine?.sequencer.recordRelease(pad);
    if (!touch) return;
    const { project, selectedLayer } = get();
    const before = activeLoop(project);
    const after = touch.steps.reduce(
      (loop, step) => recordIntoLayer(loop, selectedLayer, pad, step, touch.velocity),
      before,
    );
    if (!loopsEqual(before, after)) replaceActiveLoop(after, takeRun());
  };

  /** Before the loop under the fingers becomes another one, or stops. */
  const endTouches = (): void => [...touched].forEach(endTouch);

  /** Pads of one group cut each other off, and so what is being recorded of them. */
  const endOthers = (pad: number): void => {
    const group = onPads[pad]?.chokeGroup;
    if (group === undefined) return;
    for (const other of new Set([...touched, ...started])) {
      if (other === pad || onPads[other]?.chokeGroup !== group) continue;
      endTouch(other);
      started.delete(other);
    }
  };

  const letGo = (pad: number): void => {
    if (started.delete(pad)) engine?.pads.release(pad);
    endTouch(pad);
  };

  /** How long a sound that goes round takes for one round, at the beat's tempo. */
  const roundSec = (sound: PadSound): number => {
    const { bpm } = get().project;
    return (pcmFrames(sound.audio) / sound.audio.sampleRate) * (sound.bpm ? sound.bpm / bpm : 1);
  };

  /** Recording on or off. The click runs with it: an empty loop gives nothing to play along to. */
  const setRecording = (recording: boolean): void => {
    endTouches();
    takes += 1;
    engine?.sequencer.setClick(recording);
    if (get().recording !== recording) set({ recording });
  };

  /** Put the beat's sounds on the pads, as far as they are not there already. */
  const dressPads = (): void => {
    if (!engine) return;
    const sounds = padSounds(get().project, engine.context.sampleRate);
    sounds.forEach((sound, pad) => {
      if (sound !== (onPads[pad] ?? null)) engine?.pads.setSound(pad, sound);
    });
    onPads = sounds;
    if (!get().kitReady) set({ kitReady: true });
  };
  onPadSounds(dressPads);

  /** Hand the whole beat to the engine. */
  const playBeat = (): void => {
    if (!engine) return;
    const { project } = get();
    engine.sequencer.setTempo(project.bpm);
    engine.sequencer.setSwing(project.swing);
    syncModes();
    engine.sequencer.setPattern(mixLoop(activeLoop(project)), 'now');
    dressPads();
  };

  /** One step back or forward: the beat as it was then, shown where the person was. */
  const travel = (go: typeof undo): void => {
    endTouches();
    const { queuedSlot } = get();
    const found = go(history, now());
    if (!found) return;
    setHistory(found.history);
    const { project, pad, layer, bar } = found.step;
    keep(project);
    select(pad);
    set({ selectedLayer: layer, bar, ...(queuedSlot !== null && { queuedSlot: null }) });
    playBeat();
  };

  /** Call off a loop that waits for the bar line. */
  const unqueue = (): boolean => {
    if (get().queuedSlot === null) return false;
    engine?.sequencer.setPattern(mixLoop(activeLoop(get().project)), 'now');
    set({ queuedSlot: null });
    return true;
  };

  return {
    project: loadProject(),
    kitReady: false,
    playing: false,
    recording: false,
    queuedSlot: null,
    bank: 0,
    selectedPad: 0,
    selectedLayer: 0,
    bar: 0,
    undo: null,
    canRedo: false,

    attach(nextEngine) {
      if (engine === nextEngine) return;
      engine = nextEngine;
      onPads = [];
      modesKnown = [];
      started.clear();
      touched.clear();

      engine.mixer.setPadsLevel(PADS_LEVEL);
      engine.sequencer.setClick(get().recording);
      // A queued loop becomes the current one when its bar line arrives.
      engine.sequencer.onBar = () => {
        const { queuedSlot } = get();
        if (queuedSlot === null || engine?.sequencer.changePending) return;
        update({ activeSlot: queuedSlot });
        set({ queuedSlot: null, bar: 0 });
      };
      playBeat();
    },

    setBank(bank) {
      if (!Number.isInteger(bank) || bank < 0 || bank >= BANK_COUNT || bank === get().bank) return;
      set({ bank, selectedPad: bank * BANK_SIZE + (get().selectedPad % BANK_SIZE) });
    },

    selectPad(pad) {
      if (Number.isInteger(pad) && pad >= 0 && pad < PAD_COUNT) select(pad);
    },

    pressPad(pad) {
      if (!engine) return;
      const mode = modeOf(pad);
      if (mode === 'once') {
        get().hitPad(pad);
        return;
      }
      void engine.resume();
      select(pad);
      if (mode === 'loop' && engine.pads.sounding(pad)) {
        // Also when it was the loop of the beat that had started it.
        started.add(pad);
        letGo(pad);
        return;
      }
      endOthers(pad);
      // Held already, by another finger: it starts again, and what was recorded of it stays.
      endTouch(pad);
      engine.pads.trigger(pad);
      started.add(pad);
      if (recordHit(pad)) touched.add(pad);
    },

    releasePad(pad) {
      if (modeOf(pad) !== 'loop') letGo(pad);
    },

    hitPad(pad) {
      if (!engine) return;
      if (modeOf(pad) === 'loop') {
        get().pressPad(pad);
        return;
      }
      void engine.resume();
      endOthers(pad);
      engine.pads.trigger(pad);
      select(pad);
      if (recordHit(pad) && modeOf(pad) === 'hold') {
        touched.add(pad);
        endTouch(pad);
      }
    },

    togglePlay() {
      if (!engine) return;
      if (get().playing) {
        get().stop();
        return;
      }
      void engine.resume();
      engine.sequencer.setPattern(mixLoop(activeLoop(get().project)), 'now');
      engine.sequencer.start();
      set({ playing: true });
    },

    stop() {
      endTouches();
      engine?.sequencer.stop();
      // And with it whatever a finger has left going round.
      for (const pad of started) engine?.pads.release(pad);
      started.clear();
      setRecording(false);
      set({ playing: false, queuedSlot: null });
    },

    toggleRecord() {
      const recording = !get().recording;
      setRecording(recording);
      // Nothing can be recorded into a loop that is not running, so Record starts it.
      if (recording && !get().playing) get().togglePlay();
    },

    stopRecording() {
      if (get().recording) setRecording(false);
    },

    selectSlot(slot) {
      const { playing } = get();
      if (!engine || !get().project.slots[slot]) return;
      // What is still held belongs to the loop it began in.
      endTouches();
      const { project } = get();
      const loop = project.slots[slot]!;

      if (!playing) {
        if (slot !== project.activeSlot) update({ activeSlot: slot });
        set({ bar: 0 });
        engine.sequencer.setPattern(mixLoop(loop), 'now');
        return;
      }
      // Tapping the loop that is already playing cancels a change that was waiting.
      if (slot === project.activeSlot) {
        unqueue();
        return;
      }
      // While playing, a new loop comes in on the bar line so it lands in time.
      engine.sequencer.setPattern(mixLoop(loop), 'next-bar');
      set({ queuedSlot: slot });
    },

    selectLayer(layer) {
      if (!Number.isInteger(layer) || layer < 0 || layer >= LAYER_COUNT) return;
      endTouches();
      const { project, selectedLayer } = get();
      if (layer !== selectedLayer) {
        set({ selectedLayer: layer });
        return;
      }
      // The chosen layer again: switch it off, or back on.
      const loop = activeLoop(project);
      const muted = loop.layers[layer]?.muted ?? false;
      replaceActiveLoop(setLayerMuted(loop, layer, !muted));
    },

    toggleStep(step) {
      const { project, selectedPad, selectedLayer, bar } = get();
      const loop = activeLoop(project);
      const next = toggleLayerStep(loop, selectedLayer, selectedPad, bar * STEPS_PER_BAR + step);
      if (next !== loop) replaceActiveLoop(next);
    },

    toggleStepAt(pad, step) {
      const { project, selectedLayer } = get();
      const loop = activeLoop(project);
      const next = toggleLayerStep(loop, selectedLayer, pad, step);
      // No such pad or step: nothing to change, and nothing to select.
      if (next === loop) return;
      select(pad);
      replaceActiveLoop(next);
    },

    setBar(bar) {
      set({ bar });
    },

    setTempo(bpm) {
      engine?.sequencer.setTempo(bpm);
      const next = engine?.sequencer.bpm ?? bpm;
      if (next === get().project.bpm) return;
      update({ bpm: next }, 'tempo');
      // Sounds that fit the beat are made again when it has settled.
      dressPads();
    },

    setSwing(swing) {
      engine?.sequencer.setSwing(swing);
      const next = engine?.sequencer.swing ?? swing;
      if (next !== get().project.swing) update({ swing: next }, 'swing');
    },

    pickKit(kitId) {
      if (kitId === get().project.kitId) return;
      update({ kitId });
      dressPads();
    },

    setPad(pad, sound, run) {
      get().setPads(new Map([[pad, sound]]), run);
    },

    setPads(sounds, run) {
      // A touch on one of them ends as what it was.
      for (const pad of sounds.keys()) endTouch(pad);
      const { project } = get();
      const next = [...sounds].reduce((beat, [pad, sound]) => changePad(beat, pad, sound), project);
      if (next === project) return;
      changeBeat(next, run);
      syncModes();
      dressPads();
    },

    soundPad(pad) {
      if (!engine) return;
      void engine.resume();
      const sound = onPads[pad];
      if (!sound?.loop) engine.pads.trigger(pad);
      // One that is going round already is heard as it is.
      else if (!engine.pads.sounding(pad)) {
        engine.pads.trigger(pad, 1, undefined, roundSec(sound));
      }
    },

    resetLoop() {
      endTouches();
      const { project } = get();
      const factory = factoryLoop(project.activeSlot);
      if (factory && isLoopEdited(project, project.activeSlot)) replaceActiveLoop(factory);
    },

    clearLoop() {
      endTouches();
      const current = activeLoop(get().project);
      if (!isLoopEmpty(current)) replaceActiveLoop(clearLoop(current));
    },

    clearLayer() {
      endTouches();
      const { project, selectedLayer } = get();
      const current = activeLoop(project);
      const layer = current.layers[selectedLayer];
      if (layer && !isLayerEmpty(layer)) replaceActiveLoop(clearLayer(current, selectedLayer));
    },

    undoLoop() {
      // The last thing done was to ask for another loop, and it has not come in yet.
      if (!unqueue()) travel(undo);
    },

    redoLoop() {
      travel(redo);
    },

    openBeat(project) {
      get().stop();
      keep(project);
      // At once: which song is open is remembered separately, and the two must agree.
      saveNow(project);
      setHistory(EMPTY_HISTORY);
      set({ bar: 0 });
      playBeat();
    },
  };
});

/** Whether a pad's sound is going round just now. Null for one that does not go round. Cheap enough for every frame. */
export function padGoesRound(pad: number): boolean | null {
  if (useStudio.getState().project.pads?.[pad]?.mode !== 'loop') return null;
  return engine?.pads.sounding(pad) ?? false;
}

/** Whether Undo has something to take back. */
export function canUndoLoop(undo: StudioProject | null, project: StudioProject): boolean {
  return undo !== null && undo !== project;
}

/** Whether a slot's loop has been changed from the one it shipped with. */
export function isLoopEdited(project: StudioProject, slot: number): boolean {
  const factory = factoryLoop(slot);
  const current = project.slots[slot];
  return !factory || !current || !loopsEqual(factory, current);
}

// An app on a tablet is put away, not closed: keep the last edit when that happens.
if (typeof window !== 'undefined') {
  const keep = () => saveNow(useStudio.getState().project);
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') keep();
  });
}

// Development only: reach the live Studio from the browser console as `__studio`.
if (import.meta.env.DEV) {
  Object.assign(globalThis, { __studio: useStudio });
}
