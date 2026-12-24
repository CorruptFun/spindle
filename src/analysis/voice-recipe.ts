import { addVoices, type BackingSettings } from './backing';
import { blendSteps, cleanSteps } from './clean';
import { pitchSteps, type PitchTrack } from './pitch';
import { finish, type Steps } from './steps';
import { takeApart, withoutGaps } from './sung-voice';
import { layTuned, leavesAlone, planLead, tidySettings, type TuneSettings } from './tune';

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

/** The same, one step at a time. What is learned is given out as soon as it is there. */
export function* makeSteps(
  channels: readonly Float32Array[],
  sampleRate: number,
  { clean, tune, backing }: VoiceRecipe,
  known: Learned = {},
): Steps<Float32Array[], Learned> {
  const cleaning = clean > 0;
  const settings = tidySettings(tune);
  const others = backing && backing.parts.length > 0 ? backing : null;
  const plain = channels.map(withoutGaps);
  let { bare, pitch } = known;
  if (cleaning && !bare) {
    bare = yield* cleanSteps(channels, sampleRate);
    yield { bare };
  }
  const singing = others !== null || !leavesAlone(settings);
  if (singing && !pitch) {
    pitch = yield* pitchSteps(oneOf((cleaning && bare) || channels), sampleRate);
    yield { pitch };
  }

  const sung = cleaning && bare ? yield* blendSteps(plain, bare, clean) : plain;
  yield;
  const voice = singing && pitch ? yield* takeApart(sung, sampleRate, pitch) : null;
  if (!voice) return sung.map((channel) => (sung === plain ? channel.slice() : channel));
  const plans = yield* planLead(voice, settings, others !== null);
  const lead = yield* layTuned(sung, voice, plans, settings);
  return others ? yield* addVoices(lead, voice, plans, others) : lead;
}

/** One channel to listen to. */
export function oneOf(channels: readonly Float32Array[]): Float32Array {
  const [left, right] = channels;
  return left && right ? left.map((x, i) => (x + right[i]!) / 2) : left!;
}
