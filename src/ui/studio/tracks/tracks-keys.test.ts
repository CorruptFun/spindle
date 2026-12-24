import { describe, expect, it } from 'vitest';
import { keepsKey, tracksKey } from './tracks-keys';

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

  it('takes the keys from a button', () => {
    expect(keepsKey({ tagName: 'BUTTON' }, 'play')).toBe(false);
  });
});
