import { create } from 'zustand';
import { BRAND } from '@/config/brand';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { PadSound } from '@/engine/sampler/types';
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
import type { OwnPad } from '@/studio/types';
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

/** A loop as it was at some moment, and which slot it belongs to. */
export interface LoopSnapshot {
  slot: number;
  /** Every layer, as it was. */
  loop: StudioLoop;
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
  /** The pad whose steps are shown for editing. */
  selectedPad: number;
  /** The layer that recording and step edits go into, 0..LAYER_COUNT-1. Not saved. */
  selectedLayer: number;
  /** Which bar of the loop the step editor shows. */
  bar: number;
  /**
   * A loop as it was before the last recording, clear (of a layer or the whole loop) or
   * reset, for Undo.
   * Undoing swaps it with the loop as it is, so a second Undo puts the change back.
   */
  undo: LoopSnapshot | null;
  /** Connect to the audio engine once it exists: load the kit and hand over the beat. */
  attach: (engine: AudioEngine) => void;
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
  /** Put a sound of the person's own on a pad, or give it back the kit's with null. */
  setPad: (pad: number, sound: OwnPad | null) => void;
  /** Hear a pad, without it being a hit: nothing is recorded or chosen. */
  soundPad: (pad: number) => void;
  /** Put the current loop back the way it shipped. */
  resetLoop: () => void;
  /** Empty the current loop, every layer, to build one from nothing. */
  clearLoop: () => void;
  /** Empty the selected layer of the current loop, to record it again. */
  clearLayer: () => void;
  /** Take back the last recording, clear or reset of the current loop; again to put it back. */
  undoLoop: () => void;
  /** Another song's beat takes the place of this one. */
  openBeat: (project: StudioProject) => void;
}

let engine: AudioEngine | null = null;
/** What the engine has on its pads. */
let onPads: readonly PadSound[] = [];
/**
 * The slot whose loop has already been kept for Undo during the recording in
 * progress. One recording is one thing to undo, however many hits it has.
 */
let takeSlot: number | null = null;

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

  /** Change the project, keep it saved. */
  const update = (change: Partial<StudioProject>): StudioProject => {
    const project = { ...get().project, ...change };
    keep(project);
    return project;
  };

  /** Replace the loop in the active slot and let the sequencer carry on with its mix. */
  const replaceActiveLoop = (loop: StudioLoop): void => {
    const { project } = get();
    const slots = project.slots.map((slot, index) => (index === project.activeSlot ? loop : slot));
    update({ slots });
    engine?.sequencer.setPattern(mixLoop(loop), 'now');
    // Applying an edit drops any change that was waiting for the bar line: queue it again.
    const { queuedSlot } = get();
    const queued = queuedSlot === null ? undefined : slots[queuedSlot];
    if (queued) engine?.sequencer.setPattern(mixLoop(queued), 'next-bar');
  };

  /** Replace the loop in the active slot, keeping what was there for Undo. */
  const wipe = (loop: StudioLoop): void => {
    const { project } = get();
    const slot = project.activeSlot;
    set({ undo: { slot, loop: activeLoop(project) } });
    // Hits recorded after this belong with it: one Undo brings back the loop as it was before.
    takeSlot = get().recording ? slot : null;
    replaceActiveLoop(loop);
  };

  /** Recording on or off. The click runs with it: an empty loop gives nothing to play along to. */
  const setRecording = (recording: boolean): void => {
    takeSlot = null;
    engine?.sequencer.setClick(recording);
    if (get().recording !== recording) set({ recording });
  };

  /** Put the beat's sounds on the pads, as far as they are not there already. */
  const dressPads = (): void => {
    if (!engine) return;
    const sounds = padSounds(get().project, engine.context.sampleRate);
    sounds.forEach((sound, pad) => {
      if (sound !== onPads[pad]) engine?.pads.setSound(pad, sound);
    });
    onPads = sounds;
    if (!get().kitReady) set({ kitReady: true });
  };
  onPadSounds(dressPads);

  return {
    project: loadProject(),
    kitReady: false,
    playing: false,
    recording: false,
    queuedSlot: null,
    selectedPad: 0,
    selectedLayer: 0,
    bar: 0,
    undo: null,

    attach(nextEngine) {
      if (engine === nextEngine) return;
      engine = nextEngine;
      onPads = [];
      const { project } = get();

      engine.mixer.setPadsLevel(PADS_LEVEL);
      engine.sequencer.setTempo(project.bpm);
      engine.sequencer.setSwing(project.swing);
      engine.sequencer.setPattern(mixLoop(activeLoop(project)), 'now');
      engine.sequencer.setClick(get().recording);
      // A queued loop becomes the current one when its bar line arrives.
      engine.sequencer.onBar = () => {
        const { queuedSlot } = get();
        if (queuedSlot === null || engine?.sequencer.changePending) return;
        update({ activeSlot: queuedSlot });
        set({ queuedSlot: null, bar: 0 });
      };
      dressPads();
    },

    hitPad(pad) {
      if (!engine) return;
      void engine.resume();
      engine.pads.trigger(pad);
      set({ selectedPad: pad });

      const { recording, playing, queuedSlot } = get();
      // While a loop change is waiting, the sequencer may already be on the new loop while
      // this store still points at the old one. A hit then would be written into the wrong
      // loop, so it is played but not recorded.
      if (!recording || !playing || queuedSlot !== null) return;
      const recorded = engine.sequencer.recordHit(pad, RECORDED_VELOCITY);
      const { project, selectedLayer } = get();
      const slot = project.activeSlot;
      const before = project.slots[slot];
      if (!recorded || !before) return;
      // The first hit of a recording: keep the loop as it was, every layer, so Undo takes the
      // whole recording back.
      if (takeSlot !== slot) {
        takeSlot = slot;
        set({ undo: { slot, loop: before } });
      }
      // The hit goes into the chosen layer only; the sequencer carries on with the new mix.
      replaceActiveLoop(
        recordIntoLayer(before, selectedLayer, pad, recorded.step, RECORDED_VELOCITY),
      );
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
      engine?.sequencer.stop();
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
      const { project, playing, queuedSlot } = get();
      const loop = project.slots[slot];
      if (!engine || !loop) return;

      if (!playing) {
        update({ activeSlot: slot });
        set({ bar: 0 });
        engine.sequencer.setPattern(mixLoop(loop), 'now');
        return;
      }
      // Tapping the loop that is already playing cancels a change that was waiting.
      if (slot === project.activeSlot) {
        if (queuedSlot !== null) {
          engine.sequencer.setPattern(mixLoop(activeLoop(project)), 'now');
          set({ queuedSlot: null });
        }
        return;
      }
      // While playing, a new loop comes in on the bar line so it lands in time.
      engine.sequencer.setPattern(mixLoop(loop), 'next-bar');
      set({ queuedSlot: slot });
    },

    selectLayer(layer) {
      if (!Number.isInteger(layer) || layer < 0 || layer >= LAYER_COUNT) return;
      const { project, selectedLayer } = get();
      if (layer !== selectedLayer) {
        set({ selectedLayer: layer });
        return;
      }
      // The chosen layer again: switch it off, or back on. Not something Undo takes back.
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
      set({ selectedPad: pad });
      replaceActiveLoop(next);
    },

    setBar(bar) {
      set({ bar });
    },

    setTempo(bpm) {
      engine?.sequencer.setTempo(bpm);
      update({ bpm: engine?.sequencer.bpm ?? bpm });
    },

    setSwing(swing) {
      engine?.sequencer.setSwing(swing);
      update({ swing: engine?.sequencer.swing ?? swing });
    },

    pickKit(kitId) {
      update({ kitId });
      dressPads();
    },

    setPad(pad, sound) {
      const { project } = get();
      const next = changePad(project, pad, sound);
      if (next === project) return;
      keep(next);
      dressPads();
    },

    soundPad(pad) {
      if (!engine) return;
      void engine.resume();
      engine.pads.trigger(pad);
    },

    resetLoop() {
      const { project } = get();
      const factory = factoryLoop(project.activeSlot);
      if (factory && isLoopEdited(project, project.activeSlot)) wipe(factory);
    },

    clearLoop() {
      const current = activeLoop(get().project);
      if (!isLoopEmpty(current)) wipe(clearLoop(current));
    },

    clearLayer() {
      const { project, selectedLayer } = get();
      const current = activeLoop(project);
      const layer = current.layers[selectedLayer];
      if (layer && !isLayerEmpty(layer)) wipe(clearLayer(current, selectedLayer));
    },

    undoLoop() {
      const { undo, project } = get();
      if (!undo || undo.slot !== project.activeSlot) return;
      set({ undo: { slot: undo.slot, loop: activeLoop(project) } });
      // Whatever is recorded next is a new recording, with its own Undo.
      takeSlot = null;
      replaceActiveLoop(undo.loop);
    },

    openBeat(project) {
      get().stop();
      keep(project);
      // At once: which song is open is remembered separately, and the two must agree.
      saveNow(project);
      set({ undo: null, bar: 0 });
      if (!engine) return;
      engine.sequencer.setTempo(project.bpm);
      engine.sequencer.setSwing(project.swing);
      engine.sequencer.setPattern(mixLoop(activeLoop(project)), 'now');
      dressPads();
    },
  };
});

/** Whether Undo has something to take back in the loop on screen. */
export function canUndoLoop(undo: LoopSnapshot | null, project: StudioProject): boolean {
  return undo !== null && undo.slot === project.activeSlot;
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
