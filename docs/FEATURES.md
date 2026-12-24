# Features

The target is what a modern club setup does (two to four decks and a full mixer), reshaped so
the same abilities are reachable at three skill levels. This is the checklist the milestones in
[PLAN.md](PLAN.md) work through.

**●** in the mode · **◐** simplified or automatic · **–** hidden

## Decks

| Capability                  | Play | Mix | Pro | Milestone | Notes                                                 |
| --------------------------- | :--: | :-: | :-: | :-------: | ----------------------------------------------------- |
| Play, pause, cue            |  ●   |  ●  |  ●  |    M1     |                                                       |
| Platter: scratch, spin-back |  ●   |  ●  |  ●  |    M1     | Needs low touch-to-sound latency                      |
| Nudge / pitch bend          |  –   |  ●  |  ●  |    M2     |                                                       |
| Tempo fader                 |  –   |  ●  |  ●  |    M2     | Pro adds range choices                                |
| Waveforms                   |  ◐   |  ●  |  ●  |    M2     | Play: progress ring. Pro: stacked, frequency-coloured |
| Sync and quantize           |  ◐   |  ●  |  ●  |    M3     | Play: always on                                       |
| Key lock                    |  ◐   |  ●  |  ●  |    M3     | Play: always on. Pro adds key shift                   |
| Hot cues                    |  –   |  4  |  8  |    M4     |                                                       |
| Loops: auto, manual, roll   |  –   |  ◐  |  ●  |    M4     | Mix: auto loops only                                  |
| Beat jump                   |  –   |  –  |  ●  |    M4     |                                                       |
| Slip mode, reverse, brake   |  –   |  –  |  ●  |    M4     |                                                       |
| Decks three and four        |  –   |  –  |  ●  |    M6     | Limited by memory on phones                           |

## Mixer

| Capability                  | Play | Mix | Pro | Milestone | Notes                                                      |
| --------------------------- | :--: | :-: | :-: | :-------: | ---------------------------------------------------------- |
| Crossfader                  |  ●   |  ●  |  ●  |    M1     | Pro adds curve and channel assign                          |
| Channel faders              |  –   |  ●  |  ●  |    M1     |                                                            |
| Level meters                |  ◐   |  ●  |  ●  |    M1     |                                                            |
| Limiter and safe-volume cap |  ●   |  ●  |  ●  |  M1 / M5  | Cap is set in the grown-ups corner                         |
| Trim and auto-gain          |  ◐   |  ◐  |  ●  |    M4     | Automatic outside Pro                                      |
| 3-band EQ / isolator        |  –   |  ●  |  ●  |    M4     |                                                            |
| Filter                      |  ◐   |  ●  |  ●  |    M4     | Play: part of the magic FX pad                             |
| Headphone cue               |  –   |  –  |  ●  |    M6     | Second output on desktop Chrome/Edge; split-mono elsewhere |
| Microphone input            |  –   |  –  |  ●  |   Later   |                                                            |

## Effects and pads

| Capability                                 | Play | Mix | Pro | Milestone | Notes                                            |
| ------------------------------------------ | :--: | :-: | :-: | :-------: | ------------------------------------------------ |
| Magic FX pad (drag a finger, hear a sweep) |  ●   |  –  |  –  |    M4     |                                                  |
| Colour effects (one knob per channel)      |  –   |  ◐  |  ●  |    M4     | Filter, noise, crush, dub echo, space            |
| Beat effects                               |  –   |  3  |  ●  |    M4     | Echo, delay, reverb, flanger, phaser, roll, gate |
| Sound pads / sampler                       |  ●   |  ●  |  ●  |    M4     | Always quantized in Play                         |
| Stems (vocals / drums / melody)            |  –   |  –  |  ●  |   Later   | Heavy; needs WebGPU                              |

## Music and library

| Capability                               | Play | Mix | Pro | Milestone | Notes                                         |
| ---------------------------------------- | :--: | :-: | :-: | :-------: | --------------------------------------------- |
| Starter songs (works with nothing added) |  ●   |  ●  |  ●  |    M1     |                                               |
| Your own files                           |  ●   |  ●  |  ●  |    M1     | MP3, M4A/AAC, WAV, FLAC, OGG                  |
| BPM, key, beat grid, waveform analysis   |  ◐   |  ●  |  ●  |    M3     | Play uses it silently                         |
| Library, crates, search                  |  ◐   |  ●  |  ●  |    M3     | Play: picture grid                            |
| "Goes well next" suggestions             |  ●   |  ●  |  ●  |    M3     | From BPM and key                              |
| Apple Music jukebox                      |  ●   |  ●  |  ●  |    M7     | Listen-only. See [STREAMING.md](STREAMING.md) |
| Spotify jukebox                          |  ●   |  ●  |  ●  |    M7     | Listen-only, five approved accounts           |

## Hardware, output and app

| Capability                 | Play | Mix | Pro | Milestone | Notes                                                  |
| -------------------------- | :--: | :-: | :-: | :-------: | ------------------------------------------------------ |
| Multi-touch                |  ●   |  ●  |  ●  |    M1     |                                                        |
| Installable, works offline |  ●   |  ●  |  ●  |  M0 / M8  |                                                        |
| Guided lessons             |  –   |  ●  |  –  |    M5     |                                                        |
| Record the mix             |  –   |  ●  |  ●  |    M6     | Never includes streamed audio                          |
| Keyboard shortcuts         |  ●   |  ●  |  ●  |  M2 / S1  | Play, rewind, crossfader; pads, record, layers, undo   |
| MIDI keyboard (Piano room) |  –   |  ●  |  ●  |    P1     | Asked for when switched on. Not on iPhone or iPad      |
| Desk-sized layouts         |  ◐   |  ●  |  ●  |  M2 / S1  | From 1280 by 720: close-up waveforms, a full beat grid |
| MIDI DJ controllers        |  –   |  –  |  ●  |    M6     | Not available in iPhone/iPad browsers                  |

## Studio

| Capability                                    | Play | Mix | Pro | Stage  | Notes                                               |
| --------------------------------------------- | :--: | :-: | :-: | :----: | --------------------------------------------------- |
| Eight drum pads                               |  ●   |  ●  |  ●  |   S1   | Several at once; colour marks the drum family       |
| Four banks of eight pads                      |  –   |  ●  |  ●  |   S6   | The first is the kit; the rest are yours            |
| Four synthesised kits, one in 808 style       |  ●   |  ●  |  ●  |   S1   | Nothing downloaded or licensed                      |
| Eight ready-made loops, swapped on the bar    |  ●   |  ●  |  ●  |   S1   |                                                     |
| Record your hits into a loop                  |  –   |  ●  |  ●  |   S1   | Snapped to the nearest step; a click keeps the beat |
| Four layers per loop, recorded one by one     |  –   |  ●  |  ●  |   S1   | Each can be switched off or emptied on its own      |
| Clear a loop to build your own                |  –   |  ●  |  ●  |   S1   | Reset brings the ready-made loop back               |
| Undo and redo in a beat                       |  –   |  ●  |  ●  |   S6   | Fifty steps: hits, loops, pads and chops            |
| Step editor                                   |  –   |  ●  |  ●  |   S1   | One pad at a time, sixteen steps                    |
| Tempo                                         |  –   |  ●  |  ●  |   S1   |                                                     |
| Swing                                         |  –   |  –  |  ●  |   S1   |                                                     |
| Beat kept on the device                       |  ●   |  ●  |  ●  |   S1   |                                                     |
| The whole beat as a grid (desk-sized screens) |  –   |  ●  |  ●  |   S1   | Eight rows of steps, both bars where they fit       |
| Bass, keys, lead and pad tracks               |  –   |  ●  |  ●  |   S2   | Eight sounds; played, recorded or written           |
| A keyboard that cannot hit a wrong note       |  ●   |  –  |  –  | later  | Play mode, in the Studio                            |
| Piano roll, with a scale to keep to           |  –   |  ●  |  ●  |   S2   | Fingers, mouse, letter keys or MIDI                 |
| Song timeline: loops, recordings and files    |  –   |  ●  |  ●  | Tracks | One drum track, up to fifteen more                  |
| Record from the microphone, with a count-in   |  –   |  ●  |  ●  | Tracks | Asked for when used; delay corrected                |
| Move, trim, fade, split and duplicate clips   |  –   |  ●  |  ●  | Tracks | Fifty steps of undo                                 |
| Volume, pan, mute, solo, meter per track      |  –   |  ●  |  ●  | Tracks |                                                     |
| Choose the microphone                         |  –   |  –  |  ●  | Tracks | Where the browser lists several                     |
| Songs kept on the device, WAV export          |  –   |  ●  |  ●  | Tracks |                                                     |
| One-tap effects, EQ, compressor on each track |  –   |  ◐  |  ●  |   S3   | Mix has fewer controls                              |
| Reverb and delay shared by the song           |  –   |  ●  |  ●  |   S3   | A send on every track                               |
| Vocal tuning to the song's scale              |  –   |  ●  |  ●  |   S3   | From gentle to robotic; the recording is kept       |
| Tuning set by hand: speed, waver, own notes   |  –   |  ●  |  ●  |   S6   | Also higher, lower, a bigger or smaller singer      |
| Automation: volume, pan, reverb, delay        |  –   |  ●  |  ●  |   S3   | Drawn over the tracks                               |
| Record round and round, join the best parts   |  –   |  ●  |  ●  |   S4   | Up to sixteen takes of one part                     |
| Hum a tune, get its notes                     |  –   |  ●  |  ●  |   S4   |                                                     |
| Your own sounds on the pads                   |  –   |  ●  |  ●  |   S4   | Recorded, from a file or from the song              |
| Each track as a file, project files           |  –   |  ●  |  ●  |   S5   | For another program, or another device              |
| Send a song to a deck                         |  –   |  ●  |  ●  |   S5   |                                                     |
| Sample a sound onto the next free pad         |  –   |  ●  |  ●  |   S6   | Tap, make the sound, tap again                      |
| Pads that play once, while held, or round     |  –   |  ●  |  ●  |   S6   | Also backwards, and one pad cutting off another     |
| Loops that follow the song's tempo            |  –   |  ●  |  ●  |   S6   | Stretched to a number of beats at the same pitch    |
| Chop a recording over the pads                |  –   |  ●  |  ●  |   S6   | At its hits, or in even parts                       |
| Any sound played as notes                     |  –   |  ●  |  ●  |   S6   | Its own note is found, and can be corrected         |
| A library of your own sounds                  |  –   |  ●  |  ●  |   S6   | Shared by all songs, kept on the device             |
| Noise removed from a recording                |  –   |  ●  |  ●  |   S6   | One switch, one slider; the recording is kept       |
| Doubles, thirds, low octave and choir         |  –   |  ●  |  ●  |   S6   | Made from the voice; up to four at once             |
| Move single sung notes                        |  –   |  ●  |  ●  |   S6   | Dragged on a piano roll                             |
| The song's key found from the singing         |  –   |  ●  |  ●  |   S6   |                                                     |
| Advice on the microphone's level              |  –   |  ●  |  ●  |   S6   | Too quiet, good, too loud                           |
| Gate, de-esser and drive on each track        |  –   |  –  |  ●  |   S6   | The one-tap sounds use them in Mix                  |
| Mastering styles and a loudness to match      |  –   |  ●  |  ●  |   S6   | Measured in LUFS; the file never goes over its peak |
| Every mastering control                       |  –   |  –  |  ●  |   S6   | EQ, three bands, compressor, drive, width, ceiling  |

## Piano

| Capability                                   | Play | Mix | Pro | Stage | Notes                                            |
| -------------------------------------------- | :--: | :-: | :-: | :---: | ------------------------------------------------ |
| A keyboard to play, several keys at once     |  ●   |  ●  |  ●  |  P1   | Slide a finger along the keys to run up and down |
| One, two or three octaves                    |  ◐   |  ●  |  ●  |  P1   | Play: one. Mix: up to two. Pro: up to three      |
| Four sounds made in code                     |  ●   |  ●  |  ●  |  P1   | Piano, electric piano, organ, bells              |
| Lit keys that wait for you                   |  ●   |  ●  |  ●  |  P1   | Blue for the right hand, orange for the left     |
| The tune falling towards the keys            |  ●   |  ●  |  ●  |  P1   | Not on a phone held sideways                     |
| Hear the lesson first                        |  ●   |  ●  |  ●  |  P1   | The keys go down on screen in time               |
| Eight children's songs as picture tiles      |  ●   |  –  |  –  |  P1   | A finished song starts again by itself           |
| Every lesson: steps, songs, scales, chords   |  –   |  ●  |  ●  |  P1   | 27 in all; a narrow screen leaves out the widest |
| Finger numbers                               |  –   |  ●  |  ●  |  P1   | Where a hand stays over five keys                |
| A glimpse of the next key                    |  –   |  ●  |  ●  |  P1   |                                                  |
| Stars for a finished lesson, kept on device  |  –   |  ●  |  ●  |  P1   |                                                  |
| Sustain, letters on the keys, octave up/down |  –   |  ●  |  ●  |  P1   |                                                  |
| Computer keyboard                            |  ●   |  ●  |  ●  |  P1   | Two rows of letters laid out like piano keys     |
| MIDI keyboard, with its sustain pedal        |  –   |  ●  |  ●  |  P1   | Desktop and Android browsers                     |
| Play in time, slower, a bar on repeat        |  –   |  ●  |  ●  |  P2   |                                                  |
| Notes on a stave, both hands in songs        |  –   |  ●  |  ●  |  P3   |                                                  |

## Not planned

Third-party plug-ins (VST, Audio Units) and multi-input audio interfaces in the Studio.
Timecode vinyl control, exporting to club-player USB formats, lighting and video control. Each
needs hardware access or proprietary formats that a browser app cannot reach.
