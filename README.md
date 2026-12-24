# Spindle

A turntable DJ app for every age. It installs from the browser, works offline, and has three
skill levels on one audio engine: **Play** for small kids, **Mix** for learners, **Pro** for
the full booth. It has three rooms: the **Decks**, for playing and mixing records, the
**Studio**, for making beats and recording songs over them, and the **Piano**, a keyboard with lessons that light
up the keys to play.

**Try it: <https://corruptfun.github.io/spindle/>** On a phone or tablet, open the link and
choose _Add to Home Screen_ (iPhone, iPad) or _Install app_ (Android, desktop) to keep it as an
app that works offline.

> "Spindle" is a working title. Status: **Milestone 1 of 8** — two decks (four in Pro) that
> play, scratch and mix, four built-in starter songs, and your own music files. Waveforms,
> tempo sync, effects and the rest are listed in [docs/PLAN.md](docs/PLAN.md).

## Run it

Requires Node 22 or newer.

```bash
npm install
npm run dev
```

| Command           | What it does                                          |
| ----------------- | ----------------------------------------------------- |
| `npm run dev`     | Start the dev server                                  |
| `npm run build`   | Type-check and build the installable app into `dist`  |
| `npm run preview` | Serve the built app (the service worker runs here)    |
| `npm test`        | Run unit tests                                        |
| `npm run lint`    | Lint, including the folder-boundary rules             |
| `npm run check`   | Everything CI runs: types, lint, format, tests, build |
| `npm run icons`   | Regenerate app icons from `public/logo.svg`           |

Pushing to `main` checks, builds and publishes the app to GitHub Pages.

## Where things are

```
src/engine      the audio engine (no UI code allowed)
src/synth       every built-in sound, made by code
src/studio      drum kits, loops, and songs on a timeline
src/sources     where music comes from: starter songs, your files, Apple Music, Spotify
src/analysis    waveform, BPM and key detection (workers)
src/library     songs and recordings stored on the device
src/controllers MIDI and keyboard input
src/ui          components and the Play / Mix / Pro layouts
src/state       stores between the engine and the screen
services        the Apple Music token signer
docs            plan, features, architecture, streaming
```

## Read next

- [docs/PLAN.md](docs/PLAN.md) — milestones, open decisions, risks
- [docs/FEATURES.md](docs/FEATURES.md) — every feature, by skill level
- [docs/DESIGN.md](docs/DESIGN.md) — the design language every screen is held to
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how the code is organised and why
- [docs/STREAMING.md](docs/STREAMING.md) — what Apple Music and Spotify can and cannot do here

## Privacy

The app runs entirely on your device.

- **No accounts, no tracking, no ads.** There is no analytics or third-party code of any kind.
- **Nothing is uploaded.** Your music files are read and played on the device and are gone from
  the app when you close it.
- **It talks to one address only:** the site it is served from, to download the app itself.
  A content security policy tells the browser to block everything else, and a lint rule fails
  the build if network code is added.
- **It stores five things, on your device only:** the room, the side of the Studio and the skill
  level you last chose, the
  songs you make in the Studio with their recordings and the files you add to them, the sounds you
  keep in your own library there, how your
  microphone's timing is corrected, and in the Piano room your settings and the stars you have
  earned. Clearing the browser's data for the site erases them, so export songs you
  want to keep, or save them as project files.
- **It asks for nothing unless you ask it to.** No camera, location or notifications. Two
  things make the browser ask you something:
  - **Recording in the Studio** (Mix and Pro) asks for the microphone, the first time you arm a
    track, press record, check the timing or sample a sound for a pad. The microphone is let go when no
    track is armed, when the pad's sound is made, or when you leave the song. Recordings are kept on the device and go nowhere else. The first one may
    also make the browser ask whether the site can store data for good, so that it is not cleared
    to make room.
  - **The MIDI switch in the Piano room** asks whether the app may listen to a MIDI keyboard
    plugged into the device. The notes you play are used to make sound on the device and go
    nowhere else.

The site is hosted on GitHub Pages, so GitHub, like any web host, sees the internet address of
a device when it downloads the app.

## Your music

The decks play audio files you own: iTunes Store purchases, CD rips, Bandcamp downloads, your
own recordings. The Studio can use them in a song too. Files are decoded and kept on your device
and are never uploaded.

Apple Music and Spotify are planned as a listen-only jukebox beside the decks. Their audio is
protected and their terms do not allow third-party apps to mix it.
