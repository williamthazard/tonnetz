import { describeTargets } from '../music/chords';
import type { ProgressionStep } from '../music/types';

export interface ProgressionStripProps {
  steps: readonly ProgressionStep[];
  playingStepIndex: number | null;
  onSelectStep: (step: ProgressionStep) => void;
  onCycleBeats: (stepId: string) => void;
  onMoveStep: (index: number, direction: -1 | 1) => void;
  onDuplicateStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onClearAll: () => void;
}

export function ProgressionStrip({
  steps,
  playingStepIndex,
  onSelectStep,
  onCycleBeats,
  onMoveStep,
  onDuplicateStep,
  onRemoveStep,
  onClearAll,
}: ProgressionStripProps) {
  return (
    <div className="progression-strip">
      <div className="progression-header">
        <h2>Progression ({steps.length})</h2>
        {steps.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClearAll}>
            Clear All
          </button>
        )}
      </div>

      {steps.length === 0 ? (
        <p className="progression-empty">
          No chords yet. Click a triangle (or Shift+click multiple triangles) and press{' '}
          <kbd>Enter</kbd> or click <strong>+ Add Chord</strong>.
        </p>
      ) : (
        <ol className="progression-list" role="list">
          {steps.map((step, index) => {
            const chord = describeTargets(step.targets);
            const isPlaying = playingStepIndex === index;
            return (
              <li
                key={step.id}
                className={`step-card ${isPlaying ? 'is-playing' : ''}`}
                data-testid={`step-card-${index}`}
              >
                <div className="step-top">
                  <span className="step-index">{index + 1}</span>
                  <button
                    type="button"
                    className="step-beats-btn"
                    onClick={() => onCycleBeats(step.id)}
                    aria-label={`Change duration of step ${index + 1} (${chord.label}), currently ${step.beats} beats`}
                  >
                    {step.beats}b
                  </button>
                  <button
                    type="button"
                    className="step-remove-btn"
                    onClick={() => onRemoveStep(step.id)}
                    aria-label={`Remove step ${index + 1} (${chord.label})`}
                  >
                    ×
                  </button>
                </div>

                <button
                  type="button"
                  className="step-main-btn"
                  onClick={() => onSelectStep(step)}
                  aria-label={`Audition step ${index + 1}: ${chord.label}`}
                >
                  <span className="step-chord-name">{chord.label}</span>
                  <span className="step-chord-notes">{chord.noteNames.join(' ')}</span>
                </button>

                <div className="step-actions">
                  <button
                    type="button"
                    className="step-mini-btn"
                    disabled={index === 0}
                    onClick={() => onMoveStep(index, -1)}
                    aria-label={`Move step ${index + 1} left`}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="step-mini-btn"
                    onClick={() => onDuplicateStep(step.id)}
                    aria-label={`Duplicate step ${index + 1}`}
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    className="step-mini-btn"
                    disabled={index === steps.length - 1}
                    onClick={() => onMoveStep(index, 1)}
                    aria-label={`Move step ${index + 1} right`}
                  >
                    →
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
