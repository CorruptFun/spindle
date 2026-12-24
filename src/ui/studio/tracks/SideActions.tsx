import { useTracks } from '@/state/tracks';
import { Cap } from './controls';

/**
 * At the foot of a sheet that stands beside the song: it goes on behind it, what
 * a knob does is heard while it moves, and every step can be taken back and
 * forth. Space and Ctrl+Z do the same: see use-tracks-keys.
 */
export function SideActions() {
  const going = useTracks((state) => state.playing || state.recording !== 'off');
  const togglePlay = useTracks((state) => state.togglePlay);
  const canUndo = useTracks((state) => state.canUndo && state.recording === 'off');
  const canRedo = useTracks((state) => state.canRedo && state.recording === 'off');
  const undo = useTracks((state) => state.undo);
  const redo = useTracks((state) => state.redo);
  return (
    <>
      <Cap
        icon={going ? 'stop' : 'play'}
        label="Play the song"
        look="main"
        pressed={going}
        onPress={togglePlay}
      />
      <div style={{ display: 'flex' }} role="group" aria-label="History">
        <Cap icon="undo" label="Undo" enabled={canUndo} onPress={undo} />
        <Cap icon="redo" label="Redo" enabled={canRedo} onPress={redo} />
      </div>
    </>
  );
}
