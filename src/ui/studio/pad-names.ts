import type { KitMeta, PadInfo, StudioProject } from '@/studio/types';

export interface NamedPad extends PadInfo {
  /** The person's own sound is on it: there to be played, or not (yet). Left out for the kit's. */
  readonly own?: 'ready' | 'missing';
}

/** What stands on each pad: its name in the kit, or the one of the person's own sound. */
export function padsOn(
  kit: KitMeta,
  own: StudioProject['pads'],
  missing: ReadonlySet<number>,
): readonly NamedPad[] {
  return kit.pads.map((pad, index) => {
    const sound = own?.[index];
    if (!sound) return pad;
    return { ...pad, name: sound.name, own: missing.has(index) ? 'missing' : 'ready' };
  });
}

export function spokenPad({ name, own }: NamedPad): string {
  if (own === 'missing') return `${name}, not there: the kit’s sound plays`;
  return own ? `${name}, your own sound` : name;
}
