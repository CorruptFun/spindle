import { useMemo } from 'react';
import { STUDIO_MODES } from '@/config/studio';
import { usePads } from '@/state/pads';
import { useSettings } from '@/state/settings';
import { useStudio } from '@/state/studio';
import { KITS } from '@/studio';
import { padsOn, type NamedPad } from './pad-names';

/** The pads of every bank as they are now: the kit's names, and the person's own. */
export function useNamedPads(): readonly NamedPad[] {
  const kitId = useStudio((state) => state.project.kitId);
  const own = useStudio((state) => state.project.pads);
  const missing = usePads((state) => state.missing);
  return useMemo(() => {
    const kit = KITS.find((known) => known.id === kitId) ?? KITS[0]!;
    return padsOn(kit, own, missing);
  }, [kitId, own, missing]);
}

/** Whether the skill mode has the banks of own sounds. Play is the kit and nothing else. */
export function useHasBanks(): boolean {
  return useSettings((state) => STUDIO_MODES[state.mode].stepEditor);
}

/** The bank whose eight pads are on screen. */
export function useShownBank(): number {
  const bank = useStudio((state) => state.bank);
  return useHasBanks() ? bank : 0;
}
