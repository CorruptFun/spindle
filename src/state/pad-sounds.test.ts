import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcmAudio } from '@/engine/core/types';
import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import {
  defaultProject,
  HAT_CHOKE_GROUP,
  recordIntoLayer,
  renderKit,
  type StudioProject,
} from '@/studio';
import { changePad, cutPad } from '@/studio/pads';
import { PLAIN_PAD, type OwnPad } from '@/studio/types';

const RATE = 8000;
const mine: OwnPad = {
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Mine',
  startSec: 0,
  lengthSec: 0.2,
  semitones: 0,
  level: 0.75,
};
const tone = (hz: number): PcmAudio => ({
  sampleRate: RATE,
  channels: [
    Float32Array.from({ length: RATE }, (_, i) => Math.sin((i * hz * 2 * Math.PI) / RATE)),
  ],
});

/** A fresh page, with these recordings in memory. */
async function start(recordings: Record<string, PcmAudio> = { take: tone(200) }) {
  vi.resetModules();
  const pads = await import('./pad-sounds');
  const audio = new Map(Object.entries(recordings));
  pads.readPadAudioFrom((id) => audio.get(id) ?? null);
  /** What the banks would hold: asked for again whenever told to, as they do. */
  const bank = {
    project: defaultProject() as StudioProject,
    sounds: pads.padSounds(defaultProject(), RATE),
  };
  const show = (project: StudioProject) => {
    bank.project = project;
    bank.sounds = pads.padSounds(project, RATE);
  };
  pads.onPadSounds(() => show(bank.project));
  const settled = async () => {
    for (let pad = 0; pad < PAD_COUNT; pad += 1) await pads.padSettled(pad);
  };
  return { ...pads, audio, bank, show, settled };
}

describe('the sounds on the pads', () => {
  const plain = defaultProject();
  const own = changePad(plain, 1, mine);
  const kit = [
    ...renderKit(plain.kitId, RATE),
    ...new Array<null>(PAD_COUNT - BANK_SIZE).fill(null),
  ];
  beforeEach(() => void vi.restoreAllMocks());

  it('are the kit’s, and are not made twice', async () => {
    const app = await start();
    expect(app.bank.sounds).toEqual(kit);
    const slower: StudioProject = { ...plain, bpm: 90 };
    expect(app.padSounds(slower, RATE)).toBe(app.bank.sounds);
    expect(app.missingPads(plain).size).toBe(0);
  });

  it('are the person’s own where there are any: only that pad is new', async () => {
    const app = await start();
    const before = app.bank.sounds;
    app.show(own);
    await app.settled();
    expect(app.bank.sounds[1]).toEqual(cutPad(mine, tone(200), RATE));
    expect(app.bank.sounds.filter((sound, pad) => sound !== before[pad])).toHaveLength(1);

    const louder = changePad(own, 1, { ...mine, level: 1 });
    const cut = app.bank.sounds[1];
    app.show(louder);
    // The one before plays until the new one is there.
    expect(app.bank.sounds[1]).toBe(cut);
    await app.settled();
    expect(app.bank.sounds[1]).toEqual(cutPad({ ...mine, level: 1 }, tone(200), RATE));

    const last = app.bank.sounds;
    app.show(changePad(louder, 1, { ...mine, level: 1, name: 'Another' }));
    await app.settled();
    expect(app.bank.sounds).toBe(last);
    app.show(plain);
    expect(app.bank.sounds).toEqual(kit);
  });

  it('keep their choke group and stay when the kit is changed', async () => {
    const app = await start();
    app.show(changePad(plain, 4, mine));
    await app.settled();
    const hat = app.bank.sounds[4]!;
    expect(hat.chokeGroup).toBe(kit[4]!.chokeGroup);
    app.show({ ...changePad(plain, 4, mine), kitId: 'dusty' });
    expect(app.bank.sounds[4]).toBe(hat);
    expect(app.bank.sounds[0]).toEqual(renderKit('dusty', RATE)[0]);
  });

  it('are the kit’s until the recording is there, and say so', async () => {
    const app = await start({});
    app.show(own);
    await app.settled();
    expect(app.bank.sounds).toEqual(kit);
    expect([...app.missingPads(own)]).toEqual([1]);
    app.audio.set('take', tone(200));
    app.padAudioChanged();
    await app.settled();
    expect(app.bank.sounds[1]).toEqual(cutPad(mine, tone(200), RATE));
    expect(app.missingPads(own).size).toBe(0);
  });

  it('never play another recording than the one on the pad', async () => {
    const app = await start({ take: tone(200) });
    app.show(own);
    await app.settled();
    const other = changePad(plain, 1, { ...mine, takeId: 'other' });
    app.show(other);
    expect(app.bank.sounds[1]).toEqual(kit[1]);
    expect([...app.missingPads(other)]).toEqual([1]);
  });

  it('end up as what was asked for last, however fast it was asked', async () => {
    const app = await start();
    for (let semitones = 1; semitones <= 5; semitones += 1) {
      app.show(changePad(plain, 1, { ...mine, semitones }));
    }
    await app.settled();
    expect(app.bank.sounds[1]).toEqual(cutPad({ ...mine, semitones: 5 }, tone(200), RATE));
  });

  it('are the kit’s where one cannot be made, which is not tried for ever', async () => {
    vi.resetModules();
    const work = await import('@/studio/pad-work');
    const cut = vi.spyOn(work, 'cutPadAside').mockRejectedValue(new Error('no memory'));
    const pads = await import('./pad-sounds');
    pads.readPadAudioFrom(() => tone(200));
    pads.onPadSounds(() => void pads.padSounds(own, RATE));
    expect(pads.padSounds(own, RATE)).toEqual(kit);
    await pads.padSettled(1);
    expect(pads.padSounds(own, RATE)).toEqual(kit);
    expect([...pads.missingPads(own)]).toEqual([1]);
    expect(cut).toHaveBeenCalledTimes(1);
  });

  it('are made at any other rate for a file', async () => {
    const app = await start();
    const sounds = await app.renderPadsAt(own, RATE / 2).done;
    expect(sounds[1]).toEqual(cutPad(mine, tone(200), RATE / 2));
    expect(sounds[0]).toEqual(renderKit(plain.kitId, RATE / 2)[0]);
  });

  it('are nothing in the banks of own sounds, until there is one', async () => {
    const app = await start();
    const project = changePad(plain, 20, { ...mine, mode: 'hold', group: 2 });
    app.show(project);
    expect(app.bank.sounds[20]).toBeNull();
    expect([...app.missingPads(project)]).toEqual([20]);
    await app.settled();
    const sound = app.bank.sounds[20]!;
    expect(sound).toEqual(cutPad({ ...mine, mode: 'hold', group: 2 }, tone(200), RATE));
    expect(sound).toMatchObject({ held: true });
    expect(sound.chokeGroup).not.toBe(HAT_CHOKE_GROUP);
  });

  it('take on settings that need no new samples at once, and stay the same samples', async () => {
    const app = await start();
    app.show(own);
    await app.settled();
    const { audio } = app.bank.sounds[1]!;
    app.show(changePad(plain, 1, { ...mine, mode: 'hold', group: 2 }));
    expect(app.bank.sounds[1]).toEqual(
      cutPad({ ...mine, mode: 'hold', group: 2 }, tone(200), RATE),
    );
    expect(app.bank.sounds[1]!.audio).toBe(audio);
    // One that is to go round has to be made to, and does not do so badly until then.
    app.show(changePad(plain, 1, { ...mine, mode: 'loop' }));
    expect(app.bank.sounds[1]).toEqual({ audio });
    await app.settled();
    expect(app.bank.sounds[1]).toMatchObject({ loop: true });
  });

  it('are new for every setting that is heard', async () => {
    const app = await start();
    for (const change of [
      { mode: 'loop' },
      { reverse: true },
      { group: 3 },
      { fitBeats: 1 },
    ] as Partial<OwnPad>[]) {
      const pad = { ...mine, ...change };
      app.show(changePad(plain, 1, pad));
      await app.settled();
      expect(app.bank.sounds[1]).toEqual(cutPad(pad, tone(200), RATE, plain.bpm));
    }
  });
});

describe('sounds that fit the beat', () => {
  const fitting = { ...mine, fitBeats: 1, mode: 'loop' as const };
  const at = (bpm: number): StudioProject =>
    changePad(changePad({ ...defaultProject(), bpm }, 8, fitting), 9, mine);
  const cutAt = (bpm: number) => cutPad(fitting, tone(200), RATE, bpm);
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('are made again when the tempo has settled, and play what they had until then', async () => {
    const app = await start();
    app.show(at(100));
    await app.settled();
    expect(app.bank.sounds[8]).toEqual(cutAt(100));
    const [before, other] = [app.bank.sounds[8], app.bank.sounds[9]];
    for (let bpm = 101; bpm <= 120; bpm += 1) {
      app.show(at(bpm));
      await vi.advanceTimersByTimeAsync(100);
      await app.settled();
      expect(app.bank.sounds[8]).toBe(before);
    }
    await vi.advanceTimersByTimeAsync(300);
    await app.settled();
    expect(app.bank.sounds[8]).toEqual(cutAt(120));
    expect(app.bank.sounds[9]).toBe(other);
    // Back where it was before anything was made: nothing to do.
    const now = app.bank.sounds[8];
    app.show(at(130));
    app.show(at(120));
    await vi.advanceTimersByTimeAsync(1000);
    await app.settled();
    expect(app.bank.sounds[8]).toBe(now);
  });

  it('are made at once when they are new, whatever the tempo is doing', async () => {
    const app = await start();
    app.show({ ...at(100), pads: undefined });
    app.show(at(90));
    await app.settled();
    expect(app.bank.sounds[8]).toEqual(cutAt(90));
  });

  it('fit the tempo of the beat in a file, also before they do so on the pads', async () => {
    const app = await start();
    const lit = (project: StudioProject): StudioProject => ({
      ...project,
      slots: [recordIntoLayer(project.slots[0]!, 0, 8, 0, 1), ...project.slots.slice(1)],
    });
    const inFile = async (project: StudioProject, rate = RATE) => {
      const { done } = app.renderPadsAt(project, rate);
      await vi.advanceTimersByTimeAsync(100);
      return done;
    };
    app.show(lit(at(100)));
    await app.settled();
    expect((await inFile(lit(at(100))))[8]).toBe(app.bank.sounds[8]);
    expect((await inFile(lit(at(110))))[8]).toEqual(cutAt(110));
    expect((await inFile(lit(at(100)), RATE / 2))[8]!.audio.sampleRate).toBe(RATE / 2);
    // One that the beat never plays is not made for it.
    expect((await inFile(lit(at(100))))[9]).toBeNull();
  });
});

describe('making the pads for a file', () => {
  /** Three pads, of a recording each, cut when the test says so. */
  async function cutting() {
    vi.resetModules();
    const jobs: { pad: OwnPad; rate: number; audio: PcmAudio; finish: () => Promise<void> }[] = [];
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const work = await import('@/studio/pad-work');
    vi.spyOn(work, 'cutPadAside').mockImplementation(
      (pad, audio, rate, bpm) =>
        new Promise((resolve) => {
          const finish = async () => {
            resolve(cutPad(pad, audio, rate, bpm));
            await flush();
          };
          jobs.push({ pad, rate, audio, finish });
        }),
    );
    const pads = await import('./pad-sounds');
    const audio = new Map([1, 2, 3].map((n) => [`take ${n}`, tone(100 * n)]));
    pads.readPadAudioFrom((id) => audio.get(id) ?? null);
    const pad = (n: number): OwnPad => ({ ...mine, takeId: `take ${n}`, name: `Pad ${n}` });
    const project = [1, 2, 3].reduce((all, n) => {
      const slot = recordIntoLayer(all.slots[0]!, 0, 7 + n, 0, 1);
      return changePad({ ...all, slots: [slot, ...all.slots.slice(1)] }, 7 + n, pad(n));
    }, defaultProject());
    return { pads, jobs, audio, pad, project, flush };
  }
  afterEach(() => void vi.restoreAllMocks());

  it('is done aside, one after the other, and says how far it is', async () => {
    const { pads, jobs, pad, project, flush } = await cutting();
    const job = pads.renderPadsAt(project, 2 * RATE);
    const seen: number[] = [];
    for (let n = 1; n <= 3; n += 1) {
      await flush();
      seen.push(job.progress());
      expect(jobs.map((each) => each.pad.name)).toEqual([`Pad ${n}`]);
      await jobs.shift()!.finish();
    }
    const sounds = await job.done;
    expect(seen).toEqual([0, 1 / 3, 2 / 3]);
    expect(job.progress()).toBe(1);
    for (let n = 1; n <= 3; n += 1) {
      expect(sounds[7 + n]).toEqual(cutPad(pad(n), tone(100 * n), 2 * RATE));
    }
  });

  it('stops when it is cancelled, and fails', async () => {
    const { pads, jobs, project, flush } = await cutting();
    const job = pads.renderPadsAt(project, 2 * RATE);
    const over = job.done.then(
      () => 'done',
      () => 'given up',
    );
    await flush();
    job.cancel();
    await jobs.shift()!.finish();
    expect(await over).toBe('given up');
    expect(jobs).toHaveLength(0);
  });

  it('has the recordings it began with, whatever is opened meanwhile', async () => {
    const { pads, jobs, audio, pad, project, flush } = await cutting();
    const job = pads.renderPadsAt(project, 2 * RATE);
    audio.clear();
    for (let n = 1; n <= 3; n += 1) {
      await flush();
      await jobs.shift()!.finish();
    }
    expect((await job.done)[10]).toEqual(cutPad(pad(3), tone(300), 2 * RATE));
  });

  it('waits for what the pads are getting just now, and takes that', async () => {
    const { pads, jobs, project, flush } = await cutting();
    pads.padSounds(project, RATE);
    const job = pads.renderPadsAt(project, RATE);
    await flush();
    expect(jobs).toHaveLength(3);
    for (const each of jobs.splice(0)) await each.finish();
    const sounds = await job.done;
    expect(jobs).toHaveLength(0);
    expect(sounds[8]).toBe(pads.padSounds(project, RATE)[8]);
    // And makes nothing that is there.
    const again = pads.renderPadsAt(project, RATE);
    expect(again.toMake).toBe(0);
    expect((await again.done)[9]).toBe(sounds[9]);
  });

  it('leaves out what a song never strikes', async () => {
    const { pads, jobs, project, flush } = await cutting();
    const job = pads.renderPadsAt(project, 2 * RATE, new Set([9]));
    expect(job.toMake).toBe(1);
    await flush();
    expect(jobs.map(({ pad }) => pad.name)).toEqual(['Pad 2']);
    await jobs.shift()!.finish();
    const sounds = await job.done;
    expect(sounds[8]).toBeNull();
    expect(sounds[9]).not.toBeNull();
  });

  it('fails when one cannot be made', async () => {
    const { pads, project } = await cutting();
    const work = await import('@/studio/pad-work');
    vi.spyOn(work, 'cutPadAside').mockRejectedValue(new Error('no memory'));
    await expect(pads.renderPadsAt(project, 2 * RATE).done).rejects.toThrow('no memory');
  });
});
