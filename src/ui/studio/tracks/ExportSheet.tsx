import { useEffect, useRef, useState } from 'react';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { Segments, WordButton } from './controls';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface SheetProps {
  open: boolean;
  onClose: () => void;
}

/** The whole song as a WAV file. */
export function ExportSheet({ open, onClose }: SheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Export">
      <Export />
    </Sheet>
  );
}

const RATES = [
  { value: 44100, name: '44.1 kHz' },
  { value: 48000, name: '48 kHz' },
] as const;
const DEPTHS = [
  { value: 24, name: '24-bit' },
  { value: 16, name: '16-bit' },
] as const;

function Export() {
  const exporting = useTracks((state) => state.exporting);
  const recording = useTracks((state) => state.recording !== 'off');
  const empty = useTracks((state) => state.song.tracks.every((track) => track.clips.length === 0));
  const exportSong = useTracks((state) => state.exportSong);
  const cancelExport = useTracks((state) => state.cancelExport);
  const [sampleRate, setSampleRate] = useState<44100 | 48000>(44100);
  const [bits, setBits] = useState<16 | 24>(24);
  const [saved, setSaved] = useState(false);

  const start = async () => {
    setSaved(false);
    setSaved(await exportSong({ sampleRate, bits }));
  };

  return (
    <div className={styles.stack}>
      <SheetNotice />
      <div>
        <span className={styles.label}>Sample rate</span>
        <Segments
          label="Sample rate"
          options={RATES}
          value={sampleRate}
          onChange={setSampleRate}
          enabled={!exporting}
        />
      </div>
      <div>
        <span className={styles.label}>Depth</span>
        <Segments
          label="Depth"
          options={DEPTHS}
          value={bits}
          onChange={setBits}
          enabled={!exporting}
        />
      </div>
      {exporting ? (
        <>
          <Progress />
          <div className={styles.line}>
            <WordButton onClick={cancelExport}>Cancel</WordButton>
          </div>
        </>
      ) : (
        <div className={styles.line}>
          <WordButton strong enabled={!empty && !recording} onClick={() => void start()}>
            Export WAV
          </WordButton>
          <p className={styles.note} role="status">
            {saved ? 'Saved to your downloads.' : empty ? 'There is nothing in the song yet.' : ''}
          </p>
        </div>
      )}
    </div>
  );
}

/** How far along the export is. Drawn straight to the page. */
function Progress() {
  const barRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const read = useTracks((state) => state.readExportProgress);

  useEffect(() => {
    let frame = 0;
    let shown = -1;
    const tick = () => {
      const done = Math.min(1, Math.max(0, read()));
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${done.toFixed(4)})`;
      const percent = Math.round(done * 100);
      if (percent !== shown) {
        shown = percent;
        barRef.current?.setAttribute('aria-valuenow', String(percent));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [read]);

  return (
    <div
      ref={barRef}
      className={styles.progress}
      role="progressbar"
      aria-label="Export"
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div ref={fillRef} className={styles.progressFill} />
    </div>
  );
}
