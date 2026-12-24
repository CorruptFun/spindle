import { useTracks } from '@/state/tracks';
import type { AudioTrack } from '@/studio/tracks/types';
import mixer from './Mixer.module.css';
import { SwitchedSection } from './sheet-parts';
import sheet from './sheets.module.css';
import { Slide } from './Slide';
import { sayPercent } from './tapers';
import { Working } from './Working';

/** Takes out what goes on behind a voice. */
export function CleanSection({ track }: { track: AudioTrack }) {
  const setClean = useTracks((state) => state.setClean);
  const { id, name, clean } = track;
  return (
    <SwitchedSection
      heading="Clean"
      name={`Clean ${name}`}
      on={clean.on}
      onChange={(on) => setClean(id, { on })}
      state={
        <span className={mixer.working}>
          <Working trackId={id} part={clean.on} quiet />
        </span>
      }
      off={<p className={sheet.note}>Takes out hiss, hum and other steady noise.</p>}
    >
      <Slide
        label="Amount"
        name={`Amount of cleaning, ${name}`}
        value={clean.amount}
        say={sayPercent}
        ends={['A little', 'A lot']}
        onChange={(amount) => setClean(id, { amount })}
      />
    </SwitchedSection>
  );
}
