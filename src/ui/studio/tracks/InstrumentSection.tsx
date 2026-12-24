import { useState } from 'react';
import { INSTRUMENT_IDS, type InstrumentId } from '@/engine/keys/types';
import { noteName, spokenName } from '@/piano/notes';
import { giveSound } from '@/state/give-sound';
import { useTracks } from '@/state/tracks';
import { instrumentName } from '@/studio/tracks/edit';
import { HIGHEST_NOTE, LOWEST_NOTE } from '@/studio/tracks/notes';
import { withRootKey } from '@/studio/tracks/sample';
import type { NoteTrack, TrackSample } from '@/studio/tracks/types';
import type { PadMode } from '@/studio/types';
import { Opened } from '../Opened';
import { Cap, Segments, WordButton } from './controls';
import styles from './InstrumentSection.module.css';
import { OwnSoundChoice } from './OwnSoundChoice';
import sheet from './sheets.module.css';

const MODES: readonly { value: PadMode; name: string; does: string }[] = [
  { value: 'once', name: 'Once', does: 'Each note plays the sound to its end.' },
  { value: 'hold', name: 'Hold', does: 'The sound stops where the note does.' },
  { value: 'loop', name: 'Loop', does: 'The sound goes round for as long as the note lasts.' },
];
const KEYS = Array.from({ length: HIGHEST_NOTE - LOWEST_NOTE + 1 }, (_, i) => HIGHEST_NOTE - i);

/** What plays the track's notes: one of the instruments, or a sound of the person's own. */
export function InstrumentSection({ track, onLeave }: { track: NoteTrack; onLeave: () => void }) {
  const still = useTracks((state) => state.recording !== 'off');
  const [choosing, setChoosing] = useState(false);
  const { id, sample } = track;
  return (
    <div className={styles.instrument}>
      {sample ? (
        <OwnVoice track={track} sample={sample} still={still} />
      ) : (
        <PlainVoice track={track} still={still} />
      )}
      <div>
        <WordButton
          enabled={!still}
          aria-expanded={choosing}
          onClick={() => setChoosing(!choosing)}
        >
          {sample ? 'Another sound of my own' : 'A sound of my own'}
        </WordButton>
      </div>
      {choosing && !still && (
        <Opened>
          <OwnSoundChoice
            verb="play the notes with it"
            onChoose={async (from) => {
              if (await giveSound(id, from)) setChoosing(false);
            }}
            onPlayed={onLeave}
          />
        </Opened>
      )}
    </div>
  );
}

function PlainVoice({ track, still }: { track: NoteTrack; still: boolean }) {
  const setVoice = useTracks((state) => state.setVoice);
  return (
    <div>
      <label className={sheet.label} htmlFor="track-sound">
        Sound
      </label>
      <select
        id="track-sound"
        className={sheet.field}
        value={track.voice}
        disabled={still}
        onChange={(event) => setVoice(track.id, event.currentTarget.value as InstrumentId)}
      >
        {INSTRUMENT_IDS.map((each) => (
          <option key={each} value={each}>
            {instrumentName(each)}
          </option>
        ))}
      </select>
    </div>
  );
}

interface OwnVoiceProps {
  track: NoteTrack;
  sample: TrackSample;
  still: boolean;
}

/** A sound of the person's own, the key it is at, and what a note does with it. */
function OwnVoice({ track, sample, still }: OwnVoiceProps) {
  const setSample = useTracks((state) => state.setSample);
  const missing = useTracks((state) => state.missingSounds.has(track.id));
  const { sound } = sample;
  const root = Math.round(sample.rootMidi);
  const change = (next: TrackSample) => setSample(track.id, next);
  const toKey = (key: number) => {
    if (key >= LOWEST_NOTE && key <= HIGHEST_NOTE) change(withRootKey(sample, key));
  };
  return (
    <>
      <div className={styles.own}>
        <span className={styles.what}>
          <span className={sheet.label}>Sound</span>
          <span className={sheet.title}>{sound.name}</span>
        </span>
        <WordButton enabled={!still} onClick={() => setSample(track.id, null)}>
          {`Use ${instrumentName(track.voice)}`}
        </WordButton>
      </div>
      {missing && (
        <p className={sheet.note} role="status">
          This sound is not there yet, or cannot be read from this device. Until it is, the track is
          silent or has its {instrumentName(track.voice).toLowerCase()}.
        </p>
      )}
      <div>
        <label className={sheet.label} htmlFor="track-root">
          The key it is at
        </label>
        <div className={styles.key}>
          <Cap
            icon="minus"
            label="One key lower"
            enabled={!still && root > LOWEST_NOTE}
            onPress={() => toKey(root - 1)}
          />
          <select
            id="track-root"
            className={sheet.field}
            value={root}
            disabled={still}
            onChange={(event) => toKey(Number(event.currentTarget.value))}
          >
            {KEYS.map((key) => (
              <option key={key} value={key} aria-label={spokenName(key)}>
                {noteName(key)}
              </option>
            ))}
          </select>
          <Cap
            icon="add"
            label="One key higher"
            enabled={!still && root < HIGHEST_NOTE}
            onPress={() => toKey(root + 1)}
          />
        </div>
        <p className={sheet.under}>
          Played there, it sounds as it was recorded. If it is out of tune with the song, change
          this.
        </p>
      </div>
      <div>
        <span className={sheet.label} aria-hidden="true">
          What a note does
        </span>
        <Segments
          label="What a note does"
          options={MODES}
          value={sound.mode}
          enabled={!still}
          onChange={(mode) => change({ ...sample, sound: { ...sound, mode } })}
        />
        <p className={sheet.under}>{MODES.find(({ value }) => value === sound.mode)?.does}</p>
      </div>
    </>
  );
}
