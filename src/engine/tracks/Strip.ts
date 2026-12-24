import { clamp, faderToGain } from '@/lib/audio-math';
import { isFresh, Switch, SWITCH_LEAD_SEC, SWITCH_SECONDS } from '../fx/Switch';
import { dynamicsOf, needsDynamics } from '../fx/protocol';
import { hasDynamicsWorklet, TrackDynamics } from '../fx/TrackDynamics';
import { eqIsHeard, TrackEq } from '../fx/TrackEq';
import { RIDE_UNITY, rideGain, type StripRides } from '../fx/types';
import { peakOf } from '../mixer/levels';
import { Ride } from './Ride';
import type { Run } from './transport';
import type { StripSettings } from './types';

const SMOOTHING_SECONDS = SWITCH_SECONDS;

type SendName = 'reverb' | 'delay';

/** Where a strip's sound goes, and how the song is playing. */
export interface StripPlace {
  readonly output: AudioNode;
  /** The song's reverb and delay, made when a track first sends to them. */
  sendTo(name: SendName): AudioNode;
  readonly runs: () => readonly Run[];
}

/** What stands between a strip's input and its fader, once there is anything. */
interface Chain {
  readonly eq: TrackEq;
  readonly afterEq: GainNode;
  readonly dynamicsSwitch: Switch;
  readonly volumeLine: GainNode;
  readonly volumeRide: Ride;
  /** Gate, de-esser, compressor and drive. */
  dynamics: TrackDynamics | null;
  /** It failed once. It is not tried again until all of it is switched off and some of it on. */
  dynamicsFailed: boolean;
}

interface Send {
  readonly node: GainNode;
  readonly ride: Ride;
}

/**
 * Left and right levels for a place between the speakers. A balance: turning
 * to one side takes the other away and never makes anything louder.
 */
function balance(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  const away = (amount: number) => (amount <= 0 ? 1 : Math.cos((amount * Math.PI) / 2));
  return [away(p), away(-p)];
}

/**
 * One track's way through the mix: gate, EQ, de-esser, compressor, drive,
 * volume line, fader, pan, and from there to the mix, a meter and the song's
 * reverb and delay. It starts with no more than a fader, pan and meter, and
 * grows the rest when it is first needed.
 */
export class Strip {
  readonly input: GainNode;
  /** After everything: what the track adds to the mix. */
  readonly output: ChannelMergerNode;

  private readonly context: BaseAudioContext;
  private readonly place: StripPlace;
  private readonly split: ChannelSplitterNode;
  private readonly sides: readonly [GainNode, GainNode];
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly panRide: Ride;
  private readonly sends = new Map<SendName, Send>();
  private settings: StripSettings;
  private rides: StripRides = {};
  private fader: GainNode;
  private faderGain: number;
  /** The fader has just been exchanged for another, which only starts to come up now. */
  private faderFrom = 0;
  private oldFader: {
    readonly node: GainNode;
    readonly timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private chain: Chain | null = null;

  constructor(context: BaseAudioContext, place: StripPlace, settings: StripSettings) {
    this.context = context;
    this.place = place;
    this.settings = settings;
    this.input = context.createGain();
    // Always stereo inside, so that a mono recording in the middle keeps its full level.
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.input.channelInterpretation = 'speakers';
    this.faderGain = gainOf(settings);
    this.fader = context.createGain();
    this.fader.gain.value = this.faderGain;
    this.split = context.createChannelSplitter(2);
    this.output = context.createChannelMerger(2);
    const [left, right] = balance(settings.pan).map((level, side) => {
      const node = context.createGain();
      node.gain.value = level;
      this.split.connect(node, side);
      node.connect(this.output, 0, side);
      return node;
    }) as [GainNode, GainNode];
    this.sides = [left, right];
    this.panRide = new Ride([left.gain, right.gain], balance, settings.pan);
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 512;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.input.connect(this.fader).connect(this.split);
    this.output.connect(place.output);
    this.output.connect(this.analyser);
    this.fit();
  }

  set(settings: StripSettings): void {
    this.settings = settings;
    const gain = gainOf(settings);
    if (gain !== this.faderGain) {
      this.faderGain = gain;
      const at = Math.max(this.context.currentTime, this.faderFrom);
      this.fader.gain.setTargetAtTime(gain, at, SMOOTHING_SECONDS);
    }
    this.panRide.setRest(settings.pan, this.context.currentTime);
    this.fit();
  }

  setRides(rides: StripRides): void {
    this.rides = rides;
    this.panRide.setLine(rides.pan ?? null, this.context.currentTime, this.place.runs());
    this.fit();
  }

  /** Lay down the lines due before `horizon`. */
  lay(now: number, horizon: number): void {
    this.eachRide((ride) => ride.lay(this.place.runs(), now, horizon));
  }

  /** The song is about to stop: give everything back to the knobs. */
  letGo(now: number): void {
    this.eachRide((ride) => ride.stop(now, this.place.runs()));
  }

  level(): number {
    this.analyser.getFloatTimeDomainData(this.samples);
    return peakOf(this.samples);
  }

  squeezeDb(): number {
    return this.chain?.dynamics?.squeezeDb() ?? 0;
  }

  /** Give the strip whatever its settings and lines need that it does not have. */
  fit(): void {
    const { effects } = this.settings;
    const { eq } = effects;
    const volume = this.rides.volume ?? null;
    if (!this.chain && (eqIsHeard(eq) || needsDynamics(effects) || volume?.length))
      this.chain = this.grow();
    if (this.chain) {
      this.chain.eq.set(eq);
      this.fitDynamics(this.chain);
      this.chain.volumeRide.setLine(volume, this.context.currentTime, this.place.runs());
    }
    this.fitSend('reverb');
    this.fitSend('delay');
  }

  dispose(): void {
    if (this.oldFader) {
      clearTimeout(this.oldFader.timer);
      this.oldFader.node.disconnect();
    }
    const { chain } = this;
    if (chain) {
      chain.dynamicsSwitch.dispose();
      chain.eq.dispose();
      chain.dynamics?.dispose();
      chain.afterEq.disconnect();
      chain.volumeLine.disconnect();
      this.chain = null;
    }
    for (const { node } of this.sends.values()) node.disconnect();
    this.sends.clear();
    const { input, fader, split, sides, output, analyser } = this;
    for (const node of [input, fader, split, ...sides, output, analyser]) node.disconnect();
  }

  /**
   * Put a chain between the input and the fader. At first it changes nothing,
   * so that fading from the fader there is to one behind the chain is not
   * heard, even while that fader is being moved.
   */
  private grow(): Chain {
    const { context, input, fader: old } = this;
    const gain = (level: number) => {
      const node = context.createGain();
      node.gain.value = level;
      return node;
    };
    const afterEq = gain(1);
    const volumeLine = gain(1);
    const eq = new TrackEq(context, input, afterEq);
    const dynamicsSwitch = new Switch(context, volumeLine);
    dynamicsSwitch.to(afterEq);

    const fades = !isFresh(context);
    this.fader = gain(fades ? 0 : this.faderGain);
    volumeLine.connect(this.fader).connect(this.split);
    const remove = () => {
      input.disconnect(old);
      old.disconnect();
      this.oldFader = null;
    };
    if (!fades) {
      remove();
    } else {
      const at = context.currentTime + SWITCH_LEAD_SEC;
      this.faderFrom = at;
      this.fader.gain.setTargetAtTime(this.faderGain, at, SMOOTHING_SECONDS);
      old.gain.setTargetAtTime(0, at, SMOOTHING_SECONDS);
      this.oldFader = { node: old, timer: setTimeout(remove, 200) };
    }
    return {
      eq,
      afterEq,
      dynamicsSwitch,
      volumeLine,
      volumeRide: new Ride([volumeLine.gain], (value) => [rideGain(value)], RIDE_UNITY),
      dynamics: null,
      dynamicsFailed: false,
    };
  }

  /**
   * Only there while any of it is switched on: it is the one thing here that
   * costs something. While it is there, each of the four comes and goes inside it.
   */
  private fitDynamics(chain: Chain): void {
    const { context } = this;
    const { effects } = this.settings;
    if (!needsDynamics(effects)) {
      chain.dynamicsFailed = false;
      this.dropDynamics(chain);
      return;
    }
    if (chain.dynamics) {
      chain.dynamics.set(dynamicsOf(effects));
      return;
    }
    if (chain.dynamicsFailed || !hasDynamicsWorklet(context)) return;
    const toFile = context instanceof OfflineAudioContext;
    const dynamics = new TrackDynamics(context, dynamicsOf(effects), !toFile);
    chain.dynamics = dynamics;
    chain.afterEq.connect(dynamics.node);
    // The gate comes before the equaliser. It only turns the sound up and down, so where that is
    // done makes no difference: what counts is what it listens to.
    this.input.connect(dynamics.node, 0, 1);
    dynamics.onFailed = () => {
      chain.dynamicsFailed = true;
      this.dropDynamics(chain);
    };
    // Live, it takes a moment to come to life. A file waits for it.
    if (toFile) chain.dynamicsSwitch.to(dynamics.node);
    else dynamics.onReady = () => chain.dynamicsSwitch.to(dynamics.node);
  }

  private dropDynamics(chain: Chain): void {
    const { dynamics } = chain;
    if (!dynamics) return;
    chain.dynamics = null;
    const gone = () => {
      chain.afterEq.disconnect(dynamics.node);
      this.input.disconnect(dynamics.node);
      dynamics.dispose();
    };
    if (!chain.dynamicsSwitch.has(dynamics.node)) gone();
    else chain.dynamicsSwitch.to(chain.afterEq, gone);
  }

  private fitSend(name: SendName): void {
    const { context } = this;
    const amount = this.settings.effects[name];
    const line = this.rides[name] ?? null;
    let send = this.sends.get(name);
    if (!send) {
      if (!(amount > 0) && !line?.length) return;
      const node = context.createGain();
      const from = isFresh(context) ? amount : 0;
      node.gain.value = faderToGain(from);
      this.output.connect(node).connect(this.place.sendTo(name));
      send = { node, ride: new Ride([node.gain], (value) => [faderToGain(value)], from) };
      this.sends.set(name, send);
      // A line picks it up from nothing. The knob behind it is not heard now.
      send.ride.setLine(line, context.currentTime, this.place.runs());
    }
    send.ride.setRest(amount, context.currentTime);
    send.ride.setLine(line, context.currentTime, this.place.runs());
  }

  private eachRide(visit: (ride: Ride) => void): void {
    visit(this.panRide);
    if (this.chain) visit(this.chain.volumeRide);
    for (const { ride } of this.sends.values()) visit(ride);
  }
}

function gainOf({ volume, audible }: StripSettings): number {
  return audible ? faderToGain(volume) : 0;
}
