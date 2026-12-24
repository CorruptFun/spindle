import { useTracks } from '@/state/tracks';
import { Cap } from '../controls';

/** The way to the master, in the transport's bar. A light cap while it is on. */
export function MasterCap({ word, onPress }: { word?: string; onPress: () => void }) {
  const on = useTracks((state) => state.song.master.on);
  const busy = useTracks((state) => state.exporting === 'loudness');
  return (
    <Cap
      icon="master"
      label={on ? 'Master, on' : 'Master, off'}
      word={word}
      look={on ? 'strong' : 'plain'}
      opensSheet
      busy={busy}
      onPress={onPress}
    />
  );
}
