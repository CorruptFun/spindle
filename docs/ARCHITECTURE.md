# Architecture

How the code is organised and why. Read this before adding a folder or a dependency. How the
app looks and feels is covered separately in [DESIGN.md](DESIGN.md).

## Shape of the system

```mermaid
flowchart TB
  subgraph UI["Screen (React)"]
    layouts["ui/layouts<br/>Play · Mix · Pro"]
    controls["ui/deck · ui/mixer · ui/browser"]
  end
  state["state<br/>slow-moving stores"]
  ctrl["controllers<br/>MIDI · keyboard"]

  subgraph HEADLESS["Runs without a screen"]
    engine["engine<br/>decks · mixer · fx · sync · sampler · recorder"]
    sources["sources<br/>local · apple-music · spotify"]
    library["library<br/>tracks · crates · cues"]
    analysis["analysis<br/>waveform · BPM · key"]
    lib["lib<br/>pure helpers"]
  end

  layouts --> controls --> state --> engine
  ctrl --> engine
  state --> library --> sources
  library --> analysis
  sources --> engine
  engine --> lib
```

Arrows mean "may import from". Nothing points upward: the engine does not know React exists,
and it does not know where a track came from.

## Folders

```
src/
  app/          Composition root. The one place that wires everything together.
  config/       Brand, skill-mode definitions, feature flags. Plain data.
  lib/          Pure helpers (audio maths). Imports nothing else from src/.
  engine/       The audio engine. Plain TypeScript on the Web Audio API.
    AudioEngine.ts  Builds the context, four decks and the mixer, and connects them.
    core/         Audio context, master bus, clock, shared types (capabilities).
    deck/         One loaded track and its playhead.
    mixer/        Faders, crossfader, EQ, filter, cue bus, master.
    fx/           The Studio's effects: gate, EQ, de-esser, compressor, drive, reverb, echo. Deck effects come later.
    master/       The finished song: EQ, three bands, compressor, drive, width, ceiling, and measuring loudness.
    sampler/      The drum pads: sounds that play once, while held or round, now or at an exact time.
    keys/         The keyboard instrument: notes built from oscillators, or from a sound of your own.
    sequencer/    Keeps the beat and plays drum loops on the pads.
    sync/         Tempo maths, beat grids, sync, quantize, key lock.
    tracks/       Plays a song's recordings, drum hits and notes on a timeline, live or into a file.
    recorder/     The microphone: capture in pieces, and measuring the way out and back.
    worklets/     Code that runs on the audio thread.
  analysis/     Learning from audio, and work that needs to look ahead: waveform peaks, hits, stretching;
                a voice's noise, pitch, tuning, added voices and notes (in workers).
  synth/        Sounds made by code: drums, basses, keys and the DSP under them. No audio files.
  studio/       Making music: drum kits, own pads and how they are cut, loops, chopping, saving a beat. Plain data.
    tracks/       The song on a timeline: clips, edits, undo, and the score the engine plays.
  piano/        Notes, where the keys sit, lessons and tunes, the rules for following one. Plain data.
  sources/      Where music comes from. One folder per source, one contract.
    crate/        Starter songs, synthesised in code. Full decks.
    local/        Files the listener owns. Full decks.
    apple-music/  Listen-only jukebox.
    spotify/      Listen-only jukebox.
  library/      The collection on the device: IndexedDB + origin-private files.
  controllers/  MIDI input: reading a keyboard's messages, listening to the devices.
  state/        Stores that bridge the engine to React.
  pwa/          Service worker registration, install, wake lock, media session.
  ui/
    theme/        Design tokens and global styles.
    components/   Fader, Knob, Pad, Button, Meter.
    deck/         Platter, waveform, transport, cues, loops.
    mixer/        Channel strips, crossfader, FX panel, pads.
    browser/      Library and jukebox browsing.
    studio/       Drum pads, loop tiles, step buttons, transport, kit picker.
    piano/        The keys, the falling notes, lesson tiles and list, the room's controls.
    lessons/      Guided lessons and the grown-ups corner.
    layouts/      The rooms (Booth, Studio, Piano) and the app shell.
services/
  apple-music-token/   Tiny server-side function that signs Apple Music developer tokens.
public/         Icons.
tests/e2e/      End-to-end tests. Unit tests sit next to the code as *.test.ts.
docs/           Plan, features, design language, architecture, streaming.
```

Every folder under `src/` has an `index.ts` whose header comment says what belongs there and
which milestone fills it in.

## Rules that are enforced

`eslint.config.js` turns the import rules into errors:

1. `lib`, `synth`, `engine`, `studio`, `piano`, `analysis`, `sources`, `library` and
   `controllers` cannot import React, a state library, or anything from `ui`, `app` or `state`.
2. `lib` and `engine` cannot import from `sources`, `library`, `controllers`, `analysis`,
   `studio`, `piano` or `synth`.

A unit test (`src/sources/registry.test.ts`) fails if a streaming source is ever given a
capability that would mix, alter, analyse or record its audio.

## Capabilities: how one UI handles very different sources

A deck does not assume it can do everything. Each source declares a `DeckCapabilities` record
(`src/engine/core/types.ts`): can it change tempo, scratch, pass through EQ, show a waveform,
be recorded, sound at the same time as something else?

- Files the listener owns, and the built-in starter songs, get `FULL_CAPABILITIES`.
- Apple Music and Spotify get `LISTEN_ONLY_CAPABILITIES`.

The UI and controllers read capabilities and hide what is unavailable. No component checks
`if (source === 'spotify')`. Adding a source later means writing one folder and one registry
entry.

## Audio signal flow

```mermaid
flowchart LR
  subgraph deck["Deck (one per channel)"]
    player["Player worklet<br/>variable-speed playhead"] --> stretch["Key lock<br/>time-stretch"]
  end
  stretch --> trim["Trim / auto-gain"] --> eq["EQ / isolator"] --> filter["Filter / colour FX"] --> fader["Channel fader"]
  eq -. "pre-fader" .-> cue["Cue bus"] --> phones["Headphones"]
  fader --> xf["Crossfader"] --> beatfx["Beat FX"] --> master["Master bus"]
  pads["Sampler pads"] --> master
  song["Song tracks<br/>gate, EQ, de-esser, compressor,<br/>drive, fader, balance"] --> finish["Song master<br/>EQ, bands, compressor,<br/>drive, width, ceiling"] --> master
  song -. "sends" .-> space["Song reverb and echo"] --> finish
  mic["Microphone"] -. "monitor" .-> master
  keys["Keyboard instrument"] --> master
  master --> limiter["Limiter + safe-volume cap"] --> out["Speakers"]
  master --> rec["Recorder"]
```

The streaming jukebox is deliberately **not in this graph**. It plays through the service's own
player, and the engine silences the master bus while it does.

## Threads

| Thread          | Runs                                                                                             | Rule                                          |
| --------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Main            | React, engine control surface, canvas drawing                                                    | Never decode or analyse audio here            |
| Audio (worklet) | Deck players, time-stretch, meters                                                               | No allocation and no locks inside `process()` |
| Workers         | Decoding, waveform peaks, BPM / key analysis, library index, voices, cutting and stretching pads | Results are plain transferable data           |

Continuous controls (faders, knobs) are `AudioParam`s, so changes are smoothed and
sample-accurate. Discrete commands (play, cue, load) go over the worklet's message port.

**Fast values never pass through React.** Playhead position, meter levels and platter angle are
read from the engine inside a `requestAnimationFrame` loop and drawn straight to canvas. Stores
in `state/` hold only what changes at human speed.

## Storage

| What                                     | Where                             |
| ---------------------------------------- | --------------------------------- |
| Imported audio, cached waveform peaks    | Origin-private file system (OPFS) |
| Track records, cues, grids, crates       | IndexedDB                         |
| Studio songs, recordings, imported files | IndexedDB (`library/`)            |
| Sounds of your own, shared by all songs  | IndexedDB (`library/`)            |
| Preferences, the open beat, Piano stars  | localStorage (through `state/`)   |
| App code and bundled crate               | Service worker cache              |

Nothing leaves the device. The app asks the browser for persistent storage once the listener
has imported something worth keeping.

## Browser support

| Capability                  | Chrome / Edge (desktop, Android) | Safari (Mac) | iPhone / iPad (all browsers) |
| --------------------------- | :------------------------------: | :----------: | :--------------------------: |
| Core decks, mixer, effects  |               yes                |     yes      |             yes              |
| Install as an app           |               yes                |     yes      |   yes (Add to Home Screen)   |
| MIDI keyboards, controllers |               yes                |      no      |              no              |
| Second audio output for cue |               yes                |  to verify   |              no              |

Every browser on iPhone and iPad uses the same engine as Safari, so that column is the limit
for those devices regardless of which browser is installed.

## Testing

- **Unit (Vitest):** all maths and rules that can be tested without sound: gain curves,
  crossfader laws, tempo and grid arithmetic, capability invariants.
- **Audio maths (Vitest):** the playback kernel renders into plain arrays, so play, scratch,
  reverse, loop, seek and end-of-track are asserted sample by sample without a browser.
- **Wired graph (in a browser):** render a known signal through a real deck and mixer on an
  OfflineAudioContext and measure the output. Commands only reach an audio worklet while an
  offline render is suspended, so each one is issued at a `suspend()` point.
- **End-to-end (Playwright, from M8):** install, load, play, mix, go offline.
- **Ears and hands:** every milestone has a "done when" in [PLAN.md](PLAN.md) that is checked
  by a person on a real device.

## The Piano room, in three layers

`piano/` is plain data and pure functions: a tune is written as text (`C4 C4 G4 G4 | A4 A4
G4:2`), parsed into steps, and followed by a small state machine that lights the keys of one
step and waits for them. `engine/keys` makes the sound: each note is a few oscillators with
their own loudness curves, described as data in `patches.ts`, so there is nothing to load and
a key answers at once; a note can also be placed at an exact time, which is how the app plays
a tune. `ui/piano` draws it: the keys find the finger from where it is (so a slide along the
keys works), and the falling notes are a canvas drawn from the same key positions.

A key pressed on screen, on the computer keyboard or on a MIDI keyboard all arrive at the same
place, `keyDown` in `state/piano.ts`, so a lesson cannot tell them apart.

## The Studio's songs

`studio/tracks` is plain data and pure functions. A song is tracks of clips; places are in beats,
and how much of a recording a clip plays is in seconds, so a tempo change moves recordings but
never stretches them. `buildScore` works a song out into events, hits and notes at times in seconds, and
that flat list is all `engine/tracks` knows. `SongPlayer` schedules it a moment ahead on the live
context; an export gives the same class an offline context, whose clock is stopped every few seconds for
the next part to be scheduled, so the file is what was heard.

A recording is stamped with the audio clock as it is captured. Where it belongs is the time the
song's first beat was due, plus the limiter's delay, plus the way out of the speaker and back in,
which the browser reports or Check timing measures. Each piece is written to IndexedDB as it
arrives, with its place in the song, so a crash costs less than a second. Audio is erased only
when no saved song lists it.

Instrument tracks hold clips of notes, in beats, and `buildScore` adds them to that list. Each has
a `KeysSynth` of its own playing into its strip, and all of them share one room, which costs more
than the notes. A note already laid down can be taken back by the handle `noteOn` returned, which
is how an edit or a cycle's jump ends it. Notes played by hand go to the same synth at once, from
`playNote` in `state/tracks`; while recording they are kept with the place the song was heard at.

Each track has a strip: gate, EQ, de-esser, compressor, drive, volume line, fader, balance, and sends
to one reverb and one echo that the whole song shares. Parts of it are only built once a track needs
them, so a plain track costs and sounds what it always did. The gate, de-esser, compressor and drive
are one worklet of our own (`dynamics`), because the browser's compressor holds the sound back. Lines along the song (automation) are laid down with the notes, a
moment ahead, in both the live and the offline player.

What needs to look ahead is not live. A worker takes the noise out of a take, moves its notes to the
scale (or to where a note was dragged) and makes the voices that sing along, and the result is played
like any other recording. Only the settings are saved, never the result: it is made again when the song
opens. Recordings and what is made of them share one budget of memory; past it a take plays as it was
recorded, and the person is told. A clip can list several
recordings that line up with it (`layers`), which is what a take is; joining the best parts of them
is splitting the clip and choosing a layer for each piece.

A beat has four banks of eight pads. The first is the kit, and any pad can hold a sound of its own: a
take, with where to cut it, how to play it (once, while held, round and round), and for a loop how many
beats it lasts. A worker cuts, pitches and stretches it, and does so again when the tempo changes. The
same cut can be an instrument, played higher and lower from its own note. The library of sounds is
separate from songs: using a sound copies it into the song, so neither can break the other.

The song ends in a master: EQ, three bands, compressor, drive, width, then a limiter that looks between
the samples so that the file keeps under its ceiling. `engine/master` measures loudness the way streaming
services do (BS.1770), by making the whole song once without playing it, and the gain that meets a target
is saved with the song. With the master off, songs sound as they did before it existed.

An export starts a quarter of a second early and drops that part, because a new limiter opens
slowly and the first beat would be too quiet. Songs are saved as version 4; versions 1 to 3 are
still read. A project file is a zip of the song as JSON and its takes as WAV files.

The open song's beat belongs to `state/studio` and is put into the song whenever it is saved. It has
an undo history of its own, kept in memory; a recording that either history can still reach is not
erased.

## Decisions made so far

| Decision                                         | Why                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Web app (PWA), no native wrapper                 | One codebase for every device, installs without a store, works offline.                              |
| Engine is framework-free TypeScript              | Testable without a browser UI, drivable from MIDI, survives a UI rewrite.                            |
| React for the screen, canvas for anything moving | Familiar to contributors; the hot path bypasses it anyway.                                           |
| Capabilities instead of per-service branches     | Streaming limits are structural; hiding controls beats breaking them.                                |
| Streaming is listen-only                         | The audio is encrypted and both services' terms forbid mixing it. See [STREAMING.md](STREAMING.md).  |
| Service worker updates on request only           | An automatic reload could stop the music mid-mix.                                                    |
| The keyboard is oscillators, not recordings      | Nothing to download or license, no wait before the first note, and four sounds for the price of one. |
| A song plays and exports through one class       | Two paths would drift apart, and the file would not be what was heard.                               |
| No AI service                                    | The site has no server, so a key would be public, and recordings would have to leave the device.     |
| Noise, tuning and harmonies are made ahead       | They must hear what comes next, and a tablet could not do it live for many tracks.                   |
| MIDI only when its switch is pressed             | Opening the app never brings up a permission question. It is remembered once granted.                |
