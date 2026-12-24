import { clamp, faderToGain } from '@/lib/audio-math';
import { KeysSynth } from '../keys/KeysSynth';
import { KEYS_PATCHES } from '../keys/patches';
import { Room } from '../keys/room';
import type { StruckNote } from '../keys/types';
import type { SongSpace } from '../fx/types';
import { peakOf } from '../mixer/levels';
import { PadBank } from '../sampler/PadBank';
import type { PadSound } from '../sampler/types';
import { Click } from '../sequencer/click';
import { firstAtOrAfter, Transport, type Run } from './transport';
import type {
  AudioEvent,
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
/** Every edge of a recording is rounded off over this long, so that a cut never clicks. */
const EDGE_SEC = 0.003;
const SMOOTHING_SECONDS = 0.008;
/** How long after the last clip the song plays on, for whatever is still ringing. */
export const SONG_TAIL_SEC = 2;
/** Hides rounding when a beat or a hit falls exactly on a boundary. */
const EPSILON = 1e-7;

interface Voice {
  readonly source: AudioBufferSourceNode;
  readonly envelope: GainNode;
  /** Closes when the voice is cut off early, whatever its envelope is doing. */
  readonly gate: GainNode;
  cutAt: number;
}

interface Strip {
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly split: ChannelSplitterNode;
  readonly left: GainNode;
  readonly right: GainNode;
  readonly merge: ChannelMergerNode;
  readonly analyser: AnalyserNode;
  readonly buffer: Float32Array<ArrayBuffer>;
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

/**
 * Left and right levels for a place between the speakers. A balance: turning
 * to one side takes the other away and never makes anything louder.
 */
function balance(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  const away = (amount: number) => (amount <= 0 ? 1 : Math.cos((amount * Math.PI) / 2));
  return [away(p), away(-p)];
}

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
  private readonly output: AudioNode;
  /** A bank of its own: the pads under the fingers keep their own level and are not muted with the track. */
  private readonly pads: PadBank;
  private readonly click: Click;
  private readonly transport = new Transport();
  private readonly strips = new Map<string, Strip>();
  /** One instrument for each instrument track, playing into its strip. */
  private readonly synths = new Map<string, KeysSynth>();
  /**
   * The room all the instruments stand in, which costs more than their notes do.
   * It hears them after their faders, so each one's share of it is as loud as it is.
   */
  private room: Room | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private progress = new WeakMap<Run, Progress>();
  private score = SILENCE;
  private keys: string[] = [];
  private cycle: SongCycle | null = null;
  private clickOn = false;
  private recording = false;
  private offline = false;
  private startedAt = 0;
  private startedFrom = 0;
  private lastPosition = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lookahead = LOOKAHEAD_VISIBLE_SEC;

  private readonly tick = (): void => {
    const now = this.context.currentTime;
    this.fill(now, now + this.lookahead);
    if (this.recording || this.transport.runs.length !== 1) return;
    const end = Math.max(this.score.endSec, this.startedFrom) + SONG_TAIL_SEC;
    if (this.transport.position(now) < end) return;
    this.stop();
    this.onEnded?.();
  };

  private readonly onVisibility = (): void => {
    this.lookahead = document.hidden ? LOOKAHEAD_HIDDEN_SEC : LOOKAHEAD_VISIBLE_SEC;
    if (this.playing) this.tick();
  };

  constructor(context: BaseAudioContext, output: AudioNode) {
    this.context = context;
    this.output = output;
    this.pads = new PadBank(context);
    this.click = new Click(context, output);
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
    this.score = score;
    this.keys = score.events.map(keyOf);
    this.tuneSynths();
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
        if (until > now) this.synths.get(event.stripId)?.endNote(struck, now);
        progress.notes.delete(key);
      }
    }
    this.fill(now, now + this.lookahead);
  }

  setStrips(settings: ReadonlyMap<string, StripSettings>): void {
    for (const [id, strip] of this.strips) {
      if (settings.has(id)) continue;
      const { input, fader, split, left, right, merge, analyser } = strip;
      for (const node of [input, fader, split, left, right, merge, analyser]) node.disconnect();
      this.strips.delete(id);
      this.synths.get(id)?.dispose();
      this.synths.delete(id);
    }
    const now = this.context.currentTime;
    for (const [id, { volume, pan, audible }] of settings) {
      const gain = audible ? faderToGain(volume) : 0;
      const strip = this.strips.get(id);
      if (strip) {
        strip.fader.gain.setTargetAtTime(gain, now, SMOOTHING_SECONDS);
        const [left, right] = balance(pan);
        strip.left.gain.setTargetAtTime(left, now, SMOOTHING_SECONDS);
        strip.right.gain.setTargetAtTime(right, now, SMOOTHING_SECONDS);
      } else {
        this.strips.set(id, this.createStrip(gain, pan));
      }
    }
    this.plugDrums(this.score.drumStripId);
    this.tuneSynths();
  }

  setSpace(_space: SongSpace): void {}

  setBuffer(id: string, buffer: AudioBuffer | null): void {
    if (buffer) this.buffers.set(id, buffer);
    else this.buffers.delete(id);
  }

  setKit(sounds: readonly PadSound[]): void {
    sounds.forEach((sound, pad) => this.pads.setSound(pad, sound));
  }

  setCycle(cycle: SongCycle | null): void {
    // Handed over again with every edit, and mostly the same: nothing may be disturbed then.
    if (cycle?.startSec === this.cycle?.startSec && cycle?.endSec === this.cycle?.endSec) return;
    this.cycle = cycle;
    this.transport.setCycle(cycle);
    if (!this.playing || this.recording) return;
    const from = this.transport.position(this.context.currentTime);
    // A jump may already be laid down a moment ahead, or the song may be past where the new cycle
    // would have caught it. Carrying on from here is simpler than unpicking either.
    const jumping = this.transport.runs.some((run) => run.endsAt !== Infinity);
    if (jumping || (cycle && from >= cycle.endSec)) this.play({ fromSec: from });
  }

  noteOn(stripId: string, midi: number, velocity?: number): void {
    this.synths.get(stripId)?.noteOn(midi, velocity);
  }

  noteOff(stripId: string, midi: number): void {
    this.synths.get(stripId)?.noteOff(midi);
  }

  setClick(on: boolean): void {
    this.clickOn = on;
    if (!on) this.click.silence();
  }

  play({ fromSec, countInBeats = 0, recording = false }: PlayOptions): number {
    if (this.playing) this.stop();
    return this.begin(this.context.currentTime + START_DELAY_SEC, fromSec, countInBeats, recording);
  }

  /**
   * Play from the top on an offline context, whose clock no timer can follow:
   * lays down what is due before `untilSec`. Ask for the rest with `layDown`.
   */
  playOffline(untilSec: number): void {
    this.offline = true;
    this.lookahead = untilSec;
    this.begin(0, 0, 0, true);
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
    this.transport.stop();
    this.progress = new WeakMap();
    this.pads.silence();
    for (const synth of this.synths.values()) synth.silence();
    this.click.silence();
  }

  positionSec(): number {
    if (!this.playing) return this.lastPosition;
    // What is heard trails the clock by the device's output delay.
    const { outputLatency = 0 } = this.context as BaseAudioContext & { outputLatency?: number };
    const heard = this.context.currentTime - (Number.isFinite(outputLatency) ? outputLatency : 0);
    return this.transport.position(heard);
  }

  stripLevel(id: string): number {
    const strip = this.strips.get(id);
    if (!strip) return 0;
    strip.analyser.getFloatTimeDomainData(strip.buffer);
    return peakOf(strip.buffer);
  }

  stripSqueeze(_id: string): number {
    return 0;
  }

  dispose(): void {
    this.stop();
    this.onEnded = null;
    this.setStrips(new Map());
    this.room?.dispose();
    this.pads.dispose();
    this.buffers.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
  }

  private begin(at: number, fromSec: number, countInBeats: number, recording: boolean): number {
    const countInSec = countInBeats * this.score.secPerBeat;
    this.recording = recording;
    this.startedAt = at;
    this.startedFrom = fromSec;
    this.transport.start(at, fromSec, countInSec);
    this.fill(this.context.currentTime, this.context.currentTime + this.lookahead);
    if (!this.offline) this.timer = setInterval(this.tick, TICK_MS);
    return this.startedAt + countInSec;
  }

  /** Schedule everything due before `horizon` that is not scheduled yet. */
  private fill(now: number, horizon: number): void {
    // Neither a recording nor a file goes round a cycle.
    if (!this.recording) this.transport.extend(horizon);
    this.transport.drop(now - 1);
    for (const run of this.transport.runs) {
      let progress = this.progress.get(run);
      if (!progress) {
        progress = { voices: new Map(), notes: new Map(), ended: false, upTo: run.from };
        this.progress.set(run, progress);
      }
      this.fillRun(run, progress, now, Math.min(horizon, run.endsAt));
    }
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
          if (until > run.endsAt) this.synths.get(event.stripId)?.endNote(struck, run.endsAt);
        }
      }
    }

    if (to <= from) return;
    const { hits, secPerBeat, beatsPerBar } = this.score;
    const audible = Math.max(from, run.audibleFrom) - EPSILON;
    for (let i = firstAtOrAfter(hits, audible, (hit) => hit.atSec); i < hits.length; i += 1) {
      const hit = hits[i]!;
      if (hit.atSec >= to - EPSILON) break;
      this.pads.trigger(hit.pad, hit.velocity, clockAt(hit.atSec));
    }

    this.fillNotes(run, progress, from, to);

    const lastBeat = to === Infinity ? -1 : Math.ceil((to - EPSILON) / secPerBeat) - 1;
    for (let beat = Math.ceil((from - EPSILON) / secPerBeat); beat <= lastBeat; beat += 1) {
      const place = beat * secPerBeat;
      if (this.clickOn || place < run.audibleFrom - EPSILON) {
        this.click.at(clockAt(place), beat % beatsPerBar === 0);
      }
    }
    progress.upTo = to;
  }

  private fillNotes(run: Run, progress: Progress, from: number, to: number): void {
    const { notes } = this.score;
    const start = (event: NoteEvent, place: number) => {
      const synth = this.synths.get(event.stripId);
      if (!synth) return;
      const at = run.startsAt + (place - run.from);
      const until = Math.min(at + event.atSec + event.durationSec - place, run.endsAt);
      const struck = synth.noteOn(event.midi, event.velocity, at);
      if (!struck) return;
      synth.noteOff(event.midi, until);
      progress.notes.set(noteKey(event), { event, until, struck });
    };

    // A held sound that began before the place played from comes in there. A struck one has
    // been struck: hitting it again would be a note that is not in the song.
    if (from <= run.audibleFrom && to > run.audibleFrom) {
      for (const event of notes) {
        if (event.atSec >= run.audibleFrom - EPSILON) break;
        if (event.atSec + event.durationSec < run.audibleFrom + LEAST_REST_SEC) continue;
        const voice = this.score.instruments.get(event.stripId);
        if (voice && KEYS_PATCHES[voice].layers.some((layer) => layer.sustain > 0)) {
          start(event, run.audibleFrom);
        }
      }
    }

    const audible = Math.max(from, run.audibleFrom) - EPSILON;
    for (let i = firstAtOrAfter(notes, audible, (note) => note.atSec); i < notes.length; i += 1) {
      const event = notes[i]!;
      if (event.atSec >= to - EPSILON) break;
      start(event, event.atSec);
    }
  }

  /** Give every instrument track its instrument, with the sound it should have. */
  private tuneSynths(): void {
    for (const [stripId, voice] of this.score.instruments) {
      const strip = this.strips.get(stripId);
      if (!strip) continue;
      let synth = this.synths.get(stripId);
      if (!synth) {
        synth = new KeysSynth(this.context, false);
        synth.output.connect(strip.input);
        if (!this.room) {
          this.room = new Room(this.context);
          this.room.output.connect(this.output);
        }
        strip.merge.connect(this.room.input);
        this.synths.set(stripId, synth);
      }
      synth.setVoice(voice);
    }
  }

  /** Start a recording `into` seconds after its beginning, at `when` on the audio clock. */
  private startEvent(event: AudioEvent, when: number, into: number): Voice | null {
    const buffer = this.buffers.get(event.bufferId);
    const strip = this.strips.get(event.stripId);
    if (!buffer || !strip) return null;

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    const envelope = this.context.createGain();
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

  private createStrip(gain: number, pan: number): Strip {
    const input = this.context.createGain();
    // Always stereo inside, so that a mono recording in the middle keeps its full level.
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    const fader = this.context.createGain();
    fader.gain.value = gain;
    const split = this.context.createChannelSplitter(2);
    const merge = this.context.createChannelMerger(2);
    const [left, right] = balance(pan).map((level, side) => {
      const node = this.context.createGain();
      node.gain.value = level;
      split.connect(node, side);
      node.connect(merge, 0, side);
      return node;
    }) as [GainNode, GainNode];
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 512;
    input.connect(fader).connect(split);
    merge.connect(this.output);
    merge.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    return { input, fader, split, left, right, merge, analyser, buffer };
  }

  private plugDrums(stripId: string): void {
    this.pads.output.disconnect();
    const strip = this.strips.get(stripId);
    if (strip) this.pads.output.connect(strip.input);
  }
}
