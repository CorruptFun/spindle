# Studio: mixing, voices, takes and finishing (stages 3 and 4 of the recording studio)

Status: built. Not yet tried with real voices, microphones, phones, Safari or Firefox. Follows
[Tracks](2026-12-23-studio-tracks-design.md) and
[Instruments](2026-12-23-studio-instruments-design.md), whose rules all still hold.

## Intent

Finish the recording studio. Make a rough recording sound like a record (EQ, compressor, reverb,
delay, tuning, levels that change along the song), make a good performance out of several tries,
turn humming into notes, put your own sounds on the pads, and take the work out again: as a mix, as
separate tracks, as a project file, or onto a deck. Logic is the reference.

**Done when** someone can loop a verse, sing it five times, keep the best line of each, tune it to
the song's key, make it sit in the mix with one tap or by hand, fade the band under it, hum a bass
line and hear it on a synth, tap a rhythm on a sound they recorded in the kitchen, and send all of
that to someone else's Spindle, or to Logic.

Anti-goals: anything leaves the device by itself; an old song sounds different after the update; a
tablet that played a song before now stutters; Play mode changes; AI chat.

## Decisions

- **Reverb and delay are shared by the song**, with a send on every track, as on a mixing desk. One
  reverb and one delay cost the same for sixteen tracks as for one, and the song has one space.
- **EQ and compressor are on the track**, before its fader. The compressor is our own AudioWorklet
  (pure kernel, tested in Node) rather than the browser's DynamicsCompressorNode, which holds the
  sound back 6 ms and adds gain of its own. A track with effects must stay exactly in time.
- **A track with nothing switched on costs nothing and sounds bit for bit as before.**
- **The volume line rides on top of the fader** (middle = as the fader, top = +6 dB, bottom =
  silence), so the fader still balances the track. Pan, reverb and delay lines take over from
  their knob.
- **Tuning is made ahead of time in a worker** (find the pitch, move it with PSOLA, which keeps the
  voice's character) and played like any recording. Until it is ready the plain take is heard.
  Only the setting is saved; the original recording is never touched.
- **Takes are layers of a clip.** A clip can list other recordings that line up with it. Making the
  best of them is splitting the clip and choosing a layer for each piece, so moving, trimming, undo
  and export need nothing new.
- **Recording with the cycle on goes round it**, and every time round is a layer. Recording over a
  clip keeps what was there as a layer. While a recording track records, its old clips are silent.
- **Your own pad sounds are takes** of the song that owns the beat, cut and pitched on the way to
  the pad.

Later, not now: a scale-locked keyboard for Play mode, loops that hold notes, notes of a voice
corrected one by one, side-chaining, effects on the whole mix.

## Data

Types are in `src/engine/fx/types.ts` (what the engine needs) and `src/studio/tracks/types.ts`.
Songs are version 3; versions 1 and 2 are read with everything switched off.

`AudioClip.layers`: every recording that lines up with the clip, the one heard included. A layer's
`shiftSec` is where its audio for the clip's start is, measured from the clip's own `offsetSec`:
`layer place = clip.offsetSec + layer.shiftSec`. The one heard has the clip's `takeId` and shift 0.
Trimming, splitting and moving therefore leave layers alone. Choosing another re-bases all shifts.

## Contracts between the parts

### Engine (`src/engine`)

- `StripSettings.effects: TrackEffects`; `SongScore.rides: ReadonlyMap<stripId, StripRides>` (times
  in seconds); `SongPlayerControl.setSpace(space)`, `stripSqueeze(id)` (dB the compressor is taking
  off now, 0 when idle); `PlayOptions.round` (with `recording`: go round the cycle, count-in first).
- `renderSong({ …, space, limiter?: boolean })`: `limiter: false` for separate tracks.
- `songTailSec(space, strips, secPerBeat)`: 2 s, longer for a long reverb or delay that is in use,
  at most 8. Player and export both use it.
- Order in a strip: input → EQ → compressor → volume line → fader → pan → mix, meter and sends.
- The delay's time is `space.delayBeats * score.secPerBeat`.

### Voice (`src/analysis`)

```ts
interface PitchTrack { hopSec: number; hz: Float32Array /* 0: no clear note */; level: Float32Array /* RMS */ }
detectPitch(samples: Float32Array, sampleRate: number): PitchTrack               // pitch.ts
interface TuneSettings { strength: number /*0..1*/; speedMs: number; scale: { root: number; mode: 'major' | 'minor' } | null }
tuneVoice(channels: readonly Float32Array[], sampleRate: number, pitch: PitchTrack, settings: TuneSettings): Float32Array[]   // tune.ts
interface MelodyNote { midi: number; startSec: number; lengthSec: number; velocity: number }
melodyNotes(pitch: PitchTrack): MelodyNote[]                                     // melody.ts
// voice-work.ts: the same in a worker, on this thread where there is none. Never detaches the caller's arrays.
listenForPitch(samples, sampleRate): Promise<PitchTrack>
tuneInBackground(channels, sampleRate, pitch, settings): Promise<Float32Array[]>
```

### Model (`src/studio`)

- `tracks/effects.ts`: `changeEffects(tracks, trackId, EffectsChange)`, `setTuning(tracks, trackId,
Partial<Tuning>)`, `EFFECT_PRESETS: readonly { id; name; effects: TrackEffects }[]`,
  `presetOf(effects): string | null`, `COMPRESSOR_PRESETS`.
- `tracks/automation.ts`: `addPoint(tracks, trackId, param, {beat, value}, id?)`,
  `movePoint(tracks, trackId, param, pointId, {beat, value})` (stops at its neighbours),
  `removePoint(tracks, trackId, param, pointId)`, `clearLine(tracks, trackId, param)`,
  `lineAt(points, beat): number | null`, `restValue(track, param)` (where the line would lie with no
  points: unity for volume, else the knob).
- `tracks/comp.ts`: `layersOf(clip)`, `activeLayer(clip)`, `compGroup(track, clipId, bpm)` (touching
  clips that share layers, in order), `chooseLayer(tracks, clipId, layerId, from, to, context)`
  (beats; over the whole group; only where that layer has audio; joins touching pieces of one
  layer), `removeLayer(tracks, clipId, layerId)` (from the whole group; not one that is heard),
  `keepChosen(tracks, clipId)`, `recordOver(tracks, trackId, clip, context)` (placeClip that keeps
  what it covers as layers), `loopClip({ take, offsetSec, startBeat, loopBeats, bpm, id })` (the clip and layers of a
  recording that went round), `MAX_LAYERS = 16`.
- `tracks/score.ts`: `buildScore(tracks, beat, { scale, ready })` where `ready(bufferId)` says a
  tuned buffer exists; `tunedBufferId(takeId, tuning, scale)`; `scoreOf(score, stripId)` (one track
  alone). Pieces of one comp are cross-faded over 10 ms.
- `usedTakes` counts layers. `padTakes(beat)` lists takes on pads.
- `pads.ts`: `cutPad(pad, audio, sampleRate): PadSound`, `renderPads(kitId, pads, audioOf,
sampleRate): PadSound[]` (own sounds over the kit's; hats keep their choke group),
  `changePad(project, pad, value | null)`, `soundStart(channels, sampleRate)` (seconds of silence to
  skip at the front), `MAX_PAD_SEC = 10`.
- `project-file.ts`: `packProject(song, audioOf): Promise<Blob>`, `unpackProject(bytes):
{ song: SongDoc; audio: Map<takeId, {sampleRate, channels}> } | null`, with every id new, so
  that opening a file twice makes two songs.
- `src/lib`: `zip.ts` (`zipStored(entries): Blob`, `readZip(bytes): Map<name, Uint8Array>`; stored
  only, CRC checked), `wav.ts` (32-bit float too, and `decodeWav`), `resample.ts`
  (`resample(samples, ratio)` windowed sinc, `ratio` = output length / input length).

### State (`src/state`)

In `tracks-types.ts`. New work goes in files of its own beside `tracks.ts`.
