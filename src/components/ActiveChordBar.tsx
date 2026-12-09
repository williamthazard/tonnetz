import type { ChordIdentity } from '../music/types';

export interface ActiveChordBarProps {
  chord: ChordIdentity;
  voicedNotes: readonly string[];
  targetCount: number;
  shiftHeld: boolean;
  onAddChord: () => void;
  onAudition: () => void;
  onClearSelection: () => void;
}

export function ActiveChordBar({
  chord,
  voicedNotes,
  targetCount,
  shiftHeld,
  onAddChord,
  onAudition,
  onClearSelection,
}: ActiveChordBarProps) {
  const hasSelection = targetCount > 0;

  return (
    <div className="active-chord-bar" role="region" aria-label="Active chord selection">
      <div className="chord-readout">
        <button
          type="button"
          className="chord-name-btn"
          onClick={onAudition}
          disabled={!hasSelection}
          aria-label={hasSelection ? `Audition ${chord.label}` : 'No chord selected'}
        >
          <span className="chord-label">{chord.label}</span>
        </button>

        <div className="note-chips" aria-label="Selected notes">
          {voicedNotes.length > 0 ? (
            voicedNotes.map((note, index) => (
              <span
                key={`${note}-${index}`}
                className={`note-chip ${index === 0 && voicedNotes.length > 1 ? 'is-bass' : ''}`}
                title={
                  index === 0 && voicedNotes.length > 1
                    ? 'Bass note (set by first selected triangle or note)'
                    : undefined
                }
              >
                {note}
                {index === 0 && voicedNotes.length > 1 && <span className="bass-tag">bass</span>}
              </span>
            ))
          ) : (
            <span className="chord-hint">
              Click a triangle or note — hold <kbd>Shift</kbd> to stage chords silently (1st click sets bass, plays on release)
            </span>
          )}
        </div>
      </div>

      <div className="active-chord-actions">
        <span className={`shift-indicator ${shiftHeld ? 'is-active' : ''}`}>
          {shiftHeld ? 'Shift held — 1st click sets bass, release to play' : 'Hold Shift to stage chord'}
        </span>

        <button
          type="button"
          className="btn btn-accent"
          onClick={onAddChord}
          disabled={!hasSelection}
        >
          + Add Chord
        </button>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onClearSelection}
          disabled={!hasSelection}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
