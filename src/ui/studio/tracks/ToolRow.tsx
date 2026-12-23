import { useTracks } from '@/state/tracks';
import type { SnapUnit } from '@/studio/tracks/types';
import { Cap } from './controls';
import type { SheetName } from './TracksView';
import type { ScreenSize } from './use-screen-size';
import styles from './ToolRow.module.css';

interface ToolRowProps {
  size: ScreenSize;
  onOpen: (sheet: SheetName) => void;
  onZoom: (direction: -1 | 1) => void;
}

/** What goes into the song, what can be done to the chosen clip, and how the timeline is looked at. */
export function ToolRow({ size, onOpen, onZoom }: ToolRowProps) {
  // Clips stay as they are while recording: the take has its place among them.
  const still = useTracks((state) => state.recording !== 'off');
  const chosen = useTracks((state) => state.selectedClipId !== null) && !still;
  const importFiles = useTracks((state) => state.importFiles);
  const splitSelected = useTracks((state) => state.splitSelected);
  const duplicateSelected = useTracks((state) => state.duplicateSelected);
  const deleteSelected = useTracks((state) => state.deleteSelected);
  const words = size !== 'phone';

  return (
    <div className={styles.row} data-size={size}>
      <div className={styles.group} role="group" aria-label="Add">
        <Cap
          icon="loop"
          label="Add a loop"
          word={words ? 'Loop' : undefined}
          enabled={!still}
          opensSheet
          onPress={() => onOpen('loops')}
        />
        <Cap
          icon="import"
          label="Import a file"
          word={words ? 'Import' : undefined}
          enabled={!still}
          onPress={() => void importFiles()}
        />
        <Cap
          icon="recordings"
          label="Recordings"
          word={words ? 'Recordings' : undefined}
          enabled={!still}
          opensSheet
          onPress={() => onOpen('recordings')}
        />
      </div>
      <div className={styles.group} role="group" aria-label="Chosen clip">
        <Cap icon="split" label="Split at the playhead" enabled={chosen} onPress={splitSelected} />
        <Cap icon="duplicate" label="Duplicate" enabled={chosen} onPress={duplicateSelected} />
        <Cap icon="bin" label="Delete" enabled={chosen} onPress={deleteSelected} />
      </div>
      {size !== 'phone' && (
        <div className={styles.group} data-place="end">
          <SnapPicker />
          <ZoomCaps onZoom={onZoom} />
        </div>
      )}
    </div>
  );
}

export function ZoomCaps({ onZoom }: { onZoom: (direction: -1 | 1) => void }) {
  return (
    <div className={styles.group} role="group" aria-label="Zoom">
      <Cap icon="zoom-out" label="Zoom out" onPress={() => onZoom(-1)} />
      <Cap icon="zoom-in" label="Zoom in" onPress={() => onZoom(1)} />
    </div>
  );
}

const SNAPS: readonly { value: SnapUnit; name: string }[] = [
  { value: 'bar', name: 'Bar' },
  { value: 'beat', name: 'Beat' },
  { value: 'step', name: '1/16' },
  { value: 'off', name: 'Off' },
];

/** The grid that clips and the cursor land on. */
export function SnapPicker() {
  const snap = useTracks((state) => state.snap);
  const setSnap = useTracks((state) => state.setSnap);
  return (
    <label className={styles.snap}>
      <span className={styles.label}>Snap</span>
      <select
        className={styles.select}
        value={snap}
        onChange={(event) => {
          setSnap(event.currentTarget.value as SnapUnit);
          // Give the keyboard back, so that Space plays instead of opening the list again.
          event.currentTarget.blur();
        }}
      >
        {SNAPS.map(({ value, name }) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
