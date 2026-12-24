import { useState } from 'react';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { Busy } from './Busy';
import { Cap, WordButton } from './controls';
import { NameField } from './NameField';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface SheetProps {
  open: boolean;
  onClose: () => void;
}

/** The songs on this device: this one's name, the others to open, and a new one. */
export function SongsSheet({ open, onClose }: SheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Songs">
      <Songs onClose={onClose} />
    </Sheet>
  );
}

function Songs({ onClose }: { onClose: () => void }) {
  const id = useTracks((state) => state.song.id);
  const name = useTracks((state) => state.song.name);
  const songs = useTracks((state) => state.songs);
  const lasting = useTracks((state) => state.lasting);
  const newSong = useTracks((state) => state.newSong);
  const openSong = useTracks((state) => state.openSong);
  const renameSong = useTracks((state) => state.renameSong);
  const duplicateSong = useTracks((state) => state.duplicateSong);
  const deleteSong = useTracks((state) => state.deleteSong);
  /** The song whose deletion is being asked about. */
  const [asking, setAsking] = useState<string | null>(null);
  const others = songs.filter((song) => song.id !== id);
  const busy = useTracks((state) => state.exporting);
  const recording = useTracks((state) => state.recording !== 'off');
  const saveProject = useTracks((state) => state.saveProject);
  const openProject = useTracks((state) => state.openProject);
  const [saved, setSaved] = useState(false);
  /** The song that has just been made as a copy, while it is the open one. */
  const [copied, setCopied] = useState<{ id: string; of: string } | null>(null);
  const [copying, setCopying] = useState(false);

  const duplicate = async () => {
    if (copying) return;
    setCopying(true);
    await duplicateSong();
    setCopying(false);
    const open = useTracks.getState().song.id;
    if (open !== id) setCopied({ id: open, of: name });
  };

  const saveFile = async () => {
    setSaved(false);
    setSaved(await saveProject());
  };

  const openFile = async () => {
    setSaved(false);
    if (await openProject()) onClose();
  };

  const ask = (songId: string, songName: string) => (
    <div className={styles.ask} role="alertdialog" aria-label={`Delete ${songName}?`}>
      <p>
        Delete “{songName}”? Its recordings go with it, except any that another song uses. This
        cannot be undone.
      </p>
      <div className={styles.line}>
        <WordButton autoFocus onClick={() => setAsking(null)}>
          Keep
        </WordButton>
        <WordButton
          strong
          onClick={() => {
            setAsking(null);
            void deleteSong(songId);
          }}
        >
          Delete
        </WordButton>
      </div>
    </div>
  );

  return (
    <div className={styles.stack}>
      <SheetNotice />
      {!lasting && (
        <p className={styles.note}>
          This browser window does not let the app keep songs. They are gone when it closes: export
          what you want to keep.
        </p>
      )}

      <div>
        <label className={styles.label} htmlFor="song-name">
          This song
        </label>
        <NameField key={id} id="song-name" name={name} onRename={renameSong} saysFull />
        {asking === id ? (
          ask(id, name)
        ) : (
          <div className={styles.line} style={{ marginTop: 'var(--space-2)' }}>
            <WordButton enabled={!copying} onClick={() => void duplicate()}>
              Duplicate
            </WordButton>
            <WordButton onClick={() => setAsking(id)}>Delete</WordButton>
          </div>
        )}
        <p className={copied?.id === id ? styles.under : undefined} role="status">
          {copied?.id === id
            ? `This is the copy, and it is open now. “${copied.of}” is under Other songs.`
            : ''}
        </p>
      </div>

      <div>
        <span className={styles.label}>Song files</span>
        {busy === 'project' ? (
          <Busy label="Working on the song file" />
        ) : (
          <>
            <div className={styles.line}>
              <WordButton enabled={!busy && !recording} onClick={() => void saveFile()}>
                Save as a file
              </WordButton>
              <p className={styles.note} role="status">
                {saved ? 'Saved to your downloads.' : ''}
              </p>
            </div>
            <p className={styles.note}>
              Everything in it, recordings included. Open it in Spindle on another device.
            </p>
            <div className={styles.line} style={{ marginTop: 'var(--space-3)' }}>
              <WordButton enabled={!busy && !recording} onClick={() => void openFile()}>
                Open a file
              </WordButton>
            </div>
            <p className={styles.note}>A song saved as a file. It is added to your songs.</p>
          </>
        )}
      </div>

      <div>
        <div className={`${styles.line} ${styles.between}`}>
          <span className={styles.label}>Other songs</span>
          <WordButton
            strong
            onClick={() => {
              void newSong();
              onClose();
            }}
          >
            New song
          </WordButton>
        </div>
        {others.length > 0 && (
          <ul className={styles.rows} style={{ marginTop: 'var(--space-3)' }}>
            {others.map((song) => (
              <li key={song.id} className={styles.row}>
                {asking === song.id ? (
                  ask(song.id, song.name)
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.open}
                      aria-label={`Open ${song.name}`}
                      onClick={() => {
                        void openSong(song.id);
                        onClose();
                      }}
                    >
                      <span className={styles.title}>{song.name}</span>
                      <span className={styles.note}>
                        {new Date(song.updatedAt).toLocaleDateString(undefined, {
                          dateStyle: 'medium',
                        })}
                      </span>
                    </button>
                    <Cap
                      icon="bin"
                      label={`Delete ${song.name}`}
                      onPress={() => setAsking(song.id)}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
