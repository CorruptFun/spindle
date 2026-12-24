# Studio: sampler, voices and mastering

Date: 2026-12-24. Status: built, waiting on ears and real devices.

## Why

In the owner's words: "clear clean vocals … customizable autotune and compressors, all the master
production tools", and "you hear a sound, you can record it and add it as a button or to the beat
pad to make your own audio instrumentals". The Studio can already record, tune a whole track,
squeeze it and put own sounds on eight pads. What is missing is work on the voice itself, work on
the finished song, and room to build a beat out of nothing but own sounds.

Goals: hear a sound and have it on a pad in two taps; a home recording that sounds clean after one
tap, with every knob there in Pro; a file that is loud enough for streaming and never clips; what
is heard is what is exported.

Not in this: an AI service (the site has no server, a key in it would be public, and recordings
would leave the device); hearing tuning live in the headphones while recording (tuning looks ahead);
recording other apps (browsers do not allow it); Play mode, the Decks and the Piano room.

Limits to be honest about in the guide: no software takes a room out of a voice. Close to the
microphone, soft furnishings and headphones do more than any knob here.

## Approaches considered

1. **Everything live, in the audio thread.** One rule for all, but noise removal, harmonies and
   tuning need to look ahead, and a tablet cannot run them for many tracks.
2. **Everything rendered aside.** Best quality, but turning a compressor and hearing it a second
   later is no way to mix.
3. **Split by what each needs** (chosen). What works on a recording as a whole (noise, tuning,
   harmonies, stretching) is made aside in a worker and kept, as tuning is today. What works on
   the sound as it passes (gate, de-esser, compressor, drive, mastering) is a kernel in plain
   TypeScript, run by an AudioWorklet live and by the same code for a file.

## The song

Types are in `src/engine/fx/types.ts`, `src/engine/master/types.ts`, `src/studio/types.ts` and
`src/studio/tracks/types.ts`, and are the contract. A song is version 4; 1 to 3 open with
everything new switched off and sound as they did. Undo covers `master` as it does `space`.

Order for a voice: take → clean → tuning and pins → backing voices → (strip) gate → EQ → de-esser →
compressor → drive → volume line → fader → pan and sends → song → master → out.

## A. Pads

- `BANK_SIZE` 8, `BANK_COUNT` 4, `PAD_COUNT` 32. The first bank is the kit's; the others are empty
  until own sounds are put there. Patterns have 32 lanes. A beat saved with 8 lanes opens as it
  was; trailing silent lanes are not written.
- `MAX_PAD_SEC` is 12: four bars at 80 beats a minute.
- `PadSound` gains `loop?` (go round) and `held?` (stops when let go).
  `PadBankControl.trigger(pad, velocity?, when?, durationSec?)` and `release(pad, when?)`. A held
  or looping sound without a duration sounds until it is released. Every end is a short fade.
- `mode`: 'once' plays through; 'hold' sounds while the finger is down; 'loop' starts on one tap
  and ends on the next. In a pattern, lit steps in a row on a 'hold' or 'loop' pad are one long
  touch, live and in a song (`DrumHit.durationSec?`). Recording such a pad by hand lights the steps
  it was held over. A 'loop' sound is cut so that it goes round without a click or a gap: a fitted
  one keeps its exact length.
- `reverse` plays it backwards. `group` 1..4: pads of a group cut each other off (the kit's own
  hi-hat group stays as it is). An own sound in any mode but 'once' also cuts itself off.
- `fitBeats`: the sound is stretched to that many beats at the beat's tempo without changing pitch
  (`stretch` in `src/analysis/stretch.ts`, ratio 0.5 to 2, exact length, hits stay sharp), and is
  made again after the tempo has settled. Outside that ratio it goes as far as it can and the rest
  is silence or cut off. `guessBeats(lengthSec, bpm)` picks the likeliest.
- Chopping: `findHits(channels, sampleRate, sensitivity)` in `src/analysis/hits.ts` gives the
  beginnings of sounds in seconds; `evenCuts` gives equal parts. `chop` in `src/studio/chop.ts`
  turns cuts into pads, in one group so that one part cuts off the last.
- `soundEnd` as `soundStart`: a recorded sound loses its silent end.

## B. Own sounds as instruments, and kept for every song

- `NoteTrack.sample`: the recording is played at the pitch of each key from `rootMidi`, by a
  `SampleKeys` with the same `KeysControl` as the synth. `mode` 'once' rings out, 'hold' stops with
  the key, 'loop' goes round while the key is down. `SongScore.instruments` maps a track to an
  `InstrumentSound`: an `InstrumentId`, or `{ bufferId, rootMidi, loop, held }`.
- The root is guessed from the pitch heard in the sound (`guessRoot`), and can be changed.
- The sound library: sounds kept outside any song, in the device's database (a new store; its
  version goes up and an old copy of the app in another tab must not block it for good). A sound is
  its audio, cut to what is used, and its pad settings. Using one copies it into the song as a take,
  so songs and project files stay whole. Kinds: any sound of at most `MAX_PAD_SEC`.

## C. A track's effects

`Gate`, `DeEsser`, `Compressor` with `kneeDb` and `mix`, `Drive`, and a `body` band in the EQ. The
compressor's processor becomes one processor for all four, made when a track first needs any of
them. No added delay: tracks stay together. Each is silent about being off: no processing, no
change. Drive adds no harsh aliasing (tones above 5 kHz) and keeps the loudness within 1.5 dB.
Off to on and back never clicks. New one-tap settings for voices: see the UI.

## D. Voices

- `Clean`: noise taken out by listening to what is there when nobody sings (it learns from the
  quietest parts, no button for it), in the frequency domain, with enough left in to not sound
  under water. At 0.6 a steady noise 30 dB below the voice drops by at least 12 dB in the pauses, and
  the voice itself changes by less than 1 dB. Beginnings and ends of words stay.
- `Tuning` gains `notes` (own choice of notes; null is the song's scale), `vibrato` (1 keeps the
  voice's own), `shift` (the whole voice, semitones) and `formant` (a bigger or smaller singer).
  With `on` false, pins still count.
- `NotePin`: a sung note put on a pitch. `sungNotes(pitch)` lists the notes of a take: where, how
  long, the pitch heard. A pinned note goes to its pitch whole, whatever `strength` says, at
  `speedMs`; between pins and neighbours there is no jump.
- `BackingVoice`: `steps` 0 is a double (a little late, a little off, different every time but the
  same each time it is made); others go that many steps of the scale up or down from the note that
  is sung (chromatic semitones when there is no scale). They are mixed into the same version of the
  take, in stereo, so a track stays one track. The lead keeps its level.
- One name for each version: `voiceBufferId(track, takeId, scale)`, null when the take is played as
  it is. It takes the place of `tunedBufferId`. Until a version is there the last one is heard.

## E. Mastering

- `MasterChain` in `src/engine/master/`: EQ, three-band compressor (its splits add up to what came
  in), compressor, drive, width (below the low split always mono-safe), gain, look-ahead true-peak
  limiter. Stereo, in blocks, no allocation while running. The same code live and for files.
- Live it sits between the song and the mixer, made when it is first switched on. Its delay is
  constant and is counted: the playhead, the click and recorded takes stay in time. The mixer's own
  limiter must have nothing left to do: live, the master is turned down so that its ceiling lies at
  that limiter's threshold.
- For a file with the master on, the song is rendered without the mixer's limiter and then goes
  through the chain. Separate tracks are never mastered. A deck gets the mastered song.
- `Loudness` is measured by ITU-R BS.1770-4 with gating, true peak at 4× oversampling, range by
  EBU 3342. `matchLoudness(lufs)` measures the song and sets `gainDb` so that it ends within 0.3 LU
  of the target, or says how close it can get. Targets: Streaming −14, Loud −9. Live: a short-term
  meter and how much the limiter is taking off.
- 16-bit files are dithered (TPDF).

## F. Screens

Mix shows the one-tap things, Pro all of it. `docs/DESIGN.md` binds. On a phone panels take the
timeline's place, as the piano roll does.

- **Beat**: bank buttons 1–4 by the pads; a big **Sample** button: tap, make the sound, tap (or stop
  at 12 s), and it is on the next free own pad, playing back, with its sheet one tap away. The pad's
  sheet gains mode, reverse, beats, group, **Chop**, **Keep** (to the library) and **Play as notes**.
  The library is a sheet: hear, put on a pad, use as an instrument, rename, delete.
- **Tracks**, for a voice: the track's sheet gets **Clean**, the new effects, more tuning (natural,
  tight, robot, own; own notes on a small keyboard) and **Backing**. A clip's sheet gets **Notes of
  this voice**: the sung line over a grid of notes, each note a bar to drag up or down.
- **Master**: a button in the Tracks bar opens a sheet: on/off, a style, a loudness, the meter; in Pro
  every knob. The export sheet says how loud the file is and whether a peak touches the ceiling.
- The microphone's sheet says when the level is too low, good or too high.

## How it is proven

Pure parts by tests with made signals, against the numbers above. Joined parts in a real browser:
the exported file is measured, not looked at. Old songs: an export of a version 3 song is the same,
sample for sample where nothing on the way changed, within −80 dB elsewhere. Real voices, real
microphones and iPads are for the owner.
