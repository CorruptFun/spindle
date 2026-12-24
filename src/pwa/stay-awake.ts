import { useTracks } from '@/state/tracks';

/**
 * Keep the screen on while something is being recorded. A tablet that switches
 * itself off because nobody touches it takes the microphone away with it.
 */
export function stayAwake(): void {
  const wakeLock = (navigator as Partial<Navigator>).wakeLock;
  if (!wakeLock) return;
  let lock: Promise<WakeLockSentinel | null> | null = null;

  const update = () => {
    const wanted = useTracks.getState().recording !== 'off';
    if (wanted && !lock && document.visibilityState === 'visible') {
      // Refused when the battery is low: then it goes dark as it always did.
      const asked = wakeLock.request('screen').catch(() => null);
      lock = asked;
      void asked.then((held) => {
        // The browser lets go by itself when the app is put away.
        held?.addEventListener('release', () => {
          if (lock === asked) lock = null;
        });
      });
    } else if (!wanted && lock) {
      void lock.then((held) => held?.release());
      lock = null;
    }
  };
  useTracks.subscribe((now, before) => {
    if (now.recording !== before.recording) update();
  });
  document.addEventListener('visibilitychange', update);
}
