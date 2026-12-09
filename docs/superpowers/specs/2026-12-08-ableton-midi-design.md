# Tonnetz Studio — Ableton Live MIDI & Max for Live Design Specification

**Date:** 2026-12-08
**Status:** Approved — Ready for Implementation Plan

## 1. Overview & Goals

This design extends [Tonnetz Studio](file:///Users/spencergraham/desktop/other/tonnetz/docs/superpowers/specs/2026-12-06-tonnetz-studio-design.md) with tight Ableton Live 12 integration across **two first-class, uncompromised experiences** backed by a **single pure-TypeScript music/voicing/codec core**:

1. **Web App Integration (`https://williamthazard.github.io/tonnetz/`):**
   - **Real-time Web MIDI Output** over macOS IAC Driver (or any hardware/virtual MIDI port) to play and record Ableton instruments live, with port selection, channel (`1–16`), velocity (`1–127`), output mode (`Sine` / `MIDI` / `Both`), active-note safety refcounting, Panic (`All Notes Off`), and an inline macOS IAC Driver + Ableton setup guide.
   - **One-Click Standard MIDI File (`.mid`) Export** encoding Format 0 (`480` TPQN) MIDI clips with BPM tempo meta-events, chord markers, beat lengths, and exact voiced inversions for drag-and-drop into Ableton Live in any browser (including Safari).
2. **Native Max for Live 12 MIDI Effect (`m4l/Tonnetz Studio/`):**
   - **Two-part native Live 12 UI:** a compact `169px`-tall inline device strip in Live's Device View paired with a full-size resizable floating `mgraphics` window (`jsui`), built without embedded Chromium (`jweb`) overhead.
   - **Full Live 12 Integration:** lossless MIDI Thru + `[flush]`-guarded real-time MIDI out, one-click `Create MIDI Clip` into the first empty Session clip slot on the device's track via Live Object Model (`add_new_notes`), automatic Live BPM sync, toggleable Ableton Transport Sync (`[plugsync~]`), and `.als` Live Set state persistence (`[pattr]` blob).

Both targets share the exact same Tonnetz coordinate lattice, chord identification, bass-anchor voicing engine, beat-timeline note generator, and strict RED → GREEN Test-Driven Development process.

---

## 2. Global Constraints

- **Zero New Runtime or Build npm Dependencies:** Reuses existing React 19, Vite 6 (`rollup` 4.70 bundled), TypeScript 5.9 (`strict: true`), pure CSS with custom properties, and Vitest 3 + React Testing Library + jsdom.
- **Zero Backend:** Web deployment remains 100% static GitHub Pages (`base: './'`). M4L runs 100% offline inside Ableton Live 12.
- **Strict ES5 Compilation for Max `js`/`jsui`:** M4L scripts compile to strict ES5 with self-contained polyfills (`src/m4l/es5Polyfills.ts`) and explicit top-level Max host functions so `Tonnetz Studio.amxd` runs reliably across **all** Ableton Live 12 releases (Max 8.6 and Max 9 alike).
- **Accessibility & UX Safety:** Web controls maintain WCAG AA contrast, semantic markup, explicit `<label htmlFor>`, `aria-expanded` / `aria-controls` / `role="dialog"` with `Escape` close + trigger focus restoration on the MIDI popover, `>= 24×24px` touch targets, `isInteractiveOrEditableElement` keyboard guards, and `prefers-reduced-motion`.
- **Cross-Node CI Compatibility:** Tests run cleanly on both local Node v26 and GitHub Actions Node 22 (preserving existing `Storage.prototype` spy and `MockPointerEvent` patterns, excluding `.worktrees/**` from Vitest discovery).

---

## 3. Layer 1 — Shared Pure-TypeScript Core

Reuses [`src/music/types.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/types.ts), [`src/music/tonnetz.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/tonnetz.ts), [`src/music/chords.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/chords.ts), and [`src/music/presets.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/presets.ts) with **zero DOM, React, WebAudio, or Max globals**.

### 3.1 Beat-Timeline Note Generator (`src/music/noteEvents.ts`)

Unifies how progressions convert into concrete MIDI notes across Web `.mid` export, M4L clip creation, and M4L beat playback:

- **`MidiNoteEvent`:** `{ pitch: number; startBeat: number; durationBeats: number; velocity: number; label: string; stepIndex: number }`
- **`StepBeatRange`:** `{ stepIndex: number; stepId: string; startBeat: number; endBeat: number; beats: BeatCount; label: string }`
- **`clampMidiVelocity(velocity?: number): number`:** Defaults non-finite/`undefined` values to `96`; clamps finite integers to `1..127` (never `0`, preventing accidental MIDI Note Off).
- **`clampMidiPitch(pitch: number): number`:** Clamps integer MIDI note numbers to `0..127`.
- **`buildStepBeatRanges(steps)` & `getTotalBeats(steps)`:** Computes cumulative `[startBeat, endBeat)` ranges and total progression duration in beats.
- **`buildProgressionNoteEvents(steps, octave, velocity = 96)`:** Resolves `getTargetsPitchClasses(step.targets)` + `getTargetRootPc(step.targets[0])`, voicings via `voiceChord(pcs, root, octave)`, and emits sorted note events preserving bass-anchor inversions identically across Web and Ableton.
- **`resolveStepAtBeat(steps, beat, loop)`:** Pure lookup mapping a monotonic host PPQ beat (`>= 0`) onto `{ stepIndex, beatInStep } | null`, wrapping modulo `totalBeats` when `loop === true` and returning `null` at/after `totalBeats` when `loop === false`.

### 3.2 Order-Preserving Progression Codec (`src/midi/progressionCodec.ts`)

Provides corruption-safe, dependency-free serialization used for Max `[pattr]` `.als` persistence (and compatible with Max SpiderMonkey ES5 without `TextEncoder`, `btoa`, or `atob`):

- **Type `M4lPersistedState`:**
  ```ts
  export interface M4lPersistedState {
    version: 1;
    progression: Progression;
    velocity: number;       // 1..127
    loop: boolean;
    transportSync: boolean;
  }
  ```
- **Pure-JS UTF-8 + Base64URL (`[A-Za-z0-9_-]+`):** Multi-byte UTF-8 safe (preserves names like `"Jazz ii–V–I (7ths)"`) with **zero whitespace, quotes, or commas** so Max `[pattr]` treats the blob as a single atomic symbol.
- **Order-Preserving Target Tuples:** Encodes `step.targets` in exact selection order as `['t', u, v, quality]` or `['n', u, v]` so bass-anchor inversions (`selection[0]`) survive `.als` save/reopen cycles.
- **Strict Validation (`decodeM4lState`):** Rejects malformed base64url strings, unsupported versions, out-of-range coordinates (`!isValidTarget`), invalid BPM (`40..200`), invalid octave (`-1 | 0 | 1`), invalid beat counts (`1 | 2 | 4`), out-of-range velocities, non-boolean flags, or empty target lists without throwing; falls back safely to defaults on corruption. Enforces a `<= 30,000` char safety limit compatible with Max `pattr` `blob` storage.
- Existing [`encodeProgressionHash` / `decodeProgressionHash`](file:///Users/spencergraham/desktop/other/tonnetz/src/storage/progressions.ts) for `#p=` URLs remains unchanged for backwards compatibility with existing shared links.

---

## 4. Layer 2 — Web App Ableton Integration

### 4.1 Zero-Dependency `.mid` Exporter (`src/midi/smf.ts`)

- Generates binary **Standard MIDI File Format 0** (single multi-channel/single-track clip) at **480 TPQN**:
  - `MThd` chunk (`6` bytes: format `0`, `1` track, `480` division).
  - `MTrk` chunk:
    - Tick `0`: Track Name meta-event (`FF 03`) with UTF-8 progression name.
    - Tick `0`: Set Tempo meta-event (`FF 51 03`) encoding `Math.round(60_000_000 / safeBpm)`.
    - Per step: Marker meta-event (`FF 06`) at `startTick = Math.round(range.startBeat * 480)` with recognized chord symbol (`Cmaj7/E`, etc.).
    - Per note: `Note On` (`0x90`, pitch, velocity) at `startTick`, and `Note Off` (`0x80`, pitch, `0`) at `rawEndTick - 1` (1-tick gap when duration > 1 tick so repeated pitches across adjacent steps retrigger cleanly in Ableton Live instead of choking).
    - `End of Track` (`FF 2F 00`) placed at exact `totalTicks = Math.round(totalBeats * 480)` so dragging the `.mid` file into Ableton Live creates an exact-bar-length clip.
- `encodeVlq(value)`: Validated 7-bit Variable-Length Quantity encoder.
- `makeMidiFilename(name)` & `downloadProgressionMidi(progression, options)`: Triggers an offline browser `Blob` (`audio/midi`) download without network requests.

### 4.2 Web MIDI Output Engine (`src/midi/webMidi.ts`)

- Dependency-injectable `requestMIDIAccess` interface for deterministic unit testing and full strict TypeScript typing.
- `isWebMidiSupported(nav)`: Detects `navigator.requestMIDIAccess` availability. Unsupported browsers (e.g., Safari) report `connectionState = 'unsupported'` cleanly and keep `.mid` Export + WebAudio Sine fully usable.
- **Port Selection (`selectPreferredMidiPort`):** Preserves the current connected port if present; otherwise auto-prefers a port matching `/iac\s*driver/i` (macOS built-in virtual MIDI bus for Ableton Live), falling back to the first connected output port. Subscribes to `MIDIAccess.onstatechange` for live hot-plug updates.
- **Leak-Proof Note Tracking:** Maintains refcounts per `{ portId, channel, pitch }` and active timeout IDs. Sending overlapping chords, stopping playback, canceling a future scheduled chord, switching output port, changing MIDI channel (`1–16`), clicking **Panic**, or unmounting guarantees matched `Note Off` (`[0x80 | ch, pitch, 0]`) messages on the exact originating port/channel.
- **Panic:** Clears all scheduled timers, releases active notes, transmits MIDI `All Notes Off` (`CC 123 = 0`) and `Damper Pedal Off` (`CC 64 = 0`), and invokes `output.clear?.()` when supported.

### 4.3 Composite Audio / MIDI Router (`src/audio/outputRouter.ts`)

- `CompositeSynth` implements [`SynthEngine`](file:///Users/spencergraham/desktop/other/tonnetz/src/audio/synth.ts#L7-L15) with `OutputMode = 'sine' | 'midi' | 'both'`:
  - **Unified Monotonic Clock:** Tracks seconds via `getNowMs() / 1000` (default `performance.now() / 1000`) so [`ProgressionScheduler`](file:///Users/spencergraham/desktop/other/tonnetz/src/audio/scheduler.ts) runs reliably even in `'midi'`-only mode with WebAudio inactive or unavailable.
  - **Safe Clock Bridging to `SineSynth`:** Converts `leadSec = Math.max(0, startTime - compositeNowSec)` onto `sineSynth.getCurrentTime() + leadSec` so audio playback never schedules in the `performance.now()` epoch.
  - Canceling a returned `ScheduledHandle` or calling `stopAll()` cancels both Sine voices and MIDI note timers immediately.
- Playback guards in [`App.tsx`](file:///Users/spencergraham/desktop/other/tonnetz/src/App.tsx) keep `AudioContext` lazy in `'midi'` mode while still surfacing actionable notices if a user selects `'midi'` without a connected output port.

### 4.4 Web UI Controls (`HeaderBar.tsx`, `MidiPopover.tsx`, `app.css`)

- [`HeaderBar.tsx`](file:///Users/spencergraham/desktop/other/tonnetz/src/components/HeaderBar.tsx) adds two compact controls in `.button-group`:
  - **`Export .mid`** (disabled with helpful title if progression has `0` steps; downloads `.mid` and shows confirmation notice with step/filename summary).
  - **`MIDI`** toggle button (`aria-expanded`, `aria-controls`, status indicator dot when connected & routing MIDI).
- [`MidiPopover.tsx`](file:///Users/spencergraham/desktop/other/tonnetz/src/components/MidiPopover.tsx) (`role="dialog"`, closes on `Escape` or outside click with focus restored to trigger button):
  - **Output Mode** segmented control: `Sine` / `Both` / `MIDI`.
  - **MIDI Connection:** `Connect MIDI` / `Refresh` button, connected Output Port `<select>`, Channel (`1–16`) selector, Velocity (`1–127`) range/number input, and **Panic (All Notes Off)** button.
  - **Unsupported Browser Fallback (e.g., Safari):** Clear message explaining Web MIDI requires Chrome/Edge/Firefox/Opera HTTPS, while emphasizing **Export .mid** works in Safari right now and **Live 12 Max for Live** device lives in `m4l/Tonnetz Studio/`.
  - **Compact 3-Step macOS IAC Setup Guide (`<details>`):**
    1. Open macOS **Audio MIDI Setup** → MIDI Studio → double-click **IAC Driver** → check **Device is online**.
    2. In **Ableton Live → Settings → Link, Tempo & MIDI**, enable **Track** input on the IAC Driver port.
    3. Select a MIDI track with an instrument, set Monitor/Arm, click **Connect MIDI** here, and set mode to **MIDI** (or **Both**).

---

## 5. Layer 3 — Native Max for Live 12 MIDI Effect (`m4l/Tonnetz Studio/`)

Built as a native Max for Live MIDI Effect (`mmmm`) using Max's vector **`mgraphics`** engine (`jsui`), **Live Object Model (`LiveAPI`)**, and native MSP/Max timing objects.

### 5.1 Two-Part Ableton Live 12 UI

1. **Inline Device View (`Tonnetz Studio.amxd`, Presentation Mode, `420×169px`):**
   - Clean Live 12 dark slate palette matching Live's `169px` device bar height constraint:
     - **Open Lattice** (`live.text`) button — opens/focuses the floating `[p TonnetzLattice]` window.
     - Compact live readout (`live.comment` / `jsui` badge) showing current chord label & status notice.
     - **Play / Stop** (`live.text`), **Loop** (`live.text`), **Sync** (`live.text` — toggles Ableton Transport Sync ON/OFF).
     - **Octave** (`live.tab` `-1 / 0 / +1`), **Velocity** (`live.dial` `1–127`), **Create Clip** (`live.text`), **Panic** (`live.text`), and live **BPM** display.
2. **Floating Resizable Window (`[p TonnetzLattice]` + `thispatcher` + `[jsui @filename tonnetz-ui.js]`):**
   - Floating subpatcher configured via `window flags float`, `window size`, `window exec`, `window front`.
   - **Shared Hit-Testing (`src/m4l/hitTest.ts`):** Projects pointer `(x, y)` into lattice SVG coordinates; checks 37 vertex nodes first (priority radius `22`, matching `.tonnetz-node-hit` `r={22}`), then 52 triangles via exact 2D point-in-triangle barycentric sign test.
   - **Pure Controller (`src/m4l/m4lController.ts`) & `mgraphics` Renderer (`src/m4l/mgraphicsRenderer.ts`):**
     - Renders all 52 Major (`▲`) / Minor (`▼`) triangles, 37 named pitch nodes, harmonic path polyline with numbered step badges, gold bass-anchor triangle/node outline + root halo ring on `selection[0]`, active chord header (`label`, voiced note pills with `BASS` marker, `Add`, `Audition`, `Clear`), and bottom progression strip (select/audition step, cycle `1/2/4` beats, move `←`/`→`, duplicate `+1`, delete `×`, preset cycler, `Create Clip`).
     - **Shift-Hold Silent Staging:** `[qmetro 40] → [modifiers]` Outlet 0 → `[change] → [prepend shift]` feeds exact live Shift transitions (`0` / `1`) into `jsui`:
       - Plain click: selects target, sounds immediately (`note` events out), leaves progression untouched.
       - Holding Shift (`shift = 1`): first click starts a fresh selection silently; subsequent clicks toggle extra triangles/nodes silently; Shift release (`1 → 0`) sounds the combined voiced chord once into Live.
       - Double-click (no Shift): quick-adds target chord directly into the progression strip.
     - Uses `mgraphics.text_measure(text)` (`[width, height]`) exclusively (never non-existent `text_extents`).

### 5.2 Real-Time MIDI, Transport Sync, Tempo, LOM Clip Export & `.als` Storage

- **Lossless MIDI Thru + Guarded Out:** `[midiin] → [midiout]` preserves incoming keyboard notes/CCs untouched. Generated Tonnetz chords exit `jsui` Outlet 0 as `note <pitch> <velocity>` through `[route note panic clip_create state_out ...]` → `[flush]` → `[midiformat]` → `[midiout]`. Triggering `panic` sends `bang` to `[flush]` (releasing every open pitch immediately).
- **Live Tempo Sync:** `[live.path live_set]` + `[live.observer tempo]` pushes host BPM (`clamped 40..200`) into `jsui` via `live_tempo <bpm>`.
- **Toggleable Ableton Transport Sync:**
  - `[live.observer is_playing]` (`live_set`) → `[change]` → `live_playing <0|1>`, plus `[plugsync~]` Outlet 6 (PPQ beats) → `[int]` → `[change]` → `live_beat <int>`. When `live_playing` flips `0 → 1`, a `[t b i]` bangs `[plugsync~]` so beat `0` fires immediately without waiting for beat `1`.
  - When **`transportSync === true`**: Live Play/Stop drives chord progression steps locked to `resolveStepAtBeat(steps, beat, loop)`. Pressing Stop in Ableton releases all active notes cleanly.
  - When **`transportSync === false`**: `live_playing` and `live_beat` are ignored; the device's own `Play` button runs a standalone local `[metro]` driven at current BPM (`beat_tick` advances internal beat counter freely for scratchpad exploration).
- **One-Click "Create MIDI Clip" (`src/m4l/clipBuilder.ts` → `tonnetz-lom.js`):**
  - Uses `LiveAPI('this_device canonical_parent')` to resolve the hosting track (`has_midi_input == 1`).
  - Scans `clip_slots` for the first empty slot (`has_clip == 0`); if all slots are full or device is not on a MIDI track, sends back a clear `status` notice without throwing.
  - Calls `clipSlot.call('create_clip', totalBeats)`, sets clip `name`, and calls `clip.call('add_new_notes', { notes })` using `{ pitch, start_time, duration, velocity, mute: 0 }` (explicitly omitting `note_id` as required by Live 11/12's Clip Notes API).
- **Live Set (`.als`) State Persistence:**
  - Every progression edit, octave/velocity change, loop toggle, or transport-sync toggle emits `state_out <base64url>` from `jsui` → `[pattr tonnetz_state @parameter_enable 1]` (`parameter_type: 3` blob, `parameter_visibility: 2` Stored Only).
  - Reopening an Ableton Live `.als` set automatically restores `tonnetz_state` via `restore_state <base64url>` into `jsui` with zero external files.

### 5.3 Reproducible Build Pipeline (`scripts/amxdBuilder.mjs` & `scripts/build-m4l.mjs`)

- `npm run build:m4l` bundles `src/m4l/uiEntry.ts` → `m4l/Tonnetz Studio/tonnetz-ui.js` and `src/m4l/lomEntry.ts` → `m4l/Tonnetz Studio/tonnetz-lom.js` via Rollup + TypeScript ES5 (`target: ES5`, `downlevelIteration: true`, strict) with prepended ES5 polyfills and appended top-level Max host functions (`paint()`, `onclick()`, `ondblclick()`, `onidle()`, `onresize()`, `shift()`, `live_tempo()`, `live_playing()`, `live_beat()`, `create_clip()`, `restore_state()`, etc.).
- `scripts/amxdBuilder.mjs` generates `m4l/Tonnetz Studio/Tonnetz Studio.amxd` programmatically as a valid Max for Live MIDI Effect RIFF binary (`ampf` + `4` + `mmmm` + `meta` + `4` + `7` + `ptch` + `uint32LE(jsonLength)` + patcher JSON).

---

## 6. Verification & Strict TDD Strategy

Every module is developed strictly **RED → GREEN → Refactor**:

1. **Pure Timeline & Codec (`noteEvents.test.ts`, `progressionCodec.test.ts`):** Exact beat-span math, inversion pitch ordering under `octave ∈ {-1, 0, 1}`, loop wrap/one-shot boundaries in `resolveStepAtBeat`, UTF-8 multi-byte + target-order round-trips, corruption/out-of-bounds rejection.
2. **SMF `.mid` Binary Verification (`smf.test.ts`):** Independent binary `.mid` parser in tests decodes `MThd`, `MTrk`, VLQs, tempo `FF 51 03`, markers `FF 06`, Note On/Off tick timestamps (verifying 1-tick release separation & exact `End of Track` beat length), failing on any corrupt byte or wrong inversion.
3. **Web MIDI & Output Router (`webMidi.test.ts`, `outputRouter.test.ts`):** Mocked `MIDIAccess` checking raw `[0x90|ch, pitch, vel]` / `[0x80|ch, pitch, 0]` bytes, IAC Driver preference, overlapping note refcounting, zero orphan notes on Stop/Panic/port-switch/channel-switch/unmount, monotonic clock bridging onto `SineSynth.getCurrentTime()`, and Safari unsupported fallback.
4. **Web UI Components (`MidiPopover.test.tsx`, `App.test.tsx`):** Accessible dialog/focus-restore/`Escape` behavior, `Export .mid` download flow, Safari UI state, mode switching (`Sine`/`MIDI`/`Both`), and full regression pass on existing `App.test.tsx`.
5. **M4L Controller, Hit-Test, Renderer & LOM (`hitTest.test.ts`, `m4lController.test.ts`, `mgraphicsRenderer.test.ts`, `clipBuilder.test.ts`):** Exact vertex-over-triangle hit priority, silent Shift staging + Shift release emission, Sync ON vs OFF transport gating, `[LiveAPI]` empty-slot scanning & `add_new_notes` payload shape (asserting absence of `note_id`), and `mgraphics` mock draw-call assertions (explicitly verifying `text_measure` and zero `text_extents` calls).
6. **ES5 Sandbox & `.amxd` Binary Build Integrity (`buildM4l.test.ts`):** Verifies generated `.amxd` RIFF headers, uint32 LE payload length matching exact JSON byte size, zero dangling patchlines, and **executes the built `tonnetz-ui.js` and `tonnetz-lom.js` inside a stripped ES5 `node:vm` context** (deleting `Map`, `Set`, `Array.from`, `Array.prototype.find`, `Object.assign`, `TextEncoder`, `btoa`, `atob`) alongside TypeScript AST `ScriptTarget.ES5` parse verification.
