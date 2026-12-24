import { DE_ESSER_RANGE, type DeEsser } from '@/engine/fx/types';
import { deEsserWords } from './effect-words';
import { Fold } from './Folds';
import type { EffectProps } from './sheet-parts';
import { Slide } from './Slide';
import { ratios, sayHz, sayPercent } from './tapers';

const HZ = ratios(DE_ESSER_RANGE.hz);

/** Turns sharp sounds down for as long as they last. */
export function DeEsserSection({ track, change }: EffectProps) {
  const { deEsser } = track.effects;
  const name = `${track.name} de-esser`;
  const turn = (to: Partial<DeEsser>) => change({ deEsser: { on: true, ...to } });
  return (
    <Fold
      heading="De-esser"
      words={deEsserWords(deEsser)}
      on={deEsser.on}
      name={name}
      onSwitch={(on) => turn({ on })}
    >
      <div>
        <Slide
          label="Amount"
          name={`${name}, amount`}
          value={deEsser.amount}
          say={sayPercent}
          onChange={(amount) => turn({ amount })}
        />
        <Slide
          label="Above"
          name={`${name}, works above`}
          taper={HZ}
          say={sayHz}
          value={deEsser.hz}
          onChange={(hz) => turn({ hz })}
        />
      </div>
    </Fold>
  );
}
