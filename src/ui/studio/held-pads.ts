/**
 * Who is holding which pad. Every press of a pad has to end, also when another
 * bank is on screen by then or the finger was lost, so what is held is kept
 * here and not read off the page.
 */
export interface HeldPads {
  /** A finger or key goes down on a pad. One that is on another pad leaves that one. */
  down(holder: string, pad: number): void;
  up(holder: string): void;
  allUp(): void;
  has(pad: number): boolean;
}

export function heldPads(on: {
  press: (pad: number) => void;
  release: (pad: number) => void;
}): HeldPads {
  const holds = new Map<string, number>();
  const has = (pad: number): boolean => [...holds.values()].includes(pad);
  const up = (holder: string): void => {
    const pad = holds.get(holder);
    if (pad === undefined) return;
    holds.delete(holder);
    if (!has(pad)) on.release(pad);
  };
  return {
    has,
    up,
    down(holder, pad) {
      up(holder);
      holds.set(holder, pad);
      on.press(pad);
    },
    allUp() {
      for (const holder of [...holds.keys()]) up(holder);
    },
  };
}
