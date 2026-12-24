import { useTracks } from '@/state/tracks';
import { EFFECT_PRESETS, presetOf } from '@/studio/tracks/effects';
import type { Track } from '@/studio/tracks/types';
import { spaceWords } from './effect-words';
import { Fold } from './Folds';
import { Choices, Section, type EffectProps } from './sheet-parts';
import sheet from './sheets.module.css';
import { FOLLOWS, Slide } from './Slide';
import { SpaceKnobs } from './SpaceSection';
import { sayPercent } from './tapers';

/** Made for a recorded voice, whose sheet has them right at the top. */
const FOR_VOICES = ['clean-vocal', 'finished-vocal'];

/** For drums and instruments: the quickest way to a good sound, and how much of the song's space they get. */
export function EffectsSection({ track, change }: EffectProps) {
  const choosePreset = useTracks((state) => state.choosePreset);
  const { id, name, effects } = track;
  const preset = presetOf(effects);
  return (
    <Section
      heading="Effects"
      state={preset === null && <span className={sheet.note}>Your own</span>}
    >
      <Choices
        label={`Effects for ${name}`}
        options={EFFECT_PRESETS.filter(
          (each) => each.id === preset || !FOR_VOICES.includes(each.id),
        )}
        value={preset}
        onChoose={(presetId) => choosePreset(id, presetId)}
      />
      <Sends track={track} change={change} />
    </Section>
  );
}

function Sends({ track, change }: EffectProps) {
  const { name, effects, automation } = track;
  return (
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
  );
}

const follows = ({ automation }: Track) =>
  Boolean(automation.reverb?.length || automation.delay?.length);

/** For a voice: its share of the reverb and the delay, and what those are, in one place. */
export function SendsFold({ track, change }: EffectProps) {
  const { reverb, delay } = track.effects;
  return (
    <Fold
      heading="Reverb and delay"
      words={follows(track) ? FOLLOWS : spaceWords(reverb, delay)}
      on={follows(track) || reverb > 0 || delay > 0}
    >
      <Sends track={track} change={change} />
      <SpaceKnobs />
    </Fold>
  );
}
