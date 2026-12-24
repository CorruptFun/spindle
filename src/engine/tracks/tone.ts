import { midiToFrequency } from '@/lib/audio-math';

const LEVEL = 0.16;
const ATTACK_SEC = 0.012;
const HOLD_SEC = 0.16;
const RELEASE_SEC = 0.05;
/** A hum rather than a buzz, with enough above the note itself for a phone to play it. */
const SOFTEN_HZ = 1400;

/**
 * A short, soft tone, to hear a pitch by. Returns how to end it before its time:
 * without a click, so that the next one can begin over it.
 */
export function playTone(context: BaseAudioContext, to: AudioNode, midi: number): () => void {
  const at = context.currentTime;
  const tone = context.createOscillator();
  tone.type = 'triangle';
  tone.frequency.value = midiToFrequency(midi);
  const soft = context.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = SOFTEN_HZ;
  const level = context.createGain();
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(LEVEL, at + ATTACK_SEC);
  level.gain.setTargetAtTime(0, at + ATTACK_SEC + HOLD_SEC, RELEASE_SEC);
  tone.connect(soft).connect(level).connect(to);
  tone.start(at);
  tone.stop(at + ATTACK_SEC + HOLD_SEC + 8 * RELEASE_SEC);
  tone.onended = () => level.disconnect();
  return () => {
    const now = context.currentTime;
    level.gain.setTargetAtTime(0, now, 0.01);
    tone.stop(now + 0.08);
  };
}
