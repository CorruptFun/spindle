import type { PcmAudio } from '../core/types';

/** A drum machine shows eight pads at a time. Their order is the same in every kit (see studio/types). */
export const BANK_SIZE = 8;
/** The first bank is the kit's. The others hold only what the person puts there. */
export const BANK_COUNT = 4;
export const PAD_COUNT = BANK_SIZE * BANK_COUNT;

/** One sound on one pad. */
export interface PadSound {
  /** A short mono or stereo sound at the audio context's sample rate. The bank takes ownership. */
  readonly audio: PcmAudio;
  /**
   * Pads in the same choke group cut each other off, the way closing a hi-hat
   * silences the open one. Leave undefined for a pad that rings freely.
   */
  readonly chokeGroup?: number;
  /** It goes round and round until it is let go. The end must lead back into the beginning. */
  readonly loop?: boolean;
  /** It stops when it is let go. A sound that is neither held nor a loop plays through. */
  readonly held?: boolean;
  /**
   * The tempo it was stretched to fit. While the beat goes at another one, until
   * it has been made again, it is played that much faster or slower, in time.
   */
  readonly bpm?: number;
}

/** Everything the rest of the app may do to the bank of pads. */
export interface PadBankControl {
  /** The pads' stereo output, to plug into the mixer. */
  readonly output: AudioNode;

  /**
   * Put a sound on a pad, replacing what was there. null empties the pad. A
   * held or looping sound that is being heard carries on as the new one from
   * the same place in it, or ends if the new one is of another kind.
   */
  setSound(pad: number, sound: PadSound | null): void;

  /**
   * Play a pad. `velocity` is how hard it was hit, 0 to 1 (default 1). `when`
   * is a time on the audio context's clock; leave it out to play immediately,
   * which is what a finger on a pad needs.
   *
   * A held or looping sound is silent again after `durationSec`; without that
   * it sounds until `release`. Either way it cuts off what this pad was still
   * playing. Other sounds play through and take no notice of a duration.
   * `intoSec` comes in part way: as if the pad had been hit so long before.
   */
  trigger(
    pad: number,
    velocity?: number,
    when?: number,
    durationSec?: number,
    intoSec?: number,
  ): void;

  /**
   * Let go of a pad: a held or looping sound is silent by `when`, or at once
   * without it. A sound that only starts at `when` is left alone.
   */
  release(pad: number, when?: number): void;

  /**
   * A finger has taken the pad over: a held or looping sound that was laid down
   * to start in a moment does not. Nobody would be there to let go of it.
   */
  dropAhead(pad: number): void;

  /** Whether a held or looping sound is being heard on the pad, however it was started. */
  sounding(pad: number): boolean;

  /** The beat goes at this tempo from `when` on. Sounds that were made to fit it follow at once. */
  setTempo(bpm: number, when?: number): void;

  /**
   * How recently the pad sounded: 1 at the moment of a hit, fading to 0 over a
   * fraction of a second. For lighting the pad; cheap enough to call every frame.
   * Hits scheduled for the future do not light it until they actually sound. A
   * held or looping sound keeps it lit, a little less, until it ends.
   */
  glow(pad: number): number;

  /** Level of one pad: 0 = silent, 1 = full (fader travel, not gain). */
  setPadLevel(pad: number, position: number): void;

  /** Stop everything that is sounding or scheduled, without a click. */
  silence(): void;

  dispose(): void;
}
