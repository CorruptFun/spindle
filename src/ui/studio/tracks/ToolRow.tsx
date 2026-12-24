import { useTracks } from '@/state/tracks';
import type { SnapUnit } from '@/studio/tracks/types';
import { useChosenRecording } from './ClipSheet';
import { Cap } from './controls';
import { AutomationCap, LineTools } from './LineTools';
import type { SheetName } from './TracksView';
import { useRoomy, type ScreenSize } from './use-screen-size';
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
  const rollOpen = useTracks((state) => state.openClipId !== null);
  const voiceOpen = useTracks((state) => state.voiceClipId !== null);
  const { openNotes, closeNotes, openVoice, closeVoice } = useTracks.getState();
  const recording = useChosenRecording() !== null && !still;
  const words = size !== 'phone';
  const roomy = useRoomy();
  const automation = useTracks((state) => state.automation);

  return (
    <div className={styles.row} data-size={size}>
      <div className={styles.group} role="group" aria-label="Add">
        {size === 'phone' ? (
          <Cap
            icon="add"
            label="Add to the song"
            enabled={!still}
            opensSheet
            onPress={() => onOpen('add')}
          />
        ) : (
          <>
            <Cap
              icon="loop"
              label="Add a loop"
              word={roomy ? 'Loop' : undefined}
              enabled={!still}
              opensSheet
              onPress={() => onOpen('loops')}
            />
            <Cap
              icon="import"
              label="Import a file"
              word={roomy ? 'Import' : undefined}
              enabled={!still}
              onPress={() => void importFiles()}
            />
            <Cap
              icon="recordings"
              label="Recordings"
              word={size === 'wide' ? 'Recordings' : undefined}
              enabled={!still}
              opensSheet
              onPress={() => onOpen('recordings')}
            />
          </>
        )}
      </div>
      <AutomationCap size={size} />
      {automation !== null && <LineTools param={automation} size={size} />}
      <div
        className={styles.group}
        role="group"
        aria-label="Chosen clip"
        hidden={automation !== null}
      >
        <Cap
          icon="notes"
          label="Notes"
          word={words ? 'Notes' : undefined}
          pressed={rollOpen || voiceOpen}
          enabled={rollOpen || voiceOpen || !still}
          onPress={() => {
            if (rollOpen) closeNotes();
            else if (voiceOpen) closeVoice();
            // Of a recording, the notes that were sung in it.
            else if (recording) openVoice();
            else openNotes();
          }}
        />
        <Cap
          icon="clip"
          label="Clip"
          word={size === 'wide' ? 'Clip' : undefined}
          enabled={recording}
          opensSheet
          onPress={() => onOpen('clip')}
        />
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
  return <Pick label="Snap" options={SNAPS} value={snap} onChange={setSnap} />;
}

interface PickOption<T extends string> {
  readonly value: T;
  readonly name: string;
}

interface PickProps<T extends string> {
  label: string;
  options: readonly PickOption<T>[];
  /** More of them, under a name for each lot. */
  groups?: readonly { readonly name: string; readonly options: readonly PickOption<T>[] }[];
  value: T;
  onChange: (value: T) => void;
  /** Room for a name rather than a word. */
  wide?: boolean;
  enabled?: boolean;
}

/** One of a list, in a window with its label printed over it. */
export function Pick<T extends string>({
  label,
  options,
  groups = [],
  value,
  onChange,
  wide = false,
  enabled = true,
}: PickProps<T>) {
  return (
    <label className={styles.snap} data-wide={wide}>
      <span className={styles.label}>{label}</span>
      <select
        className={styles.select}
        value={value}
        disabled={!enabled}
        onChange={(event) => {
          onChange(event.currentTarget.value as T);
          // Give the keyboard back, so that Space plays instead of opening the list again.
          event.currentTarget.blur();
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.name}
          </option>
        ))}
        {groups.map((group) => (
          <optgroup key={group.name} label={group.name}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
