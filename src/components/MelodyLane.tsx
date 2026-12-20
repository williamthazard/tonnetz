import { useMemo, useState } from 'react';
import { getChordContextAtBeat, type BeatChordContext } from '../music/melody';
import {
  beatToTick16,
  buildStepBeatRanges,
  getTotalBeats,
  tick16ToBeat,
} from '../music/noteEvents';
import { midiToNoteName, normalizePc, voiceMelodyNote } from '../music/tonnetz';
import type {
  EntryMode,
  MelodyGridResolution,
  MelodyNote,
  MelodyStyle,
  OctaveOffset,
  ProgressionStep,
} from '../music/types';

export interface MelodyLaneProps {
  steps: readonly ProgressionStep[];
  melody: readonly MelodyNote[];
  transpose: number;
  progressionOctave: OctaveOffset;
  entryMode: EntryMode;
  melodyGrid: MelodyGridResolution;
  melodyOctave: OctaveOffset;
  melodyStyle: MelodyStyle;
  melodyCursorBeat: number;
  selectedMelodyNoteId: string | null;
  chordsMuted: boolean;
  melodyMuted: boolean;
  playheadBeat: number | null;
  onEntryModeChange: (mode: EntryMode) => void;
  onMelodyGridChange: (grid: MelodyGridResolution) => void;
  onMelodyOctaveChange: (octave: OctaveOffset) => void;
  onMelodyStyleChange: (style: MelodyStyle) => void;
  onSetMelodyCursorBeat: (beat: number) => void;
  onSelectMelodyNote: (noteId: string | null) => void;
  onToggleMelodyNote: (
    startBeat: number,
    midi: number,
    durationBeats?: number,
    velocity?: number
  ) => void;
  onSetMelodyNoteDuration: (noteId: string, durationBeats: number) => void;
  onRemoveMelodyNote: (noteId: string) => void;
  onInsertRest: () => void;
  onGenerateMelody: (style?: MelodyStyle) => void;
  onClearMelody: () => void;
  onToggleChordsMuted: () => void;
  onToggleMelodyMuted: () => void;
}

const PX_PER_BEAT = 96;
const ROW_HEIGHT = 24;
const VISIBLE_SEMITONES = 24;
const OCTAVE_WINDOW_BASES: Record<OctaveOffset, number> = {
  [-1]: 48,
  [0]: 60,
  [1]: 72,
};
const ACCIDENTAL_PCS = new Set([1, 3, 6, 8, 10]);

const GRID_OPTIONS: ReadonlyArray<{ value: MelodyGridResolution; label: string }> = [
  { value: 1, label: '1/4' },
  { value: 0.5, label: '1/8' },
  { value: 0.25, label: '1/16' },
];

const STYLE_OPTIONS: ReadonlyArray<{ value: MelodyStyle; label: string }> = [
  { value: 'lyrical', label: 'Lyrical' },
  { value: 'arpeggio', label: 'Arpeggio' },
  { value: 'syncopated', label: 'Syncopated' },
  { value: 'counterline', label: 'Counterline' },
];

interface GridColumn {
  tick: number;
  startBeat: number;
  durationBeats: number;
  context: BeatChordContext | null;
}

interface PitchRow {
  baseMidi: number;
  basePc: number;
  displayedMidi: number;
  displayedName: string;
  isBlackKey: boolean;
  isOctaveStart: boolean;
}

function shiftOctaveOffset(current: OctaveOffset, delta: -1 | 1): OctaveOffset {
  const next = current + delta;
  if (next <= -1) return -1;
  if (next >= 1) return 1;
  return 0;
}

export function MelodyLane({
  steps,
  melody,
  transpose,
  progressionOctave,
  entryMode,
  melodyGrid,
  melodyOctave,
  melodyStyle,
  melodyCursorBeat,
  selectedMelodyNoteId,
  chordsMuted,
  melodyMuted,
  playheadBeat,
  onEntryModeChange,
  onMelodyGridChange,
  onMelodyOctaveChange,
  onMelodyStyleChange,
  onSetMelodyCursorBeat,
  onSelectMelodyNote,
  onToggleMelodyNote,
  onSetMelodyNoteDuration,
  onRemoveMelodyNote,
  onInsertRest,
  onGenerateMelody,
  onClearMelody,
  onToggleChordsMuted,
  onToggleMelodyMuted,
}: MelodyLaneProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [viewOctave, setViewOctave] = useState<OctaveOffset>(melodyOctave);

  const stepRanges = useMemo(() => buildStepBeatRanges(steps, transpose), [steps, transpose]);
  const totalBeats = useMemo(() => getTotalBeats(steps), [steps]);
  const totalTicks = beatToTick16(totalBeats);
  const totalWidthPx = Math.max(PX_PER_BEAT, Math.round(totalBeats * PX_PER_BEAT));

  const baseLowMidi = OCTAVE_WINDOW_BASES[viewOctave];
  const baseHighMidi = baseLowMidi + VISIBLE_SEMITONES - 1;

  const rows = useMemo<PitchRow[]>(() => {
    const list: PitchRow[] = [];
    for (let baseMidi = baseHighMidi; baseMidi >= baseLowMidi; baseMidi--) {
      const displayedMidi = voiceMelodyNote(baseMidi, transpose, progressionOctave);
      const displayedPc = normalizePc(displayedMidi);
      list.push({
        baseMidi,
        basePc: normalizePc(baseMidi),
        displayedMidi,
        displayedName: midiToNoteName(displayedMidi),
        isBlackKey: ACCIDENTAL_PCS.has(displayedPc),
        isOctaveStart: displayedPc === 0,
      });
    }
    return list;
  }, [baseHighMidi, baseLowMidi, transpose, progressionOctave]);

  const columns = useMemo<GridColumn[]>(() => {
    if (totalTicks <= 0) return [];
    const gridTicks = Math.max(1, beatToTick16(melodyGrid));
    const cols: GridColumn[] = [];
    for (let tick = 0; tick < totalTicks; tick += gridTicks) {
      const startBeat = tick16ToBeat(tick);
      const colTicks = Math.min(gridTicks, totalTicks - tick);
      cols.push({
        tick,
        startBeat,
        durationBeats: tick16ToBeat(colTicks),
        context: getChordContextAtBeat(steps, startBeat, transpose),
      });
    }
    return cols;
  }, [steps, transpose, melodyGrid, totalTicks]);

  const selectedNote = useMemo(
    () => melody.find((n) => n.id === selectedMelodyNoteId) ?? null,
    [melody, selectedMelodyNoteId]
  );

  const visibleNotes = useMemo(
    () => melody.filter((n) => n.midi >= baseLowMidi && n.midi <= baseHighMidi),
    [melody, baseLowMidi, baseHighMidi]
  );

  const outOfRangeCount = melody.length - visibleNotes.length;
  const rangeLabel = `${midiToNoteName(voiceMelodyNote(baseLowMidi, transpose, progressionOctave))}–${midiToNoteName(voiceMelodyNote(baseHighMidi, transpose, progressionOctave))}`;

  const selectedNoteTicks = selectedNote ? beatToTick16(selectedNote.durationBeats) : 0;
  const selectedMaxTicks = selectedNote
    ? Math.max(1, totalTicks - beatToTick16(selectedNote.startBeat))
    : 0;
  const gridStepTicks = Math.max(1, beatToTick16(melodyGrid));

  const handleShiftWindow = (delta: -1 | 1) => {
    const next = shiftOctaveOffset(viewOctave, delta);
    setViewOctave(next);
    onMelodyOctaveChange(next);
  };

  const handleShortenSelected = () => {
    if (!selectedNote) return;
    const nextTicks = Math.max(1, selectedNoteTicks - gridStepTicks);
    onSetMelodyNoteDuration(selectedNote.id, tick16ToBeat(nextTicks));
  };

  const handleExtendSelected = () => {
    if (!selectedNote) return;
    const nextTicks = Math.min(selectedMaxTicks, selectedNoteTicks + gridStepTicks);
    onSetMelodyNoteDuration(selectedNote.id, tick16ToBeat(nextTicks));
  };

  return (
    <section className="melody-lane" aria-label="Melody Lane">
      <div className="melody-lane-header">
        <div className="melody-lane-heading">
          <button
            type="button"
            className="btn btn-ghost btn-sm melody-collapse-btn"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
            <span>Melody Lane ({melody.length})</span>
          </button>
          <span className="melody-cursor-badge">Cursor: {melodyCursorBeat}b</span>
          {outOfRangeCount > 0 && (
            <span className="melody-offscreen-badge">
              {outOfRangeCount} {outOfRangeCount === 1 ? 'note' : 'notes'} outside {rangeLabel}
            </span>
          )}
        </div>

        <div className="melody-mute-group" role="group" aria-label="Track mutes">
          <button
            type="button"
            className={`btn btn-sm ${chordsMuted ? 'btn-muted-on' : ''}`}
            aria-pressed={chordsMuted}
            onClick={onToggleChordsMuted}
          >
            Mute Chords
          </button>
          <button
            type="button"
            className={`btn btn-sm ${melodyMuted ? 'btn-muted-on' : ''}`}
            aria-pressed={melodyMuted}
            onClick={onToggleMelodyMuted}
          >
            Mute Melody
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="melody-toolbar">
            <div className="melody-control-group">
              <span className="melody-control-label">Lattice</span>
              <div className="melody-segmented" role="group" aria-label="Lattice entry mode">
                <button
                  type="button"
                  className={`btn btn-sm ${entryMode === 'chords' ? 'btn-toggle-on' : ''}`}
                  aria-pressed={entryMode === 'chords'}
                  onClick={() => onEntryModeChange('chords')}
                >
                  Chords
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${entryMode === 'melody' ? 'btn-toggle-on' : ''}`}
                  aria-pressed={entryMode === 'melody'}
                  onClick={() => onEntryModeChange('melody')}
                >
                  Melody
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={steps.length === 0}
                onClick={onInsertRest}
                title="Advance melody entry cursor by grid step"
              >
                + Rest
              </button>
            </div>

            <div className="melody-control-group">
              <span className="melody-control-label">Grid</span>
              <div className="melody-segmented" role="group" aria-label="Melody grid resolution">
                {GRID_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`btn btn-sm ${melodyGrid === opt.value ? 'btn-toggle-on' : ''}`}
                    aria-pressed={melodyGrid === opt.value}
                    onClick={() => onMelodyGridChange(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="melody-control-group">
              <span className="melody-control-label">Range</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={viewOctave <= -1}
                onClick={() => handleShiftWindow(-1)}
                aria-label="Shift piano roll down one octave"
              >
                Oct -
              </button>
              <span className="melody-range-label">{rangeLabel}</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={viewOctave >= 1}
                onClick={() => handleShiftWindow(1)}
                aria-label="Shift piano roll up one octave"
              >
                Oct +
              </button>
            </div>

            <div className="melody-control-group">
              <label htmlFor="melody-style-select" className="melody-control-label">
                Melody Style
              </label>
              <select
                id="melody-style-select"
                className="control-select melody-style-select"
                value={melodyStyle}
                onChange={(e) => {
                  const matched = STYLE_OPTIONS.find((opt) => opt.value === e.target.value);
                  if (matched) onMelodyStyleChange(matched.value);
                }}
              >
                {STYLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm btn-accent"
                disabled={steps.length === 0}
                onClick={() => onGenerateMelody(melodyStyle)}
              >
                Generate
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={melody.length === 0}
                onClick={onClearMelody}
              >
                Clear Melody
              </button>
            </div>

            <div className="melody-control-group melody-note-inspector">
              {selectedNote ? (
                <>
                  <span className="melody-selected-readout">
                    {midiToNoteName(
                      voiceMelodyNote(selectedNote.midi, transpose, progressionOctave)
                    )}{' '}
                    ({selectedNote.durationBeats}b)
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={selectedNoteTicks <= 1}
                    onClick={handleShortenSelected}
                    aria-label="Shorten selected melody note"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={selectedNoteTicks >= selectedMaxTicks}
                    onClick={handleExtendSelected}
                    aria-label="Extend selected melody note"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onRemoveMelodyNote(selectedNote.id)}
                    aria-label="Delete selected melody note"
                  >
                    Delete
                  </button>
                </>
              ) : (
                <span className="melody-inspector-hint">
                  Click roll cell to add · click note to edit
                </span>
              )}
            </div>
          </div>

          {steps.length === 0 || totalTicks <= 0 ? (
            <p className="melody-empty">
              Add at least one chord step above to edit or auto-generate a melody.
            </p>
          ) : (
            <div className="melody-roll-scroll">
              <div
                className="melody-roll-inner"
                style={{ width: `${56 + totalWidthPx}px` }}
              >
                <div className="melody-chord-header-row">
                  <div className="melody-pitch-corner">Pitch</div>
                  <div className="melody-chord-bands" style={{ width: `${totalWidthPx}px` }}>
                    {stepRanges.map((range) => (
                      <button
                        key={range.stepId}
                        type="button"
                        data-testid={`melody-chord-band-${range.stepIndex}`}
                        className="melody-chord-band"
                        style={{ width: `${Math.max(24, range.beats * PX_PER_BEAT)}px` }}
                        onClick={() => onSetMelodyCursorBeat(range.startBeat)}
                        title={`Set melody cursor to step ${range.stepIndex + 1} (${range.label})`}
                      >
                        <span className="melody-band-chord">{range.label}</span>
                        <span className="melody-band-beats">{range.beats}b</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="melody-roll-body">
                  <div className="melody-pitch-labels">
                    {rows.map((row) => (
                      <div
                        key={row.baseMidi}
                        data-testid={`melody-row-label-${row.baseMidi}`}
                        className={[
                          'melody-pitch-label',
                          row.isBlackKey ? 'is-black-key' : '',
                          row.isOctaveStart ? 'is-octave-start' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={{ height: `${ROW_HEIGHT}px` }}
                      >
                        {row.displayedName}
                      </div>
                    ))}
                  </div>

                  <div
                    className="melody-grid-canvas"
                    style={{
                      width: `${totalWidthPx}px`,
                      height: `${rows.length * ROW_HEIGHT}px`,
                    }}
                  >
                    {/* Step boundary separators */}
                    {stepRanges.map((range) => (
                      <div
                        key={`sep-${range.stepId}`}
                        className={`melody-step-band-bg ${range.stepIndex % 2 === 1 ? 'is-alt-step' : ''}`}
                        style={{
                          left: `${range.startBeat * PX_PER_BEAT}px`,
                          width: `${range.beats * PX_PER_BEAT}px`,
                        }}
                        aria-hidden="true"
                      />
                    ))}

                    {/* Interactive pitch x beat cells */}
                    {rows.map((row, rowIndex) => (
                      <div
                        key={`row-${row.baseMidi}`}
                        className={`melody-grid-row ${row.isBlackKey ? 'is-black-key' : ''} ${row.isOctaveStart ? 'is-octave-start' : ''}`}
                        style={{
                          top: `${rowIndex * ROW_HEIGHT}px`,
                          height: `${ROW_HEIGHT}px`,
                        }}
                      >
                        {columns.map((col) => {
                          const isChordTone =
                            col.context?.basePitchClasses.includes(row.basePc) ?? false;
                          const isChordRoot = col.context?.baseRootPc === row.basePc;
                          const chordLabel = col.context?.chord.label ?? 'Rest';
                          const cellWidth = Math.max(24, col.durationBeats * PX_PER_BEAT);
                          return (
                            <button
                              key={`${col.tick}-${row.baseMidi}`}
                              type="button"
                              data-testid={`melody-cell-${col.startBeat}-${row.baseMidi}`}
                              className={[
                                'melody-grid-cell',
                                isChordTone ? 'is-chord-tone' : '',
                                isChordRoot ? 'is-chord-root' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              style={{
                                left: `${col.startBeat * PX_PER_BEAT}px`,
                                width: `${cellWidth}px`,
                                height: `${ROW_HEIGHT}px`,
                              }}
                              aria-label={`Toggle ${row.displayedName} at beat ${col.startBeat} (${chordLabel}${isChordRoot ? ', chord root' : isChordTone ? ', chord tone' : ''})`}
                              onClick={() =>
                                onToggleMelodyNote(col.startBeat, row.baseMidi, melodyGrid)
                              }
                            />
                          );
                        })}
                      </div>
                    ))}

                    {/* Existing melody note bars */}
                    {visibleNotes.map((note) => {
                      const rowIndex = baseHighMidi - note.midi;
                      const isSelected = selectedMelodyNoteId === note.id;
                      const noteName = midiToNoteName(
                        voiceMelodyNote(note.midi, transpose, progressionOctave)
                      );
                      return (
                        <button
                          key={note.id}
                          type="button"
                          data-testid={`melody-note-${note.id}`}
                          data-start-beat={String(note.startBeat)}
                          data-duration-beats={String(note.durationBeats)}
                          data-midi={String(note.midi)}
                          className={`melody-note-bar ${isSelected ? 'is-selected' : ''}`}
                          style={{
                            left: `${note.startBeat * PX_PER_BEAT + 1}px`,
                            top: `${rowIndex * ROW_HEIGHT + 2}px`,
                            width: `${Math.max(20, note.durationBeats * PX_PER_BEAT - 2)}px`,
                            height: `${ROW_HEIGHT - 4}px`,
                          }}
                          aria-pressed={isSelected}
                          aria-label={`${noteName} at beat ${note.startBeat}, ${note.durationBeats} beats${isSelected ? ' (selected, click to remove)' : ''}`}
                          onClick={() => {
                            if (isSelected) {
                              onToggleMelodyNote(note.startBeat, note.midi);
                            } else {
                              onSelectMelodyNote(note.id);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Delete' || e.key === 'Backspace') {
                              e.preventDefault();
                              onRemoveMelodyNote(note.id);
                            }
                          }}
                        >
                          {noteName}
                        </button>
                      );
                    })}

                    {/* Step-entry cursor line */}
                    <div
                      data-testid="melody-cursor-line"
                      className="melody-cursor-line"
                      style={{ left: `${melodyCursorBeat * PX_PER_BEAT}px` }}
                      aria-hidden="true"
                    />

                    {/* Live playback playhead line */}
                    {playheadBeat !== null && (
                      <div
                        data-testid="melody-playhead"
                        className="melody-playhead-line"
                        style={{ left: `${playheadBeat * PX_PER_BEAT}px` }}
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
