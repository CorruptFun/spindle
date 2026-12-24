import { clamp } from '@/lib/audio-math';
import { MIN_BPM } from '../sequencer/types';
import { isFresh } from './Switch';
import { MAX_REPEATS } from './types';

/** Four beats at the slowest tempo there is. */
const MAX_BEATS = 4;
const LONGEST_SEC = (MAX_BEATS * 60) / MIN_BPM;
/** Each time round is a little duller, as on a tape. */
const DULL_HZ = 5000;
const NO_BUMP_DB = 20 * Math.log10(Math.SQRT1_2);
/** The two sides are turned about each other a little around these, which makes the echo wider, not later. */
const WIDE_HZ = [500, 900] as const;
/** Same smoothing as the mixer's faders. */
const SMOOTHING_SECONDS = 0.008;
/** The echo goes quiet, moves, and comes back. */
const MOVE_FADE_SECONDS = 0.004;
const MOVE_AFTER_SEC = 0.03;

/**
 * How many frames later than asked for sound comes back round a loop of nodes.
 * In Chrome and Safari that is one block of 128 in every round, which after a
 * few repeats is an echo behind the beat; in Firefox, and by the letter of the
 * specification, it is nothing. So it is measured, once.
 */
let lateFrames = 128;
let measuring: Promise<void> | null = null;

export function measureLoop(): Promise<void> {
  measuring ??= roundTheLoop().then(
    (frames) => {
      lateFrames = frames;
    },
    () => undefined,
  );
  return measuring;
}

async function roundTheLoop(): Promise<number> {
  const rate = 48000;
  const wait = 256;
  const context = new OfflineAudioContext(1, 1024, rate);
  const click = context.createBufferSource();
  click.buffer = context.createBuffer(1, 1, rate);
  click.buffer.getChannelData(0)[0] = 1;
  const delay = context.createDelay(1);
  delay.delayTime.value = wait / rate;
  const repeat = context.createGain();
  repeat.gain.value = 0.5;
  click.connect(delay).connect(context.destination);
  delay.connect(repeat).connect(delay);
  click.start();
  const heard = (await context.startRendering()).getChannelData(0);
  const second = heard.findIndex((v, i) => i > wait + 1 && Math.abs(v) > 0.25);
  return second < 0 ? lateFrames : Math.max(0, second - wait * 2);
}

/** The song's one delay. Tracks send to `input`; what comes out is only the echoes. */
export class Echo {
  readonly input: GainNode;
  readonly output: ChannelMergerNode;

  private readonly context: BaseAudioContext;
  /** On the way to the first echo, and from each echo to the next. */
  private readonly first: DelayNode;
  private readonly again: DelayNode;
  /** Shut while the times change. Inside the loop, or the jump would go round and round. */
  private readonly gate: GainNode;
  private readonly repeats: GainNode;
  private readonly nodes: AudioNode[];
  private seconds: number;

  constructor(context: BaseAudioContext, seconds: number, repeats: number) {
    this.context = context;
    this.input = context.createGain();
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.input.channelInterpretation = 'speakers';
    this.seconds = within(seconds);
    this.first = context.createDelay(LONGEST_SEC + 0.1);
    this.again = context.createDelay(LONGEST_SEC + 0.1);
    this.first.delayTime.value = this.seconds;
    this.again.delayTime.value = this.seconds - this.lateSec();
    this.gate = context.createGain();
    const dull = context.createBiquadFilter();
    dull.type = 'lowpass';
    dull.frequency.value = DULL_HZ;
    dull.Q.value = NO_BUMP_DB;
    this.repeats = context.createGain();
    this.repeats.gain.value = clamp(repeats, 0, MAX_REPEATS);
    this.input.connect(this.first).connect(this.gate).connect(dull);
    dull.connect(this.repeats).connect(this.again).connect(this.gate);
    const assumed = lateFrames;
    void measureLoop().then(() => {
      if (lateFrames !== assumed) this.move();
    });

    const split = context.createChannelSplitter(2);
    this.output = context.createChannelMerger(2);
    const sides = WIDE_HZ.map((hz, side) => {
      const turn = context.createBiquadFilter();
      turn.type = 'allpass';
      turn.frequency.value = hz;
      turn.Q.value = 0.5;
      split.connect(turn, side);
      turn.connect(this.output, 0, side);
      return turn;
    });
    dull.connect(split);
    this.nodes = [
      this.input,
      this.first,
      this.again,
      this.gate,
      dull,
      this.repeats,
      split,
      ...sides,
      this.output,
    ];
  }

  setSeconds(seconds: number): void {
    const wanted = within(seconds);
    if (wanted === this.seconds) return;
    this.seconds = wanted;
    this.move();
  }

  setRepeats(repeats: number): void {
    const { gain } = this.repeats;
    const wanted = clamp(repeats, 0, MAX_REPEATS);
    if (isFresh(this.context)) gain.value = wanted;
    else gain.setTargetAtTime(wanted, this.context.currentTime, SMOOTHING_SECONDS);
  }

  dispose(): void {
    for (const node of this.nodes) node.disconnect();
  }

  private lateSec(): number {
    return lateFrames / this.context.sampleRate;
  }

  private move(): void {
    const times = [
      [this.first.delayTime, this.seconds],
      [this.again.delayTime, this.seconds - this.lateSec()],
    ] as const;
    if (isFresh(this.context)) {
      for (const [param, seconds] of times) param.value = seconds;
      return;
    }
    // Sliding there would bend the pitch of everything on its way through. While the tempo is
    // being dragged the echo stays shut, and moves once when that is over.
    const now = this.context.currentTime;
    const at = now + MOVE_AFTER_SEC;
    const { gain } = this.gate;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0, now, MOVE_FADE_SECONDS);
    for (const [param, seconds] of times) {
      param.cancelScheduledValues(now);
      param.setValueAtTime(seconds, at);
    }
    gain.setTargetAtTime(1, at, MOVE_FADE_SECONDS);
  }
}

function within(seconds: number): number {
  return Number.isFinite(seconds) ? clamp(seconds, 0.01, LONGEST_SEC) : LONGEST_SEC;
}
