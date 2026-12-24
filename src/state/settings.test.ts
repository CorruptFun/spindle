import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** What a browser keeps for the site. */
function fakeStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

/** The app as it is after a reload. */
async function visit() {
  vi.resetModules();
  const [{ useTracks }, { useSettings }] = await Promise.all([
    import('./tracks'),
    import('./settings'),
  ]);
  return { tracks: useTracks.getState, settings: useSettings.getState };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', fakeStorage());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
  vi.stubGlobal('document', new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

it('opens the Studio on the side it was left on', async () => {
  const first = await visit();
  expect(first.tracks().view).toBe('beat');
  first.tracks().setView('tracks');
  first.settings().setMode('pro');

  const second = await visit();
  expect(second.tracks().view).toBe('tracks');
  expect(second.settings().mode).toBe('pro');
  second.tracks().setView('beat');
  expect((await visit()).tracks().view).toBe('beat');
});

it('begins on the beat for somebody who has settings from before there were two sides', async () => {
  localStorage.setItem(
    'spindle.settings.v1',
    JSON.stringify({ state: { mode: 'mix', workspace: 'studio' }, version: 0 }),
  );
  const app = await visit();
  expect(app.settings()).toMatchObject({ mode: 'mix', workspace: 'studio' });
  expect(app.tracks().view).toBe('beat');
});
