import { MODE_NAMES, ROOT_NAMES, scaleName } from '@/studio/tracks/scale-names';
import { SCALE_MODES, type Scale, type ScaleMode } from '@/studio/tracks/types';

/** The value of a list where no scale is chosen. */
export const NO_SCALE = 'off';

const capital = (words: string) => words[0]!.toUpperCase() + words.slice(1);

export const ROOTS: readonly { value: number; name: string }[] = ROOT_NAMES.map((name, value) => ({
  value,
  name,
}));

export const MODES: readonly { value: ScaleMode; name: string }[] = SCALE_MODES.map((value) => ({
  value,
  name: capital(MODE_NAMES[value]),
}));

/** Every scale a song can have, for one list, kind by kind. The value of each is what `scaleValue` gives. */
export const SCALE_GROUPS: readonly {
  name: string;
  options: readonly { value: string; name: string }[];
}[] = MODES.map(({ value: mode, name }) => ({
  name,
  options: ROOTS.map(({ value: root }) => ({
    value: `${root} ${mode}`,
    name: scaleName({ root, mode }),
  })),
}));

export function scaleValue(scale: Scale | null): string {
  return scale ? `${scale.root} ${scale.mode}` : NO_SCALE;
}

export function readScale(value: string): Scale | null {
  const [root, mode] = value.split(' ');
  return value === NO_SCALE ? null : { root: Number(root), mode: mode as ScaleMode };
}
