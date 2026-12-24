# Studio: Tracks (stage 1 of the recording studio)

Status: approved and built.

## Intent

Grow the Studio from a drum machine into a place to make a finished song: build a beat, record
a voice or an instrument over it, arrange and balance it on a timeline, and save it as an audio
file. Logic and Pro Tools are the reference for how it should work.
[TEMPU](https://github.com/ethanplusai/tempu) (MIT) is the reference for how much is on screen.

This is stage 1 of four, each usable on its own:

1. **Tracks** (this document): timeline, recording, clip editing, basic mixer, saving, WAV export.
2. Instrument tracks with the Piano's sounds, and a piano roll.
3. Vocal tuning and mixing effects (EQ, compressor, reverb, delay), and automation.
4. Combining the best parts of takes, humming to notes, your own sounds on the pads.

It covers parts of S3, S4 and S5 in docs/PLAN.md, which is updated to match.

**Done when** someone can lay out a beat, record a voice over it in time, fix the recording's
start and end, balance the two, and play the exported file in another app; and the song is
still there, recording included, after the app is closed and reopened offline.

## Goals, non-goals, anti-goals

Goals: recordings land in time without fiddling; a recording is never lost; works offline;
works by touch and by mouse.

Not in stage 1: everything in stages 2 to 4; more than one input at once; fitting audio to a
tempo; loop recording and punch-in; selecting several clips; exporting each track separately;
project files. Not planned at all: AI chat, plug-ins (VST, Audio Units), accounts, uploads.

It has failed, even if it works, if: Play mode gets harder for a child; the microphone is asked
for before someone presses to record; anything leaves the device; or an existing beat is lost.

## Approaches

1. **Build it into Spindle's Studio, adapting TEMPU's code where it fits. Chosen by the owner.**
   Keeps the kits, loops and offline promise, and one audio engine. Most new code.
2. Transplant TEMPU's screens. Sooner to look right, but its recording and vocal effects live in
   Mac code and would be rebuilt anyway, and there would be two audio systems.
3. Start from TEMPU. Most features at once, but Mac-only and separate from Spindle.

The owner also decided: **no AI chat**.

## What the person sees

In Mix and Pro the Studio has a switch: **Beat** (today's drum machine) and **Tracks** (new).
Play mode shows no switch and is unchanged. Switching view stops playback.

```
 [Beat|Tracks]  My song v     |< > (●) loop   5.1   92 BPM  click      undo redo  Export
 ------------------------------------------------------------------------------------
 [split] [duplicate] [delete]                                Snap: Beat v    - zoom +
              | 1     | 2     | 3     | 4     | 5     | 6     | 7     | 8     |
 Drums        | Four Floor ~~~~~~~~~~ | Boom Bap ~~~~~~~~~~~~~|
  M S  ---o-- |
 Voice    (●) |               | ~~~~~~ recording ~~~~~~~~~~ |
  M S  --o--- |
 + Track
```

- The timeline scrolls and zooms inside its own panel; the app itself still does not scroll.
- On a phone the track heads shrink to a name, M, S and arm; volume and pan open in a sheet.
- Desk keys: Space play/stop, R record, S split, Delete, Ctrl/Cmd+Z undo, with Shift redo,
  Ctrl/Cmd+D duplicate, Home to the start. Off while typing in a field.

### Songs

- A song holds the whole beat (kit, tempo, swing, the eight loops) plus tracks and recordings.
  Opening a song also changes what is in Beat, in every mode.
- The song name opens a list: open, new, rename, duplicate, delete. Delete asks first, because
  it takes the recordings with it. Duplicates share recordings; a recording's audio is removed
  only when no song uses it.
- Everything saves by itself.
- First run: the beat on the device becomes the first song, "My song". Its chain of loops
  becomes clips on the drum track. The old saved beat is left in place, untouched.
- **The timeline replaces the chain of loops** (the song strip and song sheet in Beat). Two ways
  to order a song would confuse. Loops can be sent from Beat: "Add to song" puts the loop at the
  end of the drum track.

### Tracks and clips

- One drum track, always first, not removable. Its clips play the Beat view's loops with the
  song's kit and swing. They stay linked: editing a loop changes every clip of it. Dragging a
  clip's right edge repeats the loop. Only sixteenth-step loops, so clips snap to at least 1/16.
- Up to 15 audio tracks, holding mono recordings and mono or stereo imported files. Add, rename,
  reorder, delete.
- Tap a clip to select it. Then: drag to move (also to another audio track), drag an edge to
  trim, drag a top corner to fade (audio only), split at the playhead, duplicate directly after,
  delete. Trimming never destroys audio; dragging the edge back brings it back.
- Snap: bar, beat, 1/16 or off. Default beat.
- Clips on a track never overlap. A clip dropped or recorded over another trims, splits or
  removes what is underneath.
- Undo and redo, 50 steps, for clip, track and mixer changes and finished recordings. It is
  separate from Beat's undo and is not kept after closing. Deleting a song is not undoable.
- A cycle area on the ruler repeats a stretch while playing. Recording ignores it.
- A song is up to 15 minutes. Time signature is 4/4.

### Tempo and recordings

A clip's start is kept in beats; an audio clip's length is kept in seconds. After a tempo
change every clip starts on the same beat, drum clips follow the tempo, and recordings play at
their original speed. The first time tempo is changed in a song with audio, the app says so.
If a slower or faster tempo makes audio clips run into the next clip, the next one wins at
playback and nothing is trimmed in the song. Tempo is locked while recording.

### Recording

- **Where a recording goes:** to the chosen track; with the drums or nothing chosen, to the armed
  one; with none armed either, to a new audio track. Each track but the drums has an arm button
  that chooses the track and gets it ready; arming one disarms the others, and Record arms the
  track it records on.
- **A lit arm button is always where the next recording goes.** So it goes along when another track
  is chosen or added. Choosing a track never switches the microphone on, though: from an instrument
  to an audio track the light goes out instead, and Record lights it on the chosen one.
- The browser's microphone question appears only on the first arm or record. If refused, the app
  says how to allow it and everything else keeps working. The microphone is released as soon as
  nothing is armed, or the person leaves Tracks.
- Record: one bar of clicks, then the song plays from the playhead while recording. The click
  carries on if it is switched on. Stop ends the take. The clip appears where it was played.
- The bar before the playhead is counted in without playing the song. What is sung in the
  count-in is kept with the recording, outside the clip's start edge.
- An armed track shows its input level. Mono, with the browser's echo cancellation, noise
  suppression and automatic gain off.
- Hearing yourself is off by default; a switch turns it on, with a line about headphones. It goes
  off by itself, with a notice, when headphones or speakers come or go, where the browser tells.
- Pro adds a choice of input where the browser lists several.
- **Timing.** The app subtracts the delay the browser reports for output and input. A "Check
  timing" button plays a few clicks through the speaker, listens for them and stores the
  measured correction for that input. If it cannot hear them clearly it says so and changes
  nothing. A correction in milliseconds can also be typed. Kept per device, not per song.
- **Never lost.** Audio is written to the device every few seconds while recording. After a crash,
  the next start offers the unfinished recording. It goes back where it was made, or on a track of
  its own if something else is there by then. If the microphone is unplugged, a call
  interrupts, the person leaves the room or changes mode, recording stops and keeps what it has.
- A take is up to 10 minutes, then stops and is kept. If the device is nearly full, recording
  stops, keeps what it has and says why.
- Every take stays in the song's **Recordings** list, even when its clip is deleted. From there
  it can be played, placed at the playhead (from where the song began in it, without the count-in)
  or deleted for good. Deleting is refused while a clip in this song uses it, or while undo could
  bring such a clip back. The audio itself is erased once no song lists it.

### Importing

"Import" or dropping a file on the timeline puts it on the track under the pointer, or on a new
one at the playhead. The decks' rules for which files are accepted apply. No tempo matching.

### Mixer

Each track has volume, pan, mute, solo and a real level meter, in its head on the timeline; there
is no separate mixer page yet. Solo wins over mute on other tracks: when anything is soloed only
soloed tracks sound. The song goes through the existing master limiter. The click is heard
whatever the drum track's mute, solo or volume.

### Export

A WAV of the whole song, from bar 1 to the end of the last clip plus two seconds for tails: stereo,
44.1 or 48 kHz, 24-bit (default) or 16-bit. It sounds as the song does, mute, solo and limiter
included, without the click. Rendered on the device with a progress bar and a cancel button, then
saved as a download.

## Constraints

- docs/DESIGN.md applies. It is changed first in two places: in Tracks the four colours mark
  tracks, in turn, with the track's name always beside the colour; and a panel may scroll inside
  itself where its content is longer than any screen.
- docs/ARCHITECTURE.md's import rules apply: song data and editing are plain functions, playback
  and capture live in the engine, storage in the library. Moving values never pass through React.
- No network code. README's privacy section changes in the same commit that adds the microphone.
- iPhone and iPad: the app's audio session must allow recording while the microphone is open, and
  go back to playback afterwards.
- Audio in use by a song is held in memory. At most 30 minutes of mono (15 of stereo) in one song;
  that is a firm limit. An import or placement that would pass it is refused with a message, and
  a take that reaches it stops and is kept.
- The app asks the browser for persistent storage once, when there is a recording, an imported file
  or notes to keep.
- While recording the screen is kept on, and a new version of the app waits, in every tab, until the
  recording is over and saved.
- Any TEMPU code adapted is credited in a third-party notices file with its MIT licence.

## Testing

Unit tests for editing, tempo and migration rules, timing correction and WAV writing. In a real
browser: playback and export checked by measuring a rendered song; recording checked with the
browser's fake microphone, including that a known click lands on its beat, and that a take survives
a reload in the middle. Screens checked at 375, 768 and 1280 px. Not checkable here: real
microphones, iPhone, iPad and Android timing. Those need the owner's devices.

## Left to the builder

Storage format, how playback is scheduled, component structure, icon drawing, exact wording.
