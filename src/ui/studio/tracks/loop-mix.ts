import { FACTORY_LOOPS, mixLoop, type DrumPattern, type StudioLoop } from '@/studio';

const mixes = new WeakMap<StudioLoop, DrumPattern>();

/** What a loop plays, all layers together. Loops are never changed in place, so the mix is kept per loop. */
export function loopMix(loop: StudioLoop): DrumPattern {
  let mix = mixes.get(loop);
  if (!mix) {
    mix = mixLoop(loop);
    mixes.set(loop, mix);
  }
  return mix;
}

export function loopName(slot: number): string {
  return FACTORY_LOOPS[slot]?.name ?? `Loop ${slot + 1}`;
}
