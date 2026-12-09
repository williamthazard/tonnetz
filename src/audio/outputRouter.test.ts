import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from './scheduler';
import type { ScheduledHandle, SynthEngine } from './synth';
import type { ProgressionStep } from '../music/types';
import { CompositeSynth, type MidiOutputEngineLike } from './outputRouter';

function createMockSineSynth(initialTime = 0, available = true) {
  let currentTime = initialTime;
  const scheduled: Array<{
    midiNotes: number[];
    startTime: number;
    durationSec: number;
    cancel: ReturnType<typeof vi.fn>;
  }> = [];

  const synth: SynthEngine = {
    ensureReady: vi.fn().mockResolvedValue(available),
    isAvailable: vi.fn(() => available),
    getCurrentTime: vi.fn(() => currentTime),
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn((midiNotes, startTime, durationSec): ScheduledHandle => {
      const cancel = vi.fn();
      scheduled.push({
        midiNotes: [...midiNotes],
        startTime,
        durationSec,
        cancel,
      });
      return { cancel };
    }),
    stopAll: vi.fn(),
  };

  return {
    synth,
    scheduled,
    setTime: (t: number) => {
      currentTime = t;
    },
  };
}

function createMockMidiEngine() {
  const auditionHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  const scheduledHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];

  const engine: MidiOutputEngineLike = {
    isSupported: vi.fn(() => true),
    playNotes: vi.fn(() => {
      const cancel = vi.fn();
      auditionHandles.push({ cancel });
      return { cancel };
    }),
    scheduleNotes: vi.fn(() => {
      const cancel = vi.fn();
      scheduledHandles.push({ cancel });
      return { cancel };
    }),
    stopAll: vi.fn(),
  };

  return { engine, auditionHandles, scheduledHandles };
}

describe('CompositeSynth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('defaults to sine mode and transparently delegates to sineSynth without touching midiEngine', async () => {
    const sineMock = createMockSineSynth(4.25, true);
    const midiMock = createMockMidiEngine();
    const router = new CompositeSynth(sineMock.synth, midiMock.engine);

    expect(router.getMode()).toBe('sine');
    expect(await router.ensureReady()).toBe(true);
    expect(sineMock.synth.ensureReady).toHaveBeenCalledTimes(1);
    expect(router.isAvailable()).toBe(true);
    expect(router.getCurrentTime()).toBe(4.25);

    router.setVolume(0.6);
    expect(sineMock.synth.setVolume).toHaveBeenCalledWith(0.6);

    // Must preserve exact single-argument call signature for App.test.tsx compatibility
    router.playAudition([60, 64, 67]);
    expect(sineMock.synth.playAudition).toHaveBeenCalledWith([60, 64, 67]);
    expect((sineMock.synth.playAudition as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(1);

    const handle = router.scheduleChord([60, 64, 67], 4.5, 0.75);
    expect(sineMock.synth.scheduleChord).toHaveBeenCalledWith([60, 64, 67], 4.5, 0.75);
    handle.cancel();
    expect(sineMock.scheduled[0].cancel).toHaveBeenCalledTimes(1);

    router.stopAll();
    expect(sineMock.synth.stopAll).toHaveBeenCalledTimes(1);

    expect(midiMock.engine.playNotes).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleNotes).not.toHaveBeenCalled();
    expect(midiMock.engine.stopAll).not.toHaveBeenCalled();
  });

  it('routes exclusively to midiEngine in midi mode with lazy WebAudio and monotonic getNowMs clock', async () => {
    const sineMock = createMockSineSynth(0, false);
    const midiMock = createMockMidiEngine();
    let nowMs = 10_000;
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      mode: 'midi',
      getNowMs: () => nowMs,
    });

    expect(router.getMode()).toBe('midi');
    expect(router.isAvailable()).toBe(true);
    expect(await router.ensureReady()).toBe(true);
    expect(sineMock.synth.ensureReady).not.toHaveBeenCalled();

    expect(router.getCurrentTime()).toBe(10);
    nowMs = 12_500;
    expect(router.getCurrentTime()).toBe(12.5);

    router.playAudition([60, 64, 67], 0.9);
    expect(sineMock.synth.playAudition).not.toHaveBeenCalled();
    expect(midiMock.engine.playNotes).toHaveBeenCalledWith([60, 64, 67], 900);

    // Second audition cancels previous MIDI audition handle before playing
    router.playAudition([62, 65, 69], 0.5);
    expect(midiMock.auditionHandles[0].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.engine.playNotes).toHaveBeenNthCalledWith(2, [62, 65, 69], 500);

    const handle = router.scheduleChord([60, 64, 67], 12.75, 0.8);
    expect(sineMock.synth.scheduleChord).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledWith([60, 64, 67], 250, 800);

    handle.cancel();
    expect(midiMock.scheduledHandles[0].cancel).toHaveBeenCalledTimes(1);

    router.stopAll();
    expect(midiMock.engine.stopAll).toHaveBeenCalledTimes(1);
    expect(sineMock.synth.stopAll).not.toHaveBeenCalled();
  });

  it('bridges monotonic clock offset onto sineSynth.getCurrentTime() in both mode and cancels both handles', async () => {
    const sineMock = createMockSineSynth(12.5, true);
    const midiMock = createMockMidiEngine();
    let nowMs = 50_000;
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      getNowMs: () => nowMs,
    });

    router.setMode('both');
    expect(await router.ensureReady()).toBe(true);
    expect(sineMock.synth.ensureReady).toHaveBeenCalledTimes(1);
    expect(router.getCurrentTime()).toBe(50);

    // lead = 50.25 - 50.0 = 0.25s => sine starts at 12.5 + 0.25 = 12.75 (NOT 50.25)
    const handle = router.scheduleChord([60, 64, 67], 50.25, 0.8);
    expect(sineMock.synth.scheduleChord).toHaveBeenCalledWith([60, 64, 67], 12.75, 0.8);
    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledWith([60, 64, 67], 250, 800);

    // Canceling handle cancels both Sine and MIDI handles
    handle.cancel();
    expect(sineMock.scheduled[0].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.scheduledHandles[0].cancel).toHaveBeenCalledTimes(1);
    // Idempotent second cancel
    handle.cancel();
    expect(sineMock.scheduled[0].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.scheduledHandles[0].cancel).toHaveBeenCalledTimes(1);

    // Play audition hits both engines cleanly
    router.playAudition([64, 67, 71]);
    expect(sineMock.synth.playAudition).toHaveBeenCalledWith([64, 67, 71]);
    expect((sineMock.synth.playAudition as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(1);
    expect(midiMock.engine.playNotes).toHaveBeenCalledWith([64, 67, 71], 900);

    // Clamps negative lead to 0 cleanly
    nowMs = 60_000;
    sineMock.setTime(20.0);
    router.scheduleChord([60, 64, 67], 59.8, 0.5);
    expect(sineMock.synth.scheduleChord).toHaveBeenLastCalledWith([60, 64, 67], 20.0, 0.5);
    expect(midiMock.engine.scheduleNotes).toHaveBeenLastCalledWith([60, 64, 67], 0, 500);

    // stopAll stops both Sine and MIDI
    router.stopAll();
    expect(sineMock.synth.stopAll).toHaveBeenCalledTimes(1);
    expect(midiMock.engine.stopAll).toHaveBeenCalledTimes(1);
  });

  it('drives ProgressionScheduler cleanly in midi mode even when WebAudio is unavailable', async () => {
    const sineMock = createMockSineSynth(0, false);
    const midiMock = createMockMidiEngine();
    let nowMs = 1_000;
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      mode: 'midi',
      getNowMs: () => nowMs,
    });

    const steps: ProgressionStep[] = [
      { id: 's1', beats: 1, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
      { id: 's2', beats: 1, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
    ];
    const scheduler = new ProgressionScheduler(router);
    const onStepChange = vi.fn();
    const onStop = vi.fn();

    expect(await router.ensureReady()).toBe(true);
    scheduler.start(steps, { bpm: 120, loop: false, octave: 0 }, { onStepChange, onStop });

    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledTimes(1);
    expect(midiMock.engine.scheduleNotes).toHaveBeenLastCalledWith([60, 64, 67], 20, 500);

    nowMs = 1_450;
    vi.advanceTimersByTime(30);
    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledTimes(2);
    expect(midiMock.engine.scheduleNotes).toHaveBeenLastCalledWith([55, 59, 62], 70, 500);

    scheduler.stop();
    expect(midiMock.engine.stopAll).toHaveBeenCalled();
    expect(sineMock.synth.scheduleChord).not.toHaveBeenCalled();
  });

  it('silences previously active engine when switching modes after playback', () => {
    const sineMock = createMockSineSynth(0, true);
    const midiMock = createMockMidiEngine();
    const router = new CompositeSynth(sineMock.synth, midiMock.engine);

    // Switching before any playback does not spuriously stopAll
    router.setMode('midi');
    expect(sineMock.synth.stopAll).not.toHaveBeenCalled();

    // Play in midi mode then switch to sine -> stops midiEngine
    router.playAudition([60, 64, 67]);
    router.setMode('sine');
    expect(midiMock.engine.stopAll).toHaveBeenCalledTimes(1);

    // Play in sine mode then switch to midi -> stops sineSynth
    router.playAudition([60, 64, 67]);
    router.setMode('midi');
    expect(sineMock.synth.stopAll).toHaveBeenCalledTimes(1);
  });
});
