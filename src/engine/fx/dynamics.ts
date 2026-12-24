/**
 * The four things that follow how loud a track is, one after another: gate,
 * de-esser, compressor and drive. This is what runs on the audio thread. Pure,
 * no Web Audio, nothing allocated per block, and none of them adds a delay.
 *
 * One that is off is not there: it costs nothing and changes not a bit. It
 * comes and goes gradually while the others carry on.
 */
import {
  compressBlock,
  compressorIsIdle,
  createCompressorState,
  setCompressor,
  type CompressorState,
} from './compressor';
import {
  createDeEsserState,
  deEssBlock,
  deEsserIsIdle,
  setDeEsser,
  type DeEsserState,
} from './de-esser';
import { createDriveState, driveBlock, driveIsIdle, setDrive, type DriveState } from './drive';
import { createGateState, gateBlock, gateIsIdle, setGate, type GateState } from './gate';
import type { Dynamics } from './protocol';
import type { Compressor, Drive } from './types';

/** After this long without any sound the filters have nothing left to say. */
const RUNG_OUT_SEC = 0.5;

export interface DynamicsState {
  readonly gate: GateState;
  readonly deEsser: DeEsserState;
  readonly compressor: CompressorState;
  readonly drive: DriveState;
  readonly rungOut: number;
  /** For how many samples there has been nothing at all. */
  silentFor: number;
}

/** The compressor is there whenever some of it is mixed in, the drive whenever it is turned up. */
const compressorFor = (settings: Compressor): Compressor =>
  settings.on ? settings : { ...settings, mix: 0 };
const amountFor = ({ on, amount }: Drive): number => (on ? amount : 0);

export function createDynamicsState(sampleRate: number, settings: Dynamics): DynamicsState {
  return {
    gate: createGateState(sampleRate, settings.gate),
    deEsser: createDeEsserState(sampleRate, settings.deEsser),
    compressor: createCompressorState(sampleRate, compressorFor(settings.compressor)),
    drive: createDriveState(sampleRate, amountFor(settings.drive)),
    rungOut: RUNG_OUT_SEC * sampleRate,
    silentFor: 0,
  };
}

/** Any time, while it sounds. Changes are gradual. */
export function setDynamics(state: DynamicsState, settings: Dynamics): void {
  setGate(state.gate, settings.gate);
  setDeEsser(state.deEsser, settings.deEsser);
  setCompressor(state.compressor, compressorFor(settings.compressor));
  setDrive(state.drive, amountFor(settings.drive));
}

/**
 * Work on `frames` samples of `in`. `key` is what the gate listens to: the
 * track before its equaliser, so that turning a knob there does not move the
 * place where it opens. The outputs may be the inputs.
 */
export function dynamicsBlock(
  state: DynamicsState,
  keyLeft: Float32Array,
  keyRight: Float32Array,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
): void {
  const { gate, deEsser, compressor, drive } = state;
  // Where the sound is by now.
  let left = inLeft;
  let right = inRight;
  if (!gateIsIdle(gate)) {
    gateBlock(gate, keyLeft, keyRight, left, right, outLeft, outRight, frames);
    left = outLeft;
    right = outRight;
  }
  state.silentFor = isSilent(left, right, frames) ? state.silentFor + frames : 0;
  const rings = state.silentFor < state.rungOut;
  if (rings && !deEsserIsIdle(deEsser)) {
    deEssBlock(deEsser, left, right, outLeft, outRight, frames);
    left = outLeft;
    right = outRight;
  }
  if (!compressorIsIdle(compressor)) {
    compressBlock(compressor, left, right, outLeft, outRight, frames);
    left = outLeft;
    right = outRight;
  }
  if (rings && !driveIsIdle(drive)) {
    driveBlock(drive, left, right, outLeft, outRight, frames);
    left = outLeft;
    right = outRight;
  }
  if (left === outLeft) return;
  for (let i = 0; i < frames; i += 1) {
    outLeft[i] = left[i]!;
    outRight[i] = right[i]!;
  }
}

function isSilent(left: Float32Array, right: Float32Array, frames: number): boolean {
  for (let i = 0; i < frames; i += 1) if (left[i] !== 0 || right[i] !== 0) return false;
  return true;
}
