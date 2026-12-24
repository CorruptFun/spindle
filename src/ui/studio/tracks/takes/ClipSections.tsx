import { useId, useMemo, useState } from 'react';
import { useStudio } from '@/state/studio';
import { takePart } from '@/state/takes';
import { useTracks } from '@/state/tracks';
import { scaleName } from '@/studio/tracks/scale-names';
import type { AudioClip } from '@/studio/tracks/types';
import { WordButton } from '../controls';
import { NameField } from '../NameField';
import { Section } from '../sheet-parts';
import styles from '../sheets.module.css';

interface ClipSectionProps {
  clip: AudioClip;
  onClose: () => void;
}

/** What the recording is called, everywhere it is used. */
export function RecordingName({ clip }: { clip: AudioClip }) {
  const id = useId();
  const take = useTracks((state) => state.song.takes.find((each) => each.id === clip.takeId));
  const renameTake = useTracks((state) => state.renameTake);
  if (!take) return null;
  return (
    <div>
      <label className={styles.label} htmlFor={id}>
        Name
      </label>
      <NameField id={id} name={take.name} onRename={(name) => renameTake(take.id, name)} />
    </div>
  );
}

/** How many takes there are of this part, and the way to them. */
export function TakesSection({ clip, onClose }: ClipSectionProps) {
  const tracks = useTracks((state) => state.song.tracks);
  const takes = useTracks((state) => state.song.takes);
  const bpm = useStudio((state) => state.project.bpm);
  const openTakes = useTracks((state) => state.openTakes);
  const count = useMemo(
    () => takePart(tracks, clip.id, { bpm, takes })?.lanes.length ?? 1,
    [bpm, clip.id, takes, tracks],
  );
  return (
    <Section heading="Takes">
      {count > 1 ? (
        <div className={`${styles.line} ${styles.between}`}>
          <p className={styles.note}>There are {count} takes of this part.</p>
          <WordButton
            strong
            onClick={() => {
              openTakes(clip.id);
              onClose();
            }}
          >
            Choose the best
          </WordButton>
        </div>
      ) : (
        <p className={styles.note}>
          Only this one. Record over it, or round and round with the repeat key on, and every take
          is kept to choose from.
        </p>
      )}
    </Section>
  );
}

/** The way to the notes that were sung, to move them one by one. */
export function SungSection({ clip, onClose }: ClipSectionProps) {
  const openVoice = useTracks((state) => state.openVoice);
  return (
    <Section heading="Sung notes">
      <div className={`${styles.line} ${styles.between}`}>
        <p className={styles.note}>Drag a note that was sung to where it should be.</p>
        <WordButton
          onClick={() => {
            openVoice(clip.id);
            onClose();
          }}
        >
          Move single notes
        </WordButton>
      </div>
    </Section>
  );
}

/** Writes the tune of the recording out on an instrument track of its own. */
export function NotesSection({ clip, onClose }: ClipSectionProps) {
  const clipToNotes = useTracks((state) => state.clipToNotes);
  const listening = useTracks((state) => state.listening);
  const still = useTracks((state) => state.recording !== 'off');
  const scale = useTracks((state) => state.song.scale);
  const [inScale, setInScale] = useState(false);

  const make = async () => {
    await clipToNotes(clip.id, inScale);
    // The notes have opened behind the sheet.
    if (useTracks.getState().openClipId !== null) onClose();
  };

  return (
    <Section heading="A tune for an instrument">
      <p className={styles.note}>
        Hum or sing a tune, one note at a time, and any instrument can play it.
      </p>
      {scale && (
        <button
          type="button"
          className={styles.switch}
          role="switch"
          aria-checked={inScale}
          onClick={() => setInScale(!inScale)}
        >
          Only notes of {scaleName(scale)}
          <span className={styles.slot} aria-hidden="true">
            <span className={styles.cap} />
          </span>
        </button>
      )}
      <div className={styles.line}>
        <WordButton
          enabled={!listening && !still}
          aria-busy={listening}
          onClick={() => void make()}
        >
          Turn into notes
        </WordButton>
        <span className={styles.note} role="status">
          {listening ? 'Listening…' : ''}
        </span>
      </div>
    </Section>
  );
}
