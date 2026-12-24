import { EFFECT_PRESETS, presetOf } from '@/studio/tracks/effects';
import { useTracks } from '@/state/tracks';
import { Choices, Section, type EffectProps } from './sheet-parts';
import sheet from './sheets.module.css';
import { Slide } from './Slide';
import { sayPercent } from './tapers';

/** The quickest way to a good sound, and how much of the song's space the track gets. */
export function EffectsSection({ track, change }: EffectProps) {
  const choosePreset = useTracks((state) => state.choosePreset);
  const { id, name, effects, automation } = track;
  const preset = presetOf(effects);
  return (
    <Section
      heading="Effects"
      state={preset === null && <span className={sheet.note}>Your own</span>}
    >
      <Choices
        label={`Effects for ${name}`}
        options={EFFECT_PRESETS}
        value={preset}
        onChoose={(presetId) => choosePreset(id, presetId)}
      />
      <div>
        <Slide
          label="Reverb"
          name={`${name} reverb`}
          value={effects.reverb}
          say={sayPercent}
          follows={Boolean(automation.reverb?.length)}
          onChange={(reverb) => change({ reverb })}
        />
        <Slide
          label="Delay"
          name={`${name} delay`}
          value={effects.delay}
          say={sayPercent}
          follows={Boolean(automation.delay?.length)}
          onChange={(delay) => change({ delay })}
        />
      </div>
    </Section>
  );
}
