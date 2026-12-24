import type { Drive } from '@/engine/fx/types';
import { driveWords } from './effect-words';
import { Fold } from './Folds';
import type { EffectProps } from './sheet-parts';
import { Slide } from './Slide';
import { sayPercent } from './tapers';

/** Warmth first, a rasp further up. */
export function DriveSection({ track, change }: EffectProps) {
  const { drive } = track.effects;
  const name = `${track.name} drive`;
  const turn = (to: Partial<Drive>) => change({ drive: { on: true, ...to } });
  return (
    <Fold
      heading="Drive"
      words={driveWords(drive)}
      on={drive.on}
      name={name}
      onSwitch={(on) => turn({ on })}
    >
      <Slide
        label="Amount"
        name={`${name}, amount`}
        value={drive.amount}
        say={sayPercent}
        ends={['Warm', 'Rough']}
        onChange={(amount) => turn({ amount })}
      />
    </Fold>
  );
}
