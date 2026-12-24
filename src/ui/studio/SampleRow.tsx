import { useRef } from 'react';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { BankPicker } from './BankPicker';
import { Listening } from './Listening';
import { placeName } from './pad-names';
import { SampleButton } from './SampleButton';
import styles from './SampleRow.module.css';
import { useSamplerView } from './sampler-view';
import { Cap } from './tracks/controls';
import { useNamedPads, useShownBank } from './use-named-pads';

/**
 * The person's own sounds, beside the pads: which bank is shown, what the
 * chosen pad sounds like, and the button that records a new one. What listens
 * takes the place of the rest, so that Stop is where Sample was.
 */
export function SampleRow() {
  const bank = useShownBank();
  const setBank = useStudio((state) => state.setBank);
  const pad = useStudio((state) => state.selectedPad);
  const recordingPad = usePads((state) => state.recordingPad);
  const fresh = useSamplerView((state) => state.fresh === pad);
  const show = useSamplerView((state) => state.show);
  const name = useNamedPads()[pad]?.name ?? '';
  const recording = recordingPad !== null;
  const button = useRef<HTMLButtonElement>(null);

  return (
    <div className={styles.row}>
      <div className={styles.rest}>
        {recording && <Listening onCancel={() => button.current?.focus()} />}
        <div className={styles.keys} data-away={recording}>
          <span className={styles.label} aria-hidden="true">
            Bank
          </span>
          <BankPicker bank={bank} onPick={setBank} />
          <span className={styles.change}>
            <Cap
              icon="pad"
              label={`Change the sound of ${name}`}
              word="Change"
              look={fresh ? 'strong' : 'plain'}
              opensSheet
              onPress={() => show('pad')}
            />
          </span>
        </div>
      </div>
      <SampleButton ref={button} />
      <span className={styles.said} role="status">
        {recording && `Recording for ${placeName(recordingPad)}`}
        {fresh && `${name} is on ${placeName(pad)}`}
      </span>
    </div>
  );
}
