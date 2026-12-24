import { useMemo } from 'react';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { KITS } from '@/studio';
import { padsOn, type NamedPad } from './pad-names';

/** The eight pads as they are now: the kit's names, and the person's own. */
export function useNamedPads(): readonly NamedPad[] {
  const kitId = useStudio((state) => state.project.kitId);
  const own = useStudio((state) => state.project.pads);
  const missing = usePads((state) => state.missing);
  return useMemo(() => {
    const kit = KITS.find((known) => known.id === kitId) ?? KITS[0]!;
    return padsOn(kit, own, missing);
  }, [kitId, own, missing]);
}
