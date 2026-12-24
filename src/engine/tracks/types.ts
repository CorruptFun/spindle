import type { SongSpace, StripRides, TrackEffects } from '../fx/types';
import type { InstrumentId } from '../keys/types';
import type { Master, MasterMeter } from '../master/types';
import type { PadSound } from '../sampler/types';

/** A stretch of recorded audio, placed in the song. All times in seconds. */
export interface AudioEvent {
  /** The track it plays through. */
  readonly stripId: string;
  /** The buffer it plays: see SongPlayerControl.setBuffer. */
  readonly bufferId: string;
  readonly atSec: number;
  readonly offsetSec: number;
  readonly durationSec: number;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
}

export interface DrumHit {
  readonly pad: number;
  readonly velocity: number;
  readonly atSec: number;
  /** How long the pad is held down, for one that is held. Missing for a hit. */
  readonly durationSec?: number;
}

export interface NoteEvent {
  /** The instrument track it plays on. */
  readonly stripId: string;
  readonly midi: number;
  readonly velocity: number;
  readonly atSec: number;
  readonly durationSec: number;
}

/** A recording played as an instrument. */
export interface SampleInstrument {
  /** See SongPlayerControl.setBuffer. Until it is there the track is silent. */
  readonly bufferId: string;
  /** The key at which it sounds as it was recorded. */
  readonly rootMidi: number;
  /** It goes round while the key is down. */
  readonly loop: boolean;
  /** It stops when the key comes up. */
  readonly held: boolean;
}

export type InstrumentSound = InstrumentId | SampleInstrument;

/** A song worked out as things that happen at times: all a player needs to know. */
export interface SongScore {
  readonly events: readonly AudioEvent[];
  /** In order of time. They play through `drumStripId`. */
  readonly hits: readonly DrumHit[];
  readonly drumStripId: string;
  /** Every instrument track, with notes or without, and the sound it has. */
  readonly instruments: ReadonlyMap<string, InstrumentSound>;
  /** In order of time. */
  readonly notes: readonly NoteEvent[];
  /** The lines that change along the song, for the tracks that have any. */
  readonly rides: ReadonlyMap<string, StripRides>;
  readonly secPerBeat: number;
  readonly beatsPerBar: number;
  /** Where the last clip ends. */
  readonly endSec: number;
  /** How long after that a recording played as an instrument is still ringing. Missing for not at all. */
  readonly ringSec?: number;
  /** The same for a sound on a pad. Whoever has the sounds works it out, for a file of one track as long as the others. */
  readonly padsRingSec?: number;
}

/** How one track sits in the mix. */
export interface StripSettings {
  /** Fader travel, 0..1. */
  readonly volume: number;
  readonly pan: number;
  /** False when it is muted, or another track is soloed. */
  readonly audible: boolean;
  readonly effects: TrackEffects;
}

export interface SongCycle {
  readonly startSec: number;
  readonly endSec: number;
}

export interface PlayOptions {
  readonly fromSec: number;
  /** Beats of clicks before the song starts. */
  readonly countInBeats?: number;
  /** Play straight through: ignore the cycle and do not stop at the end. */
  readonly recording?: boolean;
  /** With `recording`: go round the cycle all the same, for take after take. */
  readonly round?: boolean;
}

/** Everything the rest of the app may do to the player of songs. */
export interface SongPlayerControl {
  /** Change what plays. While playing, whatever did not change carries on undisturbed. */
  setScore(score: SongScore): void;
  setStrips(strips: ReadonlyMap<string, StripSettings>): void;
  /** The reverb and delay that every track can send to. */
  setSpace(space: SongSpace): void;
  /**
   * What the whole song goes through at the end. Switched on or off during a
   * recording, it waits until that is over: the song comes a little later with it.
   */
  setMaster(master: Master): void;
  setBuffer(id: string, buffer: AudioBuffer | null): void;
  /** By pad. null for a pad with nothing on it. */
  setKit(sounds: readonly (PadSound | null)[]): void;
  setCycle(cycle: SongCycle | null): void;
  /** A click on every beat while playing. */
  setClick(on: boolean): void;

  /** A key of an instrument track goes down under a finger: heard at once, playing or not. */
  noteOn(stripId: string, midi: number, velocity?: number): void;
  noteOff(stripId: string, midi: number): void;

  /** Returns the time on the audio context's clock at which `fromSec` sounds, its master's delay included. */
  play(options: PlayOptions): number;
  stop(): void;
  /** Put the song away: its tracks, and what still rings in the reverb and the echo. */
  clear(): void;
  readonly playing: boolean;
  /**
   * Where in the song is being heard, in seconds; before `fromSec` during a
   * count-in. The last place when stopped. Cheap enough to call every frame.
   */
  positionSec(): number;
  /** Peak level of a track after its fader. For meters: call every frame. */
  stripLevel(id: string): number;
  /** How much a track's compressor is turning it down just now, in dB from 0 up. */
  stripSqueeze(id: string): number;
  /** How loud the song is just now, and how much its master's limiter takes off. Nothing with the master off. */
  masterMeter(): MasterMeter;
  /** The song played out and stopped by itself. */
  onEnded: (() => void) | null;
  dispose(): void;
}
