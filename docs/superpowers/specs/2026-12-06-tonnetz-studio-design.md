# Tonnetz Studio — Design Specification

**Date:** 2026-12-06
**Status:** Draft for review

## 1. Overview

Tonnetz Studio is a static client-side React web application for building, exploring, and demoing chord progressions on an interactive Euler/Riemann Tonnetz lattice using a WebAudio sine synthesizer. It requires no backend and deploys directly to GitHub Pages.

Users can click triangles (major/minor triads) or vertices (individual notes) to audition sounds, combine multiple triangles and/or notes into richer chords (such as 7ths and 9ths) via **Shift+click** on desktop or **multitouch** on touchscreens, assemble chords into a timed progression, play/loop them with live lattice highlighting, save progressions locally in `localStorage`, and share progressions via URL hash links.

## 2. Global Constraints

- **Stack:** Vite, React 19, TypeScript (`strict: true`), pure CSS with CSS custom properties (no heavy UI/audio/canvas frameworks).
- **Audio:** Native WebAudio API pure sine oscillators (`OscillatorNode` with `type = 'sine'`).
- **Zero Backend:** All persistence uses `localStorage`; sharing uses URL hash encoding (`#p=...`).
- **Deployment:** Static build configured with `base: './'` in `vite.config.ts` and a GitHub Actions workflow (`.github/workflows/deploy.yml`) for GitHub Pages.
- **Testing:** Vitest + React Testing Library + jsdom.
- **Accessibility:** Semantic landmarks (`<header>`, `<main>`, `<footer>`), single `<h1>`, explicit `<label htmlFor>`, keyboard-operable Tonnetz targets (`role="button"`, `tabIndex={0}`, `aria-pressed`, `aria-label`, `:focus-visible`), `aria-live="polite"` status announcements, `prefers-reduced-motion` support, and `>= 24×24px` interactive targets.

## 3. Tonnetz Geometry & Music Theory (`src/music/`)

### 3.1 Axial Lattice (`src/music/tonnetz.ts`)

- Coordinates are axial integers `(u, v)` centered at `(0, 0) = C` (pitch class `0`).
- Pitch class formula: `pc(u, v) = ((7 * u + 4 * v) % 12 + 12) % 12`.
  - `+u` (horizontal right): Perfect 5th (`+7` semitones).
  - `+v` (up-right 60°): Major 3rd (`+4` semitones).
  - `+u, -v` (down-right 60°): Minor 3rd (`+3` semitones).
- Pitch class display labels: `['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']`.
- SVG coordinates (spacing `S = 96`):
  - `x(u, v) = (u + 0.5 * v) * S`
  - `y(u, v) = (-v * (Math.sqrt(3) / 2)) * S`
- Rectangular viewport window: rows `v ∈ {-2, -1, 0, 1, 2}` and all integer `u` where `u + 0.5 * v ∈ [-3.5, 3.5]`. This produces **37 nodes** and **52 complete, unbroken triangles** (26 upward Major, 26 downward Minor), covering all 12 pitch classes and all 24 major/minor triads with C Major at the center. (Only triangles whose three vertices all lie inside the window are rendered.)
- Triangle definitions:
  - **Upward Major (`quality: 'M'`, id `t:${u},${v}:M`):** vertices `(u, v)` (root), `(u+1, v)` (5th), `(u, v+1)` (major 3rd).
  - **Downward Minor (`quality: 'm'`, id `t:${u},${v}:m`):** vertices `(u, v)` (root), `(u+1, v)` (5th), `(u+1, v-1)` (minor 3rd).
  - **Node (`id: n:${u},${v}`):** single pitch class at `(u, v)`.

### 3.2 Voicing (`src/music/tonnetz.ts`)

- `voiceChord(pitchClasses: number[], primaryRoot: number | null, octaveOffset: -1 | 0 | 1): number[]`
- Deduplicates pitch classes (`0..11`).
- Anchors the root (`primaryRoot` if present in the set, otherwise the lowest pitch class) in `[MIDI 53..64]` (`F3..E4`, i.e., `pc >= 5 ? 48 + pc : 60 + pc`), shifted by `octaveOffset * 12`.
- Places all remaining unique pitch classes in compact close position strictly above the anchor within `[anchor + 1, anchor + 11]`, sorted ascending.
- This keeps sine-wave chords in the `~174–660 Hz` sweet spot (clearly audible on laptop speakers without jarring octave jumps between adjacent keys).

### 3.3 Chord Recognition (`src/music/chords.ts`)

- `identifyChord(pitchClasses: number[], preferredRoot?: number | null): ChordIdentity`
- Returns `{ label: string, root: number | null, pitchClasses: number[], noteNames: string[] }`.
- Recognizes:
  - 1 note: pitch class name (e.g., `C`).
  - 2 notes: power chord (`C5` for P5) or interval pair (`C + E`).
  - 3 notes: Major (`C`), Minor (`Cm`), Diminished (`Cdim`), Augmented (`Caug`), `Csus2`, `Csus4`.
  - 4 notes: `Cmaj7`, `Cm7`, `C7`, `Cm(maj7)`, `C6`, `Cm6`, `Cdim7`, `Cm7b5`, `Cadd9`, `Cm(add9)`, `C7sus4`.
  - 5 notes: `Cmaj9`, `Cm9`, `C9`, `C6/9`.
- Root disambiguation: when multiple interpretations match (e.g., `{A, C, E, G}` matches both `Am7` and `C6`), prefer `preferredRoot` (derived from the first selected item's root), then prefer standard 7th chords over 6th chords.
- Fallback for unrecognized clusters: dot-separated unique note names (e.g., `C · E · G · F#`).

### 3.4 Starter Presets (`src/music/presets.ts`)

Four built-in read-only presets demonstrating both triads and paired-triangle extended chords:
1. **Jazz ii–V–I (7ths):** `Dm7` (`Dm▼ + F▲`), `G7` (`G▲ + F node`), `Cmaj7` (`C▲ + Em▼`), `Am7` (`Am▼ + C▲`).
2. **Pop I–V–vi–IV:** `C`, `G`, `Am`, `F`.
3. **Dreamy Maj7 Drift:** `Cmaj7` (`C▲ + Em▼`), `Fmaj7` (`F▲ + Am▼`), `Em7` (`Em▼ + G▲`), `Am7` (`Am▼ + C▲`).
4. **Neo-Riemannian Hexatonic:** `C`, `Ab`, `E`, `C` (tracing an equilateral loop on the Tonnetz).

## 4. Interaction Model & UI (`src/components/`)

### 4.1 Multi-Select Chord Building (`TonnetzGrid.tsx`)

- `ActiveSelection` holds an ordered list of selected targets (`SelectionTarget[]`: triangles and/or nodes). Its first target supplies `preferredRoot`.
- **Desktop mouse (`pointerType === 'mouse'`):**
  - Plain click: replaces `ActiveSelection` with `[target]` and immediately auditions the chord. Does **not** alter the progression.
  - **Shift + click:** stages a fresh chord silently while `Shift` is held (the first click starts a fresh selection without playing intermediate triangles, and additional clicks toggle extra triangles/nodes silently); releasing `Shift` sounds the combined chord all at once. Holding `Shift` displays a subtle status badge (`Shift held — click silently, release to play`).
  - Double-click (without Shift) on a single target: appends that single triangle/node chord directly to the progression.
- **Touchscreen / Pen (`pointerType !== 'mouse'`):**
  - Tracks currently pressed pointers in `activePointers: Map<number, SelectionTarget>` with `touch-action: none` on the SVG lattice.
  - First finger down (`activePointers.size === 0`): starts a fresh selection `[target]` and auditions.
  - Additional finger(s) down while holding (`activePointers.size > 0`): layers `target` into `ActiveSelection` and auditions the combined chord live.
  - Lifting fingers (`pointerUp` / `pointerCancel`): removes `pointerId` from `activePointers` **without** removing from `ActiveSelection`. The combined chord remains latched after all fingers lift so the user can tap `+ Add Chord` reliably even with staggered finger releases.
- **Keyboard on SVG targets:** `Enter` / `Space` selects (or with `Shift`, toggles in `ActiveSelection`). Global shortcuts (disabled while typing in form inputs): `Enter` adds active chord to progression, `Escape` clears selection / stops playback, `Space` toggles Play/Stop.
- **Window blur safety:** `blur` resets `shiftHeld` to `false` and clears `activePointers`.

### 4.2 Harmonic Path Overlay & Visual States

- Triangles render distinct subtle tints for Major (`▲`) vs Minor (`▼`), clear hover outlines, bright accent fill when in `ActiveSelection`, and a pulsing playback highlight when sounding during progression playback.
- Nodes sit cleanly at lattice intersections with adequate spacing so triangle interiors remain large, unambiguous click/touch targets.
- For the current progression, each step's visual centroid (average of its constituent triangle/node centers) is connected by a subtle SVG polyline with numbered step badges, visually tracing the harmonic trajectory across the lattice.

### 4.3 Layout & Components

- **`HeaderBar.tsx` (`<header>`):** App `<h1>` title ("Tonnetz Studio"), preset/saved progression `<select>`, editable progression title input, `Save`, `New`, `Delete` (for user-saved items), and `Copy Link` button with `aria-live="polite"` toast feedback.
- **`TonnetzGrid.tsx` + `ActiveChordBar.tsx` (`<main>`):**
  - Responsive SVG Tonnetz taking the primary viewport space.
  - Floating `ActiveChordBar` showing recognized chord name, constituent note chips, `+ Add Chord` (`Enter`), `Clear` (`Esc`), and Shift-layer hint.
- **`TransportBar.tsx` + `ProgressionStrip.tsx` (`<footer>` dock):**
  - Transport: `Play / Stop` (`Space`), `Loop` toggle (`aria-pressed`), `BPM` range/number control (`40–200`), `Volume` slider (`0–100%`), `Octave` segmented control (`-1 / 0 / +1`).
  - Progression Strip: horizontal scrollable ordered list of chord cards displaying step number, chord label, beat length cycler (`1 / 2 / 4` beats), click-to-audition (also selects its tiles on the lattice), move left/right buttons, duplicate, remove (`×`), and `Clear All`.

## 5. WebAudio Engine (`src/audio/`)

### 5.1 Sine Synthesizer (`src/audio/synth.ts`)

- Lazy-initializes `AudioContext` on first user interaction; calls `ctx.resume()` when `state === 'suspended'`.
- Signal chain: per-note `OscillatorNode('sine')` → per-note `GainNode` → `masterGain` → `DynamicsCompressorNode` (`threshold: -12, knee: 18, ratio: 6`) → `ctx.destination`.
- Envelope: `15ms` attack (`0.0001 → voiceGain`), sustain, `180ms` release (`→ 0.0001`), then stop & disconnect nodes cleanly.
- Polyphony normalization: `voiceGain = 0.45 / Math.sqrt(Math.max(1, midiNotes.length))`.
- `playAudition(midiNotes, durationSec = 0.9)`: smoothly fades out any prior audition chord over `40ms` before sounding the new chord.
- `scheduleChord(midiNotes, startTime, durationSec)`: schedules note onset and release at exact `AudioContext` clock timestamps, returning a cancel handle for instant Stop.

### 5.2 Lookahead Scheduler (`src/audio/scheduler.ts`)

- Uses `setInterval` (`25ms` tick) with a `100ms` lookahead window against `AudioContext.currentTime` to schedule progression steps accurately regardless of main-thread jitter.
- Step duration in seconds: `(step.beats * 60) / bpm`.
- Synchronizes visual highlight updates with scheduled start times (`requestAnimationFrame` / audio-clock check) and emits `onStepChange(index | null)` and `onStop()`.
- Supports looping and stops cleanly (cancelling scheduled nodes and fading out active voices) on Stop or progression edit that removes the playing step.

## 6. Persistence & URL Sharing (`src/storage/progressions.ts`)

- **`localStorage` key:** `tonnetz-studio:v1:saved` storing `{ version: 1, progressions: SavedProgression[] }`.
- **URL Hash Codec:** `#p=<base64url>` encoding compact JSON `{ v: 1, n: name, b: bpm, o: octave, s: steps }` where each step is encoded minimally (`t` triangle coords, `n` node coords, `d` beats).
- **Load Priority on Startup:**
  1. Valid `#p=...` URL hash (if present and passes schema validation).
  2. Otherwise, first built-in starter preset (*Jazz ii–V–I (7ths)*).
- **Validation & Error Handling:**
  - Strict schema validation rejects out-of-range coordinates, invalid BPM/beats/octave, or malformed JSON/base64 without throwing.
  - Invalid `#p=...` hash or corrupted `localStorage` falls back safely to defaults and displays a dismissible inline notice.
  - If `AudioContext` is unavailable or fails to initialize, the UI remains fully interactive with a non-blocking audio notice.

## 7. Testing & Deployment

- **Unit Tests (Vitest):**
  - `tonnetz.test.ts`: axial pitch-class calculation, 37-node / 52-triangle lattice completeness (all 24 triads present), MIDI voicing range & deduplication.
  - `chords.test.ts`: single notes, dyads, triads, paired-triangle 7th/9th chords (`Cmaj7`, `Cm7`, `Am7`/`C6` root preference, `C7`, `Cmaj9`, `m7b5`, `dim7`, `add9`), unknown cluster fallback.
  - `progressions.test.ts`: `localStorage` save/load/delete, corrupted JSON fallback, URL hash encode/decode round-trip, malformed hash rejection.
  - `synth.test.ts` & `scheduler.test.ts`: mocked `AudioContext` verifying sine oscillator creation, polyphony gain scaling, lookahead timing, loop wrap-around, and clean Stop cancellation.
- **Component Tests (React Testing Library):**
  - `TonnetzGrid.test.tsx`: plain click replaces selection, Shift+click layers two triangles into `Cmaj7` and toggles off on second Shift+click, multitouch latch preserves 2-triangle chord across staggered `pointerUp` events, `blur` resets `shiftHeld`.
  - `App.test.tsx`: end-to-end flow — select chord, Shift-layer 4-note chord, add to progression, edit beat duration, save to `localStorage`, reload preset.
- **GitHub Pages Deployment:**
  - `vite.config.ts` sets `base: './'`.
  - `.github/workflows/deploy.yml` runs `npm ci`, `npm test`, `npm run build`, and deploys `dist/` via `actions/upload-pages-artifact` + `actions/deploy-pages` on push to `main`.
