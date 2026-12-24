import { COMPRESSOR_RANGE, type Compressor } from '@/engine/fx/types';
import { COMPRESSOR_PRESETS, EFFECT_PRESETS, presetOf } from '@/studio/tracks/effects';
import { compressorWords } from './effect-words';
import { Fold } from './Folds';
import { Choices, type EffectProps } from './sheet-parts';
import { Slide } from './Slide';
import { SqueezeMeter } from './SqueezeMeter';
import { ratios, sayDb, sayMs, sayPercent, sayRatio } from './tapers';

function sameCompressor(a: Compressor, b: Compressor): boolean {
  return (Object.keys(b) as (keyof Compressor)[]).every((key) => a[key] === b[key]);
}

const compressorPreset = (compressor: Compressor): string | null =>
  COMPRESSOR_PRESETS.find(({ values }) => sameCompressor(compressor, values))?.id ?? null;

const OFF = { id: 'off', name: 'Off' };

/** Loud and quiet closer together, by one of a few recipes. */
export function PlainCompressor({ track, change }: EffectProps) {
  const { compressor } = track.effects;
  const chosen = compressor.on ? compressorPreset(compressor) : OFF.id;
  const whole = presetOf(track.effects, track.kind === 'audio' ? track.clean : undefined);
  const from = EFFECT_PRESETS.find(({ id }) => id === whole)?.name;
  const name = COMPRESSOR_PRESETS.find(({ id }) => id === chosen)?.name;
  const own = from ? `Part of “${from}”` : 'Your own';
  return (
    <Fold
      heading="Compressor"
      words={compressor.on ? (name ?? own) : compressorWords(compressor)}
      on={compressor.on}
    >
      <Choices
        label={`${track.name} compressor`}
        options={[OFF, ...COMPRESSOR_PRESETS]}
        value={chosen}
        onChoose={(id) => {
          const preset = COMPRESSOR_PRESETS.find((each) => each.id === id);
          change({ compressor: preset?.values ?? { on: false } });
        }}
      />
    </Fold>
  );
}

const RATIO = ratios(COMPRESSOR_RANGE.ratio);
const ATTACK = ratios(COMPRESSOR_RANGE.attackMs);
const RELEASE = ratios(COMPRESSOR_RANGE.releaseMs);

/** Every knob of the compressor, and how much it is doing. */
export function CompressorSection({ track, change }: EffectProps) {
  const { compressor } = track.effects;
  const name = `${track.name} compressor`;
  const turn = (to: Partial<Compressor>) => change({ compressor: { on: true, ...to } });
  return (
    <Fold
      heading="Compressor"
      words={compressorWords(compressor)}
      on={compressor.on}
      name={name}
      onSwitch={(on) => turn({ on })}
    >
      <Choices
        label={`${name} settings`}
        options={COMPRESSOR_PRESETS}
        value={compressor.on ? compressorPreset(compressor) : null}
        onChoose={(id) => {
          const preset = COMPRESSOR_PRESETS.find((each) => each.id === id);
          if (preset) turn(preset.values);
        }}
      />
      <div>
        <SqueezeMeter trackId={track.id} name={track.name} />
        <CompressorKnobs of={name} compressor={compressor} turn={turn} />
        <Slide
          label="Knee"
          name={`${name}, knee`}
          {...COMPRESSOR_RANGE.kneeDb}
          step={1}
          say={(kneeDb) => `${Math.round(kneeDb)} dB`}
          value={compressor.kneeDb}
          ends={['Sharp', 'Soft']}
          onChange={(kneeDb) => turn({ kneeDb })}
        />
        <Slide
          label="Mix"
          name={`${name}, mix`}
          {...COMPRESSOR_RANGE.mix}
          say={sayPercent}
          value={compressor.mix}
          ends={['As it was', 'Squeezed']}
          onChange={(mix) => turn({ mix })}
        />
      </div>
    </Fold>
  );
}

/** The five knobs, for whatever has a compressor. `of` begins each knob's spoken name. */
export function CompressorKnobs({
  of,
  compressor,
  turn,
}: {
  of: string;
  compressor: Compressor;
  turn: (to: Partial<Compressor>) => void;
}) {
  const named = (part: string) => `${of}, ${part}`;
  return (
    <>
      <Slide
        label="Threshold"
        name={named('threshold')}
        {...COMPRESSOR_RANGE.thresholdDb}
        step={1}
        say={sayDb}
        value={compressor.thresholdDb}
        onChange={(thresholdDb) => turn({ thresholdDb })}
      />
      <Slide
        label="Ratio"
        name={named('ratio')}
        taper={RATIO}
        say={sayRatio}
        value={compressor.ratio}
        onChange={(ratio) => turn({ ratio })}
      />
      <Slide
        label="Attack"
        name={named('attack')}
        taper={ATTACK}
        say={sayMs}
        value={compressor.attackMs}
        onChange={(attackMs) => turn({ attackMs })}
      />
      <Slide
        label="Release"
        name={named('release')}
        taper={RELEASE}
        say={sayMs}
        value={compressor.releaseMs}
        onChange={(releaseMs) => turn({ releaseMs })}
      />
      <Slide
        label="Makeup"
        name={named('makeup')}
        {...COMPRESSOR_RANGE.makeupDb}
        step={0.5}
        say={sayDb}
        value={compressor.makeupDb}
        onChange={(makeupDb) => turn({ makeupDb })}
      />
    </>
  );
}
