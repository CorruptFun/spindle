/**
 * The gate: open while somebody sings, shut in between, so that the room is
 * not heard. Pure, no Web Audio, nothing allocated per block.
 *
 * It does not look ahead, so it adds no delay: it opens as soon as the sound
 * is loud enough, over a moment too short to swallow anything and just long
 * enough not to click. It listens to one sound and works on another, which can
 * be the same: on a track it hears the recording before the equaliser and
 * works on what comes out of it.
 *
 * A dying note crosses any line many times. So the sound has to be well below
 * the threshold, and for longer than the lowest note takes to swing, before
 * the gate begins to shut; and has to be over it again to open.
 */
import { NOT_SOUND, sound, within } from './guard';
import { GATE_RANGE, type Gate } from './types';

/** The level is looked at and the gain worked out once for this many samples, with a straight line between. */
const STEP = 4;
const OPEN_SEC = 0.0015;
/** Quieter than the threshold by this much is quiet. */
const SLACK_DB = 6;
const WAIT_SEC = 0.04;
/** What is left when the release time is over, and then nothing. */
const SHUT = 1e-3;

export interface GateState {
  readonly sampleRate: number;
  on: boolean;
  /** At this level it opens, and below the other it may shut. */
  opensAt: number;
  shutsAt: number;
  /** What is left of the gain after one step of shutting. */
  fall: number;
  open: boolean;
  /** For how many samples it has been quiet. */
  quietFor: number;
  /** The gain at the end of the last step. */
  gain: number;
}

export function createGateState(sampleRate: number, settings: Gate): GateState {
  const state: GateState = {
    sampleRate,
    on: false,
    opensAt: 0,
    shutsAt: 0,
    fall: 0,
    // Nothing has been heard yet, so it is shut.
    open: !settings.on,
    quietFor: 0,
    gain: settings.on ? 0 : 1,
  };
  setGate(state, settings);
  return state;
}

export function setGate(state: GateState, { on, thresholdDb, releaseMs }: Gate): void {
  const threshold = within(thresholdDb, GATE_RANGE.thresholdDb);
  const releaseSec = within(releaseMs, GATE_RANGE.releaseMs) / 1000;
  state.opensAt = 10 ** (threshold / 20);
  state.shutsAt = 10 ** ((threshold - SLACK_DB) / 20);
  state.fall = SHUT ** (STEP / (releaseSec * state.sampleRate));
  if (on && !state.on) state.quietFor = 0;
  state.on = on;
}

/** Whether it changes nothing, now and until it is set again. */
export function gateIsIdle({ on, gain }: GateState): boolean {
  return !on && gain === 1;
}

/** Gate `frames` samples of `in` by what is heard in `key`. The outputs may be the inputs. */
export function gateBlock(
  state: GateState,
  keyLeft: Float32Array,
  keyRight: Float32Array,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
): void {
  const { on, opensAt, shutsAt, fall, sampleRate } = state;
  const wait = WAIT_SEC * sampleRate;
  let { open, quietFor, gain } = state;

  for (let at = 0; at < frames; at += STEP) {
    const end = Math.min(at + STEP, frames);
    if (on) {
      let peak = 0;
      for (let i = at; i < end; i += 1) {
        const left = Math.abs(keyLeft[i]!);
        const right = Math.abs(keyRight[i]!);
        if (left > peak && left < NOT_SOUND) peak = left;
        if (right > peak && right < NOT_SOUND) peak = right;
      }
      quietFor = peak < shutsAt ? quietFor + end - at : 0;
      if (peak >= opensAt) open = true;
      else if (quietFor > wait) open = false;
    } else {
      open = true;
    }

    let next = gain;
    if (open && gain < 1) next = opened(gain, (end - at) / (OPEN_SEC * sampleRate));
    else if (!open && gain > 0) next = gain * fall < SHUT ? 0 : gain * fall;

    if (gain === next && (gain === 0 || gain === 1)) {
      for (let i = at; i < end; i += 1) {
        outLeft[i] = gain === 0 ? 0 : sound(inLeft[i]!);
        outRight[i] = gain === 0 ? 0 : sound(inRight[i]!);
      }
    } else {
      const step = (next - gain) / (end - at);
      for (let i = at; i < end; i += 1) {
        gain += step;
        outLeft[i] = sound(inLeft[i]!) * gain;
        outRight[i] = sound(inRight[i]!) * gain;
      }
    }
    gain = next;
  }

  state.open = open;
  state.quietFor = quietFor;
  state.gain = gain;
}

/** The gain a little further on its way up, along a curve that starts and ends level. */
function opened(gain: number, further: number): number {
  const place = (Math.asin(Math.sqrt(gain)) * 2) / Math.PI + further;
  return place < 1 ? Math.sin((place * Math.PI) / 2) ** 2 : 1;
}
