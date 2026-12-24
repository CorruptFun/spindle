import type { ReactNode } from 'react';
import type { Workspace } from '@/state/settings';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import styles from './HelpSheet.module.css';
import { useIsDesktop } from './use-desktop';

interface Tip {
  mark: ReactNode;
  text: string;
  /** About a control that Play mode does not show. */
  beyondPlay?: boolean;
  /** About something only Play mode has. */
  onlyPlay?: boolean;
  /**
   * 'only': for a desk-sized screen, where the room is laid out differently and a
   * keyboard is to hand. 'never': describes the hand-held layout, so left out there.
   */
  desk?: 'only' | 'never';
}

/** Small pictures for the guide, drawn on the same 24-unit grid as the app's other marks. */
const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

const PLAY = (
  <path
    fill="currentColor"
    d="M8.5 5.6v12.8a.6.6 0 0 0 .92.5l9.9-6.4a.6.6 0 0 0 0-1L9.42 5.1a.6.6 0 0 0-.92.5Z"
  />
);
const RECORD = (
  <>
    <circle cx="12" cy="12" r="9" {...stroke} />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" />
  </>
);
const FADER = (
  <>
    <path d="M3 12h18" {...stroke} />
    <rect x="9" y="6" width="6" height="12" rx="1.5" fill="currentColor" />
  </>
);
const PLUS = <path d="M12 5v14M5 12h14" {...stroke} />;
const PADS = (
  <>
    <rect x="4" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
    <rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
  </>
);
const LOOP = (
  <path d="M17 4l3 3-3 3M20 7H8a4 4 0 0 0-4 4M7 20l-3-3 3-3M4 17h12a4 4 0 0 0 4-4" {...stroke} />
);
const DOT = <circle cx="12" cy="12" r="6" fill="currentColor" />;
const STEPS = (
  <>
    <rect x="3" y="9" width="4" height="6" rx="1" fill="currentColor" />
    <rect x="8.5" y="9" width="4" height="6" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="14" y="9" width="4" height="6" rx="1" fill="currentColor" />
    <path d="M21 9v6" {...stroke} />
  </>
);
/** Four layer boxes, the third one switched off. */
const LAYERS = (
  <>
    <rect x="2.5" y="7" width="4" height="10" rx="1" fill="currentColor" />
    <rect x="7.5" y="7" width="4" height="10" rx="1" fill="currentColor" />
    <rect x="12.75" y="7.25" width="3.5" height="9.5" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="17.5" y="7" width="4" height="10" rx="1" fill="currentColor" />
  </>
);
const CLEAR = (
  <>
    <path d="M5 7.5h14M10 4.5h4" {...stroke} />
    <path d="M7.5 10.5l.6 8.5h7.8l.6-8.5" {...stroke} />
  </>
);
/** Three loops in a row, standing on one line. */
const SONG = (
  <>
    <rect x="3" y="6" width="5" height="7" rx="1" fill="currentColor" />
    <rect x="9.5" y="6" width="5" height="7" rx="1" fill="currentColor" />
    <rect x="16" y="6" width="5" height="7" rx="1" fill="currentColor" />
    <path d="M3 17.5h18" {...stroke} />
  </>
);
/** One key of a keyboard. */
const KEY = (
  <>
    <rect x="4" y="5" width="16" height="14" rx="3" {...stroke} />
    <path d="M9 15h6" {...stroke} />
  </>
);
/** A grid of steps, some of them on. */
const GRID = (
  <>
    <rect x="3" y="5" width="4" height="4" rx="1" fill="currentColor" />
    <rect x="10" y="5" width="4" height="4" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="17" y="5" width="4" height="4" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="3" y="15" width="4" height="4" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="10" y="15" width="4" height="4" rx="1" fill="currentColor" />
    <rect x="17" y="15" width="4" height="4" rx="1" fill="currentColor" />
  </>
);
/** A waveform either side of a line that marks now. */
const WAVE = (
  <>
    <path d="M3 12h2M6.5 9v6M9.5 7v10M14.5 8v8M17.5 10v4M19.5 12h1.5" {...stroke} />
    <path d="M12 4v16" {...stroke} strokeWidth={1.5} />
  </>
);
/** A line through two points. */
const LINE = (
  <>
    <path d="M3.5 18 9.5 8.5 15 13.5 20.5 5.5" {...stroke} />
    <circle cx="9.5" cy="8.5" r="2.5" fill="currentColor" />
    <circle cx="15" cy="13.5" r="2.5" fill="currentColor" />
  </>
);
const LEVELS = (
  <>
    <rect x="4" y="14" width="4" height="6" rx="1" fill="currentColor" />
    <rect x="10" y="10" width="4" height="10" rx="1" fill="currentColor" />
    <rect x="16" y="5" width="4" height="15" rx="1" fill="currentColor" />
  </>
);
const INSTALL = <path d="M12 4v10M8 10l4 4 4-4M5 19h14" {...stroke} />;
/** Three white keys and the two black keys between them. */
const PIANO = (
  <>
    <rect x="3.5" y="5" width="17" height="14" rx="2" {...stroke} />
    <path d="M9.2 13.5V19M14.8 13.5V19" {...stroke} strokeWidth={1.5} />
    <path d="M7.8 5h2.8v7.5H7.8zM13.4 5h2.8v7.5h-2.8z" fill="currentColor" />
  </>
);
/** One key lit among its neighbours. */
const LIT = (
  <>
    <rect x="3.5" y="5" width="5" height="14" rx="1" {...stroke} strokeWidth={1.5} />
    <rect x="9.5" y="5" width="5" height="14" rx="1" fill="currentColor" />
    <rect x="15.5" y="5" width="5" height="14" rx="1" {...stroke} strokeWidth={1.5} />
  </>
);
const STAR = (
  <path
    fill="currentColor"
    d="M12 3.7 14.6 9.1 20.5 9.9 16.2 14 17.3 19.8 12 17 6.7 19.8 7.8 14 3.5 9.9 9.4 9.1Z"
  />
);
/** An open hand. */
const HAND = (
  <>
    <path d="M8.5 11V6M11.5 10V4.5M14.5 10V5M17.5 11.5V7.5M6.5 14.5 4.5 12" {...stroke} />
    <path d="M7.5 12.5h10v3a5 5 0 0 1-10 0Z" fill="currentColor" />
  </>
);
/** A plug: two pins, a body, and its lead. */
const PLUG = (
  <>
    <path d="M9.5 4.5V8M14.5 4.5V8M12 16v4" {...stroke} />
    <path d="M7.5 9h9v2.5a4.5 4.5 0 0 1-9 0Z" fill="currentColor" />
  </>
);

const EVERYWHERE: readonly Tip[] = [
  { mark: LEVELS, text: 'Play, Mix and Pro show more controls as you learn.' },
  { mark: INSTALL, text: 'To keep it as an app, choose Add to Home Screen in your browser.' },
];

const TIPS: Readonly<Record<Workspace, readonly Tip[]>> = {
  decks: [
    { mark: PLAY, text: 'Press play to start a record.' },
    { mark: RECORD, text: 'Drag a record to scratch it.' },
    { mark: FADER, text: 'Slide the fader to mix from one record to the other.' },
    { mark: PLUS, text: 'Tap the bar above a record to change the song or add your own music.' },
    {
      mark: WAVE,
      text: 'The big waveforms show what is coming. Drag one to move through the track.',
      beyondPlay: true,
      desk: 'only',
    },
    {
      mark: KEY,
      text: 'Keys: S plays the left record and A sends it back to the start. K and J do the same on the right.',
      desk: 'only',
    },
    {
      mark: KEY,
      text: 'Space plays or pauses the record you touched last. The arrow keys move the fader.',
      desk: 'only',
    },
    {
      mark: KEY,
      text: 'In Pro, W and Q work deck C, and O and I work deck D.',
      beyondPlay: true,
      desk: 'only',
    },
  ],
  studio: [
    { mark: PADS, text: 'Tap the pads to play the drums.' },
    { mark: PLAY, text: 'Press play to start a loop, then pick another. It changes on the beat.' },
    {
      mark: DOT,
      text: 'Pick a layer box, press record and play one sound. Pick the next box for the next sound.',
      beyondPlay: true,
    },
    {
      mark: LAYERS,
      text: 'Tap a layer box again to switch it off. The bin beside the boxes empties it.',
      beyondPlay: true,
    },
    {
      mark: STEPS,
      text: 'Tap a pad, then the step buttons, to change its rhythm.',
      beyondPlay: true,
      desk: 'never',
    },
    {
      mark: GRID,
      text: 'The grid is the whole beat: a row for each drum. Click a step to turn it on, again to make it louder, again to turn it off.',
      beyondPlay: true,
      desk: 'only',
    },
    {
      mark: CLEAR,
      text: 'Clear empties a loop so you can build your own. Undo goes back one change at a time, on the pads as well as in the beat, and Redo puts it back.',
      beyondPlay: true,
    },
    {
      mark: DOT,
      text: 'Hear a sound you like? Tap Sample, let it in, and tap again: it is on a pad. It stops by itself after 12 seconds.',
      beyondPlay: true,
    },
    {
      mark: PADS,
      text: 'There are four banks of eight pads, and Sample goes to the next free one. A pad with a plus is empty: tap it to put a sound on it.',
      beyondPlay: true,
    },
    {
      mark: WAVE,
      text: 'The key beside Sample opens the pad you tapped last. Drag the two ends to trim its sound, let it loop, or Chop it into parts for more pads: they play at the same pitch as the whole. Keep has it ready in all your songs, and Play as notes puts it on the keys.',
      beyondPlay: true,
    },
    {
      mark: SONG,
      text: 'Add to song puts this loop at the end of your song. Tracks is where the song is built, and where you record your voice.',
      beyondPlay: true,
    },
    {
      mark: KEY,
      text: 'Keys: Space plays and stops. A S D F and Z X C V play the pads.',
      desk: 'only',
    },
    {
      mark: KEY,
      text: 'R records. 1 to 4 choose a layer. Ctrl or Cmd with Z undoes, and with Shift as well it puts it back.',
      beyondPlay: true,
      desk: 'only',
    },
    { mark: LOOP, text: 'The shapes at the top change the drum kit.' },
  ],
  piano: [
    { mark: PIANO, text: 'Tap the keys to play. Slide a finger along them to run up and down.' },
    {
      mark: STAR,
      text: 'Tap a picture to learn its song. Tap it again to go back to just playing.',
      onlyPlay: true,
    },
    {
      mark: STAR,
      text: 'Lessons opens the list: first steps, songs, scales and chords, easiest first.',
      beyondPlay: true,
    },
    { mark: LIT, text: 'The key that lights up is the next one to play. It waits for you.' },
    { mark: PLAY, text: 'Press play to hear the song first and watch which keys go down.' },
    {
      mark: HAND,
      text: 'Blue keys are for the right hand and orange for the left. The number on a lit key is the finger to use: 1 is the thumb.',
      beyondPlay: true,
    },
    {
      mark: DOT,
      text: 'Hold lets notes ring on. Names shows or hides the letters. Minus and plus move the keyboard down and up.',
      beyondPlay: true,
    },
    {
      mark: PLUG,
      text: 'MIDI listens for a real keyboard plugged into this device, in browsers that can. Your browser asks you first. iPhone and iPad cannot do this.',
      beyondPlay: true,
    },
    {
      mark: KEY,
      text: 'Keys: A S D F G H J K play the white keys up from C, and W E T Y U the black keys. Space plays the lesson.',
      desk: 'only',
    },
    {
      mark: KEY,
      text: 'Z and X move the keyboard down and up.',
      beyondPlay: true,
      desk: 'only',
    },
    { mark: LOOP, text: 'The shapes at the top change the sound.' },
  ],
};

/** The Studio's other view has a guide of its own. */
const TIMELINE_TIPS: readonly Tip[] = [
  {
    mark: LAYERS,
    text: 'The Drums track plays the loops from Beat. Add one, then drag its right edge to repeat it. Change the loop in Beat and the song changes too.',
  },
  {
    mark: DOT,
    text: 'Press record to sing or play along: four clicks, then the song starts. The browser asks about the microphone the first time. Headphones keep the song out of the recording.',
  },
  {
    mark: GRID,
    text: 'Tap a clip to choose it. Drag it to move it, drag its ends to trim it, and drag its top corners to fade a recording in or out.',
  },
  {
    mark: SONG,
    text: 'Press Track to add a bass, keys, a lead, a pad or a sound of your own, then Notes to open its piano roll. Tap an empty place for a note, drag it to move it, and drag its right end to change its length. Pick a scale and new notes stay in it.',
  },
  {
    mark: KEY,
    text: 'Keyboard, in the piano roll, brings out keys to play. Press record and what you play becomes notes; record again to add more on top. Tidy pulls them onto the grid.',
  },
  {
    mark: LOOP,
    text: 'Switch on the repeat key before you record and it goes round and round, a take each time. Press the takes mark on the clip, or double tap the clip, and drag along the takes to choose the best part of each.',
  },
  {
    mark: SONG,
    text: 'Hum a tune, choose its clip, open it with the Clip key above the tracks, and press Turn into notes: any instrument can play it.',
  },
  {
    mark: STEPS,
    text: 'M silences a track. S plays only the tracks that have it on.',
  },
  {
    mark: LAYERS,
    text: 'Press a track’s name for its effects. The buttons are quick starts: Drums for drums, Bass for a bass. For a voice, press Clean vocal or Radio-ready first.',
  },
  {
    mark: DOT,
    text: 'Clean, on a voice’s track, takes out hiss and hum. No app can take the sound of a room out of a recording: singing close to the microphone, soft furnishings around you and headphones do far more. Input says whether you are too soft or too loud.',
  },
  {
    mark: LEVELS,
    text: 'On a voice’s track, Tuning pulls it onto the notes of the scale: Natural is hard to hear, Robot is meant to be heard. Backing voices sing along with it, a third above or an octave below.',
  },
  {
    mark: SONG,
    text: 'One wrong note? Choose the recording, press Notes, and drag what was sung to where it should be. Put back undoes it.',
  },
  {
    mark: LEVELS,
    text: 'Master, in the bar, finishes the whole song: pick a style, then Streaming to make its file as loud as streaming services play songs. Pro has every knob.',
  },
  {
    mark: LINE,
    text: 'Automation draws a line over each track that changes its volume, pan, reverb or delay along the song. Tap for a point and drag it; with a finger, rest on it first. Double tap a point to take it away.',
  },
  {
    mark: SONG,
    text: 'To move a song to another device, open the list of songs and press Save as a file. It holds everything, recordings too.',
  },
  {
    mark: PLAY,
    text: 'If recordings sound early or late, open Input, take your headphones out and press Check timing.',
  },
  {
    mark: CLEAR,
    text: 'Every recording stays in the Recordings list, even after its clip is deleted. Export makes a sound file of the whole song, or of each track, and can put the song on a deck.',
  },
  {
    mark: KEY,
    text: 'Space plays and stops, R records, S splits, A turns Automation on and off, Delete removes what is chosen, and Ctrl or Cmd with Z undoes. In the piano roll, arrows move notes, and with Shift change their length or octave.',
    desk: 'only',
  },
  {
    mark: KEY,
    text: 'Enter opens the chosen clip. On a take, arrows mark a stretch, Shift with them changes its length, and Enter chooses it. Hold Alt or Option while you drag to leave the grid.',
    desk: 'only',
  },
];

const HEADINGS: Readonly<Record<Workspace, string>> = {
  decks: 'How to play',
  studio: 'How to make a beat',
  piano: 'How to play the piano',
};

interface HelpSheetProps {
  /** Which room the guide is for. */
  workspace: Workspace;
  /** Play mode: leave out tips about controls it does not show. */
  simple: boolean;
  open: boolean;
  onClose: () => void;
}

/** The guide. The instrument itself carries no explanations; they all live here. */
export function HelpSheet({ workspace, simple, open, onClose }: HelpSheetProps) {
  const desk = useIsDesktop();
  const timeline = useTracks((state) => state.view === 'tracks');
  const onTimeline = timeline && workspace === 'studio' && !simple;
  const tips = [...(onTimeline ? TIMELINE_TIPS : TIPS[workspace]), ...EVERYWHERE].filter(
    (tip) =>
      !(simple && tip.beyondPlay) &&
      !(!simple && tip.onlyPlay) &&
      tip.desk !== (desk ? 'never' : 'only'),
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      heading={onTimeline ? 'How to make a song' : HEADINGS[workspace]}
    >
      <ul className={styles.tips}>
        {tips.map((tip) => (
          <li key={tip.text} className={styles.tip}>
            <svg className={styles.mark} viewBox="0 0 24 24" aria-hidden="true">
              {tip.mark}
            </svg>
            <span>{tip.text}</span>
          </li>
        ))}
      </ul>
      <p className={styles.note}>Your music stays on this device. Nothing is uploaded.</p>
    </Sheet>
  );
}
