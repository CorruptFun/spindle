# Studio: Instruments (stage 2 of the recording studio)

Status: built. The owner asked for this stage to be planned and built in one go. Decisions they have not
seen are marked **Decided**.

## Intent

Stage 1 can hold drums and recordings. This stage lets someone write or play the notes: bass, keys,
a lead, a pad, on tracks of their own, with a piano roll to put right what was played.

**Done when** someone can add an instrument, play a bass line over their beat with the screen, the
computer's keys or a MIDI keyboard, fix it in the piano roll, and hear exactly that in the exported
file; and it is all there after the app is closed and opened again.

Not in this stage: effects, automation, recorded (sampled) instruments, MIDI files, pitch bend and
the pedal in recordings, an arpeggiator.

## What it does

- **Instrument tracks.** Fifteen tracks beside the drums, audio and instruments in any mix. Eight
  sounds: the Piano's four (piano, electric piano, organ, bells) and four new ones from the same
  synth (bass, synth bass, lead, pad).
- **Note clips** move, split, duplicate and trim like any clip. Trimming hides notes and never
  deletes them. Length is in beats, so notes follow the tempo, unlike recordings.
- **The Notes button** opens the chosen clip in the piano roll. With an instrument track chosen and
  no clip under the playhead it makes a four-bar clip there; with no instrument track it adds one.
  A double click on a note clip opens it, and on an empty stretch of an instrument track makes one.
- **Piano roll.** Tap an empty place for a note as long as the last one; drag a note to move it, its
  right edge to change its length. Shift and click chooses several, Ctrl or Cmd and A all. Delete
  removes, arrows nudge, Shift and up or down moves an octave. A slider sets how hard notes are
  struck. **Tidy** moves starts to the grid. As on the timeline, a finger scrolls unless it is on a
  chosen note.
- **Scale.** A song can have a scale (a key, major or minor). Rows outside it are dark, new notes and
  dragged ones land in it, and notes already there are left alone.
- **Playing.** The keyboard under the roll plays the track. So do the computer's letter keys (the
  Piano room's layout) while that keyboard is open, and a MIDI keyboard once it is switched on.
- **Recording notes.** Arm an instrument track, or choose one with nothing armed, and press record:
  a count-in, then what is played is kept where it was heard. **Decided:** recording over a note
  clip adds to it rather than replacing it. The microphone is not asked for.

**Decided:** on a phone the roll takes the timeline's place; on anything larger it sits below it.
**Decided:** swing moves drums only. Notes sound where they are drawn.
**Decided:** notes being recorded are kept when recording stops, not as they are played, so a crash
in the middle of a take loses it. A take of notes is quick to play again and tiny next to audio.

## How it is built

- `studio/tracks`: `NoteTrack` (kind `notes`, a `voice`) and `NoteClip` (`notes`, and `offset`, the
  beats of its content hidden before its start). `notes.ts` holds the pure note edits. `SongDoc`
  becomes version 2 and gains `scale`; version 1 is read and brought up to date. A copy of the app
  from before this stage refuses version 2 and leaves it alone, so it cannot lose the notes.
- `engine/keys`: four new patches. The Piano room still offers only its own four.
- `engine/tracks`: a score also has `notes`, and `SongPlayer` gives each instrument track a
  `KeysSynth` into that track's strip. Notes end where a cycle jumps. A held sound that began before
  the place played from comes in there. The export uses the same class, so it is what is heard.
- `state/tracks`: note edits as undo steps, recording of notes, and playing by hand.
- `ui/studio/tracks/roll`: the piano roll and its keyboard.

## Most likely to go wrong

1. Notes left ringing: stop, a cycle's jump, a deleted note, leaving the room with a key down, a
   window that loses the focus.
2. Saved songs from stage 1 read wrongly, or an older copy dropping instrument tracks.
3. Recorded notes placed late or early, or notes begun in the count-in lost.
4. A MIDI keyboard sounding the Piano room's instrument as well as the track.
5. Letter keys playing notes while a name is being typed, or shortcuts firing while playing.

## Checks

Unit tests for note edits, the score, reading version 1, recording and its edges. In a browser:
pitch and timing of an exported line measured, nothing sounding after stop, layouts at 375, 768 and
1280, drag, touch and keyboard. One independent review of the whole stage.
