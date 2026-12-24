import { planSingers, type BackingSettings } from './backing';
import { blendSteps, cleanSteps } from './clean';
import { layVoices } from './lay-voices';
import { followPitch, hearVoice, type PitchTrack } from './pitch';
import { finish, type Steps } from './steps';
import { silenceGaps, takeApart } from './sung-voice';
import { leavesAlone, planLead, tidySettings, type TuneSettings } from './tune';

/** Everything that is done to a recorded voice before its track's effects, in this order. */
export interface VoiceRecipe {
  /** How much of what goes on behind the voice is taken away, 0..1. */
  readonly clean: number;
  readonly tune: TuneSettings;
  /** Voices added to it. Null for none; with some, it comes out in stereo. */
  readonly backing: BackingSettings | null;
}

/** What is found out about a recording on the way. It takes long, and stays true whatever the recipe. */
export interface Learned {
  /** The recording with all of the noise gone, as `cleanSteps` gives it. */
  readonly bare?: readonly Float32Array[];
  /** What was sung. Heard in the clean recording when it is to be cleaned, else as it is. */
  readonly pitch?: PitchTrack;
}

/** A recording made to a recipe. Returns new arrays, as long as those given. */
export function makeVoice(
  channels: readonly Float32Array[],
  sampleRate: number,
  recipe: VoiceRecipe,
  known: Learned = {},
): Float32Array[] {
  return finish(makeSteps(channels, sampleRate, recipe, known));
}

/**
 * The same, one step at a time. What is learned is given out as soon as it is
 * there, and is not needed here any more.
 *
 * A long recording takes hundreds of megabytes, so there are as few copies of it
 * as can be: of the recording, of what is left of it without the noise, and then
 * of the other side. With `mayOverwrite` it is made in the arrays given,
 * those of what is known included.
 */
export function* makeSteps(
  channels: readonly Float32Array[],
  sampleRate: number,
  { clean, tune, backing }: VoiceRecipe,
  { bare: knownBare, pitch: knownPitch }: Learned = {},
  mayOverwrite = false,
): Steps<Float32Array[], Learned> {
  const settings = tidySettings(tune);
  const others = backing && backing.parts.length > 0 ? backing : null;
  const singing = others !== null || !leavesAlone(settings);
  const sung = channels.map((channel) =>
    mayOverwrite ? channel : clean > 0 ? new Float32Array(channel.length) : channel.slice(),
  );
  let pitch = knownPitch;
  if (clean > 0) {
    const bare = knownBare ?? (yield* cleanSteps(channels, sampleRate));
    const heard = singing && !pitch ? yield* hearVoice(bare, sampleRate) : null;
    yield* blendSteps(channels, bare, clean, sung);
    if (!knownBare) yield { bare };
    if (heard) yield { pitch: (pitch = yield* followPitch(heard)) };
  } else {
    sung.forEach(silenceGaps);
    if (singing && !pitch) {
      yield { pitch: (pitch = yield* followPitch(yield* hearVoice(sung, sampleRate))) };
    }
  }
  yield;
  const voice = singing && pitch ? yield* takeApart(sung, sampleRate, pitch) : null;
  if (!voice) return sung;
  const plans = yield* planLead(voice, settings, others !== null);
  const singers = others && (yield* planSingers(voice, plans, others));
  // What was known of it has been used by now, and is as large as the side that is still to come.
  const spare = mayOverwrite && clean > 0 ? knownBare?.[0] : undefined;
  return yield* layVoices(sung, voice, plans, settings.formant, singers, { spare });
}

/** One channel to listen to. */
export function oneOf(channels: readonly Float32Array[]): Float32Array {
  const [left, right] = channels;
  return left && right ? left.map((x, i) => (x + right[i]!) / 2) : left!;
}
