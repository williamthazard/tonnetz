import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from './scheduler';
import type { SynthEngine } from './synth';
import type { MelodyNote, ProgressionStep } from '../music/types';

function createFakeSynth(options: { includeMelodyMethods?: boolean } = {}) {
  let now = 0;
  const scheduled: Array<{ midiNotes: number[]; startTime: number; durationSec: number; cancelled: boolean }> = [];
  const scheduledMelody: Array<{
    midi: number;
    startTime: number;
    durationSec: number;
    velocity?: number;
    cancelled: boolean;
  }> = [];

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
    ...(options.includeMelodyMethods === false
      ? {}
      : {
          playMelodyNote: vi.fn(),
          scheduleMelodyNote: vi.fn((midi, startTime, durationSec, velocity) => {
            const entry = { midi, startTime, durationSec, velocity, cancelled: false };
            scheduledMelody.push(entry);
            return {
              cancel: () => {
                entry.cancelled = true;
              },
            };
          }),
        }),
    stopAll: vi.fn(),
  };

  return {
    synth,
    scheduled,
    scheduledMelody,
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

  it('schedules fractional steps ([0.75b, 1.25b]), transposed chords + melody, tied notes across boundaries, onPlayheadBeat, and loop wrap', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];
    const playheadBeats: Array<number | null> = [];

    const fractionalSteps: ProgressionStep[] = [
      { id: 'f1', beats: 0.75, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C -> G when transpose=7
      { id: 'f2', beats: 1.25, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // G -> D when transpose=7
    ];
    const melody: MelodyNote[] = [
      { id: 'm0', startBeat: 0, durationBeats: 0.25, midi: 72, velocity: 100 }, // G4 (67) in key of G
      { id: 'm1', startBeat: 0.5, durationBeats: 0.5, midi: 72, velocity: 90 }, // Tied across 0.75b boundary!
      { id: 'm2', startBeat: 1.5, durationBeats: 0.5, midi: 76, velocity: 84 }, // B4 (71) in key of G
    ];

    // 120 BPM => 0.5s per beat; total = 2.0b = 1.0s
    scheduler.start(
      fractionalSteps,
      { bpm: 120, loop: true, octave: 0, transpose: 7, melody },
      {
        onStepChange: (i) => stepChanges.push(i),
        onPlayheadBeat: (b) => playheadBeats.push(b),
        onStop: vi.fn(),
      }
    );

    // At t=0: step 0 transposed to G ([55, 59, 62]) and m0 at 0.02s
    expect(fake.scheduled).toHaveLength(1);
    expect(fake.scheduled[0].midiNotes).toEqual([55, 59, 62]);
    expect(fake.scheduled[0].startTime).toBeCloseTo(0.02, 5);
    expect(fake.scheduled[0].durationSec).toBeCloseTo(0.375, 5);
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(fake.scheduledMelody[0]).toMatchObject({
      midi: 67, // 72 + melodyTransposeShift(7) = 72 - 5 = 67
      velocity: 100,
    });
    expect(fake.scheduledMelody[0].startTime).toBeCloseTo(0.02, 5);
    expect(fake.scheduledMelody[0].durationSec).toBeCloseTo(0.125, 5);
    expect(stepChanges).toEqual([0]);
    expect(playheadBeats).toContain(0);

    // At t=0.20 (lookahead=0.30): m1 at 0.5b (0.27s) schedules and spans past 0.75b (0.395s) to 1.0b (0.52s)
    fake.setTime(0.2);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(2);
    expect(fake.scheduledMelody[1].midi).toBe(67);
    expect(fake.scheduledMelody[1].startTime).toBeCloseTo(0.27, 5);
    expect(fake.scheduledMelody[1].durationSec).toBeCloseTo(0.25, 5);
    expect(fake.scheduledMelody[1].velocity).toBe(90);
    expect(playheadBeats[playheadBeats.length - 1]).toBeCloseTo(0.36, 4);

    // At t=0.32 (lookahead=0.42): step 1 (D = [62, 66, 69]) schedules at 0.395s without cancelling m1
    fake.setTime(0.32);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduled[1].midiNotes).toEqual([62, 66, 69]);
    expect(fake.scheduled[1].startTime).toBeCloseTo(0.395, 5);
    expect(fake.scheduled[1].durationSec).toBeCloseTo(0.625, 5);
    expect(fake.scheduledMelody[1].cancelled).toBe(false);

    // Advance past step 1 onset (0.40s) -> visual step changes to 1
    fake.setTime(0.4);
    vi.advanceTimersByTime(30);
    expect(stepChanges).toEqual([0, 1]);

    // At t=0.70 (lookahead=0.80): m2 at 1.5b (0.77s) schedules
    fake.setTime(0.7);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(3);
    expect(fake.scheduledMelody[2].midi).toBe(71); // 76 - 5
    expect(fake.scheduledMelody[2].startTime).toBeCloseTo(0.77, 5);
    expect(fake.scheduledMelody[2].durationSec).toBeCloseTo(0.25, 5);
    expect(fake.scheduledMelody[2].velocity).toBe(84);

    // At t=0.96 (lookahead=1.06): loop wraps cleanly at 2.0b (1.02s) -> both chord 0 and m0 re-trigger
    fake.setTime(0.96);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(3);
    expect(fake.scheduled[2].startTime).toBeCloseTo(1.02, 5);
    expect(fake.scheduled[2].midiNotes).toEqual([55, 59, 62]);
    expect(fake.scheduledMelody).toHaveLength(4);
    expect(fake.scheduledMelody[3].startTime).toBeCloseTo(1.02, 5);
    expect(fake.scheduledMelody[3].midi).toBe(67);

    // Stop reports null on both callbacks
    scheduler.stop();
    expect(stepChanges[stepChanges.length - 1]).toBeNull();
    expect(playheadBeats[playheadBeats.length - 1]).toBeNull();
  });

  it('honors chordsMuted and melodyMuted including live updateConfig toggles without bursting missed notes', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];
    const playheadBeats: Array<number | null> = [];

    const steps: ProgressionStep[] = [
      { id: 's1', beats: 1, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
      { id: 's2', beats: 1, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
    ];
    const melody: MelodyNote[] = [
      { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
      { id: 'm1', startBeat: 1, durationBeats: 0.5, midi: 74 },
    ];

    // 1. chordsMuted suppresses scheduleChord while visual cues, playhead, and melody continue
    scheduler.start(
      steps,
      { bpm: 120, loop: false, octave: 0, melody, chordsMuted: true, melodyMuted: false },
      {
        onStepChange: (i) => stepChanges.push(i),
        onPlayheadBeat: (b) => playheadBeats.push(b),
        onStop: vi.fn(),
      }
    );
    expect(fake.scheduled).toHaveLength(0);
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(stepChanges).toEqual([0]);
    expect(playheadBeats[0]).toBe(0);

    fake.setTime(0.55);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(0);
    expect(fake.scheduledMelody).toHaveLength(2);
    expect(stepChanges).toEqual([0, 1]);

    scheduler.stop();

    // 2. melodyMuted suppresses scheduleMelodyNote while chords play, and unmuting mid-cycle skips already-passed notes
    const fake2 = createFakeSynth();
    const scheduler2 = new ProgressionScheduler(fake2.synth);
    scheduler2.start(
      steps,
      { bpm: 120, loop: false, octave: 0, melody, chordsMuted: false, melodyMuted: true },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );
    expect(fake2.scheduled).toHaveLength(1);
    expect(fake2.scheduledMelody).toHaveLength(0);

    // Unmute melody at t=0.45 (m0 at beat 0 already passed; m1 at beat 1 [0.52s] is upcoming)
    scheduler2.updateConfig({
      bpm: 120,
      loop: false,
      octave: 0,
      melody,
      chordsMuted: false,
      melodyMuted: false,
    });
    fake2.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake2.scheduled).toHaveLength(2);
    expect(fake2.scheduledMelody).toHaveLength(1);
    expect(fake2.scheduledMelody[0].midi).toBe(74);
    expect(fake2.scheduledMelody[0].startTime).toBeCloseTo(0.52, 5);
  });

  it('remains compatible with SynthEngine stubs that omit optional scheduleMelodyNote', () => {
    const fake = createFakeSynth({ includeMelodyMethods: false });
    const scheduler = new ProgressionScheduler(fake.synth);
    const melody: MelodyNote[] = [{ id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 }];

    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0, melody },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );

    // Chord step 0 + fallback melody note via scheduleChord
    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduled[1].midiNotes).toEqual([72]);
  });

  it('schedules newly added Cycle 0 melody notes via updateConfig after nextMelodyCycle wrapped to 1 without duplicating Cycle 1 beat 0', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const fourBeatSteps: ProgressionStep[] = [
      { id: 's1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
      { id: 's2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
    ];
    const initialMelody: MelodyNote[] = [
      { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
    ];

    // 120 BPM => 0.5s/beat, 4 beats = 2.0s per cycle
    scheduler.start(
      fourBeatSteps,
      { bpm: 120, loop: true, octave: 0, melody: initialMelody },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );

    // Beat 0 of Cycle 0 scheduled at 0.02s; nextMelodyCycle has already wrapped to 1
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(fake.scheduledMelody[0].startTime).toBeCloseTo(0.02, 5);

    // Mid-Cycle 0 (beat 0.96), add a note at beat 2
    fake.setTime(0.5);
    vi.advanceTimersByTime(30);
    scheduler.updateConfig({
      bpm: 120,
      loop: true,
      octave: 0,
      melody: [
        { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
        { id: 'm1', startBeat: 2, durationBeats: 0.5, midi: 76 },
      ],
    });

    // Lookahead reaches beat 2 of Cycle 0 (1.02s)
    fake.setTime(0.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(2);
    expect(fake.scheduledMelody[1].midi).toBe(76);
    expect(fake.scheduledMelody[1].startTime).toBeCloseTo(1.02, 5);

    // Lookahead reaches beat 0 of Cycle 1 (2.02s) -> fires once, no duplicate
    fake.setTime(1.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(3);
    expect(fake.scheduledMelody[2].midi).toBe(72);
    expect(fake.scheduledMelody[2].startTime).toBeCloseTo(2.02, 5);

    // Lookahead reaches beat 2 of Cycle 1 (3.02s)
    fake.setTime(2.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(4);
    expect(fake.scheduledMelody[3].midi).toBe(76);
    expect(fake.scheduledMelody[3].startTime).toBeCloseTo(3.02, 5);
  });

  it('does not duplicate already-scheduled Cycle 1 downbeat when updateConfig edits melody while Cycle 0 playhead is near wrap', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const fourBeatSteps: ProgressionStep[] = [
      { id: 's1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
      { id: 's2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
    ];
    const initialMelody: MelodyNote[] = [
      { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
    ];

    scheduler.start(
      fourBeatSteps,
      { bpm: 120, loop: true, octave: 0, melody: initialMelody },
      { onStepChange: vi.fn(), onStop: vi.fn() }
    );

    // Beat 0 of Cycle 0 scheduled at 0.02s; advance to t=0.95 to schedule step 1 (1.02s) without stall resync
    expect(fake.scheduledMelody).toHaveLength(1);
    fake.setTime(0.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);

    // At t=1.95 (beat 3.86, still activeCycle=0), Cycle 1 beat 0 (2.02s) enters lookahead and is scheduled
    fake.setTime(1.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(2);
    expect(fake.scheduledMelody[1].startTime).toBeCloseTo(2.02, 5);

    // Edit melody while activeCycle is still 0 and Cycle 1 beat 0 is already scheduled
    scheduler.updateConfig({
      bpm: 120,
      loop: true,
      octave: 0,
      melody: [
        { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
        { id: 'm1', startBeat: 2, durationBeats: 0.5, midi: 76 },
      ],
    });

    // Advance past Cycle 1 downbeat -> beat 0 of Cycle 1 must NOT be duplicated
    fake.setTime(2.05);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(2);

    // Beat 2 of Cycle 1 (3.02s) and beat 0 of Cycle 2 (4.02s) schedule normally
    fake.setTime(2.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(3);
    expect(fake.scheduledMelody[2].midi).toBe(76);
    expect(fake.scheduledMelody[2].startTime).toBeCloseTo(3.02, 5);

    fake.setTime(3.95);
    vi.advanceTimersByTime(30);
    expect(fake.scheduledMelody).toHaveLength(4);
    expect(fake.scheduledMelody[3].midi).toBe(72);
    expect(fake.scheduledMelody[3].startTime).toBeCloseTo(4.02, 5);
  });

  it('skips melody scheduling when a stalled non-looping tick arrives at or after sequenceEndTime while still draining visualQueue and stopping', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];
    const onStop = vi.fn();
    const melody: MelodyNote[] = [
      { id: 'm0', startBeat: 0, durationBeats: 0.5, midi: 72 },
      { id: 'm1', startBeat: 2, durationBeats: 0.5, midi: 74 },
    ];

    // TWO_STEPS = 3 beats; 120 BPM => 0.5s/beat; sequenceEndTime = 1.52s
    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0, melody },
      { onStepChange: (i) => stepChanges.push(i), onStop }
    );
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(stepChanges).toEqual([0]);

    // At t=0.45, step 1 (0.52s) schedules and sets sequenceEndBeat=3, while m1 (1.02s) is outside lookahead (0.55s)
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(stepChanges).toEqual([0]);

    // Stalled tick jumps past sequenceEndTime (1.52s)
    fake.setTime(1.6);
    vi.advanceTimersByTime(30);

    expect(fake.synth.scheduleMelodyNote).toHaveBeenCalledTimes(1);
    expect(fake.scheduledMelody).toHaveLength(1);
    expect(stepChanges).toEqual([0, 1, null]);
    expect(scheduler.isRunning()).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
