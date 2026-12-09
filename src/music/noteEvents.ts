import { describeTargets } from './chords';
import { getTargetRootPc, getTargetsPitchClasses, voiceChord } from './tonnetz';
import type { BeatCount, OctaveOffset, ProgressionStep } from './types';

export interface MidiNoteEvent {
  pitch: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
  label: string;
  stepIndex: number;
}

export interface StepBeatRange {
  stepIndex: number;
  stepId: string;
  startBeat: number;
  endBeat: number;
  beats: BeatCount;
  label: string;
}

export interface StepBeatPosition {
  stepIndex: number;
  beatInStep: number;
}

const DEFAULT_MIDI_VELOCITY = 96;

function getSafeStepBeats(beats: BeatCount): number {
  return typeof beats === 'number' && isFinite(beats) && beats > 0 ? beats : 0;
}

/** Clamps MIDI velocity to 1..127, defaulting non-finite or undefined values to 96. */
export function clampMidiVelocity(velocity?: number): number {
  if (typeof velocity !== 'number' || !isFinite(velocity)) {
    return DEFAULT_MIDI_VELOCITY;
  }
  const rounded = Math.round(velocity);
  if (rounded < 1) return 1;
  if (rounded > 127) return 127;
  return rounded;
}

/** Clamps a MIDI note number into the valid 0..127 integer range. */
export function clampMidiPitch(pitch: number): number {
  if (typeof pitch !== 'number' || !isFinite(pitch)) {
    return 0;
  }
  const rounded = Math.round(pitch);
  if (rounded < 0) return 0;
  if (rounded > 127) return 127;
  return rounded;
}

/** Builds cumulative [startBeat, endBeat) spans and recognized chord labels for each step. */
export function buildStepBeatRanges(steps: readonly ProgressionStep[]): StepBeatRange[] {
  const ranges: StepBeatRange[] = [];
  let cursor = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const duration = getSafeStepBeats(step.beats);
    const startBeat = cursor;
    const endBeat = startBeat + duration;
    ranges.push({
      stepIndex: i,
      stepId: step.id,
      startBeat,
      endBeat,
      beats: step.beats,
      label: describeTargets(step.targets).label,
    });
    cursor = endBeat;
  }

  return ranges;
}

/** Returns total progression duration in quarter-note beats. */
export function getTotalBeats(steps: readonly ProgressionStep[]): number {
  let total = 0;
  for (let i = 0; i < steps.length; i++) {
    total += getSafeStepBeats(steps[i].beats);
  }
  return total;
}

/**
 * Generates sorted beat-timeline MIDI note events across steps while preserving
 * each step's first-selected bass anchor inversion.
 */
export function buildProgressionNoteEvents(
  steps: readonly ProgressionStep[],
  octave: OctaveOffset,
  velocity?: number
): MidiNoteEvent[] {
  const safeVelocity = clampMidiVelocity(velocity);
  const ranges = buildStepBeatRanges(steps);
  const events: MidiNoteEvent[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const range = ranges[i];
    const durationBeats = range.endBeat - range.startBeat;
    if (step.targets.length === 0 || durationBeats <= 0) {
      continue;
    }

    const pcs = getTargetsPitchClasses(step.targets);
    const rootPc = getTargetRootPc(step.targets[0]);
    const pitches = voiceChord(pcs, rootPc, octave);

    for (let j = 0; j < pitches.length; j++) {
      events.push({
        pitch: clampMidiPitch(pitches[j]),
        startBeat: range.startBeat,
        durationBeats,
        velocity: safeVelocity,
        label: range.label,
        stepIndex: range.stepIndex,
      });
    }
  }

  return events;
}

/** Maps a non-negative beat position onto an active step index and intra-step beat offset. */
export function resolveStepAtBeat(
  steps: readonly ProgressionStep[],
  beat: number,
  loop: boolean
): StepBeatPosition | null {
  if (steps.length === 0 || typeof beat !== 'number' || !isFinite(beat) || beat < 0) {
    return null;
  }

  const totalBeats = getTotalBeats(steps);
  if (totalBeats <= 0) {
    return null;
  }

  let targetBeat = beat;
  if (loop) {
    targetBeat = beat % totalBeats;
    if (targetBeat === 0 || targetBeat >= totalBeats) {
      targetBeat = 0;
    }
  } else if (targetBeat >= totalBeats) {
    return null;
  }

  let cursor = 0;
  for (let i = 0; i < steps.length; i++) {
    const duration = getSafeStepBeats(steps[i].beats);
    const startBeat = cursor;
    const endBeat = startBeat + duration;
    if (targetBeat >= startBeat && targetBeat < endBeat) {
      return {
        stepIndex: i,
        beatInStep: targetBeat - startBeat,
      };
    }
    cursor = endBeat;
  }

  return null;
}
