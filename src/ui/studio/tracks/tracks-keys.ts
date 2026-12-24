/** The Tracks view on a computer keyboard: which key does what. Pure, so it can be tested without a page. */
import type { KeyPress, KeyTarget } from '../keys';

export type TracksKey =
  | 'play'
  | 'record'
  | 'split'
  | 'delete'
  | 'undo'
  | 'redo'
  | 'duplicate'
  | 'automation'
  | 'home'
  | 'left'
  | 'right'
  | 'up'
  | 'down';

const ARROWS: Readonly<Record<string, TracksKey>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/**
 * What a key press asks for, or null when it is not ours. A letter counts by
 * what it types, so Z is the key printed Z; a keyboard with another alphabet
 * goes by where the key sits.
 */
export function tracksKey(press: KeyPress): TracksKey | null {
  const { key, code } = press;
  const letter = /^[a-z]$/i.test(key)
    ? key.toLowerCase()
    : key.length === 1 && key.charCodeAt(0) > 127
      ? (/^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? '')
      : '';

  if (press.altKey) return null;
  if (press.ctrlKey || press.metaKey) {
    if (letter === 'z') return press.shiftKey ? 'redo' : 'undo';
    if (letter === 'd' && !press.shiftKey) return 'duplicate';
    return null;
  }
  if (key === ' ' || key === 'Spacebar') return 'play';
  if (key === 'Delete' || key === 'Backspace') return 'delete';
  if (key === 'Home') return 'home';
  if (letter === 'r') return 'record';
  if (letter === 's') return 'split';
  if (letter === 'a') return 'automation';
  return ARROWS[key] ?? null;
}

type Focused = KeyTarget & { readonly type?: string };

const SLIDER_KEYS: readonly TracksKey[] = ['home', 'left', 'right', 'up', 'down'];

/**
 * Whether the thing with the focus wants this key for itself. Somewhere to type
 * takes every key, and a list all that it could mean; a fader or a handle only the ones that move it, so
 * that Space still plays after a volume has been set.
 */
export function keepsKey(target: Focused | null, key: TracksKey): boolean {
  if (!target) return false;
  if (target.isContentEditable === true) return true;
  const tag = target.tagName?.toLowerCase() ?? '';
  const role = target.getAttribute?.('role') ?? null;
  const slides =
    (tag === 'input' && target.type === 'range') || role === 'slider' || role === 'spinbutton';
  if (slides) return SLIDER_KEYS.includes(key);
  if (tag === 'select') return key !== 'undo' && key !== 'redo';
  return tag === 'input' || tag === 'textarea' || role === 'textbox';
}

const PRESSED = ['button', 'a', 'summary'];
const PRESSED_ROLES = ['button', 'switch', 'checkbox', 'radio', 'option', 'menuitem', 'tab'];

/**
 * Whether a key still means something while a sheet stands beside the song: to
 * hear what is being set there, and to take it back. Space presses a button that
 * has the focus, as it does in every sheet. Nothing is done to a clip that is
 * behind it.
 */
export function worksBeside(target: Focused | null, key: TracksKey): boolean {
  if (key === 'undo' || key === 'redo') return true;
  if (key !== 'play') return false;
  const tag = target?.tagName?.toLowerCase() ?? '';
  const role = target?.getAttribute?.('role') ?? '';
  const ticked = tag === 'input' && target?.type !== 'range';
  return !(ticked || PRESSED.includes(tag) || PRESSED_ROLES.includes(role));
}
