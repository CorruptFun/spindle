import { clamp, faderToGain } from '@/lib/audio-math';
import { pcmFrames } from '../core/types';
import { bufferFor } from './buffers';
import { glowLevel, latestHitAt, velocityGain } from './glow';
import { Playhead } from './playhead';
import { PAD_COUNT } from './types';
import type { PadBankControl, PadSound } from './types';

/** Same smoothing as the mixer's faders. */
const SMOOTHING_SECONDS = 0.008;

/** A choke, a voice cap or silence() fades a voice over this long: short, but not a click. */
const FADE_SEC = 0.005;

/** A loop comes in over this long: made to go round, it may begin in the middle of a wave. */
const LOOP_RISE_SEC = 0.002;

/** One version of a sound goes over into the next in this time, a moment from now. */
const HAND_OVER_SEC = 0.012;
const HAND_OVER_DELAY_SEC = 0.02;

/** Most voices one pad may have ringing; the oldest is faded out to make room. */
const MAX_VOICES_PER_PAD = 8;

/**
 * Hit times remembered per pad for its light. Enough for every hit the
 * sequencer can schedule ahead in a background tab (1.5 s at 180 BPM is 18
 * sixteenths) plus the one that is sounding.
 */
const GLOW_SLOTS = 32;

/** How lit a pad is while a held or looping sound goes on. */
const HELD_GLOW = 0.5;

/** Two moments this close are the same one: a touch that ends as the next begins does not end that too. */
const SAME_MOMENT_SEC = 0.0005;

/** A sound as it is ready to be played. */
interface Loaded {
  readonly buffer: AudioBuffer;
  /** Stops when it is let go: a held one, and a loop, which would never end by itself. */
  readonly long: boolean;
  readonly loop: boolean;
  /** The tempo it was made for, if it was. */
  readonly bpm: number | undefined;
}

interface Voice {
  readonly loaded: Loaded;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly velocityGain: number;
  /** When the voice starts on the audio clock. */
  readonly start: number;
  /** How long it takes to come in. 0 for at once. */
  readonly riseSec: number;
  readonly playhead: Playhead;
  /** When a fade-out begins; Infinity while none is planned. */
  fadeAt: number;
}

interface Pad {
  /** What was put there, to know it when it comes again. */
  sound: PadSound | null;
  loaded: Loaded | null;
  chokeGroup: number | undefined;
  /** Fader travel. */
  position: number;
  /** Not there until the pad has had a sound: a node that does nothing still costs a little. */
  level: GainNode | null;
  /** Oldest first. Voices leave the list when they end. */
  readonly voices: Voice[];
  readonly hits: Float64Array;
  nextHit: number;
}

export class PadBank implements PadBankControl {
  readonly output: GainNode;

  private readonly context: BaseAudioContext;
  private readonly pads: Pad[] = [];
  /** The beat's tempo, once it is known. */
  private bpm: number | null = null;

  constructor(context: BaseAudioContext) {
    this.context = context;

    this.output = context.createGain();
    this.output.gain.value = 1;
    // Stereo out whatever the sounds are: mono hits are spread to both sides.
    this.output.channelCount = 2;
    this.output.channelCountMode = 'explicit';
    this.output.channelInterpretation = 'speakers';

    for (let i = 0; i < PAD_COUNT; i += 1) {
      this.pads.push({
        sound: null,
        loaded: null,
        chokeGroup: undefined,
        position: 1,
        level: null,
        voices: [],
        hits: new Float64Array(GLOW_SLOTS).fill(-Infinity),
        nextHit: 0,
      });
    }
  }

  setSound(pad: number, sound: PadSound | null): void {
    const target = this.pad(pad);
    if (!target) throw new RangeError(`There is no pad ${pad}`);
    if (sound === target.sound) return;
    const loaded = sound && this.load(sound);
    target.sound = sound;
    target.loaded = loaded;
    target.chokeGroup = sound?.chokeGroup;

    // A sound that is being held is heard change; one that was only hit rings out as it was.
    for (const voice of target.voices.slice()) {
      if (!voice.loaded.long) continue;
      if (loaded?.long) this.handOver(target, voice, loaded);
      else this.end(voice, this.context.currentTime);
    }
  }

  trigger(pad: number, velocity = 1, when?: number, durationSec?: number, intoSec = 0): void {
    const target = this.pad(pad);
    const loaded = target?.loaded;
    if (!target || !loaded) return;
    const gain = velocityGain(velocity);
    if (gain <= 0) return;

    const start = this.notBefore(when);
    const place = Math.max(0, intoSec) * this.rateOf(loaded);
    // Come in on after its end, there is nothing left of it.
    if (!loaded.loop && place >= loaded.buffer.duration) return;

    if (target.chokeGroup !== undefined) this.choke(target.chokeGroup, target, start);
    if (loaded.long) this.cutOff(target, start);

    let ringing = 0;
    let oldest: Voice | null = null;
    for (const voice of target.voices) {
      if (voice.fadeAt !== Infinity) continue;
      ringing += 1;
      if (!oldest || voice.start < oldest.start) oldest = voice;
    }
    if (oldest && ringing >= MAX_VOICES_PER_PAD) this.fade(target, oldest, start);

    const rise = place > 0 ? FADE_SEC : loaded.loop ? LOOP_RISE_SEC : 0;
    const voice = this.play(target, loaded, gain, start, place, rise);
    if (loaded.long && durationSec !== undefined && Number.isFinite(durationSec)) {
      this.end(voice, start + Math.max(0, durationSec));
    }

    target.hits[target.nextHit] = start;
    target.nextHit = (target.nextHit + 1) % GLOW_SLOTS;
  }

  release(pad: number, when?: number): void {
    const target = this.pad(pad);
    if (!target) return;
    const at = this.notBefore(when);
    const latest = when === undefined ? at : at - SAME_MOMENT_SEC;
    for (const voice of target.voices) {
      if (voice.loaded.long && voice.start <= latest) this.end(voice, at);
    }
  }

  dropAhead(pad: number): void {
    const target = this.pad(pad);
    if (!target) return;
    const now = this.context.currentTime;
    for (const voice of target.voices) {
      if (voice.loaded.long && voice.start > now) this.fade(target, voice, now);
    }
  }

  sounding(pad: number): boolean {
    const now = this.context.currentTime;
    return !!this.pad(pad)?.voices.some(
      ({ loaded, start, fadeAt }) => loaded.long && start <= now && now < fadeAt,
    );
  }

  setTempo(bpm: number, when?: number): void {
    if (!(bpm > 0) || bpm === this.bpm) return;
    this.bpm = bpm;
    const at = this.notBefore(when);
    for (const { voices } of this.pads) {
      for (const { loaded, source, playhead } of voices) {
        if (loaded.bpm === undefined) continue;
        const rate = this.rateOf(loaded);
        source.playbackRate.cancelScheduledValues(at);
        source.playbackRate.setValueAtTime(rate, at);
        playhead.setRate(rate, at);
      }
    }
  }

  glow(pad: number): number {
    const target = this.pad(pad);
    if (!target) return 0;
    const now = this.context.currentTime;
    const flash = glowLevel(now - latestHitAt(target.hits, now));
    return flash < HELD_GLOW && this.sounding(pad) ? HELD_GLOW : flash;
  }

  setPadLevel(pad: number, position: number): void {
    const target = this.pad(pad);
    if (!target || !Number.isFinite(position)) return;
    target.position = clamp(position, 0, 1);
    target.level?.gain.setTargetAtTime(
      faderToGain(target.position),
      this.context.currentTime,
      SMOOTHING_SECONDS,
    );
  }

  silence(): void {
    const now = this.context.currentTime;
    for (const pad of this.pads) {
      for (const voice of pad.voices) this.fade(pad, voice, now);
    }
  }

  dispose(): void {
    for (const pad of this.pads) {
      for (const voice of pad.voices) {
        voice.source.onended = null;
        try {
          voice.source.stop();
        } catch {
          // Already stopped.
        }
        voice.source.disconnect();
        voice.gain.disconnect();
      }
      pad.voices.length = 0;
      pad.sound = null;
      pad.loaded = null;
      pad.level?.disconnect();
      pad.level = null;
    }
    this.output.disconnect();
  }

  private pad(pad: number): Pad | undefined {
    return Number.isInteger(pad) ? this.pads[pad] : undefined;
  }

  /** A time on the audio clock that has not gone by. Now, without one. */
  private notBefore(when: number | undefined): number {
    const now = this.context.currentTime;
    return when !== undefined && Number.isFinite(when) ? Math.max(when, now) : now;
  }

  private load(sound: PadSound): Loaded {
    const { audio } = sound;
    if (audio.sampleRate !== this.context.sampleRate) {
      throw new RangeError(
        `Pad sound is at ${audio.sampleRate} Hz but the audio runs at ${this.context.sampleRate} Hz`,
      );
    }
    const channels = audio.channels.length;
    if (channels < 1 || channels > 2 || pcmFrames(audio) === 0) {
      throw new RangeError('A pad sound must be mono or stereo and not empty');
    }
    const loop = sound.loop === true;
    return {
      buffer: bufferFor(audio),
      long: loop || sound.held === true,
      loop,
      bpm: sound.bpm,
    };
  }

  /** How fast a sound has to be played for the beat it is to fit. 1 for one that was made for it, or for none. */
  private rateOf({ bpm }: Loaded): number {
    if (bpm === undefined || this.bpm === null) return 1;
    const rate = this.bpm / bpm;
    // Exactly 1 leaves the samples as they are.
    return Math.abs(rate - 1) < 1e-6 ? 1 : rate;
  }

  private levelOf(pad: Pad): GainNode {
    if (!pad.level) {
      pad.level = this.context.createGain();
      pad.level.gain.value = faderToGain(pad.position);
      pad.level.connect(this.output);
    }
    return pad.level;
  }

  /** `place` is in seconds of the sound. */
  private play(
    pad: Pad,
    loaded: Loaded,
    velocityGain: number,
    start: number,
    place: number,
    riseSec: number,
  ): Voice {
    const { buffer, loop } = loaded;
    const rate = this.rateOf(loaded);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    if (rate !== 1) source.playbackRate.value = rate;
    const gain = this.context.createGain();
    if (riseSec > 0) {
      gain.gain.value = 0;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(velocityGain, start + riseSec);
    } else {
      gain.gain.value = velocityGain;
    }
    source.connect(gain);
    gain.connect(this.levelOf(pad));

    const playhead = new Playhead(start, place, rate);
    const voice: Voice = {
      loaded,
      source,
      gain,
      velocityGain,
      start,
      riseSec,
      playhead,
      fadeAt: Infinity,
    };
    pad.voices.push(voice);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      const index = pad.voices.indexOf(voice);
      if (index >= 0) pad.voices.splice(index, 1);
    };
    if (place > 0) source.start(start, loop ? place % buffer.duration : place);
    else source.start(start);
    return voice;
  }

  /** Go on with another version of the sound from the same share of it, until the same moment. */
  private handOver(pad: Pad, voice: Voice, loaded: Loaded): void {
    const at = this.context.currentTime + HAND_OVER_DELAY_SEC;
    if (voice.fadeAt <= at + HAND_OVER_SEC) return;
    const { velocityGain, fadeAt } = voice;
    const joins = Math.max(at, voice.start);
    const share = voice.playhead.placeAt(joins) / voice.loaded.buffer.duration;
    this.fade(pad, voice, joins, HAND_OVER_SEC);
    if (!loaded.loop && share >= 1) return;
    const place = (loaded.loop ? share % 1 : share) * loaded.buffer.duration;
    const rise = joins > voice.start ? HAND_OVER_SEC : voice.riseSec;
    const next = this.play(pad, loaded, velocityGain, joins, place, rise);
    if (fadeAt !== Infinity) this.fadeFrom(next, fadeAt, FADE_SEC);
  }

  /** Fade out every voice of the other pads in `group`, from `at`. */
  private choke(group: number, hit: Pad, at: number): void {
    for (const pad of this.pads) {
      if (pad !== hit && pad.chokeGroup === group) this.cutOff(pad, at);
    }
  }

  private cutOff(pad: Pad, at: number): void {
    for (const voice of pad.voices) {
      // Only what is already sounding is cut off. A hit scheduled for later is left alone:
      // it is still to come, and a finger now has no business deleting it.
      if (voice.start >= at) continue;
      if (voice.loaded.long) this.end(voice, at);
      else this.fade(pad, voice, at);
    }
  }

  /**
   * Have a held or looping voice silent by `at`, as far as there is time left
   * for it: a loop that ends with a whole round would otherwise be heard to
   * begin another. One that has only just begun is a blip, not nothing.
   */
  private end(voice: Voice, at: number): void {
    this.fadeFrom(voice, Math.max(at - FADE_SEC, this.context.currentTime, voice.start), FADE_SEC);
  }

  /**
   * Fade a voice out from `at`. A voice that would only start at or after `at`
   * never sounds, and its pad will not light for it.
   */
  private fade(pad: Pad, voice: Voice, at: number, fadeSec = FADE_SEC): void {
    if (voice.start < at) {
      this.fadeFrom(voice, at, fadeSec);
      return;
    }
    if (voice.fadeAt <= at) return;
    voice.fadeAt = at;
    // Stopping before the start time means the source plays nothing.
    voice.source.stop(at);
    const slot = pad.hits.indexOf(voice.start);
    if (slot >= 0) pad.hits[slot] = -Infinity;
  }

  private fadeFrom(voice: Voice, at: number, fadeSec: number): void {
    // Any later fade is replaced by an earlier one, and never the other way round.
    if (voice.fadeAt <= at) return;
    voice.fadeAt = at;
    const param = voice.gain.gain;
    const { start, riseSec, velocityGain } = voice;
    param.cancelScheduledValues(at);
    if (at < start + riseSec) {
      // Still on its way up: that ends here.
      param.linearRampToValueAtTime((velocityGain * (at - start)) / riseSec, at);
    } else {
      param.setValueAtTime(velocityGain, at);
    }
    param.linearRampToValueAtTime(0, at + fadeSec);
    voice.source.stop(at + fadeSec);
  }
}
