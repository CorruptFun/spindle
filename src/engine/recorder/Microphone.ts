import { peakOf } from '../mixer/levels';
import workletUrl from '../worklets/capture.worklet.ts?worker&url';
import { CAPTURE_PROCESSOR, type CaptureCommand, type CaptureMessage } from './protocol';
import { clickWave, MAX_ROUND_TRIP_SEC, measureRoundTrip } from './timing';
import {
  MicrophoneError,
  type CaptureChunk,
  type InputDevice,
  type MicrophoneControl,
  type MicrophoneProblem,
} from './types';

/** Long enough that a frame-by-frame meter misses nothing, at any usual sample rate. */
const METER_FRAMES = 2048;
const SMOOTHING_SECONDS = 0.01;
/** The audio thread answers at once, unless the system has stopped it. Do not wait for ever. */
const FLUSH_TIMEOUT_MS = 1000;
/** Settling in takes a few hundredths of a second. A context that is not running never does. */
const READY_TIMEOUT_MS = 500;
/** Some inputs drop out for a moment and come back. Longer than this and it is gone. */
const MUTED_TIMEOUT_MS = 1000;

/** When the clicks for measuring are played, from the first. Uneven, see measureRoundTrip. */
const CLICK_TIMES_SEC = [0, 0.71, 1.47, 2.31, 3.06] as const;
const CLICK_LEAD_SEC = 0.25;
const CLICK_LEVEL = 0.5;
/** Listen a little past the latest arrival. */
const CLICK_TAIL_SEC = 0.1;
const MEASURE_SPARE_MS = 1500;

type ChunkHandler = (chunk: CaptureChunk) => void;

const workletModules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadCaptureWorklet(context: BaseAudioContext): Promise<void> {
  let loading = workletModules.get(context);
  if (!loading) {
    loading = context.audioWorklet.addModule(workletUrl);
    workletModules.set(context, loading);
    // A failed load (offline mid-update, say) may be retried later.
    loading.catch(() => workletModules.delete(context));
  }
  return loading;
}

/**
 * On an iPhone or iPad the app must say that it wants to listen as well as play.
 * It says so only while listening: this mode can lower the volume and moves
 * wireless headphones to their poorer call quality.
 */
function setAudioSession(type: 'play-and-record' | 'playback'): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = type;
}

function problemOf(error: unknown): MicrophoneProblem {
  switch (error instanceof Error ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'refused';
    case 'NotFoundError':
    case 'OverconstrainedError': // The chosen input is not plugged in.
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unsupported';
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

interface Capture {
  readonly id: number;
  readonly onChunk: ChunkHandler;
  readonly done: Promise<void>;
  readonly finish: () => void;
  stopping: boolean;
}

/** One opened input, wired up. Used once: opening again makes another. */
class Line {
  /** What was asked for, '' for the browser's own choice. */
  readonly requested: string;
  readonly deviceId: string;
  /** The delay the browser reports for this input, in seconds. */
  readonly latency: number;
  /** Resolves when a capture would miss nothing, or it has taken too long to matter. */
  readonly ready: Promise<void>;
  onLost: (() => void) | null = null;

  private readonly context: AudioContext;
  private readonly stream: MediaStream;
  private readonly track: MediaStreamTrack | undefined;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly mono: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly meter = new Float32Array(METER_FRAMES);
  private readonly monitor: GainNode;
  private readonly node: AudioWorkletNode;

  /** The latest capture. One that is stopping still has its last chunk to come. */
  private capture: Capture | null = null;
  /** Every capture not yet handed over in full, by number: a new one may start before then. */
  private readonly captures = new Map<number, Capture>();
  private captureCount = 0;
  private closed = false;
  private settle = () => {};
  private mutedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    context: AudioContext,
    stream: MediaStream,
    requested: string,
    monitorOutput: AudioNode,
    monitorLevel: number,
  ) {
    this.context = context;
    this.stream = stream;
    this.requested = requested;
    this.track = stream.getAudioTracks()[0];
    const settings: MediaTrackSettings & { latency?: number } = this.track?.getSettings() ?? {};
    this.deviceId = settings.deviceId || requested;
    this.latency = settings.latency ?? 0;

    // First, because it is the one that can fail (Firefox, on some sample rates).
    this.source = context.createMediaStreamSource(stream);
    this.mono = new GainNode(context, { channelCount: 1, channelCountMode: 'explicit' });
    this.analyser = new AnalyserNode(context, { fftSize: METER_FRAMES, smoothingTimeConstant: 0 });
    this.monitor = new GainNode(context, { gain: monitorLevel });
    this.node = new AudioWorkletNode(context, CAPTURE_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    this.source.connect(this.mono);
    this.mono.connect(this.analyser);
    this.mono.connect(this.monitor).connect(monitorOutput);
    this.mono.connect(this.node).connect(context.destination);

    this.ready = new Promise((resolve) => {
      const timer = setTimeout(resolve, READY_TIMEOUT_MS);
      this.settle = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.node.port.onmessage = (event: MessageEvent<CaptureMessage>) => this.receive(event.data);
    this.node.onprocessorerror = this.lose;
    this.track?.addEventListener('ended', this.lose);
    this.track?.addEventListener('mute', this.handleMute);
    this.track?.addEventListener('unmute', this.handleUnmute);
    context.addEventListener('statechange', this.handleState);
  }

  get capturing(): boolean {
    return this.capture !== null && !this.capture.stopping;
  }

  startCapture(onChunk: ChunkHandler): void {
    this.captureCount += 1;
    const id = this.captureCount;
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    this.capture = { id, onChunk, done, finish, stopping: false };
    this.captures.set(id, this.capture);
    this.send({ type: 'start', capture: id });
  }

  /** Resolves when the last chunk has been handed over, or cannot be any more. */
  stopCapture(): Promise<void> {
    const capture = this.capture;
    if (!capture) return Promise.resolve();
    if (!capture.stopping) {
      capture.stopping = true;
      this.send({ type: 'stop' });
      const timer = setTimeout(() => this.endCapture(capture), FLUSH_TIMEOUT_MS);
      void capture.done.then(() => clearTimeout(timer));
    }
    return capture.done;
  }

  level(): number {
    this.analyser.getFloatTimeDomainData(this.meter);
    return Math.min(1, peakOf(this.meter));
  }

  setMonitor(level: number): void {
    this.monitor.gain.setTargetAtTime(level, this.context.currentTime, SMOOTHING_SECONDS);
  }

  /** Lets go of the input at once. Resolves when what it had heard has been handed over. */
  close(): Promise<void> {
    if (this.closed) return this.stopCapture();
    this.closed = true;
    this.onLost = null;
    clearTimeout(this.mutedTimer);
    this.track?.removeEventListener('ended', this.lose);
    this.track?.removeEventListener('mute', this.handleMute);
    this.track?.removeEventListener('unmute', this.handleUnmute);
    this.context.removeEventListener('statechange', this.handleState);
    stopTracks(this.stream);
    this.source.disconnect();
    this.mono.disconnect();
    this.monitor.disconnect();

    const flushed = this.stopCapture();
    void flushed.then(() => {
      this.send({ type: 'dispose' });
      this.node.onprocessorerror = null;
      this.node.port.onmessage = null;
      this.node.port.close();
      this.node.disconnect();
    });
    return flushed;
  }

  private receive(message: CaptureMessage): void {
    if (message.type === 'ready') {
      this.settle();
      return;
    }
    const capture = this.captures.get(message.capture);
    if (!capture) return;
    if (message.type === 'stopped') {
      this.endCapture(capture);
      return;
    }
    const { startFrame, frames, samples } = message;
    capture.onChunk({
      startFrame,
      samples: frames === samples.length ? samples : samples.slice(0, frames),
    });
  }

  private endCapture(capture: Capture): void {
    this.captures.delete(capture.id);
    if (this.capture === capture) this.capture = null;
    capture.finish();
  }

  private send(command: CaptureCommand): void {
    this.node.port.postMessage(command);
  }

  private readonly lose = () => this.onLost?.();

  private readonly handleMute = () => {
    clearTimeout(this.mutedTimer);
    this.mutedTimer = setTimeout(this.lose, MUTED_TIMEOUT_MS);
  };

  private readonly handleUnmute = () => clearTimeout(this.mutedTimer);

  private readonly handleState = () => {
    // Safari's word for a phone call or another app taking the sound over.
    if ((this.context.state as string) === 'interrupted') this.lose();
  };
}

/** See MicrophoneControl. Nothing is asked for or loaded until `open`. */
export class Microphone implements MicrophoneControl {
  onLost: (() => void) | null = null;
  onOutputsChange: (() => void) | null = null;

  private readonly context: AudioContext;
  private readonly monitorOutput: AudioNode;
  private monitorLevel = 0;
  private line: Line | null = null;
  /** The latest `open` still on its way. An earlier one finds that it is no longer this, and gives up. */
  private opening: { readonly requested: string; promise: Promise<void> } | null = null;
  /** What a line that has been closed is still handing over. */
  private flushing: Promise<void> = Promise.resolve();
  private stopMeasuring: (() => void) | null = null;
  /** The headphones and speakers there were when last looked. Null before that. */
  private outputs: string | null = null;

  constructor(context: AudioContext, monitorOutput: AudioNode) {
    this.context = context;
    this.monitorOutput = monitorOutput;
  }

  get isOpen(): boolean {
    return this.line !== null;
  }

  get deviceId(): string {
    return this.line?.deviceId ?? '';
  }

  /**
   * Opening the input that is already open, or being opened, does nothing more.
   * If `close`, or `open` with another input, comes first, this rejects with 'lost'.
   */
  open(deviceId = ''): Promise<void> {
    if (this.opening?.requested === deviceId) return this.opening.promise;
    const line = this.line;
    if (line && (line.requested === deviceId || line.deviceId === deviceId)) {
      return Promise.resolve();
    }
    this.close();
    const opening = { requested: deviceId, promise: Promise.resolve() };
    this.opening = opening;
    opening.promise = this.connect(deviceId, () => this.opening === opening).finally(() => {
      if (this.opening === opening) this.opening = null;
    });
    return opening.promise;
  }

  close(): void {
    const wasOpening = this.opening !== null;
    this.opening = null;
    this.stopMeasuring?.();
    const line = this.line;
    this.line = null;
    if (line) this.flushing = line.close();
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.checkOutputs);
    if (line || wasOpening) setAudioSession('playback');
  }

  startCapture(onChunk: ChunkHandler): void {
    // Recording matters more than a measurement that is still going on.
    this.stopMeasuring?.();
    if (!this.line) throw new Error('The microphone is not open');
    if (this.line.capturing) throw new Error('Already capturing');
    this.line.startCapture(onChunk);
  }

  stopCapture(): Promise<void> {
    return this.line ? this.line.stopCapture() : this.flushing;
  }

  level(): number {
    return this.line?.level() ?? 0;
  }

  setMonitor(level: number): void {
    this.monitorLevel = Math.min(1, Math.max(0, level));
    // While measuring, the clicks must not go round again. It is put back afterwards.
    if (!this.stopMeasuring) this.line?.setMonitor(this.monitorLevel);
  }

  async devices(): Promise<InputDevice[]> {
    const listed = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
    return listed
      .filter((device) => device.kind === 'audioinput' && device.deviceId !== '')
      .map((device, i) => ({ id: device.deviceId, name: device.label || `Input ${i + 1}` }));
  }

  reportedRoundTripSec(): number {
    // Older Safari leaves out one or both.
    const { baseLatency, outputLatency } = this.context as Partial<AudioContext>;
    return (baseLatency ?? 0) + (outputLatency ?? 0) + (this.line?.latency ?? 0);
  }

  async measureRoundTripSec(): Promise<number | null> {
    const { line, context } = this;
    if (!line || line.capturing || this.stopMeasuring || context.state !== 'running') return null;

    const { sampleRate } = context;
    const buffer = context.createBuffer(1, Math.ceil(0.05 * sampleRate), sampleRate);
    buffer.copyToChannel(clickWave(sampleRate), 0);
    // Straight to the speaker: the round trip should hold nothing of the mixer's.
    const output = new GainNode(context, { gain: CLICK_LEVEL });
    output.connect(context.destination);
    const first = context.currentTime + CLICK_LEAD_SEC;
    const times = CLICK_TIMES_SEC.map((time) => first + time);
    const end = first + (CLICK_TIMES_SEC.at(-1) ?? 0) + MAX_ROUND_TRIP_SEC + CLICK_TAIL_SEC;

    const chunks: CaptureChunk[] = [];
    const heard = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(
        () => finish(false),
        (end - context.currentTime) * 1000 + MEASURE_SPARE_MS,
      );
      let finished = false;
      const finish = (whole: boolean) => {
        // The last partial chunk comes after the end, when something else may be listening.
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.stopMeasuring = null;
        output.disconnect();
        void line.stopCapture();
        line.setMonitor(this.monitorLevel);
        resolve(whole);
      };
      this.stopMeasuring = () => finish(false);
      line.setMonitor(0);
      line.startCapture((chunk) => {
        chunks.push(chunk);
        if (chunk.startFrame + chunk.samples.length >= end * sampleRate) finish(true);
      });
      for (const time of times) {
        const click = new AudioBufferSourceNode(context, { buffer });
        click.connect(output);
        click.start(time);
      }
    });
    const startFrame = chunks[0]?.startFrame;
    if (!heard || startFrame === undefined) return null;

    const samples = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.samples.length, 0));
    for (const chunk of chunks) samples.set(chunk.samples, chunk.startFrame - startFrame);
    return measureRoundTrip(
      samples,
      sampleRate,
      times.map((time) => time - startFrame / sampleRate),
    );
  }

  dispose(): void {
    this.onLost = null;
    this.onOutputsChange = null;
    this.close();
  }

  private async connect(requested: string, isCurrent: () => boolean): Promise<void> {
    let stream: MediaStream | null = null;
    try {
      // Missing altogether on a page that is not served securely.
      if (!navigator.mediaDevices?.getUserMedia) throw new MicrophoneError('unsupported');
      setAudioSession('play-and-record');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // The browser's help is made for calls. It eats music, and shifts its timing.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
          ...(requested !== '' && { deviceId: { exact: requested } }),
        },
      });
      if (isCurrent()) await loadCaptureWorklet(this.context);
      if (!isCurrent()) throw new MicrophoneError('lost');
      const line = new Line(this.context, stream, requested, this.monitorOutput, this.monitorLevel);
      if (this.context.state === 'running') await line.ready;
      if (!isCurrent()) {
        void line.close();
        throw new MicrophoneError('lost');
      }
      line.onLost = () => void this.lose(line);
      this.line = line;
      // Which devices there are is only told while the microphone is allowed.
      navigator.mediaDevices.addEventListener?.('devicechange', this.checkOutputs);
      this.checkOutputs();
    } catch (error) {
      if (stream) stopTracks(stream);
      // Closed, or overtaken by another open, which has its own say about the session.
      if (!isCurrent()) throw new MicrophoneError('lost');
      setAudioSession('playback');
      throw error instanceof MicrophoneError ? error : new MicrophoneError(problemOf(error));
    }
  }

  /** Safari lists no outputs at all: nothing can be told from that, so nothing is said. */
  private readonly checkOutputs = (): void => {
    navigator.mediaDevices.enumerateDevices().then(
      (devices) => {
        const outputs = devices
          .filter((device) => device.kind === 'audiooutput')
          // The browser's own choice is listed by the name 'default': its group says which one that is.
          .map((device) => `${device.deviceId} ${device.groupId}`)
          .sort()
          .join();
        if (outputs === '' || !this.line) return;
        const before = this.outputs;
        this.outputs = outputs;
        if (before !== null && before !== outputs) this.onOutputsChange?.();
      },
      () => undefined,
    );
  };

  private async lose(line: Line): Promise<void> {
    line.onLost = null;
    // First hand over what was heard: whoever is told expects to have all of it.
    await line.stopCapture();
    if (this.line !== line) return;
    this.close();
    this.onLost?.();
  }
}
