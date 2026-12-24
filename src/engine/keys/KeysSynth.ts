import { clamp, midiToFrequency } from '@/lib/audio-math';
import { isKey, NoteKeeper } from './note-keeper';
import { decayAt, KEYS_PATCHES, layerPeak, panOf, ringsOutAfter } from './patches';
import type { KeysPatch, PatchLayer } from './patches';
import { Room } from './room';
import { DEFAULT_VELOCITY } from './types';
import type { InstrumentId, KeysControl, StruckNote } from './types';

/** Most notes that may ring at once; the oldest is faded out to make room. */
const MAX_VOICES = 24;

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
  private readonly room: Room | null;
  private readonly waves = new Map<readonly number[], PeriodicWave>();
  private readonly notes: NoteKeeper;
  private patch: KeysPatch = KEYS_PATCHES.piano;

  /** An instrument that is given a room elsewhere brings none of its own (`ownRoom` false). */
  constructor(context: BaseAudioContext, ownRoom = true) {
    this.context = context;
    this.notes = new NoteKeeper(context, MAX_VOICES);

    this.output = context.createGain();
    this.output.gain.value = 1;
    this.output.channelCount = 2;
    this.output.channelCountMode = 'explicit';
    this.output.channelInterpretation = 'speakers';

    this.dry = context.createGain();
    this.dry.connect(this.output);

    this.room = ownRoom ? new Room(context) : null;
    if (this.room) {
      this.dry.connect(this.room.input);
      this.room.output.connect(this.output);
    }
  }

  get voice(): InstrumentId {
    return this.patch.id;
  }

  setVoice(voice: InstrumentId): void {
    this.patch = KEYS_PATCHES[voice] ?? this.patch;
  }

  noteOn(midi: number, velocity = DEFAULT_VELOCITY, when?: number): StruckNote | null {
    if (!isKey(midi) || !(velocity > 0)) return null;
    const start = this.notes.timeOf(when);
    this.notes.makeRoom(midi, start);
    return this.build(midi, clamp(velocity, 0, 1), start);
  }

  noteOff(midi: number, when?: number): void {
    this.notes.keyUp(midi, when);
  }

  setSustain(on: boolean): void {
    this.notes.setSustain(on);
  }

  endNote(note: StruckNote, when: number): void {
    this.notes.endNote(note, when);
  }

  silence(): void {
    this.notes.silence();
  }

  dispose(): void {
    this.notes.dispose();
    this.waves.clear();
    this.dry.disconnect();
    this.room?.dispose();
    this.output.disconnect();
  }

  private build(midi: number, velocity: number, start: number): StruckNote {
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

    const note = {
      midi,
      release: patch,
      start,
      releaseAt: Infinity,
      endsAt: start + ringsOutAfter(patch, midi),
      pedalHeld: false,
      gate,
      level: 1,
      riseSec: 0,
      sources,
      nodes,
    };
    for (const source of sources) source.start(start);
    this.notes.keep(note);
    return note;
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
