# Tonnetz Studio — Max for Live 12 MIDI Effect

A native, 100% offline Max for Live 12 MIDI Effect (`Tonnetz Studio.amxd`) combining a compact `480×169` Live Device View control bar with a floating resizable `mgraphics` harmonic lattice and chord-aligned Melody Roll.

## Installation (Ableton Live 12)

1. Copy the entire `m4l/Tonnetz Studio/` folder into your Ableton User Library:
   - macOS: `~/Music/Ableton/User Library/Presets/MIDI Effects/Max MIDI Effect/Tonnetz Studio/`
   - Windows: `Documents\Ableton\User Library\Presets\MIDI Effects\Max MIDI Effect\Tonnetz Studio\`
   *(Keep `Tonnetz Studio.amxd`, `tonnetz-ui.js`, and `tonnetz-lom.js` in the same folder.)*
2. Drag **`Tonnetz Studio.amxd`** onto any **MIDI Track** before your instrument or hardware External Instrument.
3. Click **Open Lattice** in the device bar to launch the floating Tonnetz & Melody Roll window.

## Key Workflows

- **Click to Audition / Double-Click to Quick-Add:** Plain-clicking any Major (`▲`), Minor (`▼`), or pitch vertex node auditions that chord immediately without altering your progression. Double-clicking adds a 2-beat step directly to the progression strip.
- **Shift-Hold Silent Chord Staging:** Hold **Shift** while clicking multiple triangles and/or pitch vertices to build extended voicings and bass-anchor inversions (`selection[0]` sets the lowest bass note, e.g. `Cmaj7/E`). Notes stay silent while Shift is held and sound together when you release **Shift**.
- **Key Transpose (`C..B`):** Select any key center from the inline **Key** menu (`C..B`) or use `< Key >` in the floating header. The lattice center rotates to the selected key while keeping progression chord voicings and melody intervals locked across all 12 keys.
- **Flexible 16th-Beat Step Timing (`0.25..16` beats):** Adjust any step card duration in `0.25`-beat (16th-note) increments using `-` / `+` steppers or cycle common lengths (`0.5`–`8` beats). Both Ableton Sync (`[plugsync~]` 16th-tick scaling) and standalone playback (`tick16_step`) stay quantized to exact 16th-note ticks.
- **Dual-View Editor (`Lat | Split | Mel`) & Melody Roll:** Switch between **Lattice**, **Split** (Lattice + Melody Roll), and **Melody Roll** views. Edit notes directly on the chord-tone-shaded Piano Roll, or switch lattice entry mode to **Mel** to enter melody pitches from Tonnetz vertices (`+Rest` advances the cursor by the active `1/4`, `1/8`, or `1/16` grid).
- **Seeded Auto-Generate Melody & Undo/Redo:** Cycle across `Lyrical`, `Arp`, `Syncop`, and `Counter` styles and click **Gen** to generate editable chord-aligned melodies over any progression, with full **Undo / Redo** support.
- **Clip Target (`All / Chords / Melody`) & Live Track Mutes:** Choose **All**, **Chords**, or **Melody** in the inline **Clip Target** selector before clicking **Create Clip** to populate the first empty Session `clip_slot` via Live Object Model (`tonnetz-lom.js`). Toggle **Chd Mute** / **Mel Mute** live without interrupting transport.
- **Live Tempo & Toggleable Transport Sync:**
  - **Sync ON (default):** Follows Ableton Live Play/Stop and 16th-tick PPQ position (`[plugsync~]`) plus host BPM (`[live.observer tempo]`).
  - **Sync OFF:** Ignores Live transport so you can use the device **Play** button as an independent 16th-tick scratchpad clock at Live’s BPM.
- **Lossless MIDI Thru & Panic:** Incoming MIDI notes/CCs pass straight through untouched; **Panic** immediately flushes any held Tonnetz chord and melody notes via `[flush]`.
- **`.als` Live Set Persistence (`v1` & `v2`):** Progression steps, fractional durations, key transposition, melody notes, clip target, mute states, bass-anchor ordering, velocity, loop, and sync state are automatically stored inside your `.als` set via `[pattr tonnetz_state]` (with full backwards compatibility for `v1` sets).

## Rebuilding from Source

```bash
npm run build:m4l
```

This deterministically compiles `src/m4l/uiEntry.ts` and `src/m4l/lomEntry.ts` to strict ES5 via Rollup + TypeScript and regenerates `Tonnetz Studio.amxd`.
