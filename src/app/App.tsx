import { useEffect } from 'react';
import { Microphone } from '@/engine/recorder';
import { useBooth } from '@/state/booth';
import { usePiano } from '@/state/piano';
import { useStudio } from '@/state/studio';
import { attachTracks, openSongs } from '@/state/tracks';
import { AppShell } from '@/ui/layouts/AppShell';

/** The songs on this device, being read. Once, however often the app is mounted. */
let songs: Promise<void> | undefined;

/**
 * Composition root. Starts the audio engine as soon as the page is up (it
 * stays silent until the first touch), hands it to the Studio and the Piano,
 * and renders the shell.
 */
export function App() {
  const boot = useBooth((state) => state.boot);
  const engine = useBooth((state) => state.engine);
  const attachStudio = useStudio((state) => state.attach);
  const attachPiano = usePiano((state) => state.attach);

  useEffect(() => {
    void boot();
    songs ??= openSongs();
  }, [boot]);

  useEffect(() => {
    if (!engine) return;
    attachStudio(engine);
    attachPiano(engine);
    // Only made ready here: the microphone is asked for when something is about to be recorded.
    attachTracks(engine, new Microphone(engine.context, engine.mixer.songInput));
  }, [engine, attachStudio, attachPiano]);

  return <AppShell />;
}
