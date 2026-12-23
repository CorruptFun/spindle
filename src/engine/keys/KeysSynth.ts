import { clamp, midiToFrequency } from '@/lib/audio-math';
import { decayAt, KEYS_PATCHES, layerPeak, panOf, ringsOutAfter } from './patches';
import type { KeysPatch, PatchLayer } from './patches';
import { DEFAULT_VELOCITY } from './types';
import type { InstrumentId, KeysControl, StruckNote } from './types';

/** Most notes that may ring at once; the oldest is faded out to make room. */
const MAX_VOICES = 24;
/** A stolen voice, a note struck again, or silence() fades this fast: short, but not a click. */
const CUT_SEC = 0.03;
/** The lowest and highest notes a piano has. Anything outside is not a key. */
const LOWEST_NOTE = 21;
const HIGHEST_NOTE = 108;

/** The room the instrument stands in: a short, dark tail under the notes. */
const ROOM_SEC = 1.3;
const ROOM_LEVEL = 0.2;
const ROOM_DECAY_SEC = 0.28;

interface Voice {
  readonly midi: number;
  readonly patch: KeysPatch;
  /** When the note starts on the audio clock. */
  readonly start: number;
  /** When a fade-out begins; Infinity while none is planned. */
  releaseAt: number;
  /** When the voice is silent by itself or by its fade. Infinity for a held, sustaining note. */
  endsAt: number;
  /** Its key is up, and only the pedal is keeping it. */
  pedalHeld: boolean;
  /** 1 while the note lives; faded to 0 to end it. Nothing else automates it. */
  readonly gate: GainNode;
  readonly sources: OscillatorNode[];
  readonly nodes: AudioNode[];
}

/**
 * The keyboard instrument: every note is a few oscillators built as the key
 * goes down, each with its own loudness curve, so there is nothing to load and
 * a key answers at once. Notes can also be placed at an exact time, which is
 * how a tune is played back in time.
 */
export class KeysSynth implements KeysControl {
  readonly output: GainNode;

  private readonly context: BaseAudioContext;
  private readonly dry: GainNode;
  private readonly room: ConvolverNode;
  private readonly roomLevel: GainNode;
  private readonly waves = new Map<readonly number[], PeriodicWave>();
  /** Oldest first. Voices leave the list when they end. */
  private readonly voices: Voice[] = [];
  private patch: KeysPatch = KEYS_PATCHES.piano;
  private sustain = false;

  constructor(context: BaseAudioContext) {
    this.context = context;

    this.output = context.createGain();
    this.output.gain.value = 1;
    this.output.channelCount = 2;
    this.output.channelCountMode = 'explicit';
    this.output.channelInterpretation = 'speakers';

    this.dry = context.createGain();
    this.dry.connect(this.output);

    this.room = context.createConvolver();
    this.room.buffer = roomImpulse(context);
    this.roomLevel = context.createGain();
    this.roomLevel.gain.value = ROOM_LEVEL;
    this.dry.connect(this.room);
    this.room.connect(this.roomLevel);
    this.roomLevel.connect(this.output);
  }

  get voice(): InstrumentId {
    return this.patch.id;
  }

  setVoice(voice: InstrumentId): void {
    this.patch = KEYS_PATCHES[voice] ?? this.patch;
  }

  noteOn(midi: number, velocity = DEFAULT_VELOCITY, when?: number): StruckNote | null {
    if (!Number.isInteger(midi) || midi < LOWEST_NOTE || midi > HIGHEST_NOTE) return null;
    if (!(velocity > 0)) return null;
    const now = this.context.currentTime;
    const start = when !== undefined && Number.isFinite(when) ? Math.max(when, now) : now;

    // The same key struck again: the string is hit afresh, not doubled.
    for (const voice of this.voices) {
      if (voice.midi === midi && voice.start <= start && voice.endsAt > start) {
        this.cut(voice, start);
      }
    }

    let ringing = 0;
    let oldest: Voice | null = null;
    for (const voice of this.voices) {
      if (voice.start > start || voice.endsAt <= start || voice.releaseAt <= start) continue;
      ringing += 1;
      if (!oldest || voice.start < oldest.start) oldest = voice;
    }
    if (oldest && ringing >= MAX_VOICES) this.cut(oldest, start);

    const voice = this.build(midi, clamp(velocity, 0, 1), start);
    this.voices.push(voice);
    return voice;
  }

  noteOff(midi: number, when?: number): void {
    const now = this.context.currentTime;
    const at = when !== undefined && Number.isFinite(when) ? Math.max(when, now) : now;
    for (const voice of this.voices) {
      if (voice.midi !== midi || voice.start > at) continue;
      if (voice.releaseAt !== Infinity || voice.pedalHeld) continue;
      if (this.sustain) voice.pedalHeld = true;
      else this.release(voice, at);
    }
  }

  setSustain(on: boolean): void {
    if (this.sustain === on) return;
    this.sustain = on;
    if (on) return;
    // The pedal comes up: every note it alone was holding is damped.
    const now = this.context.currentTime;
    for (const voice of this.voices) {
      if (!voice.pedalHeld) continue;
      voice.pedalHeld = false;
      this.release(voice, now);
    }
  }

  endNote(note: StruckNote, when: number): void {
    const voice = this.voices.find((each) => each === note);
    if (!voice || voice.endsAt <= when) return;
    if (voice.start >= when) this.cut(voice, when);
    else if (voice.patch.damped && voice.releaseAt > when) {
      voice.pedalHeld = false;
      this.fade(voice, when, voice.patch.releaseSec);
    }
  }

  silence(): void {
    const now = this.context.currentTime;
    for (const voice of [...this.voices]) this.cut(voice, now);
  }

  dispose(): void {
    for (const voice of this.voices) {
      for (const source of voice.sources) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // Already stopped.
        }
      }
      for (const node of voice.nodes) node.disconnect();
    }
    this.voices.length = 0;
    this.waves.clear();
    this.dry.disconnect();
    this.room.disconnect();
    this.roomLevel.disconnect();
    this.output.disconnect();
  }

  /** The key came up: damp the note, though never before it has had time to be heard. */
  private release(voice: Voice, at: number): void {
    if (!voice.patch.damped || voice.releaseAt !== Infinity) return;
    const from = Math.max(at, voice.start + voice.patch.minHoldSec);
    if (from >= voice.endsAt) return;
    this.fade(voice, from, voice.patch.releaseSec);
  }

  /** End a voice quickly from `at`. A voice that would only start then never sounds. */
  private cut(voice: Voice, at: number): void {
    if (voice.start >= at) {
      voice.releaseAt = at;
      voice.endsAt = at;
      this.stop(voice, at);
      return;
    }
    // Already on its way out sooner than this would manage: leave it.
    if (voice.endsAt <= at + CUT_SEC) return;
    this.fade(voice, at, CUT_SEC);
  }

  private fade(voice: Voice, at: number, overSec: number): void {
    const param = voice.gate.gain;
    if (voice.releaseAt !== Infinity) {
      // A fade is already drawn on the gate. Where it has begun, its level is unknown and it is
      // on its way out anyway; where it is still to come, this one replaces it.
      if (voice.releaseAt <= at) return;
      param.cancelScheduledValues(at);
    }
    voice.releaseAt = at;
    voice.endsAt = at + overSec;
    param.setValueAtTime(1, at);
    param.linearRampToValueAtTime(0, at + overSec);
    this.stop(voice, at + overSec);
  }

  private stop(voice: Voice, at: number): void {
    for (const source of voice.sources) {
      try {
        source.stop(at);
      } catch {
        // Already stopped.
      }
    }
  }

  private build(midi: number, velocity: number, start: number): Voice {
    const { context, patch } = this;
    const frequency = midiToFrequency(midi);
    const sources: OscillatorNode[] = [];
    const nodes: AudioNode[] = [];

    const gate = context.createGain();
    gate.gain.value = 1;
    const level = context.createGain();
    level.gain.value = patch.gain;
    const pan = context.createStereoPanner();
    pan.pan.value = panOf(midi) * (patch.spread ?? 1);
    gate.connect(level);
    level.connect(pan);
    pan.connect(this.dry);
    nodes.push(gate, level, pan);

    for (const layer of patch.layers) {
      const peak = layerPeak(layer, velocity);
      if (peak <= 0) continue;
      const pitch = frequency * layer.ratio * 2 ** (layer.cents / 1200);
      // Nothing above what the audio can carry: it would only fold back as noise.
      if (pitch >= context.sampleRate * 0.45) continue;

      const oscillator = context.createOscillator();
      if (layer.harmonics) oscillator.setPeriodicWave(this.waveOf(layer.harmonics));
      else oscillator.type = 'sine';
      oscillator.frequency.value = pitch;

      const envelope = context.createGain();
      const decay = decayAt(patch, layer, midi);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(peak, start + layer.attackSec);
      envelope.gain.setTargetAtTime(peak * layer.sustain, start + layer.attackSec, decay);

      oscillator.connect(envelope);
      envelope.connect(gate);
      sources.push(oscillator);
      nodes.push(oscillator, envelope);

      if (layer.fm) this.bend(oscillator, layer, pitch, start, sources, nodes);
    }

    const voice: Voice = {
      midi,
      patch,
      start,
      releaseAt: Infinity,
      endsAt: start + ringsOutAfter(patch, midi),
      pedalHeld: false,
      gate,
      sources,
      nodes,
    };

    const first = sources[0];
    if (first) {
      first.onended = () => {
        for (const node of nodes) node.disconnect();
        const index = this.voices.indexOf(voice);
        if (index >= 0) this.voices.splice(index, 1);
      };
    }
    for (const source of sources) source.start(start);
    // A struck sound ends by itself; nothing has to remember to stop it.
    if (voice.endsAt !== Infinity) this.stop(voice, voice.endsAt);
    return voice;
  }

  /** A second oscillator bending the first one's pitch, for bell and tine colours. */
  private bend(
    carrier: OscillatorNode,
    layer: PatchLayer,
    pitch: number,
    start: number,
    sources: OscillatorNode[],
    nodes: AudioNode[],
  ): void {
    const fm = layer.fm;
    if (!fm) return;
    const bendPitch = pitch * fm.ratio;
    if (bendPitch >= this.context.sampleRate * 0.45) return;

    const bender = this.context.createOscillator();
    bender.type = 'sine';
    bender.frequency.value = bendPitch;
    const depth = this.context.createGain();
    // The bend is measured in hertz either side of the pitch.
    depth.gain.setValueAtTime(fm.index * bendPitch, start);
    depth.gain.setTargetAtTime(fm.indexSustain * bendPitch, start, fm.indexDecaySec);
    bender.connect(depth);
    depth.connect(carrier.frequency);
    sources.push(bender);
    nodes.push(bender, depth);
  }

  /** One cycle of a layer's wave. Drawn once per shape and shared by every note that uses it. */
  private waveOf(harmonics: readonly number[]): PeriodicWave {
    let wave = this.waves.get(harmonics);
    if (!wave) {
      const real = new Float32Array(harmonics.length + 1);
      const imag = new Float32Array(harmonics.length + 1);
      harmonics.forEach((levelOf, index) => {
        imag[index + 1] = levelOf;
      });
      wave = this.context.createPeriodicWave(real, imag);
      this.waves.set(harmonics, wave);
    }
    return wave;
  }
}

/**
 * The sound of a small room, made rather than recorded: noise that dies away,
 * darker as it goes, different in each ear. Always the same noise, so the
 * instrument sounds the same every time it is opened.
 */
function roomImpulse(context: BaseAudioContext): AudioBuffer {
  const frames = Math.max(1, Math.round(ROOM_SEC * context.sampleRate));
  const buffer = context.createBuffer(2, frames, context.sampleRate);
  let seed = 0x2f6e2b1;
  const noise = () => {
    // A small linear congruential generator: plenty for a reverb tail.
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 0x80000000;
  };
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < frames; i += 1) {
      const t = i / context.sampleRate;
      // The top end is lost first, as in a furnished room.
      const darken = 0.08 + 0.5 * Math.exp(-t / 0.12);
      smooth += darken * (noise() - smooth);
      data[i] = smooth * Math.exp(-t / ROOM_DECAY_SEC);
    }
  }
  return buffer;
}
