import { useEffect, type RefObject } from 'react';
import { focusAfter } from './focus-after';

const CONTROLS = 'button, input, select, textarea, a[href], [tabindex="0"]';
const TYPED = 'textarea, input:not([type="range"], [type="checkbox"], [type="radio"])';
/** Something to be read, not a place to go on from. */
const SAID = '[role="alert"]';
/** A question in the place of the button that asked it. */
const ASKED = '[role="alertdialog"]';

const nameOf = (control: HTMLElement): string =>
  control.getAttribute('aria-label') ?? control.textContent.trim();

/**
 * Keeps the keyboard in a sheet whose content changes. A button that is gone
 * when it has been pressed takes the focus with it, and Tab would begin again at
 * the top of the page, with nothing said. Whoever puts the focus somewhere
 * better in the same breath is not disturbed.
 */
export function useFocusKept(root: RefObject<HTMLElement | null>, open: boolean): void {
  useEffect(() => {
    const sheet = root.current;
    if (!sheet || !open) return;
    let held: HTMLElement | null = null;
    /** What had the focus before that. */
    let before: HTMLElement | null = null;
    let around: HTMLElement[] = [];
    let was: HTMLElement[] = [];
    /** Whether it was in a question. Looked at in time: React may use the same box again without it. */
    let inQuestion = false;
    let byKeyboard = false;
    let frame = 0;

    const controls = () =>
      [...sheet.querySelectorAll<HTMLElement>(CONTROLS)].filter(
        (each) => !each.matches(':disabled') && each.getClientRects().length > 0,
      );
    const isThere = (each: HTMLElement) => sheet.contains(each) && !each.matches(':disabled');
    const remember = () => {
      was = controls();
      around = [];
      for (let up = held?.parentElement; up && up !== sheet; up = up.parentElement) around.push(up);
      around.push(sheet);
      inQuestion = held?.closest(ASKED) != null;
    };
    const take = (focused: Element | null) => {
      if (!(focused instanceof HTMLElement) || focused === held || !sheet.contains(focused)) return;
      before = held;
      held = focused;
      remember();
    };

    const giveBack = () => {
      const { activeElement } = document;
      if (!held || isThere(held) || (activeElement && activeElement !== document.body)) return;
      const lost = held;
      const all = controls();
      const now = all.filter((each) => !each.closest(SAID));
      const part = around.find((each) => isThere(each) && now.some((one) => each.contains(one)));
      const wasSaid = around.some((each) => each.matches(SAID));
      // After a question, back to what asked it: another button beside it would do something else.
      const asker = inQuestion && before ? nameOf(before) : null;
      let next =
        wasSaid && before && isThere(before)
          ? before
          : (now.find((each) => asker !== null && nameOf(each) === asker) ??
            focusAfter(was, now, lost, (each) => part?.contains(each) ?? false));
      // Of a row of settings, the one that is chosen.
      if (next && was.includes(next) && next.getAttribute('aria-pressed') === 'false') {
        const row = next.closest('[role="group"]');
        next = row?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? next;
      }
      // A field to type in would bring up a phone's keyboard, over the sheet.
      if (!next || next.matches(TYPED)) next = sheet.querySelector('h2[tabindex]');
      next?.focus({ preventScroll: !byKeyboard });
    };

    const changes = new MutationObserver((records) => {
      const isMore = (nodes: NodeList) => [...nodes].some((node) => node instanceof Element);
      // Not for a number that is written sixty times a second.
      if (!records.some((each) => isMore(each.addedNodes) || isMore(each.removedNodes))) return;
      if (!held) return;
      if (isThere(held)) {
        remember();
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(giveBack);
    });
    const onFocusIn = (event: FocusEvent) => take(event.target as Element);
    const onFocusOut = () => {
      // Put down on purpose, by a press on nothing: then there is nothing to keep.
      setTimeout(() => {
        if (held && isThere(held) && document.activeElement === document.body) held = null;
      }, 0);
    };
    const onKey = () => (byKeyboard = true);
    const onPointer = () => (byKeyboard = false);

    take(document.activeElement);
    changes.observe(sheet, { childList: true, subtree: true });
    sheet.addEventListener('focusin', onFocusIn);
    sheet.addEventListener('focusout', onFocusOut);
    sheet.addEventListener('keydown', onKey, true);
    sheet.addEventListener('pointerdown', onPointer, true);
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      sheet.removeEventListener('focusin', onFocusIn);
      sheet.removeEventListener('focusout', onFocusOut);
      sheet.removeEventListener('keydown', onKey, true);
      sheet.removeEventListener('pointerdown', onPointer, true);
    };
  }, [open, root]);
}
