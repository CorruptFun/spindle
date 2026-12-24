# Plan

What we are building, in what order, and what has to be decided along the way.
Companion documents: [FEATURES.md](FEATURES.md) (the full feature list),
[DESIGN.md](DESIGN.md) (how it looks and feels), [ARCHITECTURE.md](ARCHITECTURE.md) (how the
code is organised) and [STREAMING.md](STREAMING.md) (what Apple Music and Spotify allow).

## The product

A turntable DJ app that installs from the browser, works offline, and grows with the person
using it. A four-year-old can make two songs blend on a tablet with no reading. A working DJ
can run four decks with a hardware controller. Both are using the same audio engine.

Four principles decide most arguments:

1. **It cannot sound bad in Play mode.** Tempo-matched, on the beat, volume capped. Mistakes
   are impossible before they are interesting.
2. **One engine, three faces.** Play, Mix and Pro only differ in which controls are shown and
   how large they are. Nothing learned in one mode is unlearned in the next.
3. **Your music stays yours.** Files are decoded and stored on the device. No account, no
   upload, no server in the audio path.
4. **It looks and feels like a real instrument.** Industry-grade finish, inviting to a child
   and credible to a professional. Every screen is held to [DESIGN.md](DESIGN.md), and "it
   works" is not done until it also meets that bar.

## Skill modes

| Mode     | For                    | Decks | What is on screen                                                                               |
| -------- | ---------------------- | ----- | ----------------------------------------------------------------------------------------------- |
| **Play** | Ages 4 and up          | 2     | Two big records, play buttons, a crossfader, a magic FX pad, sound pads. Always in sync.        |
| **Mix**  | Beginners and families | 2     | Adds waveforms, tempo, sync, EQ, filter, hot cues, loops, three effects, and guided lessons.    |
| **Pro**  | Experienced DJs        | 2–4   | Everything: full mixer, beat FX, key lock, slip, beat jump, headphone cue, MIDI, and recording. |

What each mode shows, built and planned, is listed in [FEATURES.md](FEATURES.md). None of it is
shown in the app: the screen is the instrument, and the guide is behind the ? button.

## Milestones

Each milestone ends in something a person can use, and is checked on a real phone or tablet as
well as a desktop browser.

### M0 · Foundation — done

Repository structure, toolchain (Vite, React, TypeScript, Vitest, ESLint, Prettier), installable
PWA shell with offline caching and an update prompt, CI workflow, and these documents.

The design language is written down and the first real controls are built to it: a record that
can be grabbed, spun and thrown (with a tested motor-and-inertia model), a play button, and a
crossfader that fades each deck's colour. They move but are silent until M1.

### M1 · First mix — built, waiting on ears and real devices

- Engine: audio context lifecycle (switched on by the first touch), four decks into a mixer
  with channel faders, crossfader, limiter and real level meters.
- Deck playback runs on the audio thread and follows the record: play, pause, back to start,
  grab, scratch (backwards too), throw. Pulled forward from M2, because a record that moves
  while the sound ignores it would be a control that does nothing.
- Your own files: file picker and drag-and-drop onto a deck, decoded on the device.
- Four starter songs, written as code and synthesised by the app, so it makes sound before
  anyone adds a file and there is nothing to license. Same tempo and key family, so any two
  blend.
- Song picker, track display with time left, channel strips in Mix and Pro, all built to
  [DESIGN.md](DESIGN.md).

**Done when** a child who has never seen the app can start two records and slide between them
on a tablet without being told how.

Everything above is built and measured: unit tests, a real browser audio graph, and the live
app. What no test can say is whether the starter songs sound good, how the scratch feels under
a finger, and whether it all holds up on an iPhone, an iPad and an Android phone. That is the
remaining work for this milestone.

### M2 · Platters and waveforms

- Tempo fader, nudge and brake on top of the M1 playhead.
- Scratch feel tuned on real devices, with touch-to-sound latency measured and shown.
- A whole-track waveform with a playhead on each deck is built: tap or drag it to jump.
- On a desk-sized screen (1280 by 720 and up) the booth is laid out as a DJ set-up: a close-up
  waveform per deck scrolling under a line that marks now, larger records, and a mixer between
  the decks. Still to come: the close-up coloured by frequency, and on tablets.
- Keyboard: play and rewind each deck, play the deck last touched, nudge the crossfader.

**Done when** scratching feels attached to the finger (round-trip latency measured and shown)
and waveforms scroll at the display's full frame rate on a mid-range phone.

### M3 · Analysis, sync and library

- BPM, beat grid and key detection in workers; results cached.
- Sync, quantize, key lock (time-stretch in WebAssembly), key shift.
- Library on the device: IndexedDB for records, origin-private file system for audio. Crates,
  search, sorting, "goes well next" suggestions from BPM and key.

**Done when** two analysed tracks stay locked for a full song, and the library is still there
after closing and reopening the app with no connection.

### M4 · Mixer, effects and pads

- Trim and auto-gain, 3-band EQ and isolator, filter, colour effects, beat effects.
- Hot cues, loops, rolls, beat jump, slip mode.
- Sampler pads, quantized to the master tempo. Magic FX pad for Play mode.

**Done when** Mix mode can do everything an entry-level hardware controller can.

### M5 · Kid-first experience

- Play mode polish: big targets, colour and shape instead of text, forgiving gestures.
- Guided lessons and challenges in Mix mode.
- Safe-volume cap, a grown-ups corner behind a simple gate, screen-reader and switch support.

**Done when** kids of different ages have used it unprompted and the things that confused them
are fixed. This milestone is driven by watching, not by a checklist.

### M6 · Pro rig

- Four decks, stacked waveforms, tempo ranges, crossfader curve and assign.
- Headphone cue (second audio output where the browser allows it, split-mono fallback).
- MIDI controllers: mappings for common devices and MIDI learn. Keyboard shortcuts for what
  the rig adds (the basic ones are built).
- Recording the mix to a file.

**Done when** a DJ can play a set from a hardware controller with headphones and record it.

### M7 · Streaming jukebox (Apple Music and Spotify)

- **Spike first** (can run any time after M1): confirm on real devices what the two web
  players actually do, and re-read both sets of developer terms. Questions in
  [STREAMING.md](STREAMING.md).
- Apple Music: MusicKit on the web, sign-in, library and playlists, token service.
- Spotify: Web Playback SDK, sign-in, playlists. Mainly for Android users.
- Both are **listen-only**: one song at a time, the decks and pads go quiet while it plays.
  Behind a feature flag until the spike says it is worth shipping.

**Done when** someone can sign in, pick a song from their own playlists and hear it, and the
app makes it obvious why that song cannot go on a deck and how to get one that can.

### M8 · Ship

- Performance pass on low-end devices; memory budget for long tracks.
- Offline polish, install flow (including the Add to Home Screen hint on iPhone and iPad),
  persistent storage, wake lock, lock-screen controls.
- End-to-end tests, accessibility audit, deploy workflow, screenshots, public repository.

### Later

Stem separation (vocals / drums / melody), microphone input, visualiser, sharing recorded
mixes, syncing a library between devices.

## Studio track

The app has two rooms. The **Decks** are for playing records; the milestones above build them.
The **Studio** is for making music from nothing, and has its own stages below. Both rooms
share one engine, one design language and the same three skill modes.

Logic, FL Studio and Pro Tools are the reference for how each stage should feel, not a promise
to match them. Those programs carry decades of features, and plug-in formats a browser cannot
host. The aim is a drum machine that grows into a small, friendly studio.

### S1 · Beats — built, waiting on ears

- Eight drum pads and four kits (Club, Dusty, Toybox and an 808-style kit), every sound
  synthesised in code.
- Eight ready-made two-bar loops to switch between. A new loop waits for the bar line, so
  changing never falls out of time.
- Make them yours: record your own hits into a loop as it plays, or edit one pad's steps at a
  time on sixteen step buttons. Reset brings the original back.
- Start from nothing: Clear empties a loop, Record starts it running with a click on every beat,
  and each recording adds to what is there. Undo takes back the last recording, clear or reset
  as one step, so a layer that did not work never costs the beat underneath it.
- Layers: every loop is four layers that play together. Pick one, record a single sound into
  it, then pick the next. A layer can be switched off or emptied without touching the others.
  Beats saved before layers existed are split into layers by drum family, with nothing lost.
- Tempo, and swing in Pro. The beat is kept on the device between visits.
- On a desk-sized screen the Studio is a small workstation: the whole beat as a grid (a row of
  steps for every pad, both bars where they fit), the layers above it, and compact pads. Keyboard: play and stop, record, the eight pads, the four layers,
  undo.

**Done when** a child can make a beat they are proud of with no instructions.

### Tracks — built, waiting on ears and real devices

The first stage of the recording studio, and the parts of S3, S4 and S5 it needed. The design is
in [the spec](superpowers/specs/2026-12-23-studio-tracks-design.md).

- A timeline in Mix and Pro, beside the drum machine. A drum track plays the loops, and follows
  them when they are changed; up to fifteen more tracks hold recordings and files.
- Recording from the microphone with a count-in, corrected for the delay of the device, saved as
  it is made. Every take is kept.
- Clips: move, trim, fade, split, duplicate, with fifty steps of undo.
- Volume, pan, mute, solo and a meter for each track.
- Songs are kept on the device and exported as WAV files.

**Done when** someone can record a voice over a beat in time, balance the two, and play the
exported file in another app.

Sample positions, levels and the export are measured in a browser. Real microphones, and timing
on an iPhone, an iPad and an Android phone, have not been tried.

### S2 · Instruments — built for the timeline, waiting on ears and real devices

The second stage of the recording studio. The design is in
[the spec](superpowers/specs/2026-12-23-studio-instruments-design.md).

- Instrument tracks with eight sounds: the Piano's four, two basses, a lead and a pad.
- A piano roll to write notes and put right what was played, with a scale to keep to, a grid with
  triplets, and Tidy to pull notes onto it.
- Recording what is played on the screen, the computer's letter keys or a MIDI keyboard.

Still to come: a keyboard for Play mode that is locked to a scale, so no note is wrong, and loops
in the drum machine that hold notes as well as drums.

### S3 · Mixing — built, waiting on ears and real devices

This and the next two are in
[one spec](superpowers/specs/2026-12-24-studio-mixing-and-takes-design.md).

- Effects on each track: one-tap starting points, EQ, a compressor, and sends to a reverb and a delay
  that the whole song shares.
- Vocal tuning to the song's scale, from gentle to robotic. The recording itself is never changed.
- Automation: volume, pan, reverb and delay that change along the song, drawn over the tracks.

### S4 · Takes — built, waiting on ears and real devices

- Recording round and round a stretch, a take each time, and choosing the best parts of each.
  Recording over something keeps what was there as a take.
- Humming a melody to get its notes.
- Your own sounds on the pads: recorded, from a file, or from a recording in the song.

### S5 · Finish and share — built

- The song as a WAV file, or each track as a file of its own for another program.
- A whole song, recordings included, as one file to open in Spindle on another device.
- A song from the Studio onto a deck.

### S6 · Sampler, voices and mastering — built, waiting on ears and real devices

The design is in [the spec](superpowers/specs/2026-12-24-studio-sampler-voice-master-design.md).

- Hear a sound, tap Sample, tap again: it is on a pad. Four banks of eight pads, loops that keep to the
  tempo, chopping a recording over the pads, any sound played as notes, and a library of your own sounds.
- Voices: noise taken out, tuning with every setting, added voices, and moving single sung notes. Gate,
  de-esser and drive beside the EQ and compressor.
- Mastering: one-tap styles, every control in Pro, and a loudness to match, measured on the whole song.

**Known limits.** Tuning is heard after recording, not in the headphones while singing. No software takes
a room out of a recording. Very short notes sung with vibrato land less exactly when moved by hand (9 cents
off on average, against 3 for longer ones).

**Not checked for any of the four:** real voices, microphones and instruments, how the presets sound to
a person, Safari, Firefox, and the load on an older tablet with many effects on.

## Piano track

The third room is a keyboard to play and to learn on. It shares the engine, the design
language and the three skill modes with the other two.

### P1 · Keys and lessons — built, waiting on ears

- A keyboard of one, two or three octaves, as many as the screen has room for: fingers (several
  at once, and a slide along the keys), a computer keyboard, or a MIDI keyboard plugged into
  the device.
- Four sounds, all made from oscillators as a key goes down, so there is nothing to load:
  piano, electric piano, organ and bells. A sustain switch, and a MIDI keyboard's pedal.
- Lessons that light the key to play next and wait for it, with the tune falling towards the
  keys above them. The app can play any lesson first, pressing the keys on screen in time.
- What there is to learn, easiest first: finding the notes, five fingers, the left hand, both
  hands, the black keys; twelve songs old enough to belong to everybody; four scales; three
  chords. Blue is the right hand and orange the left, and where a hand stays over five keys the
  finger to use is shown.
- Play mode is one octave of big keys and eight songs as picture tiles: tap a picture, follow
  the lights, and it starts again by itself at the end. Mix and Pro keep score in stars, kept
  on the device.

**Done when** a child who cannot read can play a song they know by following the lights, and
an adult can work through the first steps without being told how.

Pitch and level are measured. Whether the four sounds are pleasant is for ears, and nothing
here has been tried on an iPhone, an iPad or with a real MIDI keyboard.

### P2 · Playing in time

Follow a lesson at its tempo with a count-in, and be told how close each note was. Slow a
lesson down. Loop the bar that keeps going wrong.

### P3 · Reading

The notes on a stave next to the keys. Both hands in the songs. Lessons that teach a chord
under a tune.

### Where the rooms meet

Only the room on screen makes sound today. Once tempo sync exists (M3), the pads can come into
the booth and play in time with the records.

## Streaming, in one paragraph

Apple Music and Spotify can be **played** inside the app. They cannot be **mixed**. Their audio
is encrypted so a web app never touches the samples, and both companies' developer terms rule
out layering or altering it. The DJ apps that do mix these catalogues have private licensing
deals. So streaming is a jukebox next to the decks, and the decks run on files the listener
owns, which includes anything bought from the iTunes Store. The detail and the sources are in
[STREAMING.md](STREAMING.md).

## Decisions needed from the owner

The next piece of work is a choice between the rooms: **M2** (waveforms and tempo at the
decks) or **P2** (playing in time).

| #   | Decision                                                                                                                                                                    | Needed by | Default if nobody decides                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------- |
| 1   | **Name.** "Spindle" is a working title, set in one file (`src/config/brand.ts`).                                                                                            | M8        | Keep Spindle                              |
| 2   | **Is a listen-only jukebox worth building?** It needs an Apple Developer Program membership (paid, yearly) and a Spotify Premium account.                                   | M7        | Run the spike, then decide                |
| 3   | **Starter songs.** Four built-in songs are generated by the app, so nothing is licensed or downloaded. Do they sound good enough, or should real recordings be added later? | After M1  | Keep the generated songs                  |
| 4   | **Test devices.** Which phones and tablets the family actually uses; M1 and M2 are tuned on these.                                                                          | M1        | iPad, iPhone, one Android phone, a laptop |
| 5   | **Hosting.** The app is on GitHub Pages. The Apple Music token service needs somewhere to run (a Cloudflare Worker is planned).                                             | M7 / M8   | GitHub Pages + one Worker                 |
| 6   | **Repository visibility and licence.**                                                                                                                                      | M8        | Private until M8                          |

## Risks

| Risk                                                                                | What we do about it                                                                         |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Touch-to-sound latency on Android varies a lot between phones.                      | Measure and display it from M2. Tune the platter on the worst device we own.                |
| Decoded audio is large: about 100 MB for a five-minute stereo track.                | Budget in M2 (16-bit storage halves it), unload on eject, cap deck count on small devices.  |
| iPhone and iPad browsers have no Web MIDI and limited audio-output routing.         | Hardware controllers and headphone cue are desktop and Android features; say so in the app. |
| Browsers may clear stored data for sites that are not installed.                    | Ask for persistent storage, nudge installation, keep imports re-linkable.                   |
| Key lock and analysis need heavy DSP.                                               | WebAssembly in worklets and workers; pick libraries in M3 with their licences checked.      |
| Streaming terms or SDKs change (Spotify changed its developer rules twice in 2026). | Streaming is isolated in `src/sources/*`, feature-flagged, and never on the critical path.  |
