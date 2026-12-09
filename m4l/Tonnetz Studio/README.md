# Tonnetz Studio — Max for Live 12 MIDI Effect

A native, 100% offline Max for Live 12 MIDI Effect (`Tonnetz Studio.amxd`) combining a compact `169px` Live Device View control bar with a floating resizable `mgraphics` Tonnetz harmonic lattice.

## Installation (Ableton Live 12)

1. Copy the entire `m4l/Tonnetz Studio/` folder into your Ableton User Library:
   - macOS: `~/Music/Ableton/User Library/Presets/MIDI Effects/Max MIDI Effect/Tonnetz Studio/`
   - Windows: `Documents\Ableton\User Library\Presets\MIDI Effects\Max MIDI Effect\Tonnetz Studio\`
   *(Keep `Tonnetz Studio.amxd`, `tonnetz-ui.js`, and `tonnetz-lom.js` in the same folder.)*
2. Drag **`Tonnetz Studio.amxd`** onto any **MIDI Track** before your instrument or hardware External Instrument.
3. Click **Open Lattice** in the device bar to launch the floating Tonnetz lattice window.

## Key Workflows

- **Click to Audition / Double-Click to Quick-Add:** Plain-clicking any Major (`▲`), Minor (`▼`), or pitch vertex node auditions that chord immediately without altering your progression. Double-clicking adds a 2-beat step directly to the progression strip.
- **Shift-Hold Silent Chord Staging:** Hold **Shift** while clicking multiple triangles and/or pitch vertices to build extended voicings and bass-anchor inversions (`selection[0]` sets the lowest bass note, e.g. `Cmaj7/E`). Notes stay silent while Shift is held and sound together when you release **Shift**.
- **Create MIDI Clip (Live Object Model):** Click **Create Clip** (in either the device bar or the lattice window) to scan Session `clip_slots` on the hosting MIDI track, create an exact-length MIDI clip in the first empty slot, and populate all voiced notes.
- **Live Tempo & Toggleable Transport Sync:**
  - **Sync ON (default):** Follows Ableton Live Play/Stop and PPQ beat position (`[plugsync~]`) plus host BPM (`[live.observer tempo]`).
  - **Sync OFF:** Ignores Live transport so you can use the device **Play** button as an independent scratchpad clock at Live’s BPM.
- **Lossless MIDI Thru & Panic:** Incoming MIDI notes/CCs pass straight through untouched; **Panic** immediately flushes any held Tonnetz notes via `[flush]`.
- **`.als` Live Set Persistence:** Progression steps, bass-anchor ordering, velocity, loop, and sync state are automatically stored inside your `.als` set via `[pattr tonnetz_state]`.

## Rebuilding from Source

```bash
npm run build:m4l
```

This deterministically compiles `src/m4l/uiEntry.ts` and `src/m4l/lomEntry.ts` to strict ES5 via Rollup + TypeScript and regenerates `Tonnetz Studio.amxd`.
