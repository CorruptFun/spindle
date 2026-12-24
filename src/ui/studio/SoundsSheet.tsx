import { useEffect, useId, useState } from 'react';
import { MAX_PAD_SEC } from '@/studio/pads';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import type { KeptSound } from '@/library/song-store-types';
import { beats } from './fit-note';
import { Opened } from './Opened';
import { placeName } from './pad-names';
import { PadChoice } from './PadChoice';
import { showInstrument } from './sampler-view';
import styles from './SoundsSheet.module.css';
import { Cap, WordButton } from './tracks/controls';
import { NameField } from './tracks/NameField';
import sheet from './tracks/sheets.module.css';

interface SoundListProps {
  /** What a tap on a sound does here: "put it on Kick". */
  verb: string;
  onChoose: (soundId: string) => void;
  /** It has a track of its own now, and that is on screen. */
  onPlayed: () => void;
}

/** The sounds that are kept for every song, newest first: to be heard, used, renamed and thrown away. */
export function SoundList({ verb, onChoose, onPlayed }: SoundListProps) {
  const list = useSounds((state) => state.list);
  const busy = useSounds((state) => state.busy);
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => () => useSounds.getState().stop(), []);

  if (list.length === 0) {
    return (
      <p className={sheet.note}>
        Nothing kept yet. Open a pad with a sound of your own and tap Keep: it is then here for all
        your songs.
      </p>
    );
  }
  return (
    <div className={styles.list}>
      <p className={sheet.note} role="status">
        {busy ? 'Reading the sound…' : `Tap a sound to ${verb}.`}
      </p>
      <ul className={sheet.rows} aria-label="My sounds">
        {list.map((sound) => (
          <Sound
            key={sound.id}
            sound={sound}
            verb={verb}
            open={opened === sound.id}
            onOpen={() => setOpened(opened === sound.id ? null : sound.id)}
            onChoose={() => {
              if (!busy) onChoose(sound.id);
            }}
            onPlayed={onPlayed}
          />
        ))}
      </ul>
    </div>
  );
}

function about({ lengthSec, settings }: KeptSound): string {
  const parts = [`${Math.min(MAX_PAD_SEC, lengthSec).toFixed(1)} s`];
  if (settings.mode !== 'once') parts.push(settings.mode === 'loop' ? 'Loop' : 'Hold');
  if (settings.reverse) parts.push('Backwards');
  if (settings.fitBeats) parts.push(beats(settings.fitBeats));
  return parts.join(' · ');
}

interface SoundProps {
  sound: KeptSound;
  verb: string;
  open: boolean;
  onOpen: () => void;
  onChoose: () => void;
  onPlayed: () => void;
}

function Sound({ sound, verb, open, onOpen, onChoose, onPlayed }: SoundProps) {
  const hearing = useSounds((state) => state.hearing === sound.id);
  const hear = useSounds((state) => state.hear);
  return (
    <li className={styles.sound}>
      <div className={`${sheet.row} ${styles.line}`}>
        <Cap
          icon={hearing ? 'stop' : 'play'}
          label={`Play ${sound.name}`}
          pressed={hearing}
          onPress={() => {
            useStudio.getState().stop();
            void hear(sound.id);
          }}
        />
        <button
          type="button"
          className={sheet.open}
          aria-label={`${sound.name}: ${verb}`}
          onClick={onChoose}
        >
          <span className={sheet.title}>{sound.name}</span>
          <span className={sheet.note}>{about(sound)}</span>
        </button>
        <span className={styles.more} data-open={open}>
          <Cap icon="more" label={`More about ${sound.name}`} pressed={open} onPress={onOpen} />
        </span>
      </div>
      {open && (
        <Opened>
          <More sound={sound} onPlayed={onPlayed} />
        </Opened>
      )}
    </li>
  );
}

/** What can be done with a sound besides what the sheet is there for. */
function More({ sound, onPlayed }: { sound: KeptSound; onPlayed: () => void }) {
  const nameId = useId();
  const rename = useSounds((state) => state.rename);
  const remove = useSounds((state) => state.remove);
  const putOnPad = useSounds((state) => state.putOnPad);
  const free = useSounds((state) => !state.busy);
  const soundToInstrument = useTracks((state) => state.soundToInstrument);
  const pads = useStudio((state) => state.project.pads);
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Where it was put, and what it took the place of. */
  const [there, setThere] = useState<{ pad: number; over: string | null } | null>(null);

  const put = (pad: number) => {
    const over = pads?.[pad]?.name ?? null;
    void putOnPad(sound.id, pad).then((done) => setThere(done ? { pad, over } : null));
  };

  if (deleting) {
    return (
      <div className={sheet.ask} role="alertdialog" aria-label={`Delete ${sound.name}?`}>
        <p>Delete “{sound.name}” for good? Songs that use it keep their own copy.</p>
        <div className={sheet.line}>
          <WordButton autoFocus onClick={() => setDeleting(false)}>
            Keep it
          </WordButton>
          <WordButton strong onClick={() => void remove(sound.id)}>
            Delete
          </WordButton>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.about}>
      <div>
        <label className={sheet.label} htmlFor={nameId}>
          Name
        </label>
        <NameField id={nameId} name={sound.name} onRename={(name) => void rename(sound.id, name)} />
      </div>
      <div className={sheet.line}>
        <WordButton
          enabled={free}
          onClick={() =>
            void soundToInstrument(sound.id).then((done) => {
              if (!done) return;
              showInstrument();
              onPlayed();
            })
          }
        >
          Play as notes
        </WordButton>
        <WordButton enabled={free} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          Put on a pad
        </WordButton>
        <WordButton enabled={free} onClick={() => setDeleting(true)}>
          Delete
        </WordButton>
      </div>
      {choosing && (
        <Opened>
          <PadChoice label={`Pad for ${sound.name}`} enabled={free} onChoose={put} />
        </Opened>
      )}
      {there !== null && (
        <p className={sheet.note} role="status">
          It is on {placeName(there.pad)}
          {there.over === null ? '.' : `, in place of “${there.over}”. Undo brings that back.`}
        </p>
      )}
    </div>
  );
}
