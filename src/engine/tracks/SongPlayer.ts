import { clamp } from '@/lib/audio-math';
import { Echo } from '../fx/Echo';
import { Reverb } from '../fx/Reverb';
import { needsDynamics } from '../fx/protocol';
import { hasDynamicsWorklet, loadDynamicsWorklet } from '../fx/TrackDynamics';
import { DEFAULT_SPACE, type SongSpace, type StripRides } from '../fx/types';
import type { StruckNote } from '../keys/types';
import { MasterBus } from '../master/MasterBus';
import type { Master, MasterMeter } from '../master/types';
import { PadBank } from '../sampler/PadBank';
import type { PadSound } from '../sampler/types';
import { Click } from '../sequencer/click';
import { DrumTouches } from './DrumTouches';
import { Instruments, isHeldSound } from './Instruments';
import { Strip, type StripPlace } from './Strip';
import { padsRingSec, songTailSec } from './tail';
import { firstAtOrAfter, Transport, type Run } from './transport';
import type {
  AudioEvent,
  InstrumentSound,
  NoteEvent,
  PlayOptions,
  SongCycle,
  SongPlayerControl,
  SongScore,
  StripSettings,
} from './types';

const TICK_MS = 25;
const LOOKAHEAD_VISIBLE_SEC = 0.12;
/** Hidden pages get their timers slowed to about once a second: see Sequencer. */
const LOOKAHEAD_HIDDEN_SEC = 1.5;
/** Room to get the first sounds scheduled before they are due. */
const START_DELAY_SEC = 0.05;
/** The audio clock goes forward in blocks of this many samples. */
const BLOCK_FRAMES = 128;
/** Every edge of a recording is rounded off over this long, so that a cut never clicks. */
const EDGE_SEC = 0.003;
/** Hides rounding when a beat or a hit falls exactly on a boundary. */
const EPSILON = 1e-7;

interface Voice {
  readonly source: AudioBufferSourceNode;
  readonly envelope: GainNode;
  /** Closes when the voice is cut off early, whatever its envelope is doing. */
  readonly gate: GainNode;
  cutAt: number;
}

/** What has been handed to the audio clock for one run through the song. */
interface Progress {
  readonly voices: Map<string, Voice>;
  /** Notes started, and when each lets go, on the audio clock. */
  readonly notes: Map<
    string,
    { readonly event: NoteEvent; readonly until: number; readonly struck: StruckNote }
  >;
  /** Its notes have been told to end where the cycle jumps away. */
  ended: boolean;
  /** Hits, notes and clicks have been scheduled up to this place in the song. */
  upTo: number;
}

function keyOf(event: AudioEvent): string {
  return [
    event.stripId,
    event.bufferId,
    event.atSec,
    event.offsetSec,
    event.durationSec,
    event.fadeInSec,
    event.fadeOutSec,
  ].join('|');
}

function noteKey({ stripId, midi, velocity, atSec, durationSec }: NoteEvent): string {
  return [stripId, midi, velocity, atSec, durationSec].join('|');
}

/** Too little of a held note left to bring it in half way. */
const LEAST_REST_SEC = 0.05;

const NO_RIDES: StripRides = {};

const SILENCE: SongScore = {
  events: [],
  hits: [],
  drumStripId: '',
  instruments: new Map(),
  notes: [],
  rides: new Map(),
  secPerBeat: 0.5,
  beatsPerBar: 4,
  endSec: 0,
};

/** How fast the reverb and echo of a song go when another is opened. */
const FADE_AWAY_SEC = 0.03;

/**
 * Plays a song: recordings and drum hits, each through its own track's fader.
 *
 * It works on any audio context. Live, it wakes on a timer and schedules what
 * is due a moment ahead, at exact times. For a file, renderSong stops the
 * offline clock now and then and has it do the same, so what is exported is
 * what was heard.
 */
export class SongPlayer implements SongPlayerControl {
  onEnded: (() => void) | null = null;

  private readonly context: BaseAudioContext;
  /** Where the whole song comes together: the way into its master. */
  private readonly output: AudioNode;
  private readonly master: MasterBus;
  /** A bank of its own: the pads under the fingers keep their own level and are not muted with the track. */
  private readonly pads: PadBank;
  private readonly drums: DrumTouches;
  private kit: readonly (PadSound | null)[] = [];
  /** How long the pads ring on after the last clip. Null until it is worked out again. */
  private padsRing: number | null = null;
  private readonly click: Click;
  private readonly transport = new Transport();
  private readonly strips = new Map<string, Strip>();
  private settings: ReadonlyMap<string, StripSettings> = new Map();
  /** The track the drums are plugged into. */
  private drumStrip: Strip | null = null;
  private readonly instruments: Instruments;
  private space: SongSpace = DEFAULT_SPACE;
  /** Shared by every track that sends to them, and not there until one does. */
  private reverb: Reverb | null = null;
  private echo: Echo | null = null;
  private wet: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private progress = new WeakMap<Run, Progress>();
  private score = SILENCE;
  private keys: string[] = [];
  private cycle: SongCycle | null = null;
  private clickOn = false;
  private recording = false;
  /** Whether it goes round the cycle, which it settles when it starts. */
  private goesRound = true;
  private offline = false;
  private startedAt = 0;
  private startedFrom = 0;
  private lastPosition = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lookahead = LOOKAHEAD_VISIBLE_SEC;

  private readonly tick = (): void => {
    const now = this.context.currentTime;
    this.fill(now, now + this.lookahead);
    const { transport } = this;
    if (this.recording || transport.comesRound || transport.runs.length !== 1) return;
    const { score, settings, space } = this;
    this.padsRing ??= padsRingSec(score, this.kit);
    const tail = songTailSec(space, settings, score.secPerBeat, score.rides, score.ringSec, {
      stripId: score.drumStripId,
      ringSec: this.padsRing,
    });
    const end = Math.max(score.endSec, this.startedFrom) + tail;
    if (transport.position(now) < end) return;
    this.stop();
    this.onEnded?.();
  };

  private readonly onVisibility = (): void => {
    this.lookahead = document.hidden ? LOOKAHEAD_HIDDEN_SEC : LOOKAHEAD_VISIBLE_SEC;
    if (this.playing) this.tick();
  };

  constructor(context: BaseAudioContext, output: AudioNode) {
    this.context = context;
    this.master = new MasterBus(context, output);
    this.output = this.master.input;
    this.pads = new PadBank(context);
    this.drums = new DrumTouches(this.pads);
    // Not part of the song: it goes round the master, and is told to come as much later.
    this.click = new Click(context, output);
    this.instruments = new Instruments(context, this.output);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
      if (document.hidden) this.lookahead = LOOKAHEAD_HIDDEN_SEC;
    }
  }

  get playing(): boolean {
    return this.transport.playing;
  }

  setScore(score: SongScore): void {
    if (score.drumStripId !== this.score.drumStripId) this.plugDrums(score.drumStripId);
    this.pads.setTempo(60 / score.secPerBeat);
    this.drums.setHits(score.hits, this.transport.runs, this.context.currentTime);
    this.score = score;
    this.padsRing = null;
    this.keys = score.events.map(keyOf);
    this.echo?.setSeconds(this.echoSec());
    for (const [id, strip] of this.strips) strip.setRides(score.rides.get(id) ?? NO_RIDES);
    this.tuneInstruments();
    if (!this.playing) return;
    const now = this.context.currentTime;
    const wanted = new Set(this.keys);
    const wantedNotes = new Set(score.notes.map(noteKey));
    for (const run of this.transport.runs) {
      const progress = this.progress.get(run);
      if (!progress) continue;
      for (const [key, voice] of progress.voices) {
        if (wanted.has(key)) continue;
        this.cut(voice, now);
        progress.voices.delete(key);
      }
      for (const [key, { event, until, struck }] of progress.notes) {
        if (until > now && wantedNotes.has(key)) continue;
        if (until > now) this.instruments.endNote(event.stripId, struck, now);
        progress.notes.delete(key);
      }
    }
    this.fill(now, now + this.lookahead);
  }

  setStrips(settings: ReadonlyMap<string, StripSettings>): void {
    this.settings = settings;
    for (const [id, strip] of this.strips) {
      if (settings.has(id)) continue;
      if (strip === this.drumStrip) this.drumStrip = null;
      strip.dispose();
      this.strips.delete(id);
      this.instruments.remove(id);
    }
    if ([...settings.values()].some(({ effects }) => needsDynamics(effects))) this.getDynamics();
    const place: StripPlace = {
      output: this.output,
      sendTo: (name) => (name === 'reverb' ? this.theReverb() : this.theEcho()).input,
      runs: () => this.transport.runs,
    };
    for (const [id, each] of settings) {
      const strip = this.strips.get(id);
      if (strip) {
        strip.set(each);
      } else {
        const added = new Strip(this.context, place, each);
        added.setRides(this.score.rides.get(id) ?? NO_RIDES);
        this.strips.set(id, added);
      }
    }
    this.plugDrums(this.score.drumStripId);
    this.tuneInstruments();
  }

  setSpace(space: SongSpace): void {
    this.space = space;
    this.reverb?.setKind(space.reverb);
    this.echo?.setSeconds(this.echoSec());
    this.echo?.setRepeats(space.delayRepeats);
  }

  setMaster(master: Master): void {
    this.master.set(master);
  }

  setBuffer(id: string, buffer: AudioBuffer | null): void {
    if (buffer) this.buffers.set(id, buffer);
    else this.buffers.delete(id);
    const plays = (sound: InstrumentSound) => typeof sound !== 'string' && sound.bufferId === id;
    if ([...this.score.instruments.values()].some(plays)) this.tuneInstruments();
  }

  setKit(sounds: readonly (PadSound | null)[]): void {
    this.kit = sounds;
    this.padsRing = null;
    sounds.forEach((sound, pad) => this.pads.setSound(pad, sound));
  }

  setCycle(cycle: SongCycle | null): void {
    // Handed over again with every edit, and mostly the same: nothing may be disturbed then.
    if (cycle?.startSec === this.cycle?.startSec && cycle?.endSec === this.cycle?.endSec) return;
    this.cycle = cycle;
    // A recording that goes round keeps to the cycle it began with, or its takes would not line up.
    if (this.playing && this.recording) return;
    this.transport.setCycle(cycle);
    if (!this.playing) return;
    const from = this.transport.position(this.context.currentTime);
    // A jump may already be laid down a moment ahead, or the song may be past where the new cycle
    // would have caught it. Carrying on from here is simpler than unpicking either.
    const jumping = this.transport.runs.some((run) => run.endsAt !== Infinity);
    if (jumping || (cycle && from >= cycle.endSec)) this.play({ fromSec: from });
  }

  noteOn(stripId: string, midi: number, velocity?: number): void {
    this.instruments.noteOn(stripId, midi, velocity);
  }

  noteOff(stripId: string, midi: number): void {
    this.instruments.noteOff(stripId, midi);
  }

  setClick(on: boolean): void {
    this.clickOn = on;
    if (!on) this.click.silence();
  }

  play({ fromSec, countInBeats = 0, recording = false, round = false }: PlayOptions): number {
    if (this.playing) this.stop();
    this.recording = recording;
    this.goesRound = round || !recording;
    this.master.hold(recording);
    // Effects work their gains out a few samples at a time, counted from the start of a block. A
    // file begins at the start of one, so this does too, or the two would not be quite the same.
    const { currentTime, sampleRate } = this.context;
    const blocks = Math.ceil(((currentTime + START_DELAY_SEC) * sampleRate) / BLOCK_FRAMES);
    const at = (blocks * BLOCK_FRAMES) / sampleRate;
    return this.begin(at, fromSec, countInBeats) + this.master.delaySec;
  }

  /**
   * Play from the top on an offline context, whose clock no timer can follow:
   * lays down what is due before `untilSec`. Ask for the rest with `layDown`.
   */
  playOffline(untilSec: number, atSec = 0): void {
    this.offline = true;
    this.lookahead = untilSec;
    this.goesRound = false;
    this.begin(atSec, 0, 0);
  }

  /** Lay down everything due before `untilSec` that is not yet. */
  layDown(untilSec: number): void {
    this.fill(this.context.currentTime, untilSec);
  }

  stop(): void {
    this.lastPosition = this.positionSec();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const now = this.context.currentTime;
    for (const run of this.transport.runs) {
      for (const voice of this.progress.get(run)?.voices.values() ?? []) this.cut(voice, now);
    }
    for (const strip of this.strips.values()) strip.letGo(now);
    this.transport.stop();
    this.progress = new WeakMap();
    this.pads.silence();
    this.instruments.silence();
    this.click.silence();
    this.master.hold(false);
  }

  positionSec(): number {
    if (!this.playing) return this.lastPosition;
    // What is heard trails the clock by the device's output delay, and by the master's.
    const { outputLatency = 0 } = this.context as BaseAudioContext & { outputLatency?: number };
    const late = (Number.isFinite(outputLatency) ? outputLatency : 0) + this.master.delaySec;
    return this.transport.position(this.context.currentTime - late);
  }

  stripLevel(id: string): number {
    return this.strips.get(id)?.level() ?? 0;
  }

  stripSqueeze(id: string): number {
    return this.strips.get(id)?.squeezeDb() ?? 0;
  }

  masterMeter(): MasterMeter {
    return this.master.meter();
  }

  clear(): void {
    this.stop();
    this.setStrips(new Map());
    const now = this.context.currentTime;
    this.wet?.gain.setValueAtTime(1, now);
    this.wet?.gain.linearRampToValueAtTime(0, now + FADE_AWAY_SEC);
    // Once it cannot be heard. Cut off at once it would click.
    setTimeout(this.takeWet(), FADE_AWAY_SEC * 4000);
  }

  dispose(): void {
    this.stop();
    this.onEnded = null;
    this.setStrips(new Map());
    this.instruments.dispose();
    this.takeWet()();
    this.master.dispose();
    this.pads.dispose();
    this.buffers.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
  }

  private begin(at: number, fromSec: number, countInBeats: number): number {
    const countInSec = countInBeats * this.score.secPerBeat;
    this.transport.setCycle(this.cycle);
    this.startedAt = at;
    this.startedFrom = fromSec;
    this.transport.start(at, fromSec, countInSec);
    this.fill(this.context.currentTime, this.context.currentTime + this.lookahead);
    if (!this.offline) this.timer = setInterval(this.tick, TICK_MS);
    return this.startedAt + countInSec;
  }

  /** Schedule everything due before `horizon` that is not scheduled yet. */
  private fill(now: number, horizon: number): void {
    if (this.goesRound) this.transport.extend(horizon);
    this.transport.drop(now - 1);
    for (const run of this.transport.runs) {
      let progress = this.progress.get(run);
      if (!progress) {
        progress = { voices: new Map(), notes: new Map(), ended: false, upTo: run.from };
        this.progress.set(run, progress);
      }
      this.fillRun(run, progress, now, Math.min(horizon, run.endsAt));
    }
    for (const strip of this.strips.values()) strip.lay(now, horizon);
  }

  private fillRun(run: Run, progress: Progress, now: number, until: number): void {
    const clockAt = (place: number) => run.startsAt + (place - run.from);
    const from = progress.upTo;
    const to = run.from + (until - run.startsAt);

    // Recordings: whatever should be sounding, or is about to, and is not yet.
    const here = Math.max(run.audibleFrom, run.from + (now - run.startsAt));
    this.score.events.forEach((event, index) => {
      const key = this.keys[index]!;
      const end = event.atSec + event.durationSec;
      if (event.atSec >= to || end <= here + EDGE_SEC || progress.voices.has(key)) return;
      const place = Math.max(event.atSec, here);
      const voice = this.startEvent(event, clockAt(place), place - event.atSec);
      if (voice) progress.voices.set(key, voice);
    });
    if (run.endsAt !== Infinity) {
      for (const voice of progress.voices.values()) this.cut(voice, run.endsAt);
      if (!progress.ended) {
        progress.ended = true;
        for (const { event, until, struck } of progress.notes.values()) {
          if (until > run.endsAt) this.instruments.endNote(event.stripId, struck, run.endsAt);
        }
      }
    }

    // Also with nothing new to lay down: a pad may be held down over the end.
    this.drums.fill(run, from, to, now);
    if (to <= from) return;
    this.fillNotes(run, progress, from, to);

    const { secPerBeat, beatsPerBar } = this.score;
    const lastBeat = to === Infinity ? -1 : Math.ceil((to - EPSILON) / secPerBeat) - 1;
    for (let beat = Math.ceil((from - EPSILON) / secPerBeat); beat <= lastBeat; beat += 1) {
      const place = beat * secPerBeat;
      if (this.clickOn || place < run.audibleFrom - EPSILON) {
        this.click.at(clockAt(place) + this.master.delaySec, beat % beatsPerBar === 0);
      }
    }
    progress.upTo = to;
  }

  private fillNotes(run: Run, progress: Progress, from: number, to: number): void {
    const { notes } = this.score;
    const start = (event: NoteEvent, place: number) => {
      const { stripId, midi, velocity } = event;
      const at = run.startsAt + (place - run.from);
      const until = Math.min(at + event.atSec + event.durationSec - place, run.endsAt);
      const struck = this.instruments.noteOn(stripId, midi, velocity, at, place - event.atSec);
      if (!struck) return;
      this.instruments.noteOff(stripId, midi, until);
      progress.notes.set(noteKey(event), { event, until, struck });
    };

    // A held sound that began before the place played from comes in there. A struck one has
    // been struck: hitting it again would be a note that is not in the song.
    if (from <= run.audibleFrom && to > run.audibleFrom) {
      for (const event of notes) {
        if (event.atSec >= run.audibleFrom - EPSILON) break;
        if (event.atSec + event.durationSec < run.audibleFrom + LEAST_REST_SEC) continue;
        const sound = this.score.instruments.get(event.stripId);
        if (sound && isHeldSound(sound)) start(event, run.audibleFrom);
      }
    }

    const audible = Math.max(from, run.audibleFrom) - EPSILON;
    for (let i = firstAtOrAfter(notes, audible, (note) => note.atSec); i < notes.length; i += 1) {
      const event = notes[i]!;
      if (event.atSec >= to - EPSILON) break;
      start(event, event.atSec);
    }
  }

  private tuneInstruments(): void {
    this.instruments.tune(this.score.instruments, this.strips, this.buffers);
  }

  /** Start a recording `into` seconds after its beginning, at `when` on the audio clock. */
  private startEvent(event: AudioEvent, when: number, into: number): Voice | null {
    const buffer = this.buffers.get(event.bufferId);
    const strip = this.strips.get(event.stripId);
    if (!buffer || !strip) return null;

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    const envelope = this.context.createGain();
    // Shut from the start: a clip rarely begins right on a sample, and the first one would come
    // through at full level before the fade in below takes hold.
    envelope.gain.value = 0;
    const gate = this.context.createGain();
    source.connect(envelope).connect(gate).connect(strip.input);

    const length = event.durationSec;
    const edge = Math.min(EDGE_SEC, length / 2);
    const fadeOut = Math.min(Math.max(event.fadeOutSec, edge), length - edge);
    const fadeIn = Math.min(Math.max(event.fadeInSec, edge), length - fadeOut);
    const levelAt = (t: number) => clamp(Math.min(t / fadeIn, (length - t) / fadeOut), 0, 1);
    const { gain } = envelope;
    const clock = (t: number) => when + (t - into);
    if (into > 0) {
      // Joining part way through: up to the level it should be at by now, quickly but not at once.
      const joined = Math.min(into + EDGE_SEC, length);
      gain.setValueAtTime(0, when);
      gain.linearRampToValueAtTime(levelAt(joined), clock(joined));
      if (joined < fadeIn) gain.linearRampToValueAtTime(levelAt(fadeIn), clock(fadeIn));
    } else {
      gain.setValueAtTime(0, when);
      gain.linearRampToValueAtTime(levelAt(fadeIn), clock(fadeIn));
    }
    const fall = length - fadeOut;
    if (fall > into + EDGE_SEC) gain.setValueAtTime(levelAt(fall), clock(Math.max(fall, fadeIn)));
    gain.linearRampToValueAtTime(0, clock(length));

    const voice: Voice = { source, envelope, gate, cutAt: Infinity };
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      gate.disconnect();
    };
    source.start(when, event.offsetSec + into, length - into);
    return voice;
  }

  private cut(voice: Voice, at: number): void {
    if (voice.cutAt <= at) return;
    voice.cutAt = at;
    const { gain } = voice.gate;
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(1, at);
    gain.linearRampToValueAtTime(0, at + EDGE_SEC);
    voice.source.stop(at + EDGE_SEC);
  }

  private plugDrums(stripId: string): void {
    const strip = this.strips.get(stripId) ?? null;
    if (strip === this.drumStrip) return;
    this.pads.output.disconnect();
    if (strip) this.pads.output.connect(strip.input);
    this.drumStrip = strip;
  }

  /** Until they are here, and where they cannot be had, the song plays without. */
  private getDynamics(): void {
    const { context } = this;
    if (hasDynamicsWorklet(context)) return;
    loadDynamicsWorklet(context).then(
      () => this.strips.forEach((strip) => strip.fit()),
      () => undefined,
    );
  }

  /** Where the reverb and the echo come out, so that both can be faded away. */
  private theWet(): GainNode {
    if (!this.wet) {
      this.wet = this.context.createGain();
      this.wet.connect(this.output);
    }
    return this.wet;
  }

  /** Have new ones made when they are next needed. The result ends the old ones. */
  private takeWet(): () => void {
    const { reverb, echo, wet } = this;
    this.reverb = null;
    this.echo = null;
    this.wet = null;
    return () => {
      reverb?.dispose();
      echo?.dispose();
      wet?.disconnect();
    };
  }

  private theReverb(): Reverb {
    if (!this.reverb) {
      this.reverb = new Reverb(this.context, this.space.reverb);
      this.reverb.output.connect(this.theWet());
    }
    return this.reverb;
  }

  private theEcho(): Echo {
    if (!this.echo) {
      this.echo = new Echo(this.context, this.echoSec(), this.space.delayRepeats);
      this.echo.output.connect(this.theWet());
    }
    return this.echo;
  }

  private echoSec(): number {
    return this.space.delayBeats * this.score.secPerBeat;
  }
}
