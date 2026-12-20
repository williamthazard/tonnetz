# Flexible Step Timing, Key-Centered Transposition & Chord-Aligned Melody Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add (a) flexible quarter-beat step timing (`0.25..16` beats), (b) one-click key-centered Tonnetz transposition (`C..B`), and (c) a chord-aligned Piano-Roll Melody Lane with Tonnetz vertex step-entry + 4-style deterministic Auto-Generate Melody — with full feature parity across both the static React Web App and the native Max for Live 12 MIDI Effect (`Tonnetz Studio.amxd`).

**Architecture:** Extends the shared pure-TypeScript music & serialization core (`src/music/`, `src/midi/progressionCodec.ts`) with integer 16th-tick timing (`tick16`), key-centered Tonnetz math, register-locked `melodyTransposeShift`, continuous-timeline melody helpers with smart step-edit synchronization, a deterministic `mulberry32` 4-style melody generator, and backwards-compatible `v2` codecs. Both UIs (React + WebAudio/Web MIDI/SMF Format 1 in `src/`, and native `mgraphics` + `[plugsync~]` 16th-tick `.amxd` in `src/m4l/` & `scripts/`) consume the exact same core logic with zero duplication.

**Tech Stack:** TypeScript 5.9 (`strict: true`, ES2022 Web / ES5 Max `js`/`jsui`), React 19, Vite 6 (`rollup` 4.70 bundled — zero new npm dependencies), pure CSS with custom properties, Vitest 3 + React Testing Library + jsdom, Node `vm` for stripped ES5 Max verification.

---

## Global Constraints & Critical Engineering Pitfalls

- **Strict TDD Discipline (RED → GREEN → Refactor):** Every task MUST write failing behavioral tests first, run `npx vitest run <test-files>` to observe the real failure (RED), write clean minimal code to pass (GREEN), verify `npx tsc --noEmit` (+ `npm test` on UI/build tasks), and commit ONLY that task's files.
- **Anti-Tautology Rule:** Never duplicate implementation formulas inside assertions or write tests that pass on empty/broken stubs. Verify 12-key transposition via exact interval invariance, use an independent Format 0/1 binary SMF parser in `smf.test.ts`, assert raw MIDI byte arrays across Chord Ch 1 + Melody Ch 2, enforce generator musical/bounds invariants across all 4 styles, validate v1→v2 codecs against crafted legacy + corrupt payloads, and run built Max scripts inside a stripped ES5 `node:vm` sandbox.
- **Zero New npm Dependencies & Backwards Compatibility:**
  - `Progression.transpose` (`0..11`, default `0`) and `Progression.melody` (`MelodyNote[]`, default `[]`) stay **optional** in `Progression` or gracefully defaulted so every existing test/preset/import compiles and passes untouched.
  - `SynthEngine.playMelodyNote?` / `scheduleMelodyNote?` stay optional so existing stub synths in `App.test.tsx` / `scheduler.test.ts` work unmodified.
  - `encodeProgressionToMidi` keeps **SMF Format 0 (`1` track)** when `melody` is empty (or `includeMelody === false`), upgrading to **SMF Format 1 (`2` tracks)** when melody notes exist.
  - `v2` codecs (`progressionCodec.ts`, `progressions.ts`) decode all existing `v1` data cleanly (`transpose = 0`, `melody = []`).
- **Register-Locked Melody Transposition (`melodyTransposeShift`):**
  - `melodyTransposeShift(transpose) = t >= 5 ? t - 12 : t` (`F..B` shift `-7..-1`, `C..E` shift `0..+4`), matching `voiceChord`'s exact `F3..E4` anchor split at `pc = 5` (`53..64`). Without this exact break, transposing `C → G` jumps chords down `-5` while pushing melody `+7` (an awkward octave separation instead of identical interval spacing).
- **Max ES5 & `mgraphics` Safety:**
  - Zero DOM/Web APIs (`TextEncoder`, `TextDecoder`, `btoa`, `atob`, `AudioContext`, `WeakMap`, `Map`/`Set` inside unpolyfilled init) in `src/music/*`, `src/midi/progressionCodec.ts`, and `src/m4l/*`.
  - Always call `mg.select_font_face` + `mg.set_font_size` BEFORE `mg.text_measure(text)`. Never call `text_extents`.
  - Maintain 3 separate refcounted pitch pools in `M4lController` (`auditionCounts`, `sequenceCounts`, `melodyCounts`) so melody notes never clip chords sharing the same pitch, and Panic flushes everything cleanly.
  - Keep all Max presentation controls inside `y + h <= 169`, mark all auxiliary UI controls (`Key`, `Clip Target`, `Chords`/`Mel` mutes, `Play`, `Loop`, `Sync`, `Octave`, `Vel`) with `parameter_invisible: 2, parameter_initial_enable: 0`, keep `[pattr tonnetz_state]` as sole `parameter_invisible: 1` `.als` store, and keep `build:m4l` 100% deterministic.
- **macOS iCloud Drive Workaround:** Because this repo sits on iCloud Desktop, idle `.ts`/`.git` files may become macOS `dataless` stubs. Before committing or pushing, hydrate evicted files (`find . .git -flags +dataless -print0 | xargs -0 -n 20 brctl download`) if `git status` shows spurious read errors.

---

## File Structure

### Shared Core & Codecs
- Modify: `src/music/types.ts`, `src/music/tonnetz.ts`, `src/music/chords.ts`, `src/music/noteEvents.ts` (+ `.test.ts` files)
- Create: `src/music/melody.ts`, `src/music/melody.test.ts`, `src/music/melodyGenerator.ts`, `src/music/melodyGenerator.test.ts`
- Modify: `src/midi/progressionCodec.ts`, `src/midi/progressionCodec.test.ts`, `src/storage/progressions.ts`, `src/storage/progressions.test.ts`

### Web MIDI, Audio & React UI
- Modify: `src/midi/smf.ts`, `src/midi/smf.test.ts`
- Modify: `src/audio/synth.ts`, `src/audio/synth.test.ts`, `src/midi/webMidi.ts`, `src/midi/webMidi.test.ts`, `src/audio/outputRouter.ts`, `src/audio/outputRouter.test.ts`, `src/audio/scheduler.ts`, `src/audio/scheduler.test.ts`
- Modify: `src/state/useStudioState.ts`, `src/state/useStudioState.test.ts`
- Create: `src/components/MelodyLane.tsx`, `src/components/MelodyLane.test.tsx`
- Modify: `src/components/TransportBar.tsx`, `src/components/ProgressionStrip.tsx`, `src/components/MidiPopover.tsx`, `src/components/MidiPopover.test.tsx`, `src/components/TonnetzGrid.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/styles/app.css`

### Native Max for Live 12 Device
- Modify: `src/m4l/hitTest.ts`, `src/m4l/hitTest.test.ts`, `src/m4l/m4lController.ts`, `src/m4l/m4lController.test.ts`
- Modify: `src/m4l/mgraphicsRenderer.ts`, `src/m4l/uiEntry.ts`, `src/m4l/mgraphicsRenderer.test.ts`
- Modify: `scripts/amxdBuilder.mjs`, `scripts/build-m4l.mjs`, `src/m4l/buildM4l.test.ts`
- Regenerate: `m4l/Tonnetz Studio/Tonnetz Studio.amxd`, `m4l/Tonnetz Studio/tonnetz-ui.js`, `m4l/Tonnetz Studio/tonnetz-lom.js`, `m4l/Tonnetz Studio/README.md`

---

## Task 1: Flexible Step Timing, Key-Centered Transposition & 16th-Tick Engine

**Files:**
- Modify: `src/music/types.ts`
- Modify: `src/music/tonnetz.ts`, `src/music/tonnetz.test.ts`
- Modify: `src/music/chords.ts`, `src/music/chords.test.ts`
- Modify: `src/music/noteEvents.ts`, `src/music/noteEvents.test.ts`

- [ ] **Step 1: Write failing tests in `tonnetz.test.ts`, `chords.test.ts`, and `noteEvents.test.ts` (RED)**
  - `tonnetz.test.ts`:
    - `buildTonnetzLattice(7)` (`G`): center `(0, 0)` is `'G'` (`pc = 7`), `(1, 0)` is `'D'`, `(0, 1)` is `'B'`, triangle `t:0,0:M` has label `'G'` and all 37 nodes + 52 triangles cover every key cleanly without edge clipping.
    - **12-key interval invariance:** Across every `transpose ∈ 0..11`, for `Cmaj7` (`t:0,0:M`, `t:0,1:m`) paired with base melody C5 (`midi = 72`), `(voiceMelodyNote(72, transpose, 0) - voiceChord(pcs, rootPc, 0)[0]) === 12` (and `voiceMelodyNote(64, transpose, 0) - bass === 4`), verifying `melodyTransposeShift` matches `voiceChord`'s `F3..E4` anchor break (`G -> -5`, `F -> -7`, `E -> +4`).
  - `chords.test.ts`:
    - `describeTargets([{ kind: 'triangle', u: 0, v: 0, quality: 'M' }, { kind: 'triangle', u: 0, v: 1, quality: 'm' }], 7)` returns `'Gmaj7'`; reversing order returns `'Gmaj7/B'`.
  - `noteEvents.test.ts`:
    - `beatToTick16` / `tick16ToBeat` (`0.25 → 1`, `1.5 → 6`, `0.75 → 3`); `sanitizeStepBeats` (`0.33 → 0.25`, `0 → 0.25`, `24 → 16`, `NaN → 2`, `1.5 → 1.5`).
    - Fractional `tick16` `resolveStepAtBeat` over `[0.75, 1.25, 1.5]` (`totalBeats = 3.5`, `14` ticks): exact `stepIndex` at `0`, `0.75`, `2.0`, `3.5 (wrap → step 0)`, `4.25 (wrap → step 1)`, `3.5 (non-loop → null)`.
    - `buildProgressionNoteEvents(steps, 0, 96, 7)` emits transposed `Gmaj7` (`[55, 59, 62, 66]` = `G3 B3 D4 F#4`); `buildMelodyNoteEvents` trims notes starting `< totalBeats` at `totalBeats`, drops notes starting `>= totalBeats`, and transposes via `melodyTransposeShift` (`C5=72` in `G` → `G4=67`, interval `67 - 55 = 12`).
  - Run `npx vitest run src/music/tonnetz.test.ts src/music/chords.test.ts src/music/noteEvents.test.ts` → observe RED failure.

- [ ] **Step 2: Implement core updates cleanly (GREEN)**
  - `types.ts`: update `BeatCount = number`, export `QUICK_STEP_BEATS`, `MelodyNote`, `MelodyStyle`, `MelodyGridResolution`, `EntryMode`, `M4lViewMode`, `M4lClipTarget`, optional `transpose?: number`, `melody?: MelodyNote[]` on `Progression`.
  - `tonnetz.ts`: add optional `transpose = 0` parameter to `pitchClassAt`, `buildTonnetzLattice`, `getTargetPitchClasses`, `getTargetRootPc`, `getTargetsPitchClasses`; export `melodyTransposeShift(transpose = 0)` and `voiceMelodyNote(baseMidi, transpose = 0, octaveOffset = 0)`.
  - `chords.ts`: add optional `transpose = 0` parameter to `describeTargets(targets, transpose = 0)`.
  - `noteEvents.ts`: export `TICKS_PER_BEAT_16`, `MIN_STEP_BEATS`, `MAX_STEP_BEATS`, `beatToTick16`, `tick16ToBeat`, `sanitizeStepBeats`, `isValidStepBeats`, `buildMelodyNoteEvents`, and `transpose` support on `buildStepBeatRanges` / `buildProgressionNoteEvents`, plus integer `tick16` math inside `resolveStepAtBeat`.
  - Run `npx vitest run src/music/` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 1**
  - `git commit -m "feat: add flexible step timing, key-centered transposition, and 16th-tick engine"`

---

## Task 2: Continuous Melody Timeline & Seeded Auto-Melody Generator

**Files:**
- Create: `src/music/melody.ts`, `src/music/melody.test.ts`
- Create: `src/music/melodyGenerator.ts`, `src/music/melodyGenerator.test.ts`

- [ ] **Step 1: Write failing tests in `melody.test.ts` and `melodyGenerator.test.ts` (RED)**
  - `melody.test.ts`:
    - `toggleOrAddMelodyNote`: adds note at beat, toggles off exact `(startBeat, midi)`, replaces overlapping same-pitch note cleanly, clamps duration to `<= totalBeats - startBeat`.
    - `getChordContextAtBeat`: returns active chord label, chord pitch classes, and root pitch class at fractional beats (`0.75`, `2.0`), reflecting `transpose` in label & transposed PCs while preserving base-C PCs for piano-roll highlight alignment.
    - **Smart step-edit melody synchronization:**
      - `adjustMelodyForStepResize`: expanding step `0` (`2b → 4b`) shifts step-1 melody notes right by `+2b`; shrinking (`4b → 1b`) clamps step-0 notes safely within `1b` without discarding notes starting inside step `0`; a note tied across step `0 → step 1` adjusts cleanly.
      - `adjustMelodyForStepRemove`: removes notes starting inside deleted step and shifts later notes left (`>= 0`).
      - `adjustMelodyForStepDuplicate`: duplicates notes from source step into the newly inserted copy and shifts downstream notes right.
      - `adjustMelodyForStepMove`: swaps/shifts note blocks so melody notes move cleanly with their chord step!
  - `melodyGenerator.test.ts`:
    - Tests ALL 4 styles (`lyrical`, `arpeggio`, `syncopated`, `counterline`) across both `STARTER_PRESETS[0]` (standard `2b` steps) AND a mixed fractional progression (`[0.75b, 1.25b, 3b]`)!
    - Asserts independent structural & musical invariants: every note has `0 <= startBeat < totalBeats`, `startBeat + durationBeats <= totalBeats`, integer `tick16` alignment (`beatToTick16`), valid MIDI `[0..127]`, zero duplicate/overlapping notes of equal pitch, and chord-tone downbeat membership (`lyrical`/`arpeggio`/`counterline` place chord tones on strong downbeats; `counterline` sits in bass register `<= 67` and targets chord bass/root).
    - Asserts determinism (same progression + style + seed produces identical pitches/timings) AND variation (seed `1` vs seed `2` differs cleanly on multi-step progression).
    - Empty progression (`steps: []`) returns `[]` cleanly without throwing.
  - Run `npx vitest run src/music/melody.test.ts src/music/melodyGenerator.test.ts` → observe RED failure.

- [ ] **Step 2: Implement `src/music/melody.ts` and `src/music/melodyGenerator.ts` (GREEN)**
  - Keep both 100% pure TypeScript with zero DOM/Web APIs (ES5 clean for M4L!).
  - Implement deterministic `mulberry32` PRNG + chord-tone / diatonic scale weighting (`findClosestChordTone`, voice-leading nearest register neighbor) inside `melodyGenerator.ts`.
  - Run `npx vitest run src/music/` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 2**
  - `git commit -m "feat: add continuous melody timeline helpers and seeded auto-melody generator"`

---

## Task 3: Backwards-Compatible v2 Persistence Codecs

**Files:**
- Modify: `src/midi/progressionCodec.ts`, `src/midi/progressionCodec.test.ts`
- Modify: `src/storage/progressions.ts`, `src/storage/progressions.test.ts`

- [ ] **Step 1: Write failing tests in `progressionCodec.test.ts` and `progressions.test.ts` (RED)**
  - Assert crafted legacy `v1` payloads (exact `v: 1` M4L Base64URL blob, `v: 1` `#p=` URL hash, and `v: 1` `localStorage` JSON) still decode with `transpose: 0` and `melody: []` cleanly!
  - Assert `v2` round-trips preserve: fractional beats (`0.25`, `0.75`, `1.5`, `3`, `6`), `transpose: 7` (`G`), bass-anchor mixed target order, continuous & tied `melody` notes (`startTick16`, `durTick16`, `midi`, optional `velocity`), plus M4L `clipTarget`, `chordsMuted`, and `melodyMuted`, while keeping `encodeM4lState` strictly `/^[A-Za-z0-9_-]+$/` (max `30000` chars).
  - Assert strict rejection (no throws) for invalid `transpose` (`-1`, `12`, `1.5`), invalid step `beats` (`0.1`, `0`, `16.25`), negative/out-of-range melody pitches (`-1`, `128`), non-16th-aligned melody ticks, or zero-duration melody notes.
  - Preserve existing Node 22 `getStorageSpyTarget()` (`Storage.prototype`) test helpers in `progressions.test.ts`.
  - Run `npx vitest run src/midi/progressionCodec.test.ts src/storage/progressions.test.ts` → observe RED failure.

- [ ] **Step 2: Implement `v2` upgrades cleanly in `progressionCodec.ts` & `progressions.ts` (GREEN)**
  - Maintain pure-JS UTF-8 + Base64URL in `progressionCodec.ts` (zero `TextEncoder`/`btoa`/`atob`).
  - Keep all existing `#p=` tests green (`encodeProgressionHash` emits compact v2 when `transpose || melody || fractional beats`, or compatible compact form).
  - Run `npx vitest run src/midi/progressionCodec.test.ts src/storage/progressions.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 3**
  - `git commit -m "feat: upgrade progression codecs to v2 with backwards-compatible v1 support"`

---

## Task 4: Multi-Track Format 1 `.mid` Exporter

**Files:**
- Modify: `src/midi/smf.ts`, `src/midi/smf.test.ts`

- [ ] **Step 1: Extend independent binary SMF parser & write failing tests in `smf.test.ts` (RED)**
  - Update standalone `parseSmfBinary` in `smf.test.ts` to decode **arbitrary `ntrks` tracks** (supporting both Format `0` `1`-track and Format `1` `N`-track headers!).
  - Assert:
    - When `melody` is empty (or `includeMelody: false`): emits **SMF Format 0** (`format === 0`, `trackCount === 1`) — backwards-compatible with every existing test.
    - When `melody.length > 0` (`includeMelody !== false`): emits **SMF Format 1** (`format === 1`, `trackCount === 2`):
      - **Track 0:** Track Name, Tempo (`FF 51 03`), Markers (`FF 06`) with transposed chord names (`Gmaj7` when `transpose: 7`), Chord Note On/Off on `chordChannel` (`channel`, default `1`), `End of Track` at exact `totalTicks = Math.round(totalBeats * 480)`.
      - **Track 1:** `'Melody'` Track Name, transposed Melody Note On/Off on `melodyChannel` (default Ch `2` when Chord Ch `1`, or configurable), 1-tick release separation for repeated melody pitches, exact `End of Track` matching progression length.
    - Fractional step beats (`0.75b + 1.25b`) align markers & notes to exact `360` and `960` ticks cleanly!
  - Run `npx vitest run src/midi/smf.test.ts` → observe RED failure.

- [ ] **Step 2: Implement multi-track Format 1 support cleanly in `src/midi/smf.ts` (GREEN)**
  - Extend `EncodeMidiOptions` with optional `melodyChannel?: number` and `includeMelody?: boolean`.
  - Reuse shared `buildProgressionNoteEvents(..., transpose)` and `buildMelodyNoteEvents(..., transpose)`.
  - Run `npx vitest run src/midi/smf.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 4**
  - `git commit -m "feat: add Format 1 two-track Chord + Melody .mid export"`

---

## Task 5: Dual-Voice Audio, Dual-Channel Web MIDI & Unified Chord+Melody Scheduler

**Files:**
- Modify: `src/audio/synth.ts`, `src/audio/synth.test.ts`
- Modify: `src/midi/webMidi.ts`, `src/midi/webMidi.test.ts`
- Modify: `src/audio/outputRouter.ts`, `src/audio/outputRouter.test.ts`
- Modify: `src/audio/scheduler.ts`, `src/audio/scheduler.test.ts`

- [ ] **Step 1: Write failing tests across all 4 audio/MIDI test files (RED)**
  - `synth.test.ts`: `playMelodyNote` / `scheduleMelodyNote` allocates distinct sine fundamental + `-14dB` (`0.2×`) 2nd-harmonic sine overtone (`freq * 2`) with `8ms`/`90ms` envelope, stopped cleanly by `stopAll()`.
  - `webMidi.test.ts`: `melodyChannel` (`null` = chord channel, default `2` vs explicit `1..16`) routes `playNotes(..., channelOverride)` & `scheduleNotes(..., channelOverride)` independently (`[0x90]` chords Ch 1 vs `[0x91]` melody Ch 2), maintains refcounting per `{portId, channelIndex, pitch}`, and `panic()` sends Note Off + CC 123/64 across **both** active chord and melody channels!
  - `outputRouter.test.ts`: `CompositeSynth` routes `playMelodyNote` / `scheduleMelodyNote` accurately in `'sine'`, `'midi'` (using `midiEngine.getSnapshot().melodyChannel ?? chordChannel`), and `'both'` modes with clock bridging onto `sineSynth.getCurrentTime()`.
  - `scheduler.test.ts`: unified chord + melody scheduling with fractional step timing (`0.75b + 1.25b`), `transpose: 7`, `chordsMuted` / `melodyMuted` muting, tied melody notes spanning step boundaries, `onPlayheadBeat` cursor updates across beats, and loop wrap re-triggering!
  - Run `npx vitest run src/audio/synth.test.ts src/midi/webMidi.test.ts src/audio/outputRouter.test.ts src/audio/scheduler.test.ts` → observe RED failure.

- [ ] **Step 2: Implement dual-voice synthesis, dual-channel Web MIDI, router & unified scheduler (GREEN)**
  - Keep all existing tests (and `'sine'` pass-through behavior) 100% green.
  - Run all 4 test files + `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 5**
  - `git commit -m "feat: add dual-voice sine synth, dual-channel Web MIDI, and chord+melody scheduler"`

---

## Task 6: Studio State Reducer v2 with Smart Melody Synchronization

**Files:**
- Modify: `src/state/useStudioState.ts`, `src/state/useStudioState.test.ts`

- [ ] **Step 1: Write failing reducer & hook tests in `useStudioState.test.ts` (RED)**
  - Assert new state defaults (`transpose: 0`, `melody: []`, `entryMode: 'chords'`, `melodyGrid: 0.5`, `melodyStyle: 'lyrical'`, `melodyCursorBeat: 0`, `chordsMuted: false`, `melodyMuted: false`, `playheadBeat: null`).
  - Assert `SET_TRANSPOSE` & `NUDGE_TRANSPOSE` (`0..11` wrap cleanly, relabels chord readout without altering base target coords).
  - Assert `SET_STEP_BEATS` (`0.25..16`, `CYCLE_STEP_BEATS` over `QUICK_STEP_BEATS`) + `REMOVE_STEP` + `DUPLICATE_STEP` + `MOVE_STEP` automatically invoke Task 2's smart melody adjustment helpers (`adjustMelodyForStep*`), keeping melody notes aligned with chords!
  - Assert `GENERATE_MELODY` increments seed on repeat clicks so repeated Generate produces fresh variations, `TOGGLE_MELODY_NOTE`, `SET_MELODY_NOTE_DURATION`, `INSERT_MELODY_REST`, `ADD_MELODY_VERTEX_NOTE` (advancing `melodyCursorBeat`, wrapping at `totalBeats`), `CLEAR_MELODY`, `TOGGLE_CHORDS_MUTED`, `TOGGLE_MELODY_MUTED`.
  - Verify existing `SAVE_CURRENT` / `DELETE_SAVED` / `APPLY_SAVE_RESULT` StrictMode `Storage.prototype` test invariants remain intact.
  - Run `npx vitest run src/state/useStudioState.test.ts` → observe RED failure.

- [ ] **Step 2: Implement `studioReducer` v2 actions cleanly (GREEN)**
  - Run `npx vitest run src/state/useStudioState.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 6**
  - `git commit -m "feat: add transpose, flexible step timing, and melody state actions"`

---

## Task 7: Web UI — Key Picker, Step Duration Popover, Melody Lane + Auto-Generate & Dual-Channel MIDI

**Files:**
- Create: `src/components/MelodyLane.tsx`, `src/components/MelodyLane.test.tsx`
- Modify: `src/components/TransportBar.tsx`, `src/components/ProgressionStrip.tsx`, `src/components/TonnetzGrid.tsx`, `src/components/MidiPopover.tsx`, `src/components/MidiPopover.test.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/styles/app.css`

- [ ] **Step 1: Write failing React Testing Library tests first (RED)**
  - `MelodyLane.test.tsx`:
    - Renders chord-aligned columns matching cumulative `beats`, highlights active chord tones & chord root (`is-chord-tone`, `is-chord-root`), clicking empty grid cell adds + auditions note, clicking existing note toggles/selects with duration `-` / `+` + delete, `+ Rest` advances `melodyCursorBeat`, **Generate** calls callback with active style (`Lyrical`/`Arpeggio`/`Syncopated`/`Counterline`), mute toggles report `aria-pressed`, keyboard accessibility & `<label htmlFor>` checks pass.
  - `MidiPopover.test.tsx`: renders `Melody Channel` (`#midi-melody-channel-select`: `Same as Chords`, `1..16`), triggers `onMelodyChannelChange`, disables cleanly on Safari fallback.
  - `App.test.tsx` (preserving all 14 existing tests intact!):
    - Picking Key `G` (`transpose = 7`) in TransportBar immediately relabels Tonnetz center node `n:0,0` to `G`, triangle `t:0,0:M` to `G`, and starter progression cards to `Am7` / `D7` / `Gmaj7` / `Em7`.
    - Clicking step duration button opens duration picker, clicking `1.5b` or `+0.25` updates step card & `.mid` export tick length cleanly.
    - Clicking **Generate** in `MelodyLane` populates editable melody notes aligned to chords, switching **Lattice Mode: Melody** and clicking Tonnetz node `n:0,0` enters & auditions a melody note at cursor, and **Export .mid** exports Format 1 (`ntrks === 2`) with Chords + Melody!
  - Run `npx vitest run src/components/MelodyLane.test.tsx src/components/MidiPopover.test.tsx src/App.test.tsx` → observe RED failure.

- [ ] **Step 2: Implement UI components & dark-theme CSS cleanly (GREEN)**
  - `TransportBar.tsx`: accessible Key selector (`#key-transpose-select`) + `-1` / `+1` semitone transpose buttons.
  - `ProgressionStrip.tsx`: inline step duration popover (`role="dialog"`, `QUICK_STEP_BEATS` chips + `-0.25` / `+0.25` steppers + `Escape`/outside-click close) displaying concise labels like `1.5b`, `3b`, `0.5b`.
  - `TonnetzGrid.tsx`: receives transposed `lattice`; visual subtle badge/aria cue when `entryMode === 'melody'` (`aria-label` reflects pitch entry).
  - `MelodyLane.tsx`: collapsible chord-aligned piano roll (2 octaves transposed view `C4..B5` + octave shift, chord-tone column highlights, Grid `1/4|1/8|1/16`, Style + `Generate` + `Clear`, `Chords`/`Melody` mute toggles, `Lattice: Chords | Melody` + `+ Rest`, playhead indicator).
  - `MidiPopover.tsx`: Melody Channel `<select>` + updated Ableton dual-track tip.
  - `App.tsx` & `styles/app.css`: wire all actions cleanly (live updates `lattice`, keyboard guards for duration popover & melody controls, WCAG AA styles).
  - Run `npm test && npx tsc --noEmit && npm run build`.

- [ ] **Step 3: Commit Task 7**
  - `git commit -m "feat: add Key picker, step duration editor, Melody Lane, and dual-channel MIDI UI"`

---

## Task 8: M4L Controller v2 — 16th-Tick Playback, Key Transpose, Flexible Timing, Melody & Clip Targets

**Files:**
- Modify: `src/m4l/hitTest.ts`, `src/m4l/hitTest.test.ts`
- Modify: `src/m4l/m4lController.ts`, `src/m4l/m4lController.test.ts`

- [ ] **Step 1: Write failing tests in `hitTest.test.ts` and `m4lController.test.ts` (RED)**
  - `hitTest.test.ts`: test expanded `UiActionHit` union (`set_transpose`, `cycle_transpose`, `adjust_step_beats`, `set_entry_mode`, `set_view_mode`, `cycle_melody_style`, `generate_melody`, `clear_melody`, `insert_melody_rest`, `toggle_melody_cell`, `set_melody_duration`, `toggle_mute_chords`, `toggle_mute_melody`, `cycle_clip_target`) and shared Melody Roll coordinate projection helpers (`melodyRollRowPitch`, `hitTestMelodyCell`) across view heights.
  - `m4lController.test.ts`:
    - `setTranspose(7)` rebuilds `lattice` centered at `'G'`, relabels `activeChord` & step cards to `G` key, keeps base target coordinates intact, and emits `transpose_out set 7` + `state_out`.
    - `setStepBeats(0, 1.5)` / `adjustStepBeats(0, -0.25)` adjusts step duration & syncs melody timeline; fractional playback via `onLiveTick16(tick16)` (Ableton Sync ON) and `onLocalTick16()` (Sync OFF) plays exact 16th-quantized chord changes (`tick 0 → step 0 [0..1.5b]`, `tick 6 → step 1`) AND starts/releases tied/overlapping melody notes using independent `melodyCounts` refcounting (so ending a melody note never cuts off an active chord holding that pitch!).
    - `setEntryMode('melody')` routes lattice vertex clicks into `toggleOrAddMelodyNote` at `melodyCursorTick16` + emits audible audition note + advances cursor; `insertMelodyRest()` advances cursor by grid resolution; `generateMelody()` generates editable `MelodyNote[]` using current `melodyStyle` and cycles seed cleanly.
    - `setClipTarget('all' | 'chords' | 'melody')`: `triggerCreateClip()` exports filtered `notes` (`all` = chords + melody, `chords` = chords only, `melody` = melody only, emitting helpful status notice if `'melody'` chosen with `0` notes).
    - `restoreSerializedState` restores `v1` AND `v2` states cleanly without `state_out` feedback.
  - Run `npx vitest run src/m4l/hitTest.test.ts src/m4l/m4lController.test.ts` → observe RED failure.

- [ ] **Step 2: Implement `hitTest.ts` and `m4lController.ts` v2 cleanly (GREEN)**
  - Keep strictly ES5 compatible (zero unpolyfilled ES6 APIs or DOM globals).
  - Run `npx vitest run src/m4l/hitTest.test.ts src/m4l/m4lController.test.ts` + `npx tsc --noEmit` + `tsc --target ES5 --downlevelIteration --strict --noEmit`.

- [ ] **Step 3: Commit Task 8**
  - `git commit -m "feat: add 16th-tick M4L timing, key transpose, melody editing/generation, and clip targets"`

---

## Task 9: M4L Native `mgraphics` Melody Roll, Split View & Host Bridge v2

**Files:**
- Modify: `src/m4l/mgraphicsRenderer.ts`, `src/m4l/uiEntry.ts`, `src/m4l/mgraphicsRenderer.test.ts`

- [ ] **Step 1: Write failing tests in `mgraphicsRenderer.test.ts` (RED)**
  - Assert strict `text_measure` font-size ordering (zero `text_extents` calls!) across ALL 3 view modes (`'lattice'`, `'split'`, `'melody'`) at `860×640`, `640×500`, and `440×340`:
    - Zero overlapping hit regions (`width > 0 && height > 0`, pairwise disjoint rects) in header, step strip (with `-`/`+` duration steppers and `<`/`>` pagination), and native Melody Roll grid.
    - `'split'` and `'melody'` views render transposed pitch labels (`G3..F#5` when `transpose: 7`), chord-tone shaded cells, existing note bars, and playhead cursor.
  - Assert `uiEntry` handles new Max selectors (`live_tick16`, `tick16_step`, `cmd_transpose`, `cmd_clip_target`, `cmd_mute_chords`, `cmd_mute_melody`, `cmd_generate_melody`) cleanly, updates Max UI via `'set'` prefixes (`transpose_out`, `clip_target_out`, `mute_chords_out`, `mute_melody_out`), computes 16th-note `metro_ms = Math.round(60000 / bpm / 4)`, and preserves all existing v1 startup/resize/play invariants!
  - Run `npx vitest run src/m4l/mgraphicsRenderer.test.ts` → observe RED failure.

- [ ] **Step 2: Implement `mgraphicsRenderer.ts` Split/Melody layout & `uiEntry.ts` v2 host bridge (GREEN)**
  - Run `npx vitest run src/m4l/mgraphicsRenderer.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 3: Commit Task 9**
  - `git commit -m "feat: add M4L mgraphics melody roll, split view, and v2 host bridge"`

---

## Task 10: M4L 16th-Tick `.amxd` Patcher, Deterministic Build, Stripped VM Tests, Merge & Deploy

**Files:**
- Modify: `scripts/amxdBuilder.mjs`, `scripts/build-m4l.mjs`, `src/m4l/buildM4l.test.ts`
- Regenerate: `m4l/Tonnetz Studio/Tonnetz Studio.amxd`, `m4l/Tonnetz Studio/tonnetz-ui.js`, `m4l/Tonnetz Studio/tonnetz-lom.js`, `m4l/Tonnetz Studio/README.md`

- [ ] **Step 1: Write failing tests in `src/m4l/buildM4l.test.ts` (RED)**
  - Assert updated `.amxd` patcher integrity & wiring:
    - Inline presentation view fits cleanly inside `480×169` (`y + h <= 169`, zero overlaps).
    - New `live.menu` Key (`cmd_transpose`), `live.tab` Clip Target (`cmd_clip_target`: `All / Chords / Melody`), and `live.text` `Chords` / `Mel` mute toggles (`cmd_mute_chords`, `cmd_mute_melody`) have `parameter_invisible: 2, parameter_initial_enable: 0`; `[pattr tonnetz_state]` stays `parameter_invisible: 1, parameter_type: 3`.
    - `[plugsync~]` Outlet 6 → `[* 4.]` → `[int]` → `[change -1]` → `[prepend live_tick16]` reaches subpatcher Inlet 1; standalone `[metro]` emits `tick16_step`!
    - Expanded `route` handles `transpose_out`, `clip_target_out`, `mute_chords_out`, `mute_melody_out` cleanly.
  - Execute built `tonnetz-ui.js` & `tonnetz-lom.js` inside stripped ES5 `node:vm` sandbox: call `cmd_transpose(7)`, `cmd_generate_melody()`, `live_tick16(0)`, `live_tick16(6)` (fractional step timing!), and `cmd_create_clip()`, asserting G-transposed chords + melody MIDI notes & LOM `create_clip_json` payload cleanly, plus AST ES5 `parseDiagnostics === 0` & zero ES6+ syntax!
  - Run `npx vitest run src/m4l/buildM4l.test.ts` → observe RED failure.

- [ ] **Step 2: Update `scripts/amxdBuilder.mjs`, `scripts/build-m4l.mjs`, and `m4l/Tonnetz Studio/README.md`, then run `npm run build:m4l` twice (GREEN)**
  - Keep `.amxd` and JS builds byte-for-byte deterministic across runs.
  - Update `README.md` documenting Key Transpose, Flexible Step Timing, Melody Lane / Auto-Generate, and Clip Target (`All / Chords / Melody`).
  - Run `npm run build:m4l && npm test && npm run build && git status --short`.
  - Commit Task 10 cleanly.

- [ ] **Step 3: Final Branch Review, Merge to `main`, Push & Verify GitHub Pages Live**
  - Run holistic **Final Branch Reviewer** (`research` subagent) across `git diff` on the feature branch; resolve any blocking issues if flagged.
  - Merge `feat/timing-transpose-melody` (`--no-ff`) into `main`, delete the feature branch, hydrate any macOS iCloud `dataless` `.git`/repo files if present, `git push origin main`, run `gh run watch <RUN_ID> --repo williamthazard/tonnetz --exit-status`, and confirm `curl -sI https://williamthazard.github.io/tonnetz/ | head -n 5` returns `HTTP/2 200`.
