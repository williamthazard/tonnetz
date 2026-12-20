import { useEffect, useMemo, useRef, useState } from 'react';
import { describeTargets } from '../music/chords';
import {
  MAX_STEP_BEATS,
  MIN_STEP_BEATS,
  beatToTick16,
  getTotalBeats,
  sanitizeStepBeats,
} from '../music/noteEvents';
import { QUICK_STEP_BEATS, type BeatCount, type ProgressionStep } from '../music/types';

export interface ProgressionStripProps {
  steps: readonly ProgressionStep[];
  transpose?: number;
  playingStepIndex: number | null;
  onSelectStep: (step: ProgressionStep) => void;
  onSetStepBeats: (stepId: string, beats: BeatCount) => void;
  onMoveStep: (index: number, direction: -1 | 1) => void;
  onDuplicateStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onClearAll: () => void;
}

export function ProgressionStrip({
  steps,
  transpose = 0,
  playingStepIndex,
  onSelectStep,
  onSetStepBeats,
  onMoveStep,
  onDuplicateStep,
  onRemoveStep,
  onClearAll,
}: ProgressionStripProps) {
  const [openStepId, setOpenStepId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const totalBeats = useMemo(() => getTotalBeats(steps), [steps]);

  const openStepIndex = useMemo(
    () => (openStepId ? steps.findIndex((s) => s.id === openStepId) : -1),
    [openStepId, steps]
  );
  const openStep = openStepIndex >= 0 ? steps[openStepIndex] : null;

  useEffect(() => {
    if (openStepId && openStepIndex < 0) {
      setOpenStepId(null);
    }
  }, [openStepId, openStepIndex]);

  useEffect(() => {
    if (!openStepId) return;
    popoverRef.current?.focus();
  }, [openStepId]);

  useEffect(() => {
    if (!openStepId) return;

    let sawDownHandled = false;
    let pressedInside = false;

    const activeTrigger = triggerRefs.current.get(openStepId) ?? null;
    const isInsideControl = (target: EventTarget | null) =>
      target instanceof Node &&
      (Boolean(popoverRef.current?.contains(target)) || Boolean(activeTrigger?.contains(target)));

    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      activeTrigger?.focus();
      setOpenStepId(null);
    };

    const handlePointerDownCapture = (event: PointerEvent) => {
      if (isInsideControl(event.target)) {
        pressedInside = true;
        sawDownHandled = false;
        return;
      }
      pressedInside = false;
      sawDownHandled = true;
      setOpenStepId(null);
    };

    const handleMouseDownCapture = (event: MouseEvent) => {
      if (isInsideControl(event.target)) {
        pressedInside = true;
        sawDownHandled = false;
        return;
      }
      if (sawDownHandled) return;
      pressedInside = false;
      sawDownHandled = true;
      setOpenStepId(null);
    };

    const handleClickCapture = (event: MouseEvent) => {
      const wasHandled = sawDownHandled;
      const startedInside = pressedInside;
      sawDownHandled = false;
      pressedInside = false;
      if (wasHandled || startedInside || isInsideControl(event.target)) {
        return;
      }
      setOpenStepId(null);
    };

    window.addEventListener('keydown', handleEscapeCapture, true);
    document.addEventListener('pointerdown', handlePointerDownCapture, true);
    document.addEventListener('mousedown', handleMouseDownCapture, true);
    document.addEventListener('click', handleClickCapture, true);

    return () => {
      window.removeEventListener('keydown', handleEscapeCapture, true);
      document.removeEventListener('pointerdown', handlePointerDownCapture, true);
      document.removeEventListener('mousedown', handleMouseDownCapture, true);
      document.removeEventListener('click', handleClickCapture, true);
    };
  }, [openStepId]);

  const openChord = openStep ? describeTargets(openStep.targets, transpose) : null;
  const openStepTicks = openStep ? beatToTick16(openStep.beats) : 0;

  return (
    <div className="progression-strip">
      <div className="progression-header">
        <div className="progression-title-group">
          <h2>Progression ({steps.length})</h2>
          {steps.length > 0 && (
            <span className="progression-total-beats" data-testid="progression-total-beats">
              {totalBeats}b total
            </span>
          )}
        </div>
        {steps.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClearAll}>
            Clear All
          </button>
        )}
      </div>

      {openStep && openChord && (
        <div
          ref={popoverRef}
          className="step-duration-popover"
          role="dialog"
          aria-label={`Duration for step ${openStepIndex + 1} (${openChord.label})`}
          tabIndex={-1}
        >
          <div className="duration-popover-header">
            <span className="duration-popover-title">
              Step {openStepIndex + 1} ({openChord.label}) Duration
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                triggerRefs.current.get(openStep.id)?.focus();
                setOpenStepId(null);
              }}
              aria-label="Close duration editor"
            >
              ×
            </button>
          </div>

          <div className="duration-chips" role="group" aria-label="Quick durations">
            {QUICK_STEP_BEATS.map((beats) => {
              const isActive = openStepTicks === beatToTick16(beats);
              return (
                <button
                  key={beats}
                  type="button"
                  className={`btn btn-sm duration-chip ${isActive ? 'btn-toggle-on' : ''}`}
                  aria-pressed={isActive}
                  onClick={() => onSetStepBeats(openStep.id, beats)}
                >
                  {beats}b
                </button>
              );
            })}
          </div>

          <div className="duration-steppers">
            <button
              type="button"
              className="btn btn-sm duration-stepper-btn"
              disabled={openStepTicks <= beatToTick16(MIN_STEP_BEATS)}
              onClick={() =>
                onSetStepBeats(openStep.id, sanitizeStepBeats(openStep.beats - 0.25))
              }
              title="Decrease duration by 0.25 beats"
            >
              -0.25b
            </button>
            <span className="duration-readout">{openStep.beats} beats</span>
            <button
              type="button"
              className="btn btn-sm duration-stepper-btn"
              disabled={openStepTicks >= beatToTick16(MAX_STEP_BEATS)}
              onClick={() =>
                onSetStepBeats(openStep.id, sanitizeStepBeats(openStep.beats + 0.25))
              }
              title="Increase duration by 0.25 beats"
            >
              +0.25b
            </button>
          </div>
        </div>
      )}

      {steps.length === 0 ? (
        <p className="progression-empty">
          No chords yet. Click a triangle (or Shift+click multiple triangles) and press{' '}
          <kbd>Enter</kbd> or click <strong>+ Add Chord</strong>.
        </p>
      ) : (
        <ol className="progression-list" role="list">
          {steps.map((step, index) => {
            const chord = describeTargets(step.targets, transpose);
            const isPlaying = playingStepIndex === index;
            const isEditingDuration = openStepId === step.id;
            return (
              <li
                key={step.id}
                className={`step-card ${isPlaying ? 'is-playing' : ''}`}
                data-testid={`step-card-${index}`}
              >
                <div className="step-top">
                  <span className="step-index">{index + 1}</span>
                  <button
                    ref={(el) => {
                      if (el) {
                        triggerRefs.current.set(step.id, el);
                      } else {
                        triggerRefs.current.delete(step.id);
                      }
                    }}
                    type="button"
                    className={`step-beats-btn ${isEditingDuration ? 'is-active' : ''}`}
                    aria-haspopup="dialog"
                    aria-expanded={isEditingDuration}
                    onClick={() =>
                      setOpenStepId((prev) => (prev === step.id ? null : step.id))
                    }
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
