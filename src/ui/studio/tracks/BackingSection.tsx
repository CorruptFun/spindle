import { useId, type CSSProperties } from 'react';
import { useTracks } from '@/state/tracks';
import type { AudioTrack, BackingVoice } from '@/studio/tracks/types';
import { backingNotes, BACKING_PRESETS } from '@/studio/tracks/voice';
import { backingName, presetVoices, stepChoices } from './backing-words';
import { Cap } from './controls';
import { Fold, Folds } from './Folds';
import mixer from './Mixer.module.css';
import { Section } from './sheet-parts';
import sheet from './sheets.module.css';
import { Slide, SlideRow } from './Slide';
import { sayPan, sayPercent } from './tapers';
import styles from './Voice.module.css';
import { Working } from './Working';

const SIMPLE = ['double', 'third-above', 'low-octave', 'choir'];

/** Voices made from this one, singing along with it. */
export function BackingSection({ track, full }: { track: AudioTrack; full: boolean }) {
  const scale = useTracks((state) => state.song.scale);
  const finding = useTracks((state) => state.findingScale);
  const addBacking = useTracks((state) => state.addBacking);
  const removeBacking = useTracks((state) => state.removeBacking);
  const { id, name, backing } = track;
  const octave = backingNotes(track, scale)?.length ?? 12;
  const there = presetVoices(backing, octave);
  const offered = BACKING_PRESETS.filter((preset) => full || SIMPLE.includes(preset.id));

  return (
    <Section
      heading="Backing voices"
      state={<Working trackId={id} part={backing.length > 0} quiet />}
    >
      <div
        className={styles.choices}
        style={{ '--across': full ? 3 : 4 } as CSSProperties}
        role="group"
        aria-label={`Backing voices of ${name}`}
      >
        {offered.map((preset) => {
          const voices = there.get(preset.id);
          return (
            <button
              key={preset.id}
              type="button"
              className={mixer.choice}
              aria-pressed={voices !== undefined}
              aria-disabled={finding}
              onClick={() => {
                if (finding) return;
                if (voices) removeBacking(id, voices);
                else void addBacking(id, preset.id);
              }}
            >
              {preset.name}
            </button>
          );
        })}
      </div>
      <span className={finding ? sheet.note : styles.unseen} role="status">
        {finding ? 'Listening to what was sung, to find its scale…' : ''}
      </span>
      {backing.length > 0 &&
        (full ? (
          <Folds open>
            {backing.map((voice) => (
              <FullVoice key={voice.id} track={track} voice={voice} octave={octave} />
            ))}
          </Folds>
        ) : (
          <div className={styles.voices}>
            {backing.map((voice) => (
              <div key={voice.id} className={styles.voice}>
                <Level track={track} voice={voice} label={backingName(voice.steps, octave)} />
                <Remove track={track} voice={voice} octave={octave} />
              </div>
            ))}
          </div>
        ))}
    </Section>
  );
}

interface VoiceProps {
  track: AudioTrack;
  voice: BackingVoice;
}

function Level({ track, voice, label }: VoiceProps & { label: string }) {
  const changeBacking = useTracks((state) => state.changeBacking);
  return (
    <Slide
      label={label}
      name={`${label}, level`}
      value={voice.level}
      say={sayPercent}
      onChange={(level) => changeBacking(track.id, voice.id, { level })}
    />
  );
}

function Remove({ track, voice, octave }: VoiceProps & { octave: number }) {
  const removeBacking = useTracks((state) => state.removeBacking);
  return (
    <Cap
      icon="bin"
      label={`Remove ${backingName(voice.steps, octave).toLowerCase()}`}
      onPress={() => removeBacking(track.id, voice.id)}
    />
  );
}

/** All that can be set of one voice: what it sings, how loud, and where it stands. */
function FullVoice({ track, voice, octave }: VoiceProps & { octave: number }) {
  const changeBacking = useTracks((state) => state.changeBacking);
  const stepsId = useId();
  const name = backingName(voice.steps, octave);
  return (
    <Fold
      id={voice.id}
      heading={name}
      words={`${sayPercent(voice.level)}, ${sayPan(voice.pan).toLowerCase()}`}
      end={<Remove track={track} voice={voice} octave={octave} />}
    >
      <div>
        <SlideRow label="Sings" htmlFor={stepsId}>
          <select
            id={stepsId}
            className={`${sheet.field} ${mixer.fill}`}
            value={voice.steps}
            onChange={(event) =>
              changeBacking(track.id, voice.id, { steps: Number(event.currentTarget.value) })
            }
          >
            {stepChoices(octave).map(({ value, name: choice }) => (
              <option key={value} value={value}>
                {value === 0 ? 'The same notes' : choice}
              </option>
            ))}
          </select>
        </SlideRow>
        <Level track={track} voice={voice} label="Level" />
        <Slide
          label="Pan"
          name={`${name}, left or right`}
          min={-1}
          step={0.05}
          middle={0}
          value={voice.pan}
          say={sayPan}
          onChange={(pan) => changeBacking(track.id, voice.id, { pan })}
        />
      </div>
    </Fold>
  );
}
