import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from './scheduler';
import type { SynthEngine } from './synth';
import type { ProgressionStep } from '../music/types';

function createFakeSynth() {
  let now = 0;
  const scheduled: Array<{ midiNotes: number[]; startTime: number; durationSec: number; cancelled: boolean }> = [];

  const synth: SynthEngine = {
    ensureReady: vi.fn().mockResolvedValue(true),
    isAvailable: () => true,
    getCurrentTime: () => now,
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn((midiNotes, startTime, durationSec) => {
      const entry = { midiNotes: [...midiNotes], startTime, durationSec, cancelled: false };
      scheduled.push(entry);
      return {
        cancel: () => {
          entry.cancelled = true;
        },
      };
    }),
    stopAll: vi.fn(),
  };

  return {
    synth,
    scheduled,
    setTime: (t: number) => {
      now = t;
    },
  };
}

const TWO_STEPS: ProgressionStep[] = [
  { id: 's1', beats: 1, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
  { id: 's2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // G
];

describe('ProgressionScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules steps at exact AudioContext timestamps and stops at end when loop is false', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];
    const onStop = vi.fn();

    // 120 BPM => 1 beat = 0.5s, 2 beats = 1.0s
    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0 },
      { onStepChange: (i) => stepChanges.push(i), onStop }
    );

    expect(fake.scheduled).toHaveLength(1);
    expect(fake.scheduled[0].startTime).toBeCloseTo(0.02, 4);
    expect(fake.scheduled[0].durationSec).toBeCloseTo(0.5, 4);
    expect(stepChanges).toContain(0);

    // Advance audio clock past 0.45s so lookahead schedules step 2 at 0.52s
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduled[1].startTime).toBeCloseTo(0.52, 4);
    expect(fake.scheduled[1].durationSec).toBeCloseTo(1.0, 4);

    // Advance past step 2 onset
    fake.setTime(0.55);
    vi.advanceTimersByTime(30);
    expect(stepChanges).toContain(1);

    // Advance past end of progression (0.52 + 1.0 = 1.52s)
    fake.setTime(1.55);
    vi.advanceTimersByTime(30);
    expect(scheduler.isRunning()).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(stepChanges[stepChanges.length - 1]).toBeNull();
  });

  it('wraps around cleanly when loop is true and cancels active handles on stop()', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const onStepChange = vi.fn();
    const onStop = vi.fn();

    scheduler.start(TWO_STEPS, { bpm: 120, loop: true, octave: 0 }, { onStepChange, onStop });

    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    fake.setTime(1.48);
    vi.advanceTimersByTime(30);

    // 3rd scheduled chord is looped step 0 at 1.52s
    expect(fake.scheduled).toHaveLength(3);
    expect(fake.scheduled[2].startTime).toBeCloseTo(1.52, 4);

    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);
    // Step 0's first handle (0.02..0.52, endTime 0.77) was pruned before t=1.48
    expect(fake.scheduled[0].cancelled).toBe(false);
    expect(fake.scheduled[1].cancelled).toBe(true);
    expect(fake.scheduled[2].cancelled).toBe(true);
    expect(fake.synth.stopAll).toHaveBeenCalled();
  });

  it('enables looping when loop is toggled ON mid-playback after final step is scheduled', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const onStepChange = vi.fn();
    const onStop = vi.fn();

    scheduler.start(TWO_STEPS, { bpm: 120, loop: false, octave: 0 }, { onStepChange, onStop });

    // Schedule final step (step 1 at 0.52..1.52) with loop off
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);

    // Enable loop before sequenceEndTime (1.52)
    scheduler.updateConfig({ bpm: 120, loop: true, octave: 0 });

    fake.setTime(1.48);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(3);
    expect(fake.scheduled[2].startTime).toBeCloseTo(1.52, 4);

    fake.setTime(1.55);
    vi.advanceTimersByTime(30);
    expect(scheduler.isRunning()).toBe(true);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('resyncs after a timer stall without bursting missed steps', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);

    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: true, octave: 0 },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );
    expect(fake.scheduled).toHaveLength(1);

    // Jump clock far ahead past several missed steps
    fake.setTime(5.0);
    vi.advanceTimersByTime(30);

    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduled[1].startTime).toBeCloseTo(5.02, 4);
  });

  it('falls back to 100 BPM when bpm is non-finite', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);

    scheduler.start(
      TWO_STEPS,
      { bpm: Number.NaN, loop: false, octave: 0 },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );

    expect(fake.scheduled).toHaveLength(1);
    expect(Number.isFinite(fake.scheduled[0].startTime)).toBe(true);
    expect(Number.isFinite(fake.scheduled[0].durationSec)).toBe(true);
    expect(fake.scheduled[0].durationSec).toBeCloseTo(0.6, 4);
  });

  it('does not fire onStepChange at lookahead time before step onset', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];

    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0 },
      { onStepChange: (i) => stepChanges.push(i), onStop: vi.fn() }
    );
    expect(stepChanges).toEqual([0]);

    // At t=0.45, step 1 (onset 0.52) is scheduled via lookahead, but visual cue must wait
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);
    expect(stepChanges).not.toContain(1);

    fake.setTime(0.52);
    vi.advanceTimersByTime(30);
    expect(stepChanges).toContain(1);
  });

  it('guards against re-entrant stop() inside onStepChange', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const onStop = vi.fn();

    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0 },
      {
        onStepChange: (index) => {
          if (index === 1) {
            scheduler.stop();
          }
        },
        onStop,
      }
    );

    // Schedule step 1 at t=0.45
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);

    // Jump past sequenceEndTime (1.52) so visual cue and end-of-sequence occur in same tick
    fake.setTime(1.55);
    vi.advanceTimersByTime(30);

    expect(scheduler.isRunning()).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('does not leave an active interval when stop() is called synchronously inside onStepChange(0)', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const onStop = vi.fn();

    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: true, octave: 0 },
      {
        onStepChange: (index) => {
          if (index === 0) {
            scheduler.stop();
          }
        },
        onStop,
      }
    );

    expect(scheduler.isRunning()).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
    const scheduledCountAtStop = fake.scheduled.length;

    fake.setTime(0.45);
    vi.advanceTimersByTime(100);
    fake.setTime(1.5);
    vi.advanceTimersByTime(100);

    expect(fake.scheduled).toHaveLength(scheduledCountAtStop);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
