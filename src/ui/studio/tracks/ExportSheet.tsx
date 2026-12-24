import { useState } from 'react';
import type { DeckId } from '@/engine/core/types';
import { useBooth } from '@/state/booth';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { Busy } from './Busy';
import { Segments, WordButton } from './controls';
import { ExportLoudness } from './master/ExportLoudness';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface SheetProps {
  open: boolean;
  onClose: () => void;
}

/** The song taken out of the Studio: as a file, as a file for each track, or onto a deck. */
export function ExportSheet({ open, onClose }: SheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Export">
      <Export />
    </Sheet>
  );
}

const WHAT = [
  { value: 'song', name: 'The song' },
  { value: 'tracks', name: 'Each track on its own' },
] as const;
const RATES = [
  { value: 44100, name: '44.1 kHz' },
  { value: 48000, name: '48 kHz' },
] as const;
const DEPTHS = [
  { value: 24, name: '24-bit' },
  { value: 16, name: '16-bit' },
] as const;
const DECKS: readonly DeckId[] = ['A', 'B'];

const BUSY = {
  song: 'Making the file',
  tracks: 'Making the files',
  project: 'Working on the song file',
  deck: 'Getting the song ready for the deck',
  loudness: 'Measuring how loud the song is',
} as const;

function Export() {
  const exporting = useTracks((state) => state.exporting);
  const recording = useTracks((state) => state.recording !== 'off');
  const empty = useTracks((state) => state.song.tracks.every((track) => track.clips.length === 0));
  const exportSong = useTracks((state) => state.exportSong);
  const sendToDeck = useTracks((state) => state.sendToDeck);
  const playing = useBooth((state) => state.playing);
  const onDecks = useBooth((state) => state.tracks);
  const [what, setWhat] = useState<'song' | 'tracks'>(exporting === 'tracks' ? 'tracks' : 'song');
  const [sampleRate, setSampleRate] = useState<44100 | 48000>(44100);
  const [bits, setBits] = useState<16 | 24>(24);
  const [saved, setSaved] = useState(false);
  /** A deck that is playing, asked about before what is on it is replaced. */
  const [asking, setAsking] = useState<DeckId | null>(null);

  const ready = !empty && !recording;

  const start = async () => {
    setSaved(false);
    setAsking(null);
    setSaved(await exportSong({ sampleRate, bits, what }));
  };

  const send = (deck: DeckId) => {
    setSaved(false);
    if (playing[deck] && asking !== deck) {
      setAsking(deck);
      return;
    }
    setAsking(null);
    void sendToDeck(deck);
  };

  return (
    <div className={styles.stack}>
      <SheetNotice />
      <div>
        <span className={styles.label}>What</span>
        <Segments
          label="What"
          options={WHAT}
          value={what}
          onChange={(value) => {
            setWhat(value);
            setSaved(false);
          }}
          enabled={!exporting}
        />
        {what === 'tracks' && (
          <p className={styles.note}>
            A 32-bit WAV of every track you can hear, in one zip. For Logic, Pro Tools, or a friend
            who mixes.
          </p>
        )}
      </div>
      {/* Side by side where there is room, so that the button stays in sight on a low screen. */}
      <div className={styles.choices}>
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
        {what === 'song' && (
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
        )}
        {!exporting && (
          <WordButton strong enabled={ready} onClick={() => void start()}>
            {what === 'song' ? 'Export WAV' : 'Export tracks'}
          </WordButton>
        )}
      </div>
      {exporting ? (
        <Busy label={BUSY[exporting]} />
      ) : (
        <>
          <p className={styles.note} role="status">
            {saved ? 'Saved to your downloads.' : empty ? 'There is nothing in the song yet.' : ''}
          </p>
          <ExportLoudness
            what={what}
            saved={saved}
            ready={ready}
            onChoose={() => setSaved(false)}
          />
          <div>
            <span className={styles.label}>Onto a turntable</span>
            <div className={styles.line}>
              {DECKS.map((deck) => (
                <WordButton key={deck} enabled={ready} onClick={() => send(deck)}>
                  {asking === deck ? `Replace on deck ${deck}` : `Deck ${deck}`}
                </WordButton>
              ))}
            </div>
            <p className={styles.note} role="status">
              {asking
                ? `Deck ${asking} is playing “${onDecks[asking]?.title ?? 'a song'}”. Press again to stop it and put your song there.`
                : 'The song as it sounds now, to play and scratch in Decks.'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
