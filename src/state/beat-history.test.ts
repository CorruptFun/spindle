import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { DrumPattern } from '@/engine/sequencer/types';
import { defaultProject, emptyPattern, isLoopEmpty, mixLoop, patternsEqual } from '@/studio';
import { PLAIN_PAD, type OwnPad } from '@/studio/types';
import { beatHistoryUses, canUndoLoop, useStudio } from './studio';

/** An engine without a clock: a recorded hit lands on the step the test names, and a bar line comes when it says so. */
function standIn() {
  let playing = false;
  const sequencer = {
    pattern: emptyPattern(2) as DrumPattern,
    hitStep: 0,
    bpm: 120,
    swing: 0,
    changePending: false,
    onBar: null as (() => void) | null,
    start: () => void (playing = true),
    stop: () => void (playing = false),
    setTempo: (bpm: number) => void (sequencer.bpm = bpm),
    setSwing: (swing: number) => void (sequencer.swing = swing),
    setPattern: (next: DrumPattern) => void (sequencer.pattern = next),
    setPadModes() {},
    setClick() {},
    recordHit: () => (playing ? { step: sequencer.hitStep } : null),
    recordRelease: () => null,
  };
  const engine = {
    context: { sampleRate: 8000 },
    mixer: { setPadsLevel() {} },
    pads: { setSound() {}, trigger() {}, release() {}, sounding: () => false },
    sequencer,
    resume: () => Promise.resolve(),
  } as unknown as AudioEngine;
  return { engine, sequencer };
}

const { engine, sequencer } = standIn();
const studio = () => useStudio.getState();
const loop = () => studio().project.slots[studio().project.activeSlot]!;
const canUndo = () => canUndoLoop(studio().undo, studio().project);
const undo = () => studio().undoLoop();
const redo = () => studio().redoLoop();
const later = () => vi.advanceTimersByTime(5000);
const lit = (pad: number, layer = 0) =>
  loop().layers[layer]!.pattern.lanes[pad]!.flatMap((velocity, step) => (velocity ? [step] : []));
const hit = (pad: number, step: number) => {
  sequencer.hitStep = step;
  studio().hitPad(pad);
};
const own = (takeId: string): OwnPad => ({
  ...PLAIN_PAD,
  takeId,
  name: takeId,
  startSec: 0,
  lengthSec: 1,
});

beforeAll(() => {
  vi.useFakeTimers();
  studio().attach(engine);
});
afterAll(() => void vi.useRealTimers());
beforeEach(() => {
  studio().openBeat(defaultProject());
  useStudio.setState({ selectedPad: 0, bank: 0, selectedLayer: 0 });
});

describe('Undo in the beat', () => {
  it('has nothing to do in a beat that has just been opened', () => {
    expect(canUndo()).toBe(false);
    expect(studio().canRedo).toBe(false);
    const { project } = studio();
    undo();
    redo();
    expect(studio().project).toBe(project);
  });

  it('takes back one step key after another, and puts them on again', () => {
    const before = loop();
    studio().toggleStepAt(5, 1);
    studio().toggleStepAt(5, 2);
    studio().toggleStepAt(5, 2);
    const after = loop();
    undo();
    expect(lit(5)).toEqual([1, 2]);
    undo();
    expect(lit(5)).toEqual([1]);
    undo();
    expect(loop()).toBe(before);
    expect(canUndo()).toBe(false);
    redo();
    redo();
    redo();
    expect(loop()).toBe(after);
    expect(studio().canRedo).toBe(false);
    expect(patternsEqual(sequencer.pattern, mixLoop(after))).toBe(true);
  });

  it('never jumps over what was made since a Clear', () => {
    const before = loop();
    studio().clearLoop();
    for (const step of [0, 4, 8, 12]) studio().toggleStepAt(0, step);
    undo();
    expect(lit(0)).toEqual([0, 4, 8]);
    undo();
    undo();
    undo();
    expect(isLoopEmpty(loop())).toBe(true);
    undo();
    expect(loop()).toBe(before);
  });

  it('nor over what was recorded since, while the recording goes on', () => {
    const before = loop();
    studio().toggleRecord();
    hit(5, 1);
    studio().clearLoop();
    hit(5, 3);
    hit(5, 6);
    undo();
    expect(isLoopEmpty(loop())).toBe(true);
    // A hit after that is another thing to take back.
    hit(6, 2);
    undo();
    expect(isLoopEmpty(loop())).toBe(true);
    undo();
    expect(lit(5)).toContain(1);
    undo();
    expect(loop()).toBe(before);
  });

  it('takes a recording back whole, however long it goes on', () => {
    studio().clearLoop();
    studio().toggleRecord();
    hit(0, 0);
    later();
    hit(1, 4);
    studio().selectLayer(1);
    later();
    hit(2, 6);
    studio().toggleRecord();
    undo();
    expect(isLoopEmpty(loop())).toBe(true);
    expect(studio().selectedLayer).toBe(0);
  });

  it('goes back to the loop that was chosen before, with what was done in each', () => {
    studio().toggleStepAt(5, 1);
    studio().selectSlot(3);
    studio().toggleStepAt(5, 2);
    undo();
    expect(studio().project.activeSlot).toBe(3);
    undo();
    expect(studio().project.activeSlot).toBe(0);
    expect(lit(5)).toEqual([1]);
    redo();
    expect(studio().project.activeSlot).toBe(3);
    // The one that is chosen already is no choice.
    const { undo: step } = studio();
    studio().selectSlot(3);
    expect(studio().undo).toBe(step);
  });

  it('calls off a loop that waits for the bar line before anything else', () => {
    studio().toggleStepAt(5, 1);
    studio().togglePlay();
    studio().selectSlot(2);
    undo();
    expect(studio()).toMatchObject({ queuedSlot: null, playing: true });
    expect(lit(5)).toEqual([1]);
    expect(patternsEqual(sequencer.pattern, mixLoop(loop()))).toBe(true);

    studio().selectSlot(2);
    sequencer.onBar!();
    expect(studio().project.activeSlot).toBe(2);
    undo();
    expect(studio().project.activeSlot).toBe(0);
    expect(patternsEqual(sequencer.pattern, mixLoop(loop()))).toBe(true);
    studio().stop();
  });

  it('counts a knob that is being turned as one step, and the next turn as another', () => {
    const { bpm } = studio().project;
    for (const to of [121, 122, 123]) studio().setTempo(to);
    later();
    studio().setTempo(130);
    studio().setSwing(0.2);
    undo();
    expect(studio().project).toMatchObject({ bpm: 130, swing: 0 });
    undo();
    expect(studio().project.bpm).toBe(123);
    expect(sequencer.bpm).toBe(123);
    undo();
    expect(studio().project.bpm).toBe(bpm);
    // The tempo there is already is no step.
    studio().setTempo(bpm);
    expect(canUndo()).toBe(false);
  });

  it('brings back the kit, a layer that was switched off, and a loop that was reset', () => {
    studio().pickKit('dusty');
    studio().selectLayer(0);
    studio().toggleStepAt(5, 1);
    studio().resetLoop();
    expect(lit(5)).toEqual([]);
    undo();
    expect(lit(5)).toEqual([1]);
    undo();
    expect(loop().layers[0]!.muted).toBe(true);
    undo();
    expect(loop().layers[0]!.muted).toBe(false);
    undo();
    expect(studio().project.kitId).toBe(defaultProject().kitId);
  });

  it('brings back what was on the pads, several at once, and shows the pad one was at', () => {
    studio().selectPad(8);
    studio().setPad(8, own('first'));
    studio().setPads(
      new Map([
        [8, own('second')],
        [17, own('third')],
      ]),
    );
    studio().selectPad(17);
    undo();
    expect(
      studio()
        .project.pads!.map((pad) => pad?.takeId)
        .filter(Boolean),
    ).toEqual(['first']);
    expect(studio()).toMatchObject({ selectedPad: 8, bank: 1 });
    expect(beatHistoryUses('third')).toBe(true);
    redo();
    expect(studio()).toMatchObject({ selectedPad: 17, bank: 2 });
    undo();
    undo();
    expect(studio().project.pads).toBeUndefined();
    // Something new: what was taken back is gone for good.
    studio().toggleStepAt(5, 1);
    expect(studio().canRedo).toBe(false);
    expect(beatHistoryUses('third')).toBe(false);
  });

  it('keeps one knob of one pad apart from the others', () => {
    studio().setPad(8, own('a'));
    const level = (to: number) => studio().setPad(8, { ...own('a'), level: to }, 'pad 8 level');
    level(0.4);
    level(0.3);
    studio().setPad(8, { ...own('a'), level: 0.3, semitones: 2 }, 'pad 8 semitones');
    undo();
    expect(studio().project.pads![8]).toMatchObject({ level: 0.3, semitones: 0 });
    undo();
    expect(studio().project.pads![8]!.level).toBe(PLAIN_PAD.level);
  });

  it('reaches fifty steps back', () => {
    for (let i = 0; i < 70; i += 1) studio().toggleStepAt(5, i % 32);
    let steps = 0;
    for (; canUndo(); steps += 1) undo();
    expect(steps).toBe(50);
  });

  it('is empty in another song', () => {
    studio().setPad(8, own('a'));
    undo();
    studio().openBeat({ ...defaultProject(), activeSlot: 2 });
    expect(canUndo()).toBe(false);
    expect(studio().canRedo).toBe(false);
    expect(beatHistoryUses('a')).toBe(false);
    redo();
    expect(studio().project.pads).toBeUndefined();
  });
});
