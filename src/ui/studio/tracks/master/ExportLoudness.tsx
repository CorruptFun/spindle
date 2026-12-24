import { useTracks } from '@/state/tracks';
import { WordButton } from '../controls';
import sheet from '../sheets.module.css';
import { chooseLoudness, useRemembered } from './choice';
import styles from './Master.module.css';
import { peakWords, readingWords } from './words';

/** What the export sheet says of the master and of loudness. */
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
  const songId = useTracks((state) => state.song.id);
  const loudness = useTracks((state) => state.loudness);
  const exported = useTracks((state) => state.exported);
  const choice = useRemembered((state) => state.choices[songId]) ?? null;

  if (what === 'tracks') {
    return master.on ? <p className={sheet.note}>Separate tracks are not mastered.</p> : null;
  }
  const file = saved ? exported : null;
  const known = file ?? (master.on ? loudness : null);
  return (
    <div className={styles.export}>
      <div role="status">
        {master.on && <p className={sheet.note}>The master is on: the file is made with it.</p>}
        {known && (
          <p className={sheet.note}>
            {file ? 'The file is' : 'The song is'} {readingWords(known, choice)}.{' '}
            {peakWords(known, master)}.
          </p>
        )}
      </div>
      {!master.on && (
        <div>
          <WordButton
            enabled={ready}
            onClick={() => {
              onChoose();
              void chooseLoudness('streaming');
            }}
          >
            Make it loud enough for streaming
          </WordButton>
        </div>
      )}
    </div>
  );
}
