# Ableton Live MIDI & Max for Live Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver tightly integrated Ableton Live 12 workflows across both Tonnetz Studio's web app (live Web MIDI output via macOS IAC Driver + one-click `.mid` clip export) and a native offline Max for Live 12 MIDI Effect (`mgraphics` floating Tonnetz lattice + compact 169px device bar + lossless MIDI thru + `[flush]`-guarded MIDI out + Live Object Model clip creation + Live tempo sync + toggleable Ableton transport sync + `.als` persistence), backed by a single pure-TypeScript core and strict RED → GREEN TDD.

**Architecture:** Option C (Shared Pure-TypeScript Core + Uncompromised Native Frontends). Shared music theory (`src/music/tonnetz.ts`, `src/music/chords.ts`, `src/music/presets.ts`, `src/music/noteEvents.ts`) and order-preserving persistence codec (`src/midi/progressionCodec.ts`) feed two specialized surfaces:
1. **Web App (`src/midi/smf.ts`, `src/midi/webMidi.ts`, `src/audio/outputRouter.ts`, `src/components/MidiPopover.tsx`, `HeaderBar.tsx`, `App.tsx`)** — preserves static GitHub Pages builds (`base: './'`) and Safari compatibility while adding real-time Web MIDI output and binary SMF Format 0 `.mid` downloads.
2. **Native Max for Live 12 Device (`src/m4l/*`, `scripts/amxdBuilder.mjs`, `scripts/build-m4l.mjs`, `m4l/Tonnetz Studio/*`)** — compiles shared TypeScript + native `mgraphics` UI (`tonnetz-ui.js`) + Live Object Model clip creator (`tonnetz-lom.js`) to strict ES5 and wraps them with a reproducible binary `.amxd` device container.

**Tech Stack:** TypeScript 5.9 (`strict: true`, ES2022 for web + ES5 transpile target for Max `js`/`jsui`), React 19, Vite 6 (`rollup` 4.70 bundled — zero new npm dependencies), pure CSS custom properties, Vitest 3 + React Testing Library + jsdom, Node built-in `vm` for ES5 Max runtime verification, GitHub Actions Pages workflow.

---

## Global Constraints & Critical Engineering Pitfalls

- **Strict TDD Discipline:** Every task writes failing behavioral tests FIRST, runs `npx vitest run <file>` to observe a real failure (RED — not a syntax typo and not a tautological pass), writes the minimum clean implementation to pass (GREEN), verifies `npx tsc --noEmit`, and commits.
- **Anti-Tautology Rule:** Never write tests that merely mirror implementation arithmetic or pass trivially with stubbed/broken encoders. Use independent decoders (e.g., a raw binary SMF parser in `smf.test.ts`), raw byte assertions in `webMidi.test.ts`, clock-offset skew tests in `outputRouter.test.ts`, stripped ES5 `node:vm` execution in `buildM4l.test.ts`, and negative/invalid-input cases for every parser and validator.
- **Zero New npm Dependencies:** Use `typescript` and `rollup` already present in `node_modules` for building M4L ES5 bundles, and pure TypeScript/Node for `.mid` and `.amxd` binaries.
- **Max `js`/`jsui` ES5 Caveats (Live 12 Max 8.6 & Max 9 compatibility):**
  - SpiderMonkey ES5 lacks `Map`, `Set`, `Array.from`, `Array.prototype.find`, `Array.prototype.findIndex`, `Array.prototype.includes`, `Object.assign`, `Number.isFinite`, `Number.isInteger`, `String.prototype.startsWith`, `TextEncoder`, `TextDecoder`, `btoa`, and `atob`. Keep shared core modules free of Web APIs (`progressionCodec.ts` implements pure-JS UTF-8 + Base64URL) and prepend `src/m4l/es5Polyfills.ts` before bundled code.
  - Max `mgraphics` implements `mgraphics.text_measure(text)` returning `[width, height]`. **Do NOT call `mgraphics.text_extents`** (it is Cairo-only and throws in Max `mgraphics`).
  - Max resolves incoming messages (`paint`, `onclick`, `shift`, `live_tempo`, `live_playing`, `live_beat`, etc.) only on **top-level `function` declarations** inside the `js`/`jsui` script — never bury them inside a closure or IIFE.
  - `[pattr]` `blob` values must contain no spaces, commas, or quotes that Max's atom parser could split; pure Base64URL (`[A-Za-z0-9_-]+`) avoids all tokenization issues.
- **Max Live Object Model & Transport Details:**
  - `clip.call('add_new_notes', { notes })` requires `{ pitch, start_time, duration, velocity, mute: 0 }` and **MUST NOT** include `note_id`.
  - `[modifiers]` left outlet (`0`) reports Shift (`0`/`1`) when banged (`[qmetro 40] → [modifiers] → [change] → [prepend shift]`).
  - `[plugsync~]` Outlet `0` is transport play state (`0`/`1`); Outlet `6` is PPQ quarter-note beats as float. Wire `[live.path live_set]` → `[live.observer is_playing]` → `[change]` → `[t b i]` so `[plugsync~]` gets banged on transport start and beat changes emit cleanly through `[int] → [change] → [prepend live_beat]`.
- **Browser Clock & Existing Test Compatibility:**
  - `CompositeSynth` in default `'sine'` mode acts as a direct pass-through to `sineSynth` (`getCurrentTime()` returns `sineSynth.getCurrentTime()`, `playAudition`/`scheduleChord`/`stopAll` forward directly) so all 65 existing tests pass unmodified.
  - In `'midi'` / `'both'` modes, `CompositeSynth` computes relative `leadSec = Math.max(0, startTime - this.getCurrentTime())` and bridges onto `sineSynth.getCurrentTime() + leadSec`, preventing `performance.now()` epoch mismatch against `AudioContext.currentTime`.
  - Keep existing `Storage.prototype` spy compatibility (CI Node 22) and local `MockPointerEvent` shims in tests. Exclude `.worktrees/**` in `vite.config.ts` so lingering worktrees never break Vitest runs.

---

## File Structure

### Shared Core & Web MIDI (`src/`)
- `src/music/noteEvents.ts` / `src/music/noteEvents.test.ts` — pure beat-timeline note generator (`MidiNoteEvent`, `StepBeatRange`, `buildStepBeatRanges`, `getTotalBeats`, `buildProgressionNoteEvents`, `resolveStepAtBeat`, `clampMidiVelocity`, `clampMidiPitch`).
- `src/midi/progressionCodec.ts` / `src/midi/progressionCodec.test.ts` — pure-JS UTF-8 + Base64URL encoder/decoder preserving target ordering for bass inversions (`M4lPersistedState`, `encodeM4lState`, `decodeM4lState`).
- `src/midi/smf.ts` / `src/midi/smf.test.ts` — zero-dep Standard MIDI File Format 0 (`480` TPQN) encoder & browser download (`encodeVlq`, `encodeProgressionToMidi`, `makeMidiFilename`, `downloadProgressionMidi`).
- `src/midi/webMidi.ts` / `src/midi/webMidi.test.ts` — dependency-injected Web MIDI output engine with IAC Driver auto-preference, hot-plug listeners, active-note refcounting, Panic (`CC 123` / `CC 64`), and Safari unsupported fallback.
- `src/audio/outputRouter.ts` / `src/audio/outputRouter.test.ts` — `CompositeSynth` implementing `SynthEngine` across `'sine' | 'midi' | 'both'` modes with clock bridging.
- `src/components/MidiPopover.tsx` / `src/components/MidiPopover.test.tsx` — accessible dialog (`role="dialog"`, `Escape` + focus return) with Output Mode, Connect/Refresh, Port `<select>`, Channel `1–16`, Velocity slider, Panic, Safari notice, and collapsible 3-step macOS IAC Driver setup guide.
- Modified web files: `src/components/HeaderBar.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/styles/app.css`.

### Native Max for Live 12 Device (`src/m4l/`, `scripts/`, `m4l/Tonnetz Studio/`)
- `src/m4l/hitTest.ts` / `src/m4l/hitTest.test.ts` — viewport projection (`computeViewportTransform`) and exact barycentric + node-priority `hitTestLattice` matching Web SVG geometry (`r = 22`).
- `src/m4l/m4lController.ts` / `src/m4l/m4lController.test.ts` — pure framework-free controller managing lattice selection, Shift staging (`setShiftHeld(true → false)`), double-click quick-add, preset switching, step editing, toggleable Ableton Transport Sync vs standalone metro beat advance, live BPM clamping, refcounted active MIDI out, Panic, clip creation payloads, and `.als` Base64URL state restore.
- `src/m4l/clipBuilder.ts` / `src/m4l/clipBuilder.test.ts` — LOM helper (`buildClipNoteDictionary`, `createMidiClipOnCurrentTrack`) scanning `this_device canonical_parent clip_slots` via `LiveAPI` for the first empty MIDI slot, calling `create_clip` and `add_new_notes` (no `note_id`).
- `src/m4l/es5Polyfills.ts` — ES5 polyfills (`Object.assign`, `Array.from`, `Array.prototype.find`, `findIndex`, `includes`, `String.prototype.startsWith`, `Number.isFinite`, `Number.isInteger`, minimal `Map` / `Set`) for SpiderMonkey compatibility.
- `src/m4l/mgraphicsRenderer.ts` / `src/m4l/mgraphicsRenderer.test.ts` — native vector canvas renderer drawing 52 triangles, 37 pitch nodes, harmonic path polyline, bass-anchor gold highlight & root halo, active chord bar, and bottom progression strip using `mgraphics.text_measure`.
- `src/m4l/uiEntry.ts` & `src/m4l/lomEntry.ts` — TypeScript controller/LOM adapters wired to global Max hooks.
- `scripts/amxdBuilder.mjs` & `scripts/build-m4l.mjs` — Rollup 4 + TypeScript 5 ES5 bundler + `.amxd` RIFF binary (`ampf`/`mmmm`/`meta`/`ptch`) generator producing verified artifacts under `m4l/Tonnetz Studio/`.
- `src/m4l/buildM4l.test.ts` — artifact integrity, patchline & `[pattr]`/`[plugsync~]`/`[flush]` wiring validator + stripped ES5 `node:vm` sandbox execution test.
- Generated & tracked deliverables: `m4l/Tonnetz Studio/Tonnetz Studio.amxd`, `m4l/Tonnetz Studio/tonnetz-ui.js`, `m4l/Tonnetz Studio/tonnetz-lom.js`, `m4l/Tonnetz Studio/README.md`.
- Modified config/CI: `package.json`, `vite.config.ts`, `.github/workflows/deploy.yml`.

---

## Task 1: Shared Voicing Timeline & Order-Preserving Progression Codec

**Files:**
- Create: `src/music/noteEvents.ts`
- Create: `src/music/noteEvents.test.ts`
- Create: `src/midi/progressionCodec.ts`
- Create: `src/midi/progressionCodec.test.ts`

**Interfaces:**
- Consumes: [`src/music/types.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/types.ts), [`src/music/tonnetz.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/tonnetz.ts), [`src/music/chords.ts`](file:///Users/spencergraham/desktop/other/tonnetz/src/music/chords.ts).
- Produces: `MidiNoteEvent`, `StepBeatRange`, `clampMidiVelocity`, `clampMidiPitch`, `buildStepBeatRanges`, `getTotalBeats`, `buildProgressionNoteEvents`, `resolveStepAtBeat`, `M4lPersistedState`, `encodeUtf8`, `decodeUtf8`, `toBase64UrlBytes`, `fromBase64UrlBytes`, `encodeM4lState`, `decodeM4lState`.

- [ ] **Step 1: Write failing tests in `src/music/noteEvents.test.ts` and `src/midi/progressionCodec.test.ts` (RED)**

Create `src/music/noteEvents.test.ts` verifying:
1. `clampMidiVelocity` defaults `undefined` / `NaN` / `Infinity` to `96` and clamps `< 1` to `1`, `> 127` to `127`, floats rounded (`96.6 → 97`).
2. `buildStepBeatRanges` sums beat lengths accurately across variable durations (`[2, 4, 1]` → starts `[0, 2, 6]`, ends `[2, 6, 7]`, `getTotalBeats === 7`).
3. `buildProgressionNoteEvents` preserves **first-selected bass inversions**:
   - Step with `Em` (`t:0,1:m`) then `C` (`t:0,0:M`) yields pitches `[64, 67, 71, 72]` (`E4, G4, B4, C5`) with label `'Cmaj7/E'`.
   - Step with `C` (`t:0,0:M`) then `Em` (`t:0,1:m`) yields pitches `[60, 64, 67, 71]` (`C4, E4, G4, B4`) with label `'Cmaj7'`.
   - With `octave = 1`, shifts by `+12` (`[72, 76, 79, 83]`), clamped cleanly to `[0, 127]`.
4. `resolveStepAtBeat(steps, beat, loop)`:
   - Empty progression returns `null`; negative or `NaN` beat returns `null`.
   - Non-looped (`loop = false`) over steps `[2, 4]`: beat `0 → { stepIndex: 0, beatInStep: 0 }`, `1.9 → { stepIndex: 0, beatInStep: 1.9 }`, `2 → { stepIndex: 1, beatInStep: 0 }`, `5.5 → { stepIndex: 1, beatInStep: 3.5 }`, `6 → null`, `8 → null`.
   - Looped (`loop = true`): beat `6 → { stepIndex: 0, beatInStep: 0 }`, `8 → { stepIndex: 1, beatInStep: 0 }`, `14 → { stepIndex: 1, beatInStep: 0 }`.

Create `src/midi/progressionCodec.test.ts` verifying:
1. Pure-JS `encodeUtf8` / `decodeUtf8` + `toBase64UrlBytes` / `fromBase64UrlBytes` round-trips ASCII, em-dash (`'Jazz ii–V–I (7ths)'`), accented characters (`'Élégie'`), and 4-byte emoji surrogate pairs (`'Synth 🎹'`), producing output matching `/^[A-Za-z0-9_-]*$/` (zero spaces/quotes/commas for Max `[pattr]`).
2. `encodeM4lState` / `decodeM4lState` preserves mixed target order inside a step (specifically `[{ kind: 'node', u: 0, v: 1 }, { kind: 'triangle', u: 0, v: 0, quality: 'M' }]` stays `[node, triangle]` so the E bass anchor is never lost).
3. `decodeM4lState` rejects and returns `{ state: null, error: ... }` without throwing for: empty strings, bad base64 characters (`'%%%'`), invalid base64 length (`'abcde'` where `len % 4 === 1`), wrong `version`, out-of-range coordinates (`u: 99, v: 99`), invalid beats (`3`), invalid octave (`2`), invalid BPM (`39`, `201`), invalid velocity (`0`, `128`), non-boolean `loop`/`transportSync`, and empty step targets.
4. `encodeM4lState` enforces `maxLength` safety limit (throws a descriptive error if a synthetic giant state exceeds `maxLength`, e.g., `maxLength = 64`).

Run `npx vitest run src/music/noteEvents.test.ts src/midi/progressionCodec.test.ts` and confirm both fail because source files do not exist.

- [ ] **Step 2: Implement `src/music/noteEvents.ts` and `src/midi/progressionCodec.ts` (GREEN)**

Implement `src/music/noteEvents.ts`:
- `clampMidiVelocity(velocity?: number): number`
- `clampMidiPitch(pitch: number): number`
- `buildStepBeatRanges(steps: readonly ProgressionStep[]): StepBeatRange[]`
- `getTotalBeats(steps: readonly ProgressionStep[]): number`
- `buildProgressionNoteEvents(steps: readonly ProgressionStep[], octave: OctaveOffset, velocity?: number): MidiNoteEvent[]`
- `resolveStepAtBeat(steps: readonly ProgressionStep[], beat: number, loop: boolean): { stepIndex: number; beatInStep: number } | null`

Implement `src/midi/progressionCodec.ts` with pure JS UTF-8 + Base64URL lookup tables (`A-Za-z0-9-_`), compact target tuples `['t', u, v, quality] | ['n', u, v]`, full structural sanitization against `buildTonnetzLattice()`, and strict error reporting.

Run `npx vitest run src/music/noteEvents.test.ts src/midi/progressionCodec.test.ts` and verify all tests pass.

- [ ] **Step 3: Type-check & verify zero DOM/Node globals in core modules**

Run `npx tsc --noEmit`.

- [ ] **Step 4: Commit Task 1**

```bash
git add src/music/noteEvents.ts src/music/noteEvents.test.ts src/midi/progressionCodec.ts src/midi/progressionCodec.test.ts
git commit -m "feat: add shared beat-timeline note builder and order-preserving M4L codec"
```

---

## Task 2: Zero-Dependency Standard MIDI File (`.mid`) Exporter

**Files:**
- Create: `src/midi/smf.ts`
- Create: `src/midi/smf.test.ts`

**Interfaces:**
- Consumes: `src/music/types.ts`, `src/music/noteEvents.ts`, `src/midi/progressionCodec.ts` (`encodeUtf8`).
- Produces: `MIDI_TPQN = 480`, `encodeVlq`, `encodeProgressionToMidi`, `makeMidiFilename`, `downloadProgressionMidi`.

- [ ] **Step 1: Write failing tests in `src/midi/smf.test.ts` with an independent binary SMF decoder (RED)**

Inside `src/midi/smf.test.ts`, implement a standalone binary SMF parser (reading bytes sequentially without sharing code from `src/midi/smf.ts`) and assert:
1. `encodeVlq`: checks known canonical byte vectors (`0 → [0x00]`, `127 → [0x7F]`, `128 → [0x81, 0x00]`, `480 → [0x83, 0x60]`, `16384 → [0x81, 0x80, 0x00]`) and rejects negative/non-integer values (`encodeVlq(-1)` throws).
2. Binary SMF header & track integrity on `STARTER_PRESETS[0]` (`bpm: 96`, 4×2b = `8` beats):
   - Chunk 0 starts with `'MThd'`, header length `6`, format `0`, track count `1`, division `480`.
   - Chunk 1 starts with `'MTrk'` and declared uint32 BE byte length equals exact remaining byte length.
   - Contains Set Tempo `FF 51 03` equal to `Math.round(60_000_000 / 96)` (`625000`).
   - Contains UTF-8 Track Name `FF 03` (`'Jazz ii–V–I (7ths)'`).
   - Contains 4 Marker events (`FF 06`) at absolute ticks `0, 960, 1920, 2880`.
   - Contains valid End of Track `FF 2F 00` positioned at exact `totalTicks = 8 * 480 = 3840` so dragging into Ableton yields an exact 2-bar clip.
3. Repeated-pitch separation & inversion preservation:
   - Two adjacent steps `[C major (60, 64, 67)]` (`2b` = `960` ticks) then `[Em/C or C+Em -> Cmaj7 (60, 64, 67, 71)]` (`2b`): verifies pitch `60` has `Note Off` at tick `959` strictly *before* the second step's `Note On` at tick `960` (preventing stuck/swallowed notes in Ableton).
   - Step with `Em` first then `C` emits SMF `Note On` pitches starting with bass `64` (`[64, 67, 71, 72]`).
4. Empty progression (`steps: []`) encodes valid `MThd` + `MTrk` (Track Name, Set Tempo, End of Track at tick `0`) without throwing.
5. `makeMidiFilename('Jazz ii–V–I / v2?')` sanitizes safely (`'Jazz-ii-V-I-v2.mid'`), empty name falls back to `'tonnetz-progression.mid'`; `downloadProgressionMidi` creates a `Blob` (`audio/midi`), creates an object URL, invokes anchor `.click()`, revokes the URL, and reports `{ ok: true, filename, byteLength, error: null }` (and handles missing `URL.createObjectURL` gracefully).

Run `npx vitest run src/midi/smf.test.ts` and verify RED failure.

- [ ] **Step 2: Implement `src/midi/smf.ts` (GREEN)**

Implement binary SMF Format 0 encoder using `encodeUtf8` from `src/midi/progressionCodec.ts`, clamped tempo `Math.max(40, Math.min(200, Math.round(bpm)))`, stable tick ordering (`trackName < tempo < noteOff < marker < noteOn`), 1-tick Note Off separation (`durationTicks > 1 ? endTick - 1 : endTick`), End of Track at `Math.max(lastEventTick, Math.round(totalBeats * 480))`, and safe browser download helper (`Blob` + `<a download>`).

Run `npx vitest run src/midi/smf.test.ts` and confirm all tests pass.

- [ ] **Step 3: Type-check and commit Task 2**

```bash
npx tsc --noEmit
git add src/midi/smf.ts src/midi/smf.test.ts
git commit -m "feat: add zero-dependency Standard MIDI File (.mid) exporter"
```

---

## Task 3: Web MIDI Output Engine & Composite Audio/MIDI Router

**Files:**
- Create: `src/midi/webMidi.ts`
- Create: `src/midi/webMidi.test.ts`
- Create: `src/audio/outputRouter.ts`
- Create: `src/audio/outputRouter.test.ts`

**Interfaces:**
- Consumes: `src/audio/synth.ts` (`SynthEngine`, `ScheduledHandle`), `src/music/noteEvents.ts` (`clampMidiPitch`, `clampMidiVelocity`).
- Produces: `WebMidiOutputEngine`, `isWebMidiSupported`, `selectPreferredMidiPort`, `WebMidiSnapshot`, `AudioOutputMode`, `CompositeSynth`.

- [ ] **Step 1: Write failing tests in `src/midi/webMidi.test.ts` and `src/audio/outputRouter.test.ts` (RED)**

`src/midi/webMidi.test.ts` must verify:
1. Safari / unsupported fallback (`navigator = {}`): `isSupported() === false`, `connect()` resolves cleanly to `connectionState: 'unsupported'` without throwing.
2. Denied permission (`requestMIDIAccess` rejects): sets `connectionState: 'denied'` and surfaces non-empty error string.
3. Auto-preference (`selectPreferredMidiPort`): given `[{ id: 'p1', name: 'USB Synth' }, { id: 'p2', name: 'IAC Driver Bus 1' }]`, selects `'p2'` automatically.
4. Channel formatting & raw MIDI bytes: on channel `3` (`0-indexed 2`), `playNotes([60, 64, 67], 500, 100)` sends `[0x92, 60, 100]`, `[0x92, 64, 100]`, `[0x92, 67, 100]` immediately, and after `vi.advanceTimersByTime(500)` sends `[0x82, 60, 0]`, `[0x82, 64, 0]`, `[0x82, 67, 0]`.
5. **Overlapping refcounting & zero stuck notes**:
   - Play `[60, 64]` at `t=0` for `500ms`, then play `[60, 67]` at `t=200ms` for `500ms`. When first timer fires at `t=500ms`, `Note Off` is sent for `64` (`refcount 1 → 0`), NOT for `60` (`refcount 2 → 1`). When second fires at `t=700ms`, `Note Off` is sent for `60` and `67`.
   - Switching port or channel while notes are active sends `Note Off` on the **previous** port & channel before updating selection.
   - `scheduleNotes([60, 64], 250, 400)`:
     - Canceling before `250ms` prevents `Note On` from ever sending.
     - Canceling during `[250ms, 650ms)` sends immediate `Note Off` for `60, 64` and cancels the release timer.
   - `panic()` clears all timers, sends `Note Off` for held notes, sends All Notes Off `[0xB0 | ch, 123, 0]` and Damper Off `[0xB0 | ch, 64, 0]`, and calls `output.clear?.()`.
   - Hot-plug `onstatechange` updates `ports` list and handles disconnected active port safely.

`src/audio/outputRouter.test.ts` must verify:
1. Default `'sine'` mode transparently passes `getCurrentTime()`, `playAudition()`, `scheduleChord()`, and `stopAll()` through to `sineSynth` without invoking `midiEngine` (guaranteeing compatibility with existing `App.test.tsx` mock assertions).
2. `'midi'` mode:
   - `ensureReady()` resolves `true` even when `sineSynth.ensureReady` returns `false` / `isAvailable()` is `false`.
   - Does NOT invoke `sineSynth.playAudition` or `sineSynth.scheduleChord`; routes directly to `midiEngine.playNotes` / `scheduleNotes`.
   - Advances monotonic seconds via injected `getNowMs`.
3. `'both'` mode **clock-offset bridging**:
   - With `sineSynth.getCurrentTime()` returning `12.5` and `getNowMs()` returning `50_000` (`50.0s`), calling `scheduleChord([60, 64, 67], 50.25, 0.8)` calls `sineSynth.scheduleChord([60, 64, 67], 12.75, 0.8)` (lead `0.25s`, **never** `50.25s`!) AND calls `midiEngine.scheduleNotes([60, 64, 67], 250, 800)`.
4. `stopAll()` and `handle.cancel()` cancel both Sine handles and MIDI timers cleanly.

Run `npx vitest run src/midi/webMidi.test.ts src/audio/outputRouter.test.ts` and observe RED failures.

- [ ] **Step 2: Implement `src/midi/webMidi.ts` and `src/audio/outputRouter.ts` (GREEN)**

Implement clean dependency-injected `WebMidiOutputEngine` (validating channel `1..16`, velocity `1..127`, pitch `0..127`, refcounted `heldNotes`, timer cleanup on cancel/stop/panic/dispose) and `CompositeSynth`.

Run `npx vitest run src/midi/webMidi.test.ts src/audio/outputRouter.test.ts` and verify all tests pass.

- [ ] **Step 3: Type-check and commit Task 3**

```bash
npx tsc --noEmit
git add src/midi/webMidi.ts src/midi/webMidi.test.ts src/audio/outputRouter.ts src/audio/outputRouter.test.ts
git commit -m "feat: add Web MIDI output engine and composite Sine/MIDI router"
```

---

## Task 4: Web UI — Export `.mid`, Accessible `MidiPopover`, and IAC Setup Guide

**Files:**
- Create: `src/components/MidiPopover.tsx`
- Create: `src/components/MidiPopover.test.tsx`
- Modify: `src/components/HeaderBar.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles/app.css`

**Interfaces:**
- Consumes: `src/midi/smf.ts`, `src/midi/webMidi.ts`, `src/audio/outputRouter.ts`, `src/music/noteEvents.ts`.
- Produces: Ableton Live web UI controls with full keyboard accessibility and Safari fallback.

- [ ] **Step 1: Write failing UI tests in `src/components/MidiPopover.test.tsx` and new integration tests in `src/App.test.tsx` (RED)**

Create `src/components/MidiPopover.test.tsx` verifying:
1. When `supported === false` (Safari): renders explicit notice noting Web MIDI requires Chrome/Edge/Firefox/Opera while **Export .mid** and **`m4l/Tonnetz Studio/`** M4L device remain available; disables `Connect MIDI` / `MIDI` output selection gracefully; `Sine` mode remains active.
2. When `supported === true`: renders `Output Mode` buttons (`Sine` / `Both` / `MIDI`) with accurate `aria-pressed`, `Connect MIDI` / `Refresh`, labeled `<select id="midi-port-select">` listing IAC Driver + hardware ports, labeled `<select id="midi-channel-select">` (`1..16`), labeled `<input id="midi-velocity-range">` (`1..127`), **Panic (All Notes Off)** button, and collapsible `<details>` macOS IAC Driver setup guide.
3. Pressing `Escape` inside the open dialog invokes `onClose` cleanly and restores focus to `triggerRef.current`; clicking outside closes the dialog cleanly.

Add tests in `src/App.test.tsx` (keeping all existing tests untouched and passing!) verifying:
1. Clicking `Export .mid` generates an `audio/midi` Blob download (mocking `URL.createObjectURL` / `revokeObjectURL`) containing non-empty bytes starting with `MThd` (`0x4d, 0x54, 0x68, 0x64`) and shows a confirmation notice. `Export .mid` is disabled when `steps.length === 0`.
2. Opening the `MIDI` popover with an injected mock `WebMidiOutputEngine` connected to `IAC Driver Bus 1`, switching mode to `MIDI`, playing/auditioning a chord on the lattice calls `midiEngine.playNotes` with `[60, 64, 67]`, pressing `Escape` closes the popover cleanly without clearing active Tonnetz selection (and restores focus to `MIDI` button), and clicking `Panic` stops active notes.

Run `npx vitest run src/components/MidiPopover.test.tsx src/App.test.tsx` and observe RED failures.

- [ ] **Step 2: Implement `MidiPopover.tsx`, wire `HeaderBar.tsx` + `App.tsx`, and add accessible dark-theme CSS in `src/styles/app.css` (GREEN)**

Design details:
- [`HeaderBar.tsx`](file:///Users/spencergraham/desktop/other/tonnetz/src/components/HeaderBar.tsx): wrap MIDI trigger + `MidiPopover` inside a relatively-positioned `.midi-control-anchor`; add `Export .mid` button (`disabled={!canExportMidi}`) and `MIDI` toggle button (`aria-expanded`, `aria-controls="midi-popover"`, optional green status dot `.midi-status-dot.is-connected` when active). Keep existing props compatible cleanly (or pass optional/defaulted handlers so everything is typed strictly).
- [`App.tsx`](file:///Users/spencergraham/desktop/other/tonnetz/src/App.tsx):
  - Extend `AppProps` to `{ synth?: SynthEngine; midiEngine?: WebMidiOutputEngine }`.
  - Instantiate `sineSynthRef` (`injectedSynth ?? new SineSynth()`), `midiEngineRef` (`injectedMidiEngine ?? new WebMidiOutputEngine()`), and `compositeSynthRef` (`new CompositeSynth(sineSynthRef.current, midiEngineRef.current)`), passing `compositeSynthRef.current` to `ProgressionScheduler`.
  - Subscribe to `midiEngine.subscribe` cleanly in `useEffect`; clean up timers & dispose internal `midiEngine` only if created internally (not injected).
  - Keyboard `Space`/`Enter` handlers in `App.tsx` naturally ignore controls inside `MidiPopover` via `isInteractiveOrEditableElement`; add check that `Escape` while `midiOpen` closes the popover cleanly (stopping propagation inside `MidiPopover`'s keydown listener before reaching `window` unless already closed).
  - Actionable notice when user clicks `Play` or auditions in `'midi'` mode with no connected port (`'No MIDI output port connected. Open MIDI settings to connect IAC Driver.'`).
- `src/styles/app.css`: `.midi-control-anchor`, `.midi-popover` (`z-index: 40`, dark surface/elevated borders, WCAG AA contrast >= 4.5:1), segmented `.midi-mode-group`, `.midi-iac-guide` details styling, responsive mobile fallback, and `min-height >= 34px` controls.

Run `npx vitest run src/components/MidiPopover.test.tsx src/App.test.tsx` and verify all tests pass (including every prior test in `App.test.tsx`).

- [ ] **Step 3: Type-check & commit Task 4**

```bash
npx tsc --noEmit
git add src/components/MidiPopover.tsx src/components/MidiPopover.test.tsx src/components/HeaderBar.tsx src/App.tsx src/App.test.tsx src/styles/app.css
git commit -m "feat: add Export .mid button, accessible Web MIDI popover, and IAC setup guide"
```

---

## Task 5: M4L Lattice Hit-Testing & Pure Device State Controller

**Files:**
- Create: `src/m4l/hitTest.ts`
- Create: `src/m4l/hitTest.test.ts`
- Create: `src/m4l/m4lController.ts`
- Create: `src/m4l/m4lController.test.ts`

**Interfaces:**
- Consumes: `src/music/types.ts`, `src/music/tonnetz.ts`, `src/music/chords.ts`, `src/music/presets.ts`, `src/music/noteEvents.ts`, `src/midi/progressionCodec.ts`.
- Produces: `ViewportTransform`, `computeViewportTransform`, `screenToLattice`, `latticeToScreen`, `pointInTriangle`, `hitTestLattice`, `UiActionHit`, `M4lEffect`, `M4lController`, `M4lViewState`.

- [ ] **Step 1: Write failing tests in `src/m4l/hitTest.test.ts` and `src/m4l/m4lController.test.ts` (RED)**

`src/m4l/hitTest.test.ts` must verify:
1. `screenToLattice` / `latticeToScreen` round-trip accurately inside the canvas plot rect (excluding top header strip `56px` and bottom progression strip `132px`).
2. **Vertex priority over triangles:** Clicking within `radius = 22` of C vertex `(0, 0)` returns `{ kind: 'node', u: 0, v: 0 }`, even though `(0, 0)` lies on the boundary/inside corner of `t:0,0:M` and `t:0,0:m`.
3. **Triangle barycentric precision:** Clicking the centroid of `t:0,0:M` returns `{ kind: 'triangle', u: 0, v: 0, quality: 'M' }`; clicking the centroid of `t:0,0:m` returns `{ kind: 'triangle', u: 0, v: 0, quality: 'm' }`; clicking the margin outside the 52-triangle hull returns `null`.
4. Exact lattice completeness sanity check: projecting every triangle centroid and every node screen coordinate produces hits equal to that exact target.

`src/m4l/m4lController.test.ts` must verify (checking returned `M4lEffect[]` effects cleanly without Max globals):
1. Initial state loads `STARTER_PRESETS[0]`, `transportSync: true`, `loop: true`, `velocity: 96`, `heldNotes` empty.
2. Plain click on `t:0,0:M`: updates selection, emits MIDI Note On `[60, 96]`, `[64, 96]`, `[67, 96]` (turning off any prior notes first), does NOT alter progression steps.
3. **True Shift-hold staging & Shift-release audition:**
   - `setShiftHeld(true)`
   - Click #1 on `t:0,1:m` (Em): stages `[t:0,1:m]`, emits **zero** `note` effects!
   - Click #2 on `t:0,0:M` (C): stages `[t:0,1:m, t:0,0:M]` (`label === 'Cmaj7/E'`), emits **zero** `note` effects!
   - Click #3 on `t:0,0:M` again toggles it off → `[t:0,1:m]`; click #4 toggles `t:0,0:M` back on → `[t:0,1:m, t:0,0:M]`.
   - `setShiftHeld(false)`: emits audition Note On for `[64, 67, 71, 72]` (bass E4 first!).
4. Double-click `quickAddTarget`: appends step (`beats: 2`), updates status, emits audition notes AND `state_out` Base64URL blob.
5. **Toggleable Ableton Transport Sync:**
   - When `transportSync === true`: `onLivePlaying(true)` + `onLiveBeat(0)` plays step 0 notes; `onLiveBeat(2)` turns off step 0 notes (`[p, 0]`) and plays step 1 notes; `onLivePlaying(false)` releases all active notes and sets `playingStepIndex = null`.
   - When `transportSync === false`: `onLivePlaying(true)` and `onLiveBeat(0)` are **ignored** (zero notes emitted, playback state unchanged); `toggleStandalonePlay()` + `onLocalBeatTick()` drives steps cleanly using local BPM (`setBpm` / live tempo).
   - Toggling `setTransportSync(false)` mid-Ableton-playback cleanly cuts off active synced notes (`[p, 0]`) and stops transport tracking.
6. **Live Tempo Sync:** `onLiveTempo(134.6)` updates `bpm` to `135` cleanly; out-of-range clamps to `[40, 200]` without overwriting saved preset identity unexpectedly or breaking `state_out`.
7. **Panic (`panic()`):** emits `[p, 0]` for all open refcounted pitches + `panic_flush` effect, resets held notes to empty.
8. **`.als` Persistence (`restoreSerializedState`):** restoring valid `encodeM4lState(...)` replaces progression (preserving step bass order!), velocity, loop, and `transportSync`, and rejects corrupted blobs with an informative `status` notice while preserving current state.
9. **Create Clip trigger:** `triggerCreateClip()` emits `{ type: 'create_clip_payload', payload: { clipName, totalBeats, notes } }` (or status notice if progression is empty!).

Run `npx vitest run src/m4l/hitTest.test.ts src/m4l/m4lController.test.ts` and observe RED failures.

- [ ] **Step 2: Implement `src/m4l/hitTest.ts` and `src/m4l/m4lController.ts` (GREEN)**

Keep both modules 100% pure TypeScript with clean ES5-transpilable idioms (avoid `WeakMap`/browser globals). Notice hit-test region registry cleanly supports registering UI control hit rects (`Add`, `Audition`, `Clear`, `Sync`, `Loop`, `Play`, `Create Clip`, preset prev/next, step cards & step action buttons) so pointer clicks inside `mgraphics` work uniformly in UI tests and inside Live.

Run `npx vitest run src/m4l/hitTest.test.ts src/m4l/m4lController.test.ts` and verify all tests pass.

- [ ] **Step 3: Type-check & commit Task 5**

```bash
npx tsc --noEmit
git add src/m4l/hitTest.ts src/m4l/hitTest.test.ts src/m4l/m4lController.ts src/m4l/m4lController.test.ts
git commit -m "feat: add M4L lattice hit-tester and pure device state controller"
```

---

## Task 6: M4L Live Object Model Clip Builder

**Files:**
- Create: `src/m4l/clipBuilder.ts`
- Create: `src/m4l/clipBuilder.test.ts`

**Interfaces:**
- Consumes: `src/music/types.ts`, `src/music/noteEvents.ts`.
- Produces: `LiveApiLike`, `LiveApiFactory`, `LiveClipNote`, `ClipCreatePayload`, `ClipBuildResult`, `buildClipNoteDictionary`, `createMidiClipOnCurrentTrack`.

- [ ] **Step 1: Write failing tests in `src/m4l/clipBuilder.test.ts` (RED)**

Build an in-memory mock `LiveAPI` simulator in `clipBuilder.test.ts` and assert:
1. `buildClipNoteDictionary`: maps `{ pitch: 64, startBeat: 0, durationBeats: 2, velocity: 96 }` into `{ pitch: 64, start_time: 0, duration: 2, velocity: 96, mute: 0 }` and **asserts `'note_id' in note === false`** on every note object!
2. Resolves current track via `new LiveAPI('this_device canonical_parent')` (never hardcoding `tracks 0`).
3. Scans `clip_slots` (`getcount('clip_slots')`) in order: when slots `0` and `1` return `has_clip = 1` and slot `2` returns `has_clip = 0`, calls `create_clip(totalBeats)` on slot `2` ONLY, waits/constructs clip `LiveAPI`, sets `clip.set('name', payload.clipName)`, and calls `clip.call('add_new_notes', { notes })` with exact note payloads, returning `{ ok: true, slotIndex: 2, noteCount, totalBeats, message }`.
4. Negative paths return structured `{ ok: false, message }` without throwing:
   - Empty progression (`totalBeats <= 0` or `notes.length === 0`).
   - Device placed on an Audio/Master/Return track (`has_midi_input === 0`).
   - All clip slots already occupied (`has_clip === 1` across every slot).
   - Invalid `LiveAPI` path (`id === 0`).

Run `npx vitest run src/m4l/clipBuilder.test.ts` and observe RED failures.

- [ ] **Step 2: Implement `src/m4l/clipBuilder.ts` (GREEN)**

Implement clean Live 11/12 LOM wrapper (`has_midi_input` normalization handling both numeric `[1]` and scalar `1` returns typical of Max `LiveAPI.get()`, `[count]` handling via `Number(...)`, path construction `${trackPath} clip_slots ${i}`, `${slotPath} clip`, exact `add_new_notes` call without `note_id`).

Run `npx vitest run src/m4l/clipBuilder.test.ts` and verify all tests pass.

- [ ] **Step 3: Type-check & commit Task 6**

```bash
npx tsc --noEmit
git add src/m4l/clipBuilder.ts src/m4l/clipBuilder.test.ts
git commit -m "feat: add Max for Live Object Model MIDI clip creator"
```

---

## Task 7: M4L ES5 Polyfills, Native `mgraphics` Renderer & Max Host Entries

**Files:**
- Create: `src/m4l/es5Polyfills.ts`
- Create: `src/m4l/mgraphicsRenderer.ts`
- Create: `src/m4l/mgraphicsRenderer.test.ts`
- Create: `src/m4l/uiEntry.ts`
- Create: `src/m4l/lomEntry.ts`

**Interfaces:**
- Consumes: `src/music/types.ts`, `src/music/tonnetz.ts`, `src/m4l/hitTest.ts`, `src/m4l/m4lController.ts`, `src/m4l/clipBuilder.ts`.
- Produces: `renderM4lLattice(mg, state, layout)` (`MgraphicsLike`), interactive `HitRegion[]` layout returned for click routing, ES5 polyfills, and runtime adapters (`uiEntry.ts`, `lomEntry.ts`).

- [ ] **Step 1: Write failing tests in `src/m4l/mgraphicsRenderer.test.ts` (RED)**

Create a spy `MgraphicsLike` canvas implementing every Max `mgraphics` method (`init`, `set_source_rgba`, `rectangle`, `rounded_rectangle` fallback or rectangle helper, `arc`, `new_path`, `move_to`, `line_to`, `close_path`, `fill`, `fill_preserve`, `stroke`, `set_line_width`, `select_font_face`, `set_font_size`, `text_measure`, `show_text`), deliberately **WITHOUT `text_extents`** (throwing if called!), and verify:
1. Renders successfully across viewport sizes (`860×640` and narrow `640×500`) without ever invoking `text_extents`, using `text_measure(label)` returning `[w, h]` for centered labels.
2. Draws all **52 triangles** (`move_to`/`line_to`/`line_to`/`close_path`) and all **37 pitch nodes** (`arc`) and harmonic path step badges when progression has steps.
3. Draws distinct bass-anchor border/halo indicators when `selection.length > 1` (`Cmaj7/E` highlights `t:0,1:m` and root vertex `n:0,1`).
4. Returns deterministic clickable `HitRegion[]` entries covering top action buttons (`Add`, `Audition`, `Clear`, `Sync`, `Loop`, `Play`, `Create Clip`, `Panic`, `Preset ▾`), lattice viewport bounds, and per-step buttons (`select`, `beats`, `left`, `right`, `dup`, `remove`, `clear_all`), ensuring none overlap or collapse (`width > 0 && height > 0`).

Run `npx vitest run src/m4l/mgraphicsRenderer.test.ts` and observe RED failure.

- [ ] **Step 2: Implement `src/m4l/es5Polyfills.ts`, `src/m4l/mgraphicsRenderer.ts`, `src/m4l/uiEntry.ts`, and `src/m4l/lomEntry.ts` (GREEN)**

Key implementation details:
- `src/m4l/es5Polyfills.ts`: Idempotent guards attaching `Object.assign`, `Array.from`, `Array.prototype.find`, `Array.prototype.findIndex`, `Array.prototype.includes`, `String.prototype.startsWith`, `Number.isFinite`, `Number.isInteger`, and lightweight `Map`/`Set` constructors (`globalThis` / `this` lookup safe in SpiderMonkey ES5 strict mode & V8).
- `src/m4l/mgraphicsRenderer.ts`: Dark Live 12 slate aesthetic matching tonnetz theme (`--major-fill`, `--minor-fill`, `--selected-fill`, gold `--playing-stroke` `#fde68a` for bass anchor, accent cyan `#38bdf8`), clear chord header, Shift-staging pill (`Shift held — click silently, release to play`), compact clickable step cards with `1b/2b/4b`, `←`, `+1`, `→`, `×`.
- `src/m4l/uiEntry.ts`: Bridges `M4lController` + `renderM4lLattice` + `hitTestLattice` + hit-region dispatch to an exported global bridge object `__TonnetzM4lUi` so the top-level Max host footer functions (`paint`, `onclick`, `ondblclick`, `onidle`, `onidleout`, `onresize`, `shift`, `live_tempo`, `live_playing`, `live_beat`, `beat_tick`, `cmd_play`, `cmd_loop`, `cmd_sync`, `cmd_octave`, `cmd_velocity`, `cmd_create_clip`, `cmd_panic`, `restore_state`) stay minimal, legible, and strictly Max-valid.
- `src/m4l/lomEntry.ts`: Exposes `__TonnetzM4lLom` taking serialized JSON clip payload string and calling `createMidiClipOnCurrentTrack(payload, (path) => new LiveAPI(path))` → emitting `outlet(0, ['status', result.message])`.

Run `npx vitest run src/m4l/mgraphicsRenderer.test.ts` and verify all tests pass.

- [ ] **Step 3: Type-check & commit Task 7**

```bash
npx tsc --noEmit
git add src/m4l/es5Polyfills.ts src/m4l/mgraphicsRenderer.ts src/m4l/mgraphicsRenderer.test.ts src/m4l/uiEntry.ts src/m4l/lomEntry.ts
git commit -m "feat: add ES5 polyfills, M4L mgraphics renderer, and Max host entrypoints"
```

---

## Task 8: Reproducible `.amxd` Binary Builder, Rollup ES5 Bundle Script & Sandbox Verification

**Files:**
- Create: `scripts/amxdBuilder.mjs`
- Create: `scripts/build-m4l.mjs`
- Create: `src/m4l/buildM4l.test.ts`
- Modify: `package.json` (add `"build:m4l": "node scripts/build-m4l.mjs"`)
- Generate (committed offline artifacts):
  - `m4l/Tonnetz Studio/tonnetz-ui.js`
  - `m4l/Tonnetz Studio/tonnetz-lom.js`
  - `m4l/Tonnetz Studio/Tonnetz Studio.amxd`
  - `m4l/Tonnetz Studio/README.md`

**Interfaces:**
- Consumes: `rollup` 4.70, `typescript` 5.9, `src/m4l/es5Polyfills.ts`, `src/m4l/uiEntry.ts`, `src/m4l/lomEntry.ts`.
- Produces: Reproducible offline Max for Live 12 MIDI Effect device + automated binary & ES5 VM verification suite.

- [ ] **Step 1: Write failing verification tests in `src/m4l/buildM4l.test.ts` BEFORE building artifacts (RED)**

Create `src/m4l/buildM4l.test.ts` executing real non-tautological build & runtime checks:
1. Checks `m4l/Tonnetz Studio/Tonnetz Studio.amxd`, `tonnetz-ui.js`, `tonnetz-lom.js`, and `README.md` exist on disk.
2. Parses `Tonnetz Studio.amxd` binary header bytes strictly:
   - Bytes `0..3` === `'ampf'`, `4..7` uint32 LE === `4`, `8..11` === `'mmmm'` (MIDI Effect!).
   - Bytes `12..15` === `'meta'`, `16..19` uint32 LE === `4`, `20..23` uint32 LE === `7`.
   - Bytes `24..27` === `'ptch'`, `28..31` uint32 LE === exact remaining byte length (`buffer.length - 32`).
   - Parses bytes `32..end` as valid UTF-8 JSON `{ patcher: { boxes, lines, ... } }`.
3. Validates Max patcher graph structurally (zero broken cords / missing objects):
   - Every `patchline` `source[0]` and `destination[0]` references an existing `box.id` inside the same patcher, with valid `source[1] < box.numoutlets` and `destination[1] < box.numinlets`.
   - Verifies presentation controls inside the `169px` device strip fit cleanly (`presentation_rect[1] + presentation_rect[3] <= 169`).
   - Confirms presence and wiring of: `[midiin]` → `[midiout]` (lossless thru), `[flush]` → `[midiformat]` → `[midiout]`, `[pattr tonnetz_state]` (`parameter_type: 3`, `parameter_enable: 1`), `[live.observer tempo]`, `[live.observer is_playing]`, `[plugsync~]`, `[modifiers]`, floating subpatcher `[p TonnetzLattice]` with `[thispatcher]` + `[jsui @filename tonnetz-ui.js]`, and `[js @filename tonnetz-lom.js]`.
4. **AST ES5 Parse Check (using `typescript.createSourceFile` with `ScriptTarget.ES5`):**
   - Verifies both `tonnetz-ui.js` and `tonnetz-lom.js` contain zero ES6+ syntax diagnostics (no `let`/`const`, arrow functions, classes, `for..of`, template literals, spread syntax, destructuring).
5. **Stripped ES5 `node:vm` Runtime Sandbox Test:**
   - Creates a `vm.createContext` explicitly deleting `Map`, `Set`, `TextEncoder`, `TextDecoder`, `btoa`, `atob`, `Array.from`, `Array.prototype.find`, `Array.prototype.findIndex`, `Array.prototype.includes`, `Object.assign`, `Number.isFinite`, `Number.isInteger`, `String.prototype.startsWith`, providing mock Max `mgraphics`, `post`, `outlet`, `box`, and `LiveAPI`.
   - Executes built `tonnetz-ui.js` directly inside the stripped VM: calls top-level `paint()`, `shift(1)`, `onclick(...)`, `shift(0)` and asserts real MIDI `note` events exit `outlet` without any `ReferenceError` / `TypeError`!
   - Executes built `tonnetz-lom.js` inside the stripped VM with a mock `LiveAPI` and invokes `create_clip_json(...)`, asserting `create_clip` & `add_new_notes` calls!

Run `npx vitest run src/m4l/buildM4l.test.ts` and observe RED failures (missing artifacts).

- [ ] **Step 2: Implement `scripts/amxdBuilder.mjs` and `scripts/build-m4l.mjs`, wire `"build:m4l"` in `package.json`, run `npm run build:m4l`, and add `m4l/Tonnetz Studio/README.md` (GREEN)**

Patcher graph design inside `scripts/amxdBuilder.mjs`:
- Inline `420×169` presentation device view:
  - Header label + **Open Lattice** button (`live.text` sending `open` to `[pcontrol]` → floating `[p TonnetzLattice]`, configuring `window flags float`, `window size 120 100 1000 720`, `window exec`, `window front` via `[thispatcher]`).
  - Live chord badge & status display.
  - Controls wired directly to `jsui`: **Play**, **Loop**, **Sync**, **Octave** (`live.tab` `-1 / 0 / +1`), **Vel** (`live.dial`), **Create Clip**, **Panic**, live **BPM** readout (`live.numbox` / `live.comment` display only).
- Signal & timing routing inside root patcher:
  - `[midiin] → [midiout]` (lossless thru for keyboard/upstream MIDI).
  - `jsui` Outlet `0` → `[route note panic clip_create state_out status tempo_out sync_out]`
    - `note <pitch> <vel>` → `[flush]` → `[midiformat]` → `[midiout]`
    - `panic` → `bang` → `[flush]` (kills every open note safely)
    - `clip_create <json>` → `[prepend create_clip_json]` → `[js @filename tonnetz-lom.js]` → `[route status]` → back into `jsui` (`set_status`) & `live.comment` readout!
    - `state_out <b64>` → `[pattr tonnetz_state @parameter_enable 1]` (Stored Only blob); `[pattr]` output → `[prepend restore_state]` → `jsui`.
  - Transport & Tempo:
    - `[live.path live_set]` → `[live.observer tempo]` → `[prepend live_tempo]` → `jsui`.
    - `[live.path live_set]` → `[live.observer is_playing]` → `[change]` → `[t b i]`: right int → `[prepend live_playing]` → `jsui`; left bang → `[plugsync~]` so start-of-play immediately reports beat position; `[plugsync~]` Outlet `6` → `[int]` → `[change]` → `[prepend live_beat]` → `jsui`.
    - Standalone `[metro]` (used only when Sync = OFF and local Play = ON): tempo-computed interval via `[loadmess]` / `[live.observer tempo]` driving `[beat_tick]` → `jsui`.
  - Shift staging: `[loadmess 1]` → `[qmetro 40]` → `[modifiers]` Outlet `0` → `[change]` → `[prepend shift]` → `jsui`.

Bundler pipeline in `scripts/build-m4l.mjs`:
- Uses `rollup` + a tiny `typescript.transpileModule` plugin (`target: ScriptTarget.ES5`, `downlevelIteration: true`, `module: ModuleKind.ESNext`, `strict: true`) to compile both `src/m4l/uiEntry.ts` and `src/m4l/lomEntry.ts` + `src/m4l/es5Polyfills.ts` into clean ES5 IIFEs wrapped with explicit top-level Max host functions (`autowatch = 1; inlets = 1; outlets = 1;`, `function paint()`, `function onclick(...)`, etc.).
- Runs `amxdBuilder` to write `m4l/Tonnetz Studio/Tonnetz Studio.amxd`.
- Write concise install instructions in `m4l/Tonnetz Studio/README.md` explaining drag-and-drop into Ableton Live 12 User Library, keyboard Shift-staging, Create MIDI Clip, and Sync toggle.

Run:
```bash
npm run build:m4l
npx vitest run src/m4l/buildM4l.test.ts
```
Observe all tests GREEN!

- [ ] **Step 3: Type-check & commit Task 8**

```bash
npx tsc --noEmit
git add package.json scripts/amxdBuilder.mjs scripts/build-m4l.mjs src/m4l/buildM4l.test.ts "m4l/Tonnetz Studio/"
git commit -m "feat: add reproducible M4L ES5 bundler, .amxd builder, and sandbox tests"
```

---

## Task 9: CI/Vite Config Hardening, Full Verification & GitHub Pages Deploy

**Files:**
- Modify: `vite.config.ts`
- Modify: `.github/workflows/deploy.yml`

- [ ] **Step 1: Exclude `.worktrees/**` in `vite.config.ts` and wire `npm run build:m4l` into `.github/workflows/deploy.yml`**

In `vite.config.ts`, update `test`:
```ts
test: {
  environment: 'jsdom',
  globals: true,
  setupFiles: './src/test/setup.ts',
  css: true,
  exclude: ['node_modules/**', 'dist/**', '.worktrees/**'],
},
```
In `.github/workflows/deploy.yml`, ensure CI verifies both the M4L build and the web app before deploying Pages:
```yaml
      - name: Build Max for Live device
        run: npm run build:m4l

      - name: Run tests
        run: npm test

      - name: Build static site
        run: npm run build
```

- [ ] **Step 2: Run full local verification suite**

Run cleanly in order:
```bash
npm run build:m4l && npm test && npm run build && git status --short
```
Verify:
- `build:m4l` succeeds with zero warnings/errors and produces reproducible artifacts (`git status` clean or only expected committed build artifacts if deterministic).
- `npm test` passes **100% of test files and test cases** with zero skipped tests.
- `npm run build` (`tsc --noEmit && vite build`) exits `0`.

- [ ] **Step 3: Commit CI config, push `main`, and verify GitHub Actions + live URL**

```bash
git add vite.config.ts .github/workflows/deploy.yml
git commit -m "chore: build M4L device in CI and exclude worktrees from Vitest"
git push origin main
gh run list --repo williamthazard/tonnetz --limit 5
gh run watch <RUN_ID> --repo williamthazard/tonnetz --exit-status
curl -sI https://williamthazard.github.io/tonnetz/ | head -n 5
```

Confirm GitHub Actions run status is `success` and `https://williamthazard.github.io/tonnetz/` returns `HTTP/2 200`.
