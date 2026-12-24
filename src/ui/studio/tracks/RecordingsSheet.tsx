import { useEffect, useMemo, useState } from 'react';
import { formatClock } from '@/lib/format-time';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { usedTakes } from '@/studio/tracks/time';
import { takeSeconds, type Take } from '@/studio/tracks/types';
import { Sheet } from '@/ui/components/Sheet';
import { Cap, WordButton } from './controls';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface SheetProps {
  open: boolean;
  onClose: () => void;
}

/** Every take and file in the song, in a clip or not, newest first. */
export function RecordingsSheet({ open, onClose }: SheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Recordings">
      <Recordings onClose={onClose} />
    </Sheet>
  );
}

function Recordings({ onClose }: { onClose: () => void }) {
  const takes = useTracks((state) => state.song.takes);
  const tracks = useTracks((state) => state.song.tracks);
  const auditioning = useTracks((state) => state.auditioning);
  const auditionTake = useTracks((state) => state.auditionTake);
  const placeTake = useTracks((state) => state.placeTake);
  const deleteTake = useTracks((state) => state.deleteTake);
  const [asking, setAsking] = useState<string | null>(null);
  const used = useMemo(() => usedTakes(tracks), [tracks]);
  const pads = useStudio((state) => state.project.pads);
  const padOf = (take: Take) => pads?.find((own) => own?.takeId === take.id) ?? null;

  // A take left playing would have nothing on screen to stop it.
  useEffect(
    () => () => {
      const state = useTracks.getState();
      if (state.auditioning) state.auditionTake(state.auditioning);
    },
    [],
  );

  const about = (take: Take): string => {
    const parts = [formatClock(takeSeconds(take))];
    if (take.kind === 'import') parts.push('Imported');
    if (used.has(take.id)) parts.push('In the song');
    const pad = padOf(take);
    if (pad) parts.push(`On the pad “${pad.name}”`);
    return parts.join(' · ');
  };

  return (
    <div className={styles.stack}>
      <SheetNotice />
      {takes.length === 0 ? (
        <p className={styles.note}>Nothing recorded or imported in this song yet.</p>
      ) : (
        <ul className={styles.rows}>
          {[...takes].reverse().map((take) => (
            <li key={take.id} className={styles.row}>
              {asking === take.id ? (
                <div className={styles.ask} role="alertdialog" aria-label={`Delete ${take.name}?`}>
                  <p>Delete “{take.name}” for good? This cannot be undone.</p>
                  <div className={styles.line}>
                    <WordButton autoFocus onClick={() => setAsking(null)}>
                      Keep
                    </WordButton>
                    <WordButton
                      strong
                      onClick={() => {
                        setAsking(null);
                        deleteTake(take.id);
                      }}
                    >
                      Delete
                    </WordButton>
                  </div>
                </div>
              ) : (
                <>
                  <Cap
                    icon={auditioning === take.id ? 'stop' : 'play'}
                    label={`Play ${take.name}`}
                    pressed={auditioning === take.id}
                    onPress={() => auditionTake(take.id)}
                  />
                  <div className={styles.about}>
                    <span className={styles.title}>{take.name}</span>
                    <span className={styles.note}>{about(take)}</span>
                  </div>
                  <Cap
                    icon="place"
                    label={`Place ${take.name} at the playhead`}
                    onPress={() => {
                      placeTake(take.id);
                      onClose();
                    }}
                  />
                  <Cap
                    icon="bin"
                    label={
                      used.has(take.id)
                        ? `${take.name} is in the song and cannot be deleted`
                        : padOf(take)
                          ? `${take.name} is on a pad and cannot be deleted`
                          : `Delete ${take.name}`
                    }
                    enabled={!used.has(take.id) && !padOf(take)}
                    onPress={() => setAsking(take.id)}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
