import { describeTargets } from './chords';
import {
  clampMidiPitch,
  getTargetRootPc,
  getTargetsPitchClasses,
  midiToNoteName,
  voiceChord,
  voiceMelodyNote,
} from './tonnetz';
import type { BeatCount, MelodyNote, OctaveOffset, ProgressionStep } from './types';

export { clampMidiPitch };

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

export const TICKS_PER_BEAT_16 = 4;
export const MIN_STEP_BEATS = 0.25;
export const MAX_STEP_BEATS = 16;

const MAX_STEP_TICKS_16 = MAX_STEP_BEATS * TICKS_PER_BEAT_16;
const TICK_FLOAT_EPSILON = 1e-9;
const DEFAULT_MIDI_VELOCITY = 96;

function getSafeStepBeats(beats: BeatCount): number {
  return typeof beats === 'number' && isFinite(beats) && beats > 0 ? beats : 0;
}

/** Converts quarter-note beats to rounded 16th-note ticks (`tick16`). */
export function beatToTick16(beat: number): number {
  if (typeof beat !== 'number' || !isFinite(beat)) {
    return 0;
  }
  const tick = Math.round(beat * TICKS_PER_BEAT_16);
  return tick === 0 ? 0 : tick;
}

/** Converts 16th-note ticks (`tick16`) back to quarter-note beats. */
export function tick16ToBeat(tick16: number): number {
  if (typeof tick16 !== 'number' || !isFinite(tick16)) {
    return 0;
  }
  const beat = tick16 / TICKS_PER_BEAT_16;
  return beat === 0 ? 0 : beat;
}

/** Clamps and quantizes a step duration to [0.25, 16] beats in 0.25-beat increments. */
export function sanitizeStepBeats(beats: unknown): BeatCount {
  if (typeof beats !== 'number' || !isFinite(beats)) {
    return 2;
  }
  const clamped = Math.min(MAX_STEP_BEATS, Math.max(MIN_STEP_BEATS, beats));
  const ticks = Math.round(clamped * TICKS_PER_BEAT_16);
  const safeTicks = Math.min(MAX_STEP_TICKS_16, Math.max(1, ticks));
  return tick16ToBeat(safeTicks);
}

/** Validates that a value is a finite step duration in [0.25, 16] quantized to 0.25 beats. */
export function isValidStepBeats(value: unknown): value is BeatCount {
  if (typeof value !== 'number' || !isFinite(value)) {
    return false;
  }
  if (value < MIN_STEP_BEATS || value > MAX_STEP_BEATS) {
    return false;
  }
  const scaled = value * TICKS_PER_BEAT_16;
  return Math.abs(scaled - Math.round(scaled)) < TICK_FLOAT_EPSILON;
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

/** Builds cumulative [startBeat, endBeat) spans and recognized chord labels for each step. */
export function buildStepBeatRanges(
  steps: readonly ProgressionStep[],
  transpose: number = 0
): StepBeatRange[] {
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
      label: describeTargets(step.targets, transpose).label,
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
  velocity?: number,
  transpose: number = 0
): MidiNoteEvent[] {
  const safeVelocity = clampMidiVelocity(velocity);
  const ranges = buildStepBeatRanges(steps, transpose);
  const events: MidiNoteEvent[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const range = ranges[i];
    const durationBeats = range.endBeat - range.startBeat;
    if (step.targets.length === 0 || durationBeats <= 0) {
      continue;
    }

    const pcs = getTargetsPitchClasses(step.targets, transpose);
    const rootPc = getTargetRootPc(step.targets[0], transpose);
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

/**
 * Filters, trims to `[0, totalBeats)`, clamps velocity, voices, and sorts melody note events.
 */
export function buildMelodyNoteEvents(
  melody: readonly MelodyNote[],
  totalBeats: number,
  octave: OctaveOffset,
  velocity: number = DEFAULT_MIDI_VELOCITY,
  transpose: number = 0
): MidiNoteEvent[] {
  if (
    !Array.isArray(melody) ||
    melody.length === 0 ||
    typeof totalBeats !== 'number' ||
    !isFinite(totalBeats) ||
    totalBeats <= 0
  ) {
    return [];
  }

  const defaultVelocity = clampMidiVelocity(velocity);
  const events: MidiNoteEvent[] = [];

  for (let i = 0; i < melody.length; i++) {
    const note = melody[i];
    if (!note || typeof note !== 'object') {
      continue;
    }
    if (
      typeof note.startBeat !== 'number' ||
      !isFinite(note.startBeat) ||
      note.startBeat < 0 ||
      note.startBeat >= totalBeats
    ) {
      continue;
    }
    if (
      typeof note.durationBeats !== 'number' ||
      !isFinite(note.durationBeats) ||
      note.durationBeats <= 0
    ) {
      continue;
    }
    if (typeof note.midi !== 'number' || !isFinite(note.midi)) {
      continue;
    }

    const remainingBeats = totalBeats - note.startBeat;
    const durationBeats =
      note.durationBeats < remainingBeats ? note.durationBeats : remainingBeats;
    if (durationBeats <= TICK_FLOAT_EPSILON) {
      continue;
    }

    const pitch = voiceMelodyNote(note.midi, transpose, octave);
    const noteVelocity =
      typeof note.velocity === 'number' && isFinite(note.velocity)
        ? clampMidiVelocity(note.velocity)
        : defaultVelocity;

    events.push({
      pitch,
      startBeat: note.startBeat === 0 ? 0 : note.startBeat,
      durationBeats,
      velocity: noteVelocity,
      label: midiToNoteName(pitch),
      stepIndex: -1,
    });
  }

  events.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
  return events;
}

/** Maps a non-negative beat position onto an active step index and intra-step beat offset using tick16 math. */
export function resolveStepAtBeat(
  steps: readonly ProgressionStep[],
  beat: number,
  loop: boolean
): StepBeatPosition | null {
  if (steps.length === 0 || typeof beat !== 'number' || !isFinite(beat) || beat < 0) {
    return null;
  }

  let totalTicks = 0;
  const stepTicks: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    const safeBeats = getSafeStepBeats(steps[i].beats);
    const ticks = safeBeats > 0 ? beatToTick16(safeBeats) : 0;
    stepTicks.push(ticks);
    totalTicks += ticks;
  }

  if (totalTicks <= 0) {
    return null;
  }

  const rawBeatTicks = beat * TICKS_PER_BEAT_16;
  const nearestBeatTick = Math.round(rawBeatTicks);
  let targetTicks =
    Math.abs(rawBeatTicks - nearestBeatTick) < TICK_FLOAT_EPSILON
      ? nearestBeatTick
      : rawBeatTicks;

  if (loop) {
    targetTicks = targetTicks % totalTicks;
    const nearestWrapped = Math.round(targetTicks);
    if (Math.abs(targetTicks - nearestWrapped) < TICK_FLOAT_EPSILON) {
      targetTicks = nearestWrapped;
    }
    if (targetTicks === 0 || targetTicks >= totalTicks) {
      targetTicks = 0;
    }
  } else if (targetTicks >= totalTicks) {
    return null;
  }

  let cursorTick = 0;
  for (let i = 0; i < stepTicks.length; i++) {
    const ticks = stepTicks[i];
    const startTick = cursorTick;
    const endTick = startTick + ticks;
    if (targetTicks >= startTick && targetTicks < endTick) {
      const rawBeatInStep = (targetTicks - startTick) / TICKS_PER_BEAT_16;
      const beatInStep =
        Math.abs(rawBeatInStep) < TICK_FLOAT_EPSILON ? 0 : rawBeatInStep;
      return {
        stepIndex: i,
        beatInStep,
      };
    }
    cursorTick = endTick;
  }

  return null;
}
