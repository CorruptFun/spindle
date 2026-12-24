import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { SequencerCore } from '@/engine/sequencer/core';
import type { DrumPattern, StepMode } from '@/engine/sequencer/types';
import {
  changePad,
  defaultProject,
  emptyLoop,
  emptyPattern,
  mixLoop,
  type StudioProject,
} from '@/studio';
import { PLAIN_PAD, type OwnPad, type PadMode } from '@/studio/types';
import { readPadAudioFrom } from './pad-sounds';
import { useStudio } from './studio';

const RATE = 8000;
const BPM = 120;
/** One step at that tempo. */
const STEP = 0.125;
const [HOLD, LOOP, ONCE, OTHER] = [8, 9, 10, 11];

const sound = (mode: PadMode, group = 0): OwnPad => ({
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Own',
  startSec: 0,
  lengthSec: 0.5,
  mode,
  group,
});

/** An engine that keeps the beat as the real one does, on a clock the test moves, and writes down what the pads are told. */
function standIn() {
  const core = new SequencerCore(emptyPattern(1), BPM);
  let now = 0;
  const log: string[] = [];
  /** Pads with a sound that goes on until it is let go of. */
  const long = new Set<number>();
  const sounds: (PadSound | null)[] = [];
  const pads = {
    setSound: (pad: number, next: PadSound | null) => void (sounds[pad] = next),
    trigger(pad: number, _velocity?: number, when = now) {
      log.push(`${pad} ${when === now ? 'now' : 'loop'}`);
      if (sounds[pad]?.loop || sounds[pad]?.held) long.add(pad);
    },
    release(pad: number) {
      log.push(`${pad} up`);
      long.delete(pad);
    },
    sounding: (pad: number) => long.has(pad),
  };
  const sequencer = {
    onBar: null as (() => void) | null,
    get bpm() {
      return core.bpm;
    },
    swing: 0,
    get changePending() {
      return core.changePending;
    },
    setTempo: (bpm: number) => void core.setTempo(bpm),
    setSwing() {},
    setPattern: (next: DrumPattern, when: 'now' | 'next-bar') => core.setPattern(next, when),
    setPadModes: (modes: readonly StepMode[]) => core.setPadModes(modes),
    setClick() {},
    start: () => core.start(now),
    stop: () => core.stop(),
    recordHit: (pad: number, velocity: number) => core.recordHit(pad, velocity, now),
    recordRelease: (pad: number) => core.recordRelease(pad, now),
  };
  const engine = {
    context: { sampleRate: RATE },
    mixer: { setPadsLevel() {} },
    pads,
    sequencer,
    resume: () => Promise.resolve(),
  } as unknown as AudioEngine;
  return {
    engine,
    log,
    /** Let the loop run to a step, counted from its start. */
    goTo(step: number) {
      const at = step * STEP;
      while (now < at) {
        now = Math.min(at, now + STEP / 5);
        core.collect(
          now,
          () => undefined,
          () => sequencer.onBar?.(),
        );
      }
    },
  };
}

const studio = () => useStudio.getState();
const lit = (pad: number, layer = 0) =>
  studio().project.slots[studio().project.activeSlot]!.layers[layer]!.pattern.lanes[pad]!.flatMap(
    (velocity, step) => (velocity > 0 ? [step] : []),
  );

let desk: ReturnType<typeof standIn>;

/** A beat of empty loops of one bar, with a sound on each of the pads above, recording. */
async function start(groups = 0, record = true): Promise<void> {
  studio().stop();
  readPadAudioFrom(() => ({
    sampleRate: RATE,
    channels: [Float32Array.from({ length: RATE }, (_, i) => Math.sin(i / 5))],
  }));
  desk = standIn();
  let beat: StudioProject = { ...defaultProject(), bpm: BPM };
  beat = { ...beat, slots: beat.slots.map(() => emptyLoop(1)) };
  beat = changePad(beat, HOLD, sound('hold', groups));
  beat = changePad(beat, LOOP, sound('loop', groups));
  beat = changePad(beat, ONCE, sound('once', groups));
  beat = changePad(beat, OTHER, sound('hold'));
  useStudio.setState({
    project: beat,
    undo: null,
    selectedLayer: 0,
    bar: 0,
    bank: 0,
    selectedPad: 0,
  });
  studio().attach(desk.engine);
  await vi.waitFor(() => {
    for (const pad of [HOLD, LOOP, ONCE, OTHER]) desk.engine.pads.trigger(pad);
    expect(desk.engine.pads.sounding(LOOP) && desk.engine.pads.sounding(OTHER)).toBe(true);
  });
  for (const pad of [HOLD, LOOP, OTHER]) desk.engine.pads.release(pad);
  desk.log.length = 0;
  if (record) studio().toggleRecord();
}

describe('a pad under a finger', () => {
  beforeEach(() => start(0, false));

  it('that is held sounds until it is let go, and shows itself', () => {
    studio().pressPad(HOLD);
    expect(studio()).toMatchObject({ bank: 1, selectedPad: HOLD });
    expect(desk.engine.pads.sounding(HOLD)).toBe(true);
    studio().releasePad(HOLD);
    studio().releasePad(HOLD);
    expect(desk.log).toEqual([`${HOLD} now`, `${HOLD} up`]);
  });

  it('that goes round starts with one tap and ends with the next', () => {
    for (let tap = 0; tap < 3; tap += 1) {
      studio().pressPad(LOOP);
      studio().releasePad(LOOP);
    }
    expect(desk.log).toEqual([`${LOOP} now`, `${LOOP} up`, `${LOOP} now`]);
    // Stop is for everything.
    studio().stop();
    expect(desk.log.at(-1)).toBe(`${LOOP} up`);
  });

  it('that plays through is a hit, and so is a tap that has no end', () => {
    studio().pressPad(ONCE);
    studio().releasePad(ONCE);
    studio().hitPad(HOLD);
    expect(desk.log).toEqual([`${ONCE} now`, `${HOLD} now`]);
    studio().hitPad(LOOP);
    studio().hitPad(LOOP);
    expect(desk.log.slice(2)).toEqual([`${LOOP} now`, `${LOOP} up`]);
  });
});

describe('recording a touch', () => {
  it('lights every step it lasted, in the chosen layer, as one thing to undo', async () => {
    await start();
    const before = studio().project.slots[0];
    studio().selectLayer(2);
    desk.goTo(3.1);
    studio().pressPad(HOLD);
    expect(lit(HOLD, 2)).toEqual([3]);
    desk.goTo(6.9);
    studio().releasePad(HOLD);
    expect(lit(HOLD, 2)).toEqual([3, 4, 5, 6]);
    desk.goTo(9);
    studio().pressPad(LOOP);
    studio().releasePad(LOOP);
    desk.goTo(12);
    expect(lit(LOOP, 2)).toEqual([9]);
    studio().pressPad(LOOP);
    expect(lit(LOOP, 2)).toEqual([9, 10, 11]);
    desk.goTo(13);
    studio().hitPad(HOLD);
    expect(lit(HOLD, 2)).toEqual([3, 4, 5, 6, 13]);
    studio().undoLoop();
    expect(studio().project.slots[0]).toBe(before);
  });

  it('goes over the end of the loop', async () => {
    await start();
    desk.goTo(14);
    studio().pressPad(HOLD);
    desk.goTo(18);
    studio().releasePad(HOLD);
    expect(lit(HOLD)).toEqual([0, 1, 14, 15]);
  });

  it('ends when recording or the loop does, or the loop is changed, wiped or undone', async () => {
    const ends: [string, () => void][] = [
      ['record', () => studio().toggleRecord()],
      ['stop', () => studio().stop()],
      ['another loop', () => studio().selectSlot(4)],
    ];
    for (const [what, end] of ends) {
      await start();
      desk.goTo(2);
      studio().pressPad(HOLD);
      desk.goTo(5);
      end();
      expect(lit(HOLD), what).toEqual([2, 3, 4]);
      desk.goTo(20);
      studio().releasePad(HOLD);
      expect(
        mixLoop(studio().project.slots[0]!).lanes[HOLD]!.filter((v) => v > 0),
        what,
      ).toHaveLength(3);
    }
    for (const wipe of [
      () => studio().clearLoop(),
      () => studio().clearLayer(),
      () => studio().undoLoop(),
    ]) {
      await start();
      desk.goTo(2);
      studio().pressPad(HOLD);
      desk.goTo(5);
      wipe();
      desk.goTo(8);
      studio().releasePad(HOLD);
      expect(lit(HOLD)).toEqual([]);
    }
  });

  it('ends when another pad of its group cuts it off, and not by any other', async () => {
    await start(3);
    desk.goTo(2);
    studio().pressPad(LOOP);
    desk.goTo(4);
    studio().pressPad(OTHER);
    expect(lit(LOOP)).toEqual([2]);
    desk.goTo(6);
    studio().hitPad(ONCE);
    expect(lit(LOOP)).toEqual([2, 3, 4, 5]);
    expect(lit(ONCE)).toEqual([6]);
    desk.goTo(8);
    studio().releasePad(OTHER);
    expect(lit(OTHER)).toEqual([4, 5, 6, 7]);
  });
});

describe('the banks of pads', () => {
  it('are shown one at a time, with the pad in the same place chosen', async () => {
    await start(0, false);
    studio().selectPad(3);
    studio().setBank(2);
    expect(studio()).toMatchObject({ bank: 2, selectedPad: 19 });
    for (const none of [-1, 4, 0.5]) studio().setBank(none);
    expect(studio().bank).toBe(2);
    studio().selectPad(PAD_COUNT);
    expect(studio().selectedPad).toBe(19);
    studio().toggleStepAt(30, 4);
    expect(lit(30)).toEqual([4]);
    expect(studio()).toMatchObject({ bank: 3, selectedPad: 30 });
  });
});
