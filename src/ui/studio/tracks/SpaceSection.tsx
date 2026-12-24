import { useId } from 'react';
import { MAX_REPEATS, REVERBS, type ReverbKind } from '@/engine/fx/types';
import { useTracks } from '@/state/tracks';
import { Segments } from './controls';
import styles from './Mixer.module.css';
import { Fold } from './Folds';
import sheet from './sheets.module.css';
import { Slide, SlideRow } from './Slide';
import { delayName, delayTimes, sayPercent } from './tapers';

const KINDS: Record<ReverbKind, string> = { room: 'Room', plate: 'Plate', hall: 'Hall' };

/** The one reverb and the one delay that every track sends to. */
export function SpaceKnobs() {
  const space = useTracks((state) => state.song.space);
  const setSpace = useTracks((state) => state.setSpace);
  const timeId = useId();
  const times = delayTimes(space.delayBeats);
  const time = times.find(({ name }) => name === delayName(space.delayBeats));

  return (
    <>
      <p className={sheet.note}>One reverb and one delay, shared by every track.</p>
      <div>
        <SlideRow label="Reverb">
          <span className={styles.fill}>
            <Segments
              label="Kind of reverb"
              options={REVERBS.map((value) => ({ value, name: KINDS[value] }))}
              value={space.reverb}
              onChange={(reverb) => setSpace({ reverb })}
            />
          </span>
        </SlideRow>
        <SlideRow label="Delay time" htmlFor={timeId}>
          <select
            id={timeId}
            className={`${sheet.field} ${styles.fill}`}
            value={time?.value}
            onChange={(event) => setSpace({ delayBeats: Number(event.currentTarget.value) })}
          >
            {times.map(({ value, name }) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </SlideRow>
        <Slide
          label="Repeats"
          name="Repeats of the delay"
          max={MAX_REPEATS}
          value={space.delayRepeats}
          say={sayPercent}
          onChange={(delayRepeats) => setSpace({ delayRepeats })}
        />
      </div>
    </>
  );
}

/** For a sheet that has the track's own share of them somewhere else. */
export function SpaceSection() {
  const { reverb, delayBeats } = useTracks((state) => state.song.space);
  return (
    <Fold heading="The song’s space" words={`${KINDS[reverb]}, echoes of ${delayName(delayBeats)}`}>
      <SpaceKnobs />
    </Fold>
  );
}
