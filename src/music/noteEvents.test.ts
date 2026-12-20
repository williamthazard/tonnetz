import { describe, expect, it } from 'vitest';
import { STARTER_PRESETS } from './presets';
import type { MelodyNote, ProgressionStep } from './types';
import {
  MAX_STEP_BEATS,
  MIN_STEP_BEATS,
  TICKS_PER_BEAT_16,
  beatToTick16,
  buildMelodyNoteEvents,
  buildProgressionNoteEvents,
  buildStepBeatRanges,
  clampMidiPitch,
  clampMidiVelocity,
  getTotalBeats,
  isValidStepBeats,
  resolveStepAtBeat,
  sanitizeStepBeats,
  tick16ToBeat,
} from './noteEvents';

const cMajorStep: ProgressionStep = {
  id: 'step-c',
  beats: 2,
  targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
};

const eMinorStep: ProgressionStep = {
  id: 'step-em',
  beats: 4,
  targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'm' }],
};

const cmaj7OverEStep: ProgressionStep = {
  id: 'step-cmaj7-e',
  beats: 1,
  targets: [
    { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em first -> E bass anchor
    { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C second
  ],
};

const cmaj7RootStep: ProgressionStep = {
  id: 'step-cmaj7',
  beats: 2,
  targets: [
    { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C first -> C bass anchor
    { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em second
  ],
};

describe('clampMidiVelocity and clampMidiPitch', () => {
  it('defaults undefined, NaN, and Infinity velocities to 96 and clamps to 1..127', () => {
    expect(clampMidiVelocity(undefined)).toBe(96);
    expect(clampMidiVelocity(Number.NaN)).toBe(96);
    expect(clampMidiVelocity(Number.POSITIVE_INFINITY)).toBe(96);
    expect(clampMidiVelocity(Number.NEGATIVE_INFINITY)).toBe(96);

    expect(clampMidiVelocity(0)).toBe(1);
    expect(clampMidiVelocity(-15)).toBe(1);
    expect(clampMidiVelocity(0.4)).toBe(1);
    expect(clampMidiVelocity(1)).toBe(1);

    expect(clampMidiVelocity(96.6)).toBe(97);
    expect(clampMidiVelocity(96.4)).toBe(96);

    expect(clampMidiVelocity(127)).toBe(127);
    expect(clampMidiVelocity(128)).toBe(127);
    expect(clampMidiVelocity(999)).toBe(127);
  });

  it('clamps and rounds MIDI pitches into 0..127', () => {
    expect(clampMidiPitch(-10)).toBe(0);
    expect(clampMidiPitch(0)).toBe(0);
    expect(clampMidiPitch(60.4)).toBe(60);
    expect(clampMidiPitch(60.6)).toBe(61);
    expect(clampMidiPitch(127)).toBe(127);
    expect(clampMidiPitch(145)).toBe(127);
    expect(clampMidiPitch(Number.NaN)).toBe(0);
    expect(clampMidiPitch(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('buildStepBeatRanges and getTotalBeats', () => {
  it('sums cumulative beat ranges across variable step durations', () => {
    const steps: ProgressionStep[] = [cMajorStep, eMinorStep, cmaj7OverEStep];
    const ranges = buildStepBeatRanges(steps);

    expect(ranges).toEqual([
      { stepIndex: 0, stepId: 'step-c', startBeat: 0, endBeat: 2, beats: 2, label: 'C' },
      { stepIndex: 1, stepId: 'step-em', startBeat: 2, endBeat: 6, beats: 4, label: 'Em' },
      { stepIndex: 2, stepId: 'step-cmaj7-e', startBeat: 6, endBeat: 7, beats: 1, label: 'Cmaj7/E' },
    ]);
    expect(getTotalBeats(steps)).toBe(7);
  });

  it('returns empty ranges and 0 beats for an empty progression', () => {
    expect(buildStepBeatRanges([])).toEqual([]);
    expect(getTotalBeats([])).toBe(0);
  });
});

describe('buildProgressionNoteEvents', () => {
  it('preserves first-selected bass-anchor inversion (Em then C vs C then Em)', () => {
    const invertedEvents = buildProgressionNoteEvents([cmaj7OverEStep], 0, 100);
    expect(invertedEvents.map((e) => e.pitch)).toEqual([64, 67, 71, 72]);
    expect(invertedEvents.every((e) => e.label === 'Cmaj7/E')).toBe(true);
    expect(invertedEvents.every((e) => e.startBeat === 0 && e.durationBeats === 1 && e.velocity === 100)).toBe(true);

    const rootPositionEvents = buildProgressionNoteEvents([cmaj7RootStep], 0, 100);
    expect(rootPositionEvents.map((e) => e.pitch)).toEqual([60, 64, 67, 71]);
    expect(rootPositionEvents.every((e) => e.label === 'Cmaj7')).toBe(true);
  });

  it('applies octave offsets +1 and -1 and keeps pitches in 0..127', () => {
    const plusOne = buildProgressionNoteEvents([cmaj7RootStep], 1);
    expect(plusOne.map((e) => e.pitch)).toEqual([72, 76, 79, 83]);
    expect(plusOne.every((e) => e.velocity === 96)).toBe(true);

    const minusOne = buildProgressionNoteEvents([cmaj7RootStep], -1, 200);
    expect(minusOne.map((e) => e.pitch)).toEqual([48, 52, 55, 59]);
    expect(minusOne.every((e) => e.velocity === 127)).toBe(true);

    for (const event of [...plusOne, ...minusOne]) {
      expect(event.pitch).toBeGreaterThanOrEqual(0);
      expect(event.pitch).toBeLessThanOrEqual(127);
    }
  });

  it('handles empty progressions and rest steps with empty targets while advancing beat positions', () => {
    expect(buildProgressionNoteEvents([], 0, 96)).toEqual([]);

    const restThenC: ProgressionStep[] = [
      { id: 'rest-1', beats: 2, targets: [] },
      cMajorStep,
    ];
    const events = buildProgressionNoteEvents(restThenC, 0, 0);
    expect(events).toEqual([
      { pitch: 60, startBeat: 2, durationBeats: 2, velocity: 1, label: 'C', stepIndex: 1 },
      { pitch: 64, startBeat: 2, durationBeats: 2, velocity: 1, label: 'C', stepIndex: 1 },
      { pitch: 67, startBeat: 2, durationBeats: 2, velocity: 1, label: 'C', stepIndex: 1 },
    ]);
  });

  it('emits cumulative beat timings and chord labels for STARTER_PRESETS[0]', () => {
    const events = buildProgressionNoteEvents(STARTER_PRESETS[0].steps, 0, 96);
    const stepStarts = [0, 2, 4, 6];
    const stepLabels = ['Dm7', 'G7', 'Cmaj7', 'Am7'];

    for (let i = 0; i < 4; i++) {
      const stepEvents = events.filter((e) => e.stepIndex === i);
      expect(stepEvents).toHaveLength(4);
      expect(stepEvents[0].startBeat).toBe(stepStarts[i]);
      expect(stepEvents[0].label).toBe(stepLabels[i]);
    }
  });
});

describe('resolveStepAtBeat', () => {
  const twoFourSteps: ProgressionStep[] = [cMajorStep, eMinorStep]; // 2b + 4b = 6b

  it('returns null for empty steps, negative beats, or non-finite beats', () => {
    expect(resolveStepAtBeat([], 0, false)).toBeNull();
    expect(resolveStepAtBeat([], 0, true)).toBeNull();
    expect(resolveStepAtBeat(twoFourSteps, -0.01, false)).toBeNull();
    expect(resolveStepAtBeat(twoFourSteps, -1, true)).toBeNull();
    expect(resolveStepAtBeat(twoFourSteps, Number.NaN, true)).toBeNull();
    expect(resolveStepAtBeat(twoFourSteps, Number.POSITIVE_INFINITY, true)).toBeNull();
  });

  it('resolves non-looped beats and returns null at or past totalBeats', () => {
    expect(resolveStepAtBeat(twoFourSteps, 0, false)).toEqual({ stepIndex: 0, beatInStep: 0 });
    const atOnePointNine = resolveStepAtBeat(twoFourSteps, 1.9, false);
    expect(atOnePointNine?.stepIndex).toBe(0);
    expect(atOnePointNine?.beatInStep).toBeCloseTo(1.9, 6);

    expect(resolveStepAtBeat(twoFourSteps, 2, false)).toEqual({ stepIndex: 1, beatInStep: 0 });
    const atFivePointFive = resolveStepAtBeat(twoFourSteps, 5.5, false);
    expect(atFivePointFive?.stepIndex).toBe(1);
    expect(atFivePointFive?.beatInStep).toBeCloseTo(3.5, 6);

    expect(resolveStepAtBeat(twoFourSteps, 6, false)).toBeNull();
    expect(resolveStepAtBeat(twoFourSteps, 8, false)).toBeNull();
  });

  it('wraps modulo totalBeats when loop is true', () => {
    expect(resolveStepAtBeat(twoFourSteps, 6, true)).toEqual({ stepIndex: 0, beatInStep: 0 });
    expect(resolveStepAtBeat(twoFourSteps, 8, true)).toEqual({ stepIndex: 1, beatInStep: 0 });
    expect(resolveStepAtBeat(twoFourSteps, 14, true)).toEqual({ stepIndex: 1, beatInStep: 0 });

    const wrappedFrac = resolveStepAtBeat(twoFourSteps, 15.5, true);
    expect(wrappedFrac?.stepIndex).toBe(1);
    expect(wrappedFrac?.beatInStep).toBeCloseTo(1.5, 6);
  });
});

describe('16th-tick timing, step beat validation, transposition, and melody events', () => {
  it('converts between beats and 16th ticks and sanitizes/validates step beats', () => {
    expect(TICKS_PER_BEAT_16).toBe(4);
    expect(MIN_STEP_BEATS).toBe(0.25);
    expect(MAX_STEP_BEATS).toBe(16);

    expect(beatToTick16(0.25)).toBe(1);
    expect(beatToTick16(1.5)).toBe(6);
    expect(beatToTick16(0.75)).toBe(3);
    expect(tick16ToBeat(6)).toBe(1.5);

    expect(sanitizeStepBeats(0.33)).toBe(0.25);
    expect(sanitizeStepBeats(0)).toBe(0.25);
    expect(sanitizeStepBeats(-1)).toBe(0.25);
    expect(sanitizeStepBeats(24)).toBe(16);
    expect(sanitizeStepBeats(Number.NaN)).toBe(2);
    expect(sanitizeStepBeats(1.5)).toBe(1.5);

    expect(isValidStepBeats(0.75)).toBe(true);
    expect(isValidStepBeats(0.25)).toBe(true);
    expect(isValidStepBeats(16)).toBe(true);
    expect(isValidStepBeats(0.3)).toBe(false);
    expect(isValidStepBeats(16.25)).toBe(false);
    expect(isValidStepBeats(0)).toBe(false);
    expect(isValidStepBeats(-0.25)).toBe(false);
  });

  it('resolves fractional tick16 step durations and float-drift beats accurately', () => {
    const fractionalSteps: ProgressionStep[] = [
      { id: 'f1', beats: 0.75, targets: cMajorStep.targets },
      { id: 'f2', beats: 1.25, targets: eMinorStep.targets },
      { id: 'f3', beats: 1.5, targets: cmaj7RootStep.targets },
    ];

    expect(getTotalBeats(fractionalSteps)).toBe(3.5);
    expect(resolveStepAtBeat(fractionalSteps, 0, false)).toEqual({ stepIndex: 0, beatInStep: 0 });
    expect(resolveStepAtBeat(fractionalSteps, 0.75, false)).toEqual({ stepIndex: 1, beatInStep: 0 });
    expect(resolveStepAtBeat(fractionalSteps, 2.0, false)).toEqual({ stepIndex: 2, beatInStep: 0 });
    expect(resolveStepAtBeat(fractionalSteps, 3.5, true)).toEqual({ stepIndex: 0, beatInStep: 0 });
    expect(resolveStepAtBeat(fractionalSteps, 4.25, true)).toEqual({ stepIndex: 1, beatInStep: 0 });
    expect(resolveStepAtBeat(fractionalSteps, 3.5, false)).toBeNull();

    const driftMid = resolveStepAtBeat(fractionalSteps, 0.1 + 0.2, false);
    expect(driftMid?.stepIndex).toBe(0);
    expect(driftMid?.beatInStep).toBeCloseTo(0.3, 6);

    expect(resolveStepAtBeat(fractionalSteps, 0.25 * 3, false)).toEqual({
      stepIndex: 1,
      beatInStep: 0,
    });
    expect(resolveStepAtBeat(fractionalSteps, 0.1 + 0.2 + 0.45, false)).toEqual({
      stepIndex: 1,
      beatInStep: 0,
    });
    expect(resolveStepAtBeat(fractionalSteps, 0.7 + 0.7 + 0.6, false)).toEqual({
      stepIndex: 2,
      beatInStep: 0,
    });
    expect(resolveStepAtBeat(fractionalSteps, 0.6 + 0.7 + 0.7, false)).toEqual({
      stepIndex: 2,
      beatInStep: 0,
    });
    expect(resolveStepAtBeat(fractionalSteps, 0.25 * 3 - 1e-15, false)).toEqual({
      stepIndex: 1,
      beatInStep: 0,
    });
  });

  it('transposes buildStepBeatRanges labels and buildProgressionNoteEvents pitches', () => {
    const ranges = buildStepBeatRanges([cmaj7RootStep], 7);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].label).toBe('Gmaj7');

    const events = buildProgressionNoteEvents([cmaj7RootStep], 0, 96, 7);
    expect(events.map((e) => e.pitch)).toEqual([55, 59, 62, 66]);
    expect(events.every((e) => e.label === 'Gmaj7')).toBe(true);
  });

  it('builds, trims, drops out-of-window notes, clamps velocities, and transposes melody events', () => {
    const melody: MelodyNote[] = [
      { id: 'm2', startBeat: 2.5, durationBeats: 2, midi: 64, velocity: 150 },
      { id: 'm4', startBeat: 3.5, durationBeats: 0.5, midi: 72 },
      { id: 'm5', startBeat: 1, durationBeats: 0, midi: 72 },
      { id: 'm6', startBeat: -0.25, durationBeats: 0.5, midi: 72 },
      { id: 'm3', startBeat: 1, durationBeats: 0.5, midi: 67, velocity: 0 },
      { id: 'm1', startBeat: 0, durationBeats: 1, midi: 72 },
    ];

    const events = buildMelodyNoteEvents(melody, 3.5, 0, 96, 7);
    expect(events).toEqual([
      { pitch: 67, startBeat: 0, durationBeats: 1, velocity: 96, label: 'G4', stepIndex: -1 },
      { pitch: 62, startBeat: 1, durationBeats: 0.5, velocity: 1, label: 'D4', stepIndex: -1 },
      { pitch: 59, startBeat: 2.5, durationBeats: 1, velocity: 127, label: 'B3', stepIndex: -1 },
    ]);

    expect(buildMelodyNoteEvents([], 4, 0, 96, 7)).toEqual([]);
    expect(buildMelodyNoteEvents(melody, 0, 0, 96, 7)).toEqual([]);
  });
});
