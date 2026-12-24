import { useEffect, useState } from 'react';
import { useTracks } from '@/state/tracks';
import { dbToGain } from '@/lib/audio-math';
import { LevelMeter } from '@/ui/components/LevelMeter';
import { meterPosition } from '@/ui/components/meter-ballistics';
import styles from './InputLevel.module.css';
import { ADVICE, createLevelJudge, HIGH_DB, LOW_DB, type LevelWord } from './level-advice';

const percent = (db: number) => `${(100 * meterPosition(dbToGain(db))).toFixed(1)}%`;

/** What the microphone hears, where that should be, and what to do about it when it is not. */
export function InputLevel() {
  const read = useTracks((state) => state.readInputLevel);
  const [word, setWord] = useState<LevelWord>('waiting');

  useEffect(() => {
    const { hear } = createLevelJudge();
    let frame = 0;
    const tick = (now: number) => {
      // The same word again is no news to React.
      setWord(hear(read(), now));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [read]);

  const { word: said, advice } = ADVICE[word];
  return (
    <div className={styles.level}>
      <LevelMeter read={read} label="Input level" orientation="horizontal" />
      <div className={styles.scale} aria-hidden="true">
        <span
          className={styles.good}
          data-there={word === 'good'}
          style={{ left: percent(LOW_DB), width: `calc(${percent(HIGH_DB)} - ${percent(LOW_DB)})` }}
        >
          Good
        </span>
      </div>
      <p className={styles.words} role="status">
        <strong className={styles.word} data-word={word}>
          {said}
        </strong>{' '}
        {advice}
      </p>
    </div>
  );
}
