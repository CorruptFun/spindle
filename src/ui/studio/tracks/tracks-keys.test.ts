import { describe, expect, it } from 'vitest';
import { keepsKey, tracksKey, worksBeside } from './tracks-keys';

const press = (key: string, held: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  key,
  code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key,
  ctrlKey: held.ctrl ?? false,
  metaKey: false,
  shiftKey: held.shift ?? false,
  altKey: held.alt ?? false,
});

describe('the keys of the Tracks view', () => {
  it('knows its own', () => {
    expect(tracksKey(press(' '))).toBe('play');
    expect(tracksKey(press('r'))).toBe('record');
    expect(tracksKey(press('S'))).toBe('split');
    expect(tracksKey(press('Backspace'))).toBe('delete');
    expect(tracksKey(press('Home'))).toBe('home');
    expect(tracksKey(press('ArrowLeft'))).toBe('left');
    expect(tracksKey(press('z', { ctrl: true }))).toBe('undo');
    expect(tracksKey(press('Z', { ctrl: true, shift: true }))).toBe('redo');
    expect(tracksKey(press('d', { ctrl: true }))).toBe('duplicate');
    expect(tracksKey(press('a'))).toBe('automation');
  });

  it('leaves the rest to the browser', () => {
    expect(tracksKey(press('d'))).toBeNull();
    expect(tracksKey(press('r', { ctrl: true }))).toBeNull();
    expect(tracksKey(press('a', { ctrl: true }))).toBeNull();
    expect(tracksKey(press('s', { alt: true }))).toBeNull();
    expect(tracksKey(press('ArrowLeft', { alt: true }))).toBeNull();
  });

  it('counts by where a key sits only for another alphabet', () => {
    expect(tracksKey({ ...press('ы'), code: 'KeyS' })).toBe('split');
    expect(tracksKey({ ...press('w', { ctrl: true }), code: 'KeyZ' })).toBeNull();
  });
});

describe('who has the keyboard', () => {
  it('leaves typing alone', () => {
    expect(keepsKey({ tagName: 'INPUT', type: 'text' }, 'play')).toBe(true);
    expect(keepsKey({ tagName: 'SELECT' }, 'left')).toBe(true);
    expect(keepsKey({ tagName: 'DIV', isContentEditable: true }, 'delete')).toBe(true);
  });

  it('still plays from a fader or a handle, which keep the keys that move them', () => {
    const fader = { tagName: 'INPUT', type: 'range' };
    expect(keepsKey(fader, 'play')).toBe(false);
    expect(keepsKey(fader, 'left')).toBe(true);
    const handle = { tagName: 'SPAN', getAttribute: () => 'slider' };
    expect(keepsKey(handle, 'delete')).toBe(false);
    expect(keepsKey(handle, 'home')).toBe(true);
  });

  it('takes a step back from a list, where that means nothing', () => {
    expect(keepsKey({ tagName: 'SELECT' }, 'undo')).toBe(false);
    expect(keepsKey({ tagName: 'SELECT' }, 'redo')).toBe(false);
    expect(keepsKey({ tagName: 'SELECT' }, 'play')).toBe(true);
    expect(keepsKey({ tagName: 'INPUT', type: 'text' }, 'undo')).toBe(true);
  });

  it('takes the keys from a button', () => {
    expect(keepsKey({ tagName: 'BUTTON' }, 'play')).toBe(false);
  });
});

describe('a sheet that stands beside the song', () => {
  const slider = { tagName: 'INPUT', type: 'range' };
  const button = { tagName: 'BUTTON' };

  it('lets the song be played and a step be taken back', () => {
    for (const key of ['play', 'undo', 'redo'] as const) {
      expect(worksBeside(slider, key)).toBe(true);
      expect(worksBeside({ tagName: 'H2' }, key)).toBe(true);
      expect(worksBeside(null, key)).toBe(true);
    }
  });

  it('leaves Space to what it presses', () => {
    expect(worksBeside(button, 'play')).toBe(false);
    expect(worksBeside({ tagName: 'DIV', getAttribute: () => 'switch' }, 'play')).toBe(false);
    expect(worksBeside({ tagName: 'INPUT', type: 'checkbox' }, 'play')).toBe(false);
    expect(worksBeside(button, 'undo')).toBe(true);
  });

  it('does nothing else to the song behind it', () => {
    for (const key of ['delete', 'split', 'record', 'duplicate', 'home', 'left'] as const) {
      expect(worksBeside(slider, key)).toBe(false);
      expect(worksBeside(null, key)).toBe(false);
    }
  });
});
