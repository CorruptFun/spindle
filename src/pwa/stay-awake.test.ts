import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class Lock extends EventTarget {
  released = false;
  release = async () => {
    this.released = true;
    this.dispatchEvent(new Event('release'));
  };
}

async function start(request: () => Promise<Lock>) {
  vi.resetModules();
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { wakeLock: { request } });
  const { useTracks } = await import('@/state/tracks');
  const { stayAwake } = await import('./stay-awake');
  stayAwake();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    recording: async (recording: 'off' | 'on') => {
      useTracks.setState({ recording });
      await settle();
    },
    show: async (visibilityState: 'visible' | 'hidden') => {
      page.visibilityState = visibilityState;
      page.dispatchEvent(new Event('visibilitychange'));
      await settle();
    },
  };
}

describe('staying awake', () => {
  let locks: Lock[] = [];
  beforeEach(() => void (locks = []));
  afterEach(() => vi.unstubAllGlobals());
  const request = vi.fn(async () => {
    const lock = new Lock();
    locks.push(lock);
    return lock;
  });

  it('keeps the screen on from the start of a recording to its end', async () => {
    const app = await start(request);
    await app.show('visible');
    expect(locks).toHaveLength(0);
    await app.recording('on');
    expect(locks.map((lock) => lock.released)).toEqual([false]);
    await app.recording('off');
    expect(locks.map((lock) => lock.released)).toEqual([true]);
  });

  it('asks again when the app comes back to the screen', async () => {
    const app = await start(request);
    await app.recording('on');
    await locks[0]!.release();
    await app.show('hidden');
    expect(locks).toHaveLength(1);
    await app.show('visible');
    expect(locks.map((lock) => lock.released)).toEqual([true, false]);
  });

  it('lets go of one that was only granted once the recording was over', async () => {
    let grant: (lock: Lock) => void = () => undefined;
    const app = await start(() => new Promise((resolve) => (grant = resolve)));
    await app.recording('on');
    await app.recording('off');
    const late = new Lock();
    grant(late);
    await app.show('visible');
    expect(late.released).toBe(true);
  });

  it('does without where the browser refuses', async () => {
    const app = await start(() => Promise.reject(new Error('low battery')));
    await app.recording('on');
    await app.recording('off');
  });
});
