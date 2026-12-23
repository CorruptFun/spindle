# Studio Tracks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A timeline in the Studio where loops, recordings and files become a finished song.

**Architecture:** The song is plain data edited by pure functions (`studio/tracks`). They turn it into a flat score of audio events and drum hits, which one engine class (`engine/tracks/SongPlayer`) plays on any audio context, live or offline, so export is the same code as playback. Capture is a small worklet; audio is written to IndexedDB in chunks as it arrives.

**Tech Stack:** TypeScript, React, zustand, Web Audio, IndexedDB. No new dependencies.

**Spec:** docs/superpowers/specs/2026-12-23-studio-tracks-design.md

## Global Constraints

- No network code; import rules in `eslint.config.js` hold; `engine` may import only `lib` and `engine`.
- Moving values (playhead, meters) never pass through React. Only tokens in component styles.
- 16 tracks (1 drum, 15 audio). Take 10 min. Song 15 min. 1800 s mono audio per song (stereo counts double). Undo 50.
- Play mode unchanged. Microphone opened only on arm or record.
- Limits and rules not repeated here are in the spec, which wins.

## Review Focus

- Tempo raised until a recording runs into the next clip: the later clip wins, the song is not edited (Task 1).
- Damaged or older song data on the device: repaired or refused, never a crash, never overwritten (Task 1).
- Stop pressed during the count-in: no clip, no empty take (Task 4).
- Song changed, room left or mode changed while recording: the take lands in the song it began in (Task 4).
- Storage full or unavailable (private window): recording still works for the visit and the app says it is not kept (Tasks 3, 4).

---

### Task 1: Song data, editing, score

**Files:** Create `src/studio/tracks/{types,time,edit,score,document,history,index}.ts` with `*.test.ts` beside `edit`, `score`, `document`, `history`.

**Produces:**

- `SongDoc { version: 1, id, name, createdAt, updatedAt, beat: StudioProject, tracks: Track[], cycle: Cycle, takes: Take[] }`; `Track = DrumTrack | AudioTrack`; `DrumClip { id, start, length, offset, slot }` in beats; `AudioClip { id, start, takeId, offsetSec, lengthSec, fadeInSec, fadeOutSec }`.
- `placeClip`, `moveClip`, `trimClipStart`, `trimClipEnd`, `fadeClip`, `splitClip`, `duplicateClip`, `deleteClip`, `addAudioTrack`, `removeTrack`, `moveTrack`, `changeTrack`: each `(tracks, …) => tracks`, returning the same array when nothing changes.
- `buildScore(doc): SongScore`, `audibleTracks(tracks): Set<string>`, `newSong`, `songFromBeat(beat)`, `parseSong(unknown): SongDoc | null`, `History`.

- [ ] Tests: overlap trims, splits and removes what is underneath; a trim dragged back restores; split halves carry the outer fades only; an audio clip cannot be trimmed past its recording; drum repeats and offsets give the right hits, swing included; tempo change keeps start beats and lets the next clip win; split halves join into one event; solo beats mute; the old chain becomes back-to-back clips; damaged songs are repaired or refused.
- [ ] Implement, `npx vitest run src/studio`, commit.

### Task 2: Playing and exporting

**Files:** Create `src/engine/tracks/{types,transport,SongPlayer,render,index}.ts`, `src/lib/wav.ts`; tests `transport.test.ts`, `wav.test.ts`. Modify `Mixer.ts`, `AudioEngine.ts` (`songInput`, `engine.song`).

**Produces:** `SongPlayer { setScore, setStrip, setBuffer, setKit, play({ fromSec, countInBeats }), stop, seek, setCycle, setClick, positionSec(), stripLevel(id), onEnded }`; `renderSong(options): Promise<AudioBuffer>`; `encodeWav(channels, sampleRate, bits: 16 | 24): Blob`.

- [ ] Tests: transport maps audio time to song time through count-in and cycle; WAV header, clamping, 24-bit rounding.
- [ ] Browser check: rendered song has each clip at its sample position; muted track silent; peak under full scale.
- [ ] Implement, commit.

### Task 3: Capture and storage

**Files:** Create `src/engine/recorder/{Microphone,timing}.ts`, `src/engine/worklets/capture.worklet.ts`, `src/library/{song-store,memory-store,indexed-store}.ts`; test `timing.test.ts`, `memory-store.test.ts`.

**Produces:** `Microphone { open(deviceId?), close, start(onChunk), stop, level(), setMonitor, devices() }`, chunks stamped with their context frame; `measureRoundTrip(samples, sampleRate, clickTimesSec): number | null`; `SongStore { songs, loadSong, saveSong, deleteSong, beginTake, appendTake, finishTake, loadTake, unfinishedTakes }`.

- [ ] Tests: clicks found in noise to within 1 ms, null when missing; audio erased only when no song lists it; an unfinished take can be read back.
- [ ] Implement, commit.

### Task 4: State

**Files:** Create `src/state/tracks.ts`, test `tracks.test.ts`. Modify `state/studio.ts` (beat swapped with the song; the chain goes), `state/studio.test.ts`.

- [ ] Tests: first run turns the beat into "My song" and leaves the old key alone; recording lands at its beat with the correction applied; stop in the count-in leaves nothing; leaving mid-take keeps it in its own song; take deletion refused while in use or in undo; limits refused with a message; store failure is said once.
- [ ] Implement, commit.

### Task 5: Screens

**Files:** Create `src/ui/studio/tracks/*` (view, bar, timeline, clip, track head, sheets for songs, recordings, input, export). Modify `ui/layouts/{Studio,AppShell,HelpSheet}.tsx`, `config/studio.ts`. Delete `SongStrip`, `SongSheet`. DESIGN.md first.

- [ ] Build; check at 375, 768 and 1280 px, by keyboard, and with the fake microphone end to end (record, reload mid-take, export and measure).
- [ ] Docs: README privacy, PLAN, FEATURES, ARCHITECTURE, third-party notice if TEMPU code is used. Commit.

### Task 6: Whole check and review

- [ ] Types, lint, format, tests, build all pass; one independent review of the branch; fix what it finds; push.
