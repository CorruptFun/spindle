import { useCallback, useRef } from 'react';
import { useTracks } from '@/state/tracks';
import { BEATS_PER_BAR } from '@/studio/tracks/types';
import { Cap } from './controls';
import { formatPosition } from './geometry';
import { Icon } from './icons';
import { MasterCap } from './master/MasterCap';
import { SnapPicker } from './ToolRow';
import { Tempo } from './Tempo';
import type { SheetName } from './TracksView';
import { usePlayhead } from './use-playhead';
import type { ScreenSize } from './use-screen-size';
import { ViewSwitch } from './ViewSwitch';
import styles from './TracksBar.module.css';

interface TracksBarProps {
  size: ScreenSize;
  onOpen: (sheet: SheetName) => void;
}

/** The transport and what belongs to the whole song. One line on a wide screen, two or three on a smaller one. */
export function TracksBar({ size, onOpen }: TracksBarProps) {
  const exporting = useTracks((state) => state.exporting);
  const microphone = useTracks((state) => state.microphone);

  const input = (
    <Cap
      icon="input"
      label="Input and timing"
      pressed={undefined}
      opensSheet
      busy={microphone === 'asking'}
      onPress={() => onOpen('input')}
    />
  );
  const exportCap = (
    <Cap
      icon="export"
      label="Export the song as a file"
      word={size === 'wide' ? 'Export' : undefined}
      opensSheet
      busy={exporting !== false}
      onPress={() => onOpen('export')}
    />
  );

  if (size === 'phone') {
    return (
      <div className={styles.bar} data-size={size}>
        <div className={styles.line}>
          <ViewSwitch />
          <SongName onOpen={onOpen} />
          <MasterCap onPress={() => onOpen('master')} />
          {exportCap}
        </div>
        <div className={styles.line}>
          <Transport />
          <History />
        </div>
        <div className={styles.line}>
          <Position />
          <Tempo />
          <SnapPicker />
          {input}
        </div>
      </div>
    );
  }

  const song = (
    <div className={styles.group}>
      <ViewSwitch />
      <SongName onOpen={onOpen} />
    </div>
  );
  const transport = (
    <div className={styles.group} data-place="middle">
      <Transport />
      <Position />
      <Tempo />
    </div>
  );
  const rest = (
    <div className={styles.group} data-place="end">
      <History />
      {input}
      <MasterCap word={size === 'wide' ? 'Master' : undefined} onPress={() => onOpen('master')} />
      {exportCap}
    </div>
  );

  return (
    <div className={styles.bar} data-size={size}>
      {size === 'wide' ? (
        <div className={styles.line}>
          {song}
          {transport}
          {rest}
        </div>
      ) : (
        <>
          <div className={styles.line}>
            {song}
            {rest}
          </div>
          <div className={styles.line}>{transport}</div>
        </>
      )}
    </div>
  );
}

function SongName({ onOpen }: { onOpen: (sheet: SheetName) => void }) {
  const name = useTracks((state) => state.song.name);
  return (
    <button
      type="button"
      className={styles.song}
      aria-label={`${name}. Songs`}
      aria-haspopup="dialog"
      onClick={() => onOpen('songs')}
    >
      <span className={styles.songName}>{name}</span>
      <span className={styles.more}>
        <Icon name="more" />
      </span>
    </button>
  );
}

function Transport() {
  const playing = useTracks((state) => state.playing);
  const recording = useTracks((state) => state.recording);
  const cycle = useTracks((state) => state.song.cycle);
  const click = useTracks((state) => state.click);
  const togglePlay = useTracks((state) => state.togglePlay);
  const toggleRecord = useTracks((state) => state.toggleRecord);
  const setCursor = useTracks((state) => state.setCursor);
  const setCycle = useTracks((state) => state.setCycle);
  const setClick = useTracks((state) => state.setClick);
  const busy = recording !== 'off';

  const toggleCycle = () => {
    if (cycle.end > cycle.start) {
      setCycle({ ...cycle, on: !cycle.on });
      return;
    }
    // Nothing marked yet: four bars from the bar the cursor is in.
    const start = Math.floor(useTracks.getState().cursor / BEATS_PER_BAR) * BEATS_PER_BAR;
    setCycle({ on: true, start, end: start + 4 * BEATS_PER_BAR });
  };

  return (
    <div className={styles.caps} role="group" aria-label="Transport">
      <Cap icon="back" label="Back to the start" enabled={!busy} onPress={() => setCursor(0)} />
      <Cap
        icon={playing || busy ? 'stop' : 'play'}
        label="Play the song"
        look="main"
        pressed={playing || busy}
        onPress={togglePlay}
      />
      <Cap
        icon="record"
        label="Record"
        look="record"
        pressed={busy}
        busy={busy && recording !== 'on'}
        onPress={toggleRecord}
      />
      <Cap icon="cycle" label="Repeat the marked bars" pressed={cycle.on} onPress={toggleCycle} />
      <Cap icon="click" label="Click" pressed={click} onPress={() => setClick(!click)} />
    </div>
  );
}

function History() {
  const canUndo = useTracks((state) => state.canUndo && state.recording === 'off');
  const canRedo = useTracks((state) => state.canRedo && state.recording === 'off');
  const undo = useTracks((state) => state.undo);
  const redo = useTracks((state) => state.redo);
  return (
    <div className={styles.caps} role="group" aria-label="History">
      <Cap icon="undo" label="Undo" enabled={canUndo} onPress={undo} />
      <Cap icon="redo" label="Redo" enabled={canRedo} onPress={redo} />
    </div>
  );
}

/** Where the song is, in bars and beats. Written straight to the page. */
function Position() {
  const textRef = useRef<HTMLSpanElement>(null);
  const write = useCallback((beat: number) => {
    const text = formatPosition(beat);
    if (textRef.current && textRef.current.textContent !== text) textRef.current.textContent = text;
  }, []);
  usePlayhead(write);

  return (
    <div className={styles.position} role="timer" aria-live="off" aria-label="Bar and beat">
      <span ref={textRef} className={styles.number} />
    </div>
  );
}
