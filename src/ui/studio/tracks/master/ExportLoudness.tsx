import { useTracks } from '@/state/tracks';
import { WordButton } from '../controls';
import sheet from '../sheets.module.css';
import { chooseLoudness, useChoices } from './choice';
import styles from './Master.module.css';
import { exportWords } from './words';

/** What the export sheet says of the master and of loudness, and one tap to put it right. */
export function ExportLoudness({
  what,
  saved,
  ready,
  onChoose,
}: {
  what: 'song' | 'tracks';
  /** A file has just been made. */
  saved: boolean;
  ready: boolean;
  onChoose: () => void;
}) {
  const master = useTracks((state) => state.song.master);
  const loudness = useTracks((state) => state.loudness);
  const exported = useTracks((state) => state.exported);
  const choices = useChoices();
  const file = saved ? exported : null;
  const { words, offer } =
    what === 'song'
      ? exportWords({ master, loudness, file, choices })
      : { words: master.on ? ['Separate tracks are not mastered.'] : [], offer: null };

  return (
    <div className={styles.export}>
      <div role="status" className={styles.exportWords}>
        {saved && <p className={sheet.note}>Saved to your downloads.</p>}
        {ready &&
          words.map((line) => (
            <p key={line} className={sheet.note}>
              {line}
            </p>
          ))}
        {!ready && <Why />}
      </div>
      {offer && (
        <WordButton
          enabled={ready}
          onClick={() => {
            onChoose();
            void chooseLoudness(offer.id);
          }}
        >
          {offer.label}
        </WordButton>
      )}
    </div>
  );
}

function Why() {
  const recording = useTracks((state) => state.recording !== 'off');
  return (
    <p className={sheet.note}>
      {recording ? 'Stop recording to export the song.' : 'There is nothing in the song yet.'}
    </p>
  );
}
