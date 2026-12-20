# Tonnetz Studio — Flexible Step Timing, Key-Centered Transposition & Chord-Aligned Melody Design Specification

**Date:** 2026-12-19
**Status:** Approved — Ready for Implementation Plan

## 1. Overview & Goals

This design extends [Tonnetz Studio](file:///Users/spencergraham/desktop/other/tonnetz/docs/superpowers/specs/2026-12-06-tonnetz-studio-design.md) and its [Ableton Live MIDI & Max for Live integration](file:///Users/spencergraham/desktop/other/tonnetz/docs/superpowers/specs/2026-12-08-ableton-midi-design.md) with three tightly connected compositional workflows across **both the Web App and the native Max for Live 12 MIDI Effect**:

1. **Flexible Step Timing:** Replace fixed `{1, 2, 4}` step lengths with continuous quarter-beat step durations from **`0.25` to `16` beats** (e.g., `0.25`, `0.5`, `0.75`, `1`, `1.5`, `2`, `3`, `4`, `6`, `8`, `12`, `16`), driven by integer 16th-note (`tick16`) timing so fractional chord changes never drift.
2. **One-Click Key-Centered Transposition (`C..B`):** Selecting a new key (`transpose ∈ 0..11`) rotates the Tonnetz lattice center to that key (`C` center in `0`, `G` center in `7`, etc.), relabeling all 37 nodes and 52 triangles cleanly without distorting geometry or hitting lattice boundaries, while transposing all progression chords and melody notes in lockstep.
3. **Chord-Aligned Melody Lane + Seeded Auto-Generate Melody:** A beat-grid Piano-Roll Melody Lane aligned beneath the progression strip, highlighting each step's chord tones and root per column, supporting both Piano-Roll editing and **Tonnetz vertex step-entry** (`Chords | Melody` mode + `+ Rest`), **plus** a 4-style deterministic Auto-Generate Melody engine (`Lyrical`, `Arpeggio`, `Syncopated`, `Counterline`) to create editable melodic starting points in one click.

---

## 2. Global Constraints & Compatibility

- **Zero New npm Dependencies:** Reuses React 19, Vite 6 (`rollup` 4.70 bundled), TypeScript 5.9 (`strict: true`), pure CSS with custom properties, and Vitest 3 + React Testing Library + jsdom.
- **Strict ES5 Max Purity (`src/music/*`, `src/midi/progressionCodec.ts`, `src/m4l/*`):** Zero DOM, React, WebAudio, or Web API globals (`TextEncoder`, `TextDecoder`, `btoa`, `atob`) in shared core modules; M4L bundles compile cleanly to ES5 with `mgraphics.text_measure` only (never `text_extents`).
- **Backwards Compatibility (`v1` → `v2`):**
  - Existing `v1` `localStorage` entries, `#p=` shared URLs, starter presets, and Max `[pattr]` `.als` blobs remain 100% readable (`transpose = 0`, `melody = []`).
  - Standard MIDI File export preserves Format 0 (`1` track) when `melody` is empty (or excluded), upgrading automatically to **Format 1** (`2` tracks: Chords + Melody) when melody notes are present.
  - All `SynthEngine` extensions (`playMelodyNote?`, `scheduleMelodyNote?`) are optional so all existing 175 tests stay intact and passing.
- **Accessibility & CI Compatibility:** WCAG AA contrast, explicit `<label htmlFor>`, keyboard-safe shortcuts, `>= 24×24px` touch targets, `prefers-reduced-motion`, and cross-Node (`Node 22` CI & `Node 26` local) compatibility.

---

## 3. Layer 1 — Shared Pure-TypeScript Core v2

### 3.1 Flexible Timing & Domain Types (`src/music/types.ts`)

- **`BeatCount = number`** representing validated durations in `[0.25, 16]` quantized to `0.25` (one 16th note).
- **`QUICK_STEP_BEATS = [0.5, 1, 1.5, 2, 3, 4, 6, 8] as const`**.
- **`MelodyNote`:**
  ```ts
  export interface MelodyNote {
    id: string;
    startBeat: number;     // >= 0 in 0.25 increments
    durationBeats: number; // >= 0.25 in 0.25 increments
    midi: number;          // Untransposed base-C MIDI pitch (0..127)
    velocity?: number;     // Optional 1..127 override
  }
  ```
- **Supporting Types:**
  - `MelodyStyle = 'lyrical' | 'arpeggio' | 'syncopated' | 'counterline'`
  - `MelodyGridResolution = 0.25 | 0.5 | 1`
  - `EntryMode = 'chords' | 'melody'`
  - `M4lViewMode = 'lattice' | 'split' | 'melody'`
  - `M4lClipTarget = 'all' | 'chords' | 'melody'`
- **`Progression` (backwards-compatible):** Adds optional `transpose?: number` (`0..11`, default `0`) and `melody?: MelodyNote[]` (default `[]`).

### 3.2 Key-Centered Transposition (`src/music/tonnetz.ts`, `src/music/chords.ts`)

- **`pitchClassAt(u, v, transpose = 0)`:** `normalizePc(7 * u + 4 * v + transpose)`.
- **`buildTonnetzLattice(transpose = 0)`:** Builds all 37 nodes and 52 triangles with lattice center `(0, 0)` labeled as the chosen key (`PITCH_NAMES[normalizePc(transpose)]`, e.g., `G` when `transpose = 7`).
- **`getTargetPitchClasses(target, transpose = 0)`**, **`getTargetRootPc(target, transpose = 0)`**, **`getTargetsPitchClasses(targets, transpose = 0)`**, and **`describeTargets(targets, transpose = 0)`** shift pitch classes identically while keeping geometry invariant.
- **Register-Locked Melody Transposition (`melodyTransposeShift` & `voiceMelodyNote`):**
  - `melodyTransposeShift(transpose = 0)`: returns `t >= 5 ? t - 12 : t` (`0..+4` up for `C..E`, `-7..-1` down for `F..B`).
  - This mirrors [`voiceChord`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/tonnetz.ts#L237-L261)'s `F3..E4` anchor break at `pc = 5`, guaranteeing that the interval between any chord voicing and any melody note stays **identical** across all 12 keys `C..B`.
  - `voiceMelodyNote(baseMidi, transpose = 0, octaveOffset = 0)`: returns `clampMidiPitch(baseMidi + melodyTransposeShift(transpose) + octaveOffset * 12)`.

### 3.3 16th-Tick Grid Math & Note Builders (`src/music/noteEvents.ts`)

- **`TICKS_PER_BEAT_16 = 4`**; **`MIN_STEP_BEATS = 0.25`**; **`MAX_STEP_BEATS = 16`**.
- `beatToTick16(beat)` / `tick16ToBeat(tick16)`: eliminates binary floating-point rounding bugs (`0.25`, `0.75`, `1.5`, `%` modulo wrap).
- `sanitizeStepBeats(beats)` / `isValidStepBeats(beats)`: enforces `[0.25, 16]` quantized to `0.25`.
- `buildStepBeatRanges(steps, transpose = 0)` & `buildProgressionNoteEvents(steps, octave, velocity = 96, transpose = 0)`: forwards `transpose` cleanly so chord voicings match transposed labels.
- **`buildMelodyNoteEvents(melody, totalBeats, octave, velocity = 96, transpose = 0)`:** Filters invalid/out-of-window notes, trims notes starting `< totalBeats` at `totalBeats`, applies `voiceMelodyNote(..., transpose, octave)`, and returns sorted `MidiNoteEvent[]`.
- **`resolveStepAtBeat(steps, beat, loop)`:** Performs lookups in integer 16th-tick (`tick16`) domain so fractional step lengths (`0.75b + 1.25b`) and `loop` modulo wraps never misalign.

### 3.4 Continuous Melody Timeline & Smart Step Edits (`src/music/melody.ts`)

- Storing melody notes on a continuous `[0, totalBeats)` timeline allows notes to sustain/tie across chord boundaries and anticipate upcoming chords cleanly.
- **Note CRUD:** `sanitizeMelodyNotes`, `toggleOrAddMelodyNote` (replaces overlapping identical-pitch notes or toggles off matching start+pitch), `setMelodyNoteDuration`, `removeMelodyNote`, and `getChordContextAtBeat` (returns active step's `ChordIdentity`, pitch classes, and root pitch class in both transposed and base-C space for piano-roll chord-tone highlighting).
- **Smart Step-Edit Synchronization:** Whenever a chord step is resized, deleted, duplicated, or moved:
  - `adjustMelodyForStepResize(melody, stepsBefore, stepIndex, newBeats)`: preserves notes tied across boundaries while clamping notes inside the step when shrunk and shifting downstream notes cleanly by `deltaBeats`.
  - `adjustMelodyForStepRemove(melody, stepsBefore, removedIndex)`: removes notes starting inside the deleted step and shifts later notes left.
  - `adjustMelodyForStepDuplicate(melody, stepsBefore, sourceIndex)`: copies notes starting inside `sourceIndex` into the inserted duplicate slot and shifts downstream notes right.
  - `adjustMelodyForStepMove(melody, stepsBefore, fromIndex, direction)`: shifts notes belonging to the moved step and swaps/adjusts adjacent block offsets so melodies travel with their harmonic context.

### 3.5 Seeded Auto-Generate Melody (`src/music/melodyGenerator.ts`)

- Pure-TypeScript seeded PRNG (`mulberry32`) outputting standard editable `MelodyNote[]` in base-C space (`midi` untransposed, clamped to `[48..84]` per register).
- **4 Musical Styles (`generateMelodyForProgression(progression, style, seed)`):**
  1. **`lyrical`:** Stepwise voice-led melody preferring chord 3rd/5th/7th/root on step downbeats, diatonic/chromatic passing tones on weak subdivisions, constrained leaps, and phrase breath rests on long progressions.
  2. **`arpeggio`:** Smooth ascending/wave patterns cycling through each step's voiced chord tones fitted to exact fractional `tick16` spans.
  3. **`syncopated`:** Rhythmic chord-tone hook using dotted-8th (`0.75b`) and upbeat (`+0.5b` / `+0.75b`) anticipations that highlight next-step harmony.
  4. **`counterline`:** Lower-register (`C3–G4`) bass/counterline tracking each step's bass anchor (`selection[0]`) with 5th/3rd passing motion.
- Guarantees all generated notes satisfy `0 <= startBeat < totalBeats`, clamped `endBeat <= totalBeats`, quantized `0.25`-beat alignment, and zero self-overlap per pitch.

### 3.6 Versioned v2 Persistence Codecs (`src/midi/progressionCodec.ts`, `src/storage/progressions.ts`)

- **`progressionCodec.ts`:**
  - `M4lPersistedState` extends cleanly with optional `melody` / `clipTarget` / `chordsMuted` / `melodyMuted` (supporting `version: 1` decode and compact `v: 2` encode in strict `[A-Za-z0-9_-]+` Base64URL).
  - Compact `v: 2` adds `k` (`transpose: 0..11`), `d` supporting finite `0.25..16` quarter-beats, `m: Array<[startTick16, durTick16, midi, vel?]>`, `ct` (`'all'|'chords'|'melody'`), `cm`, `mm`.
- **`storage/progressions.ts`:**
  - Decodes both `v1` and `v2` `localStorage` entries & `#p=` URL hashes cleanly; `encodeProgressionHash` emits compact v2 hash when `transpose !== 0`, fractional beats, or melody notes are present (remaining compact Base64URL).

---

## 4. Layer 2 — Web App Integration

### 4.1 Multi-Track Format 1 `.mid` Exporter (`src/midi/smf.ts`)

- When melody notes are absent (or `includeMelody === false`): emits **SMF Format 0** (`1` track, `480` TPQN) — 100% backwards-compatible with existing files/tests.
- When `includeMelody !== false` and `melody.length > 0`: emits **SMF Format 1** (`2` tracks, `480` TPQN):
  - **Track 0:** Track Name, Set Tempo (`FF 51 03`), Chord Markers (`FF 06`), Chord Note On/Off (`chordChannel`), and `End of Track` at `Math.max(lastEventTick, Math.round(totalBeats * 480))`.
  - **Track 1:** `"Melody"` Track Name, Melody Note On/Off (`melodyChannel`, default Ch `2` when Chord Ch `1`, else selectable), and matching `End of Track`.

### 4.2 Dual-Voice Audio, Dual-Channel Web MIDI & Unified Scheduler (`src/audio/`, `src/midi/webMidi.ts`)

- **`SineSynth` (`src/audio/synth.ts`):** Implements optional `playMelodyNote?` & `scheduleMelodyNote?` using a warm sine fundamental plus a subtle `-14dB` (`0.2×`) 2nd-harmonic sine overtone (`8ms` attack / `90ms` release), routed cleanly into `masterGain` & `DynamicsCompressorNode`.
- **`WebMidiOutputEngine` (`src/midi/webMidi.ts`):** Adds `melodyChannel: number | null` (`1..16` or `null` = same as chord channel; default `2`), `setMelodyChannel`, and channel-parameterized `playNotes` / `scheduleNotes` while preserving refcounted held-note tracking per `{ portId, channelIndex, pitch }` + Panic across both channels.
- **`CompositeSynth` (`src/audio/outputRouter.ts`):** Implements `playMelodyNote?` / `scheduleMelodyNote?` using the exact same `'sine'` pass-through and `'both'` clock-offset bridging invariants.
- **`ProgressionScheduler` (`src/audio/scheduler.ts`):** Adds `transpose`, `melody`, `chordsMuted`, `melodyMuted`, `onPlayheadBeat?(beat: number | null)` to `SchedulerConfig`/`SchedulerCallbacks`. Schedules chord steps and overlapping/tied melody notes inside one lookahead loop (`25ms` tick / `100ms` lookahead) honoring mute flags without interrupting transport on live toggle edits.

### 4.3 Web UI Controls (`src/components/`, `src/App.tsx`, `src/styles/app.css`)

- **`TransportBar.tsx`:** Adds **Key** `<select id="key-transpose-select">` (`C`..`B`) with `-1` / `+1` semitone transpose buttons right beside Octave offset.
- **`ProgressionStrip.tsx`:** Clicking a step's beat badge (e.g., `2b`, `1.5b`) toggles an accessible inline duration popover with quick chips (`0.5b`, `1b`, `1.5b`, `2b`, `3b`, `4b`, `6b`, `8b`) + `-0.25b` / `+0.25b` steppers (`0.25..16b`) closing cleanly on `Escape` or outside click.
- **`MelodyLane.tsx`:** Collapsible chord-aligned Piano-Roll editor directly inside the footer/dock (or main below `ActiveChordBar`):
  - Synchronized chord header cells sized proportionally to each step's `beats` width.
  - Rows spanning 2 octaves (`24` semitones, default `C4..B5` transposed view, adjustable lower/higher octave window), highlighting active chord tones (`is-chord-tone`) and chord roots (`is-chord-root`) in each column.
  - Toolbar: collapse/expand toggle, Grid (`1/4` | `1/8` | `1/16`), Style selector (`Lyrical` / `Arpeggio` / `Syncopated` / `Counterline`) + **Generate** + **Clear**, **Chords** / **Melody** mute toggles, **Lattice: Chords | Melody** mode switch + **`+ Rest`** button (inserts silence of `gridResolution` at the beat cursor), selected-note duration `-` / `+` + delete, and live vertical playhead marker.
  - When **Lattice: Melody** mode is active, clicking a Tonnetz vertex (`n:u,v`) or triangle root inserts/auditions that pitch at the melody beat cursor and advances the cursor cleanly!
- **`MidiPopover.tsx`:** Adds `<select id="midi-melody-channel-select">` (`Same as Chords`, `1..16`) so Ableton tracks receive Chords on Ch 1 and Melody on Ch 2 effortlessly.

---

## 5. Layer 3 — Native Max for Live 12 Device (`m4l/Tonnetz Studio/`)

### 5.1 16th-Note Transport & Inline `169px` Device View (`scripts/amxdBuilder.mjs`)

- **16th-Note Timing:**
  - `[plugsync~]` Outlet 6 (PPQ beats) → `[* 4.]` → `[int]` → `[change -1]` → `[prepend live_tick16]` into `jsui`.
  - Standalone `[metro]` runs at `Math.round(60000 / safeBpm / 4)` ms (`metro_ms`) driving `tick16_step` into `jsui`.
- **Expanded Inline Bar (`480×169px`, all presentation rects strictly `y + h <= 169`):**
  - Preserves **Open Lattice**, **Play**, **Loop**, **Sync**, **Octave**, **Velocity**, **Create Clip**, **Panic**, Chord/Status/BPM readouts.
  - Adds **Key (`C..B`)** `live.menu` (`cmd_transpose`), **Clip Target (`All`/`Chords`/`Melody`)** `live.tab` (`cmd_clip_target`), and **Chords / Mel** mute `live.text` toggles (`cmd_mute_chords`, `cmd_mute_melody`), all configured with `parameter_invisible: 2, parameter_initial_enable: 0` so `[pattr tonnetz_state]` (`parameter_invisible: 1`) remains the single `.als` persistence source of truth.

### 5.2 Controller v2 & Native `mgraphics` Melody Roll (`src/m4l/`)

- **`m4lController.ts`:**
  - Rebuilds `this.lattice = buildTonnetzLattice(transpose)` on transpose/restore; supports `tick16` quantized playback of both chords (`beats ∈ [0.25, 16]`) and continuous melody notes (using 3 independent refcounted pools: `auditionCounts`, `sequenceCounts`, `melodyCounts` + `Panic` flush).
  - Supports flexible step durations (`setStepBeats`, `-0.25/+0.25` delta, `cycleStepBeats` over `[0.5, 1, 1.5, 2, 3, 4]`), `entryMode` (`'chords' | 'melody'`), `viewMode` (`'lattice' | 'split' | 'melody'`), `clipTarget` (`'all' | 'chords' | 'melody'`), `insertMelodyRest()`, `toggleMelodyCell()`, `generateMelody()`, smart step-edit melody synchronization, and `triggerCreateClip()` payload honoring `clipTarget` (emitting a clear status notice when `melody` target has 0 melody notes).
- **`mgraphicsRenderer.ts` & `uiEntry.ts`:**
  - Adds top bar controls for **Key (`< K >`)**, **Entry (`Chd`/`Mel`)**, **View (`Lat`/`Split`/`Roll`)**, and **Gen** (`cycle style` + `Generate`), plus `-`/`+` duration steppers on step cards.
  - Renders the native **Melody Roll** pane (for `split` and `melody` views) with chord-aligned beat columns, chord-tone cell shading, existing note bars with pitch labels, click-to-toggle / `+ Rest` / `-`/`+` duration, playhead bar, and 100% `text_measure` font safety + pairwise non-overlapping `UiHitRegion` layout verified across `860×640`, `640×500`, and `440×340`.
  - Pure ES5 build (`npm run build:m4l`) stays byte-for-byte deterministic and passes both AST ES5 syntax verification and stripped ES5 `node:vm` execution.

---

## 6. Strict TDD & Anti-Tautology Verification Plan

Every task follows **RED (failing behavioral tests first) → GREEN → Independent Review**:
- **12-Key Invariance Test:** Asserts across all `transpose ∈ 0..11` that `voiceMelodyNote(m, t) - voiceChord(pcs, root)[0]` equals the base-C interval exactly and lattice `(0,0)` matches `PITCH_NAMES[t]`.
- **Melody & Generator Invariants:** Independent validator checks bounds `[0, totalBeats)`, `tick16` alignment, zero self-overlap per pitch, strong-beat chord-tone ratio, style distinctiveness, and deterministic seed reproduction vs next-seed variation.
- **Format 1 Binary SMF Decoder:** Extended independent parser in `smf.test.ts` reads `ntrks === 2` Format 1 MIDI tracks, verifies separate Track 0 Chords + Track 1 Melody events/channels, and verifies Format 0 stays intact when melody is empty.
- **Dual-Channel MIDI & Scheduler Tests:** Exact raw `[0x90|ch, pitch, vel]` / `[0x80|ch, pitch, 0]` bytes on Chord Ch 1 and Melody Ch 2, tied note release after chord boundary, mute toggles, Panic clearing both channels, and `onPlayheadBeat`.
- **UI & Reducer Tests:** Smart melody adjustment across resize/remove/duplicate/move, `Key` picker relabeling live lattice + chips, step duration popover `-0.25/+0.25`, `MelodyLane` click/generate/rest/Tonnetz-vertex entry, `v1` & `v2` storage/URL/pattr round-trips + corruption rejection.
- **M4L 16th-Tick, Renderer, `.amxd` & Stripped VM Tests:** Fractional `1.5b` + `0.25b` note playback ticks, `clipTarget` payloads (`all`/`chords`/`melody`), non-overlapping `Split`/`Melody` canvas hit regions, `.amxd` RIFF + patchline + `parameter_invisible` checks, ES5 AST parse check, and stripped `node:vm` execution.
