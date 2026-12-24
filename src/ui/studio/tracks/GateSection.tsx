import { GATE_RANGE, type Gate } from '@/engine/fx/types';
import { gateWords } from './effect-words';
import { Fold } from './Folds';
import type { EffectProps } from './sheet-parts';
import { Slide } from './Slide';
import { ratios, sayDb, sayMs } from './tapers';

const RELEASE = ratios(GATE_RANGE.releaseMs);

/** Shuts between the words. */
export function GateSection({ track, change }: EffectProps) {
  const { gate } = track.effects;
  const name = `${track.name} gate`;
  const turn = (to: Partial<Gate>) => change({ gate: { on: true, ...to } });
  return (
    <Fold
      heading="Gate"
      words={gateWords(gate)}
      on={gate.on}
      name={name}
      onSwitch={(on) => turn({ on })}
    >
      <div>
        <Slide
          label="Threshold"
          name={`${name}, threshold`}
          {...GATE_RANGE.thresholdDb}
          step={1}
          say={sayDb}
          value={gate.thresholdDb}
          onChange={(thresholdDb) => turn({ thresholdDb })}
        />
        <Slide
          label="Release"
          name={`${name}, release`}
          taper={RELEASE}
          say={sayMs}
          value={gate.releaseMs}
          onChange={(releaseMs) => turn({ releaseMs })}
        />
      </div>
    </Fold>
  );
}
