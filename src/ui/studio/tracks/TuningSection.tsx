import { useTracks } from '@/state/tracks';
import { MAX_SHIFT, MAX_TUNING_MS, type AudioTrack, type Tuning } from '@/studio/tracks/types';
import { tunedNotes, TUNING_PRESETS, tuningPresetOf } from '@/studio/tracks/voice';
import { Segments, WordButton } from './controls';
import { sayMove, saySinger, tuningWords } from './effect-words';
import { Fold, Folds } from './Folds';
import { OctaveKeys } from './OctaveKeys';
import { Choices, Section } from './sheet-parts';
import sheet from './sheets.module.css';
import { Slide, SlideRow } from './Slide';
import { sayMs, sayPercent, slowing } from './tapers';
import mixer from './Mixer.module.css';
import styles from './Voice.module.css';
import { Working } from './Working';

const SPEED = slowing(MAX_TUNING_MS);
const OFF = { id: 'off', name: 'Off' };
const SEMITONES = { min: -MAX_SHIFT, max: MAX_SHIFT, step: 1, middle: 0 };
const ALL = Array.from({ length: 12 }, (_, note) => note);

interface TuningSectionProps {
  track: AudioTrack;
  /** With every knob there is. */
  full: boolean;
  /** The panel for single notes opens where the clips are, behind the sheet. */
  onClose: () => void;
}

/** Pulls a voice onto the notes of the song's scale, or onto its own. */
export function TuningSection({ track, full, onClose }: TuningSectionProps) {
  const setTuning = useTracks((state) => state.setTuning);
  const { id, name, tuning } = track;
  const preset = tuning.on ? (tuningPresetOf(tuning)?.id ?? null) : OFF.id;
  /** Turning a knob is asking for it. */
  const turn = (to: Partial<Tuning>) => setTuning(id, { on: true, ...to });
  const moved = movedNotes(track);

  return (
    <Section
      heading="Tuning"
      state={
        <span className={styles.line}>
          <Working trackId={id} part={tuning.on || moved > 0} quiet />
          {preset === null && <span className={sheet.note}>Your own</span>}
        </span>
      }
    >
      <Choices
        label={`Tuning of ${name}`}
        options={[OFF, ...TUNING_PRESETS]}
        value={preset}
        onChoose={(chosen) => {
          const found = TUNING_PRESETS.find((each) => each.id === chosen);
          setTuning(id, found ? { on: true, ...found.tuning } : { on: false });
        }}
      />
      <Folds>
        <Fold
          heading="Set it yourself"
          words={
            tuning.on
              ? tuningWords(tuning)
              : full
                ? 'Strength, speed, height, notes'
                : 'Strength and speed'
          }
          on={tuning.on}
        >
          <div>
            <Slide
              label="Strength"
              name={`${name} tuning strength`}
              value={tuning.strength}
              say={sayPercent}
              onChange={(strength) => turn({ strength })}
            />
            <Slide
              label="Speed"
              name={`${name} tuning speed, from robot to natural`}
              taper={SPEED}
              value={tuning.speedMs}
              say={sayMs}
              ends={['Robot', 'Natural']}
              onChange={(speedMs) => turn({ speedMs })}
            />
            {full && (
              <>
                <Slide
                  label="Waver"
                  name={`How much of the natural waver of ${name} stays`}
                  value={tuning.vibrato}
                  say={sayPercent}
                  ends={['Straight', 'As sung']}
                  onChange={(vibrato) => turn({ vibrato })}
                />
                <Slide
                  label="Move"
                  name={`Move ${name} up or down, in semitones`}
                  {...SEMITONES}
                  value={tuning.shift}
                  say={sayMove}
                  ends={['Lower', 'Higher']}
                  onChange={(shift) => turn({ shift })}
                />
                <Slide
                  label="Singer"
                  name={`A bigger or a smaller singer, ${name}`}
                  {...SEMITONES}
                  value={tuning.formant}
                  say={saySinger}
                  ends={['Bigger', 'Smaller']}
                  onChange={(formant) => turn({ formant })}
                />
              </>
            )}
          </div>
          {full && <Notes track={track} turn={turn} />}
        </Fold>
      </Folds>
      <SingleNotes track={track} moved={moved} onClose={onClose} />
    </Section>
  );
}

/** Which notes it is pulled to. */
function Notes({ track, turn }: { track: AudioTrack; turn: (to: Partial<Tuning>) => void }) {
  const scale = useTracks((state) => state.song.scale);
  const { notes } = track.tuning;
  return (
    <>
      <SlideRow label="Notes">
        <span className={mixer.fill}>
          <Segments
            label={`Notes that ${track.name} is tuned to`}
            options={[
              { value: 'song', name: 'The song’s' },
              { value: 'own', name: 'My own' },
            ]}
            value={notes ? 'own' : 'song'}
            onChange={(which) => {
              if ((which === 'own') === (notes !== null)) return;
              turn({ notes: which === 'own' ? (tunedNotes(track.tuning, scale) ?? ALL) : null });
            }}
          />
        </span>
      </SlideRow>
      {notes ? (
        <OctaveKeys
          label={`Notes ${track.name} may sing`}
          notes={notes}
          onChange={(next) => turn({ notes: next })}
        />
      ) : (
        <p className={sheet.note}>
          {scale
            ? 'It keeps to the song’s scale, below.'
            : 'The song has no scale yet, so each note goes to the nearest of all twelve.'}
        </p>
      )}
    </>
  );
}

const movedNotes = ({ pins }: AudioTrack) =>
  Object.values(pins).reduce((sum, moved) => sum + moved.length, 0);

interface SingleNotesProps {
  track: AudioTrack;
  /** How many have been moved. */
  moved: number;
  onClose: () => void;
}

/** The way to moving single notes by hand, and how many have been. */
function SingleNotes({ track, moved, onClose }: SingleNotesProps) {
  const openVoice = useTracks((state) => state.openVoice);
  const empty = track.clips.length === 0;

  const open = () => {
    const { selectedClipId, readPosition } = useTracks.getState();
    const at = readPosition();
    // The one in hand, or the one under the playhead, or the first after it.
    const clip =
      track.clips.find(({ id }) => id === selectedClipId) ??
      [...track.clips].reverse().find(({ start }) => start <= at) ??
      track.clips[0];
    if (!clip) return;
    openVoice(clip.id);
    onClose();
  };

  return (
    <div className={styles.line}>
      <WordButton enabled={!empty} onClick={open}>
        Move single notes
      </WordButton>
      <span className={sheet.note}>
        {empty
          ? 'Once something is recorded.'
          : moved > 0
            ? `${moved} moved by hand`
            : 'Drag what was sung to another note.'}
      </span>
    </div>
  );
}
