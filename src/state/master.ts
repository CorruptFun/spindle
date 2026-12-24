/**
 * The end of a song, for the store: turning its master, measuring how loud it
 * is, and making it as loud as it should be.
 */
import type { AudioEngine } from '@/engine/AudioEngine';
import type { Loudness, Master, MasterMeter } from '@/engine/master/types';
import { MASTER_RANGE } from '@/engine/master/types';
import type { FoundGain } from '@/engine/master/finish';
import {
  inTurn,
  renderFinished,
  renderToMatch,
  type FinishedRender,
} from '@/engine/tracks/render-finished';
import type { StudioProject } from '@/studio';
import { songEnd, type SongDoc } from '@/studio/tracks';
import { changeMaster, withStyle, type MasterChange } from '@/studio/tracks/master';
import { renderPadsAt } from './pad-sounds';
import type { Job, SoundForRender } from './song-files';

/** What these need from the store that holds the open song. */
export interface MasterHost {
  engine(): AudioEngine | null;
  song(): SongDoc;
  beat(): StudioProject;
  notify(message: string): void;
  recording(): boolean;
  /** Ready, not recording, and nothing else being made into a file. */
  free(): boolean;
  /** Changes with the same `run`, one soon after the other, are one step to undo. */
  change(master: Master, run: string | null): void;
  /** Null when it is not known how loud the song is now. */
  show(loudness: Loudness | null): void;
  /** Show what is going on. The result says whether it is still wanted: Cancel says no. */
  begin(what: 'loudness'): () => boolean;
  end(wanted: () => boolean): void;
  /** Make `job` the one whose progress is shown and which Cancel calls off. */
  follow<T>(job: Job<T>): Promise<T>;
  soundForRender(wanted: () => boolean): Promise<SoundForRender | null>;
}

/** Closer than this to what was asked for, it is what was asked for. */
const NEAR_LU = 0.3;
const NO_METER: MasterMeter = { shortTerm: -Infinity, limiting: 0 };

const lufs = (value: number, digits = 1) =>
  `${value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)} LUFS`;

/** What a song as it is now, or was then, sounds like: any other of these and it may be as loud no more. */
type Heard = readonly unknown[];
const heardOf = ({ tracks, scale, space }: SongDoc, project: StudioProject): Heard => [
  tracks,
  scale,
  space,
  project,
];
const alike = (a: Heard, b: Heard) => a.every((part, i) => part === b[i]);

/** About how much of the time one pad takes that has to be made, and all of them at most. */
const PAD_SHARE = 0.03;
const PADS_SHARE = 0.5;

/** Make the pads the song plays, and then `work` with everything that renders it. */
export function renderWith<T>(
  { song, project, score, strips, buffers }: SoundForRender,
  sampleRate: number,
  work: (whole: FinishedRender) => Job<T>,
): Job<T> {
  const heard = strips.get(score.drumStripId)?.audible ?? false;
  const struck = new Set(heard ? score.hits.map(({ pad }) => pad) : []);
  const pads = renderPadsAt(project, sampleRate, struck);
  return inTurn(
    pads,
    (kit) =>
      work({
        ...{ score, strips, space: song.space, buffers, kit },
        ...{ sampleRate, master: song.master },
      }),
    Math.min(PADS_SHARE, pads.toMake * PAD_SHARE),
  );
}

export function songMaster(host: MasterHost) {
  /** The song whose loudness is shown. */
  let measured: { readonly heard: Heard; readonly master: Master } | null = null;

  const change = (master: Master, run: string | null): void => {
    const was = host.song().master;
    if (master === was) return;
    host.change(master, run);
    if (master.on !== was.on && host.recording()) {
      host.notify(
        `The master is switched ${master.on ? 'on' : 'off'} as soon as the recording is over.`,
      );
    }
  };

  function setMaster(edit: MasterChange): void {
    const { master } = host.song();
    const knobs = Object.entries(edit).map(([name, to]) =>
      typeof to === 'object' ? `${name} ${Object.keys(to).join()}` : name,
    );
    // A switch is not dragged: each time is a step of its own.
    change(changeMaster(master, edit), 'on' in edit ? null : `master ${knobs.join()}`);
  }

  function chooseMasterStyle(id: string): void {
    change(withStyle(host.song().master, id), null);
  }

  /** The song was changed, or another is open: what was measured may be true no more. */
  function songChanged(): void {
    if (!measured) return;
    const { heard, master } = measured;
    const song = host.song();
    if (master === song.master && alike(heard, heardOf(song, host.beat()))) return;
    measured = null;
    host.show(null);
  }

  /** This is how loud a song is that was rendered. It is shown if the song is still that one. */
  function measuredAs(loudness: Loudness, { song, project }: SoundForRender): boolean {
    const now = host.song();
    const heard = heardOf(song, project);
    if (now.master !== song.master || !alike(heard, heardOf(now, host.beat()))) return false;
    measured = { heard, master: song.master };
    host.show(loudness);
    return true;
  }

  /** Render the song for something that is to be known about it. Null when it is not known in the end. */
  async function listen<T>(
    work: (sound: SoundForRender, sampleRate: number) => Job<T>,
  ): Promise<{ readonly result: T; readonly sound: SoundForRender } | null> {
    const engine = host.engine();
    if (!engine || !host.free()) return null;
    if (songEnd(host.song().tracks, host.beat().bpm) === 0) {
      host.notify('There is nothing in the song to measure yet.');
      return null;
    }
    const wanted = host.begin('loudness');
    try {
      const sound = await host.soundForRender(wanted);
      if (!sound) return null;
      const result = await host.follow(work(sound, engine.context.sampleRate));
      return wanted() ? { result, sound } : null;
    } catch {
      if (wanted()) {
        host.notify(
          'The song could not be measured. It may need more memory than this device has free.',
        );
      }
      return null;
    } finally {
      host.end(wanted);
    }
  }

  const silent = (): null => {
    host.notify(
      'Nothing can be heard in the song, so it has no loudness. Unmute a track and try again.',
    );
    return null;
  };

  async function measureLoudness(): Promise<Loudness | null> {
    const heard = await listen((sound, rate) => renderWith(sound, rate, renderFinished));
    if (!heard) return null;
    const { loudness } = heard.result;
    if (loudness.integrated === -Infinity) return silent();
    if (measuredAs(loudness, heard.sound)) return loudness;
    host.notify('The song was changed while it was being measured. Measure it again.');
    return null;
  }

  async function matchLoudness(target: number): Promise<Loudness | null> {
    const heard = await listen((sound, rate) =>
      renderWith(sound, rate, (whole) =>
        renderToMatch({ ...whole, master: { ...whole.master, on: true } }, target),
      ),
    );
    if (!heard) return null;
    const { result: found, sound } = heard;
    if (!found) return silent();
    const now = host.song();
    if (
      now.master !== sound.song.master ||
      !alike(heardOf(sound.song, sound.project), heardOf(now, host.beat()))
    ) {
      host.notify(
        'The song was changed while it was being measured, so it is as loud as it was. Choose the loudness again.',
      );
      return null;
    }
    const master = changeMaster(now.master, { on: true, gainDb: found.gainDb });
    change(master, null);
    measuredAs(found.loudness, { ...sound, song: { ...sound.song, master: host.song().master } });
    sayHowClose(found, target);
    return found.loudness;
  }

  function sayHowClose({ gainDb, loudness }: FoundGain, target: number): void {
    const off = target - loudness.integrated;
    if (Math.abs(off) <= NEAR_LU) return;
    const is = `The song is at ${lufs(loudness.integrated)} now`;
    const wanted = lufs(target, 0);
    if (off < 0) {
      host.notify(
        `${is}, as soft as the master can make it. Turn its tracks down to get it to ${wanted}.`,
      );
    } else if (gainDb >= MASTER_RANGE.gainDb.max) {
      host.notify(
        `${is}, as loud as the master can make it. Turn its tracks up to get it to ${wanted}.`,
      );
    } else {
      host.notify(
        `${is}. More would only squash it. To get closer to ${wanted}, turn down what sticks out most.`,
      );
    }
  }

  return {
    setMaster,
    chooseMasterStyle,
    songChanged,
    measuredAs,
    measureLoudness,
    matchLoudness,
    readMasterMeter: () => host.engine()?.song.masterMeter() ?? NO_METER,
  };
}
