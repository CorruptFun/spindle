import type { RideParam } from '@/engine/fx/types';
import { useTracks } from '@/state/tracks';
import { LINES, toggleAutomation } from './automation-switch';
import { Cap } from './controls';
import { Pick } from './ToolRow';
import type { ScreenSize } from './use-screen-size';
import styles from './ToolRow.module.css';

/** The switch between working on the clips and drawing lines over them. */
export function AutomationCap({ size }: { size: ScreenSize }) {
  const on = useTracks((state) => state.automation !== null);
  const still = useTracks((state) => state.recording !== 'off');
  return (
    <Cap
      icon="automation"
      label="Automation"
      word={size === 'wide' ? 'Automation' : undefined}
      pressed={on}
      enabled={on || !still}
      onPress={toggleAutomation}
    />
  );
}

/** Which line is being drawn, and a way to take it off the chosen track. In place of the clip's tools. */
export function LineTools({ param, size }: { param: RideParam; size: ScreenSize }) {
  const showAutomation = useTracks((state) => state.showAutomation);
  const clearLine = useTracks((state) => state.clearLine);
  const removePoint = useTracks((state) => state.removePoint);
  const onPoint = useTracks((state) => state.selectedPoint !== null);
  const still = useTracks((state) => state.recording !== 'off');
  const track = useTracks((state) =>
    state.song.tracks.find((each) => each.id === state.selectedTrackId),
  );
  const line = LINES.find((each) => each.value === param)?.name.toLowerCase();
  return (
    <div className={styles.group} data-lines="" role="group" aria-label="Automation line">
      <Pick label="Line" options={LINES} value={param} onChange={showAutomation} />
      <Cap
        icon="bin"
        label={
          onPoint
            ? 'Delete the chosen point'
            : track
              ? `Clear the ${line} line of ${track.name}`
              : 'Clear the line of a track'
        }
        word={size === 'phone' ? undefined : onPoint ? 'Point' : 'Clear'}
        enabled={!still && (track?.automation[param]?.length ?? 0) > 0}
        onPress={() => {
          if (onPoint) removePoint();
          else if (track) clearLine(track.id);
        }}
      />
    </div>
  );
}
