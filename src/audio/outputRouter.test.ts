import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from './scheduler';
import type { ScheduledHandle, SynthEngine } from './synth';
import type { ProgressionStep } from '../music/types';
import { CompositeSynth, type MidiOutputEngineLike } from './outputRouter';

interface MockSineOptions {
  initialTime?: number;
  available?: boolean;
  ensureReadyResult?: boolean;
  throwWhenUnavailable?: boolean;
}

function createMockSineSynth(
  initialTimeOrOptions: number | MockSineOptions = 0,
  availableArg = true
) {
  const options: MockSineOptions =
    typeof initialTimeOrOptions === 'number'
      ? { initialTime: initialTimeOrOptions, available: availableArg }
      : initialTimeOrOptions;
  let currentTime = options.initialTime ?? 0;
  const available = options.available ?? true;
  const ensureReadyResult = options.ensureReadyResult ?? available;
  const throwWhenUnavailable = options.throwWhenUnavailable ?? false;
  const scheduled: Array<{
    midiNotes: number[];
    startTime: number;
    durationSec: number;
    cancel: ReturnType<typeof vi.fn>;
  }> = [];
  const scheduledMelody: Array<{
    midi: number;
    startTime: number;
    durationSec: number;
    velocity?: number;
    cancel: ReturnType<typeof vi.fn>;
  }> = [];

  const synth: SynthEngine = {
    ensureReady: vi.fn().mockResolvedValue(ensureReadyResult),
    isAvailable: vi.fn(() => available),
    getCurrentTime: vi.fn(() => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
      return currentTime;
    }),
    setVolume: vi.fn(),
    playAudition: vi.fn(() => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
    }),
    scheduleChord: vi.fn((midiNotes, startTime, durationSec): ScheduledHandle => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
      const cancel = vi.fn();
      scheduled.push({
        midiNotes: [...midiNotes],
        startTime,
        durationSec,
        cancel,
      });
      return { cancel };
    }),
    playMelodyNote: vi.fn(() => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
    }),
    scheduleMelodyNote: vi.fn((midi, startTime, durationSec, velocity): ScheduledHandle => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
      const cancel = vi.fn();
      scheduledMelody.push({
        midi,
        startTime,
        durationSec,
        velocity,
        cancel,
      });
      return { cancel };
    }),
    stopAll: vi.fn(() => {
      if (throwWhenUnavailable && !available) {
        throw new Error('WebAudio unavailable');
      }
    }),
  };

  return {
    synth,
    scheduled,
    scheduledMelody,
    setTime: (t: number) => {
      currentTime = t;
    },
  };
}

interface MockMidiEngineOptions {
  supported?: boolean;
  hasSelectedPort?: boolean;
  useSnapshotOnly?: boolean;
  connectionState?: 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'denied';
  selectedPortId?: string | null;
  channel?: number;
  melodyChannel?: number | null;
  includeMelodyMethods?: boolean;
}

function createMockMidiEngine(options: MockMidiEngineOptions = {}) {
  const auditionHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  const scheduledHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  const melodyAuditionHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  const melodyScheduledHandles: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  const supported = options.supported ?? true;
  const hasPort = options.hasSelectedPort ?? true;
  const selectedPortId =
    options.selectedPortId !== undefined ? options.selectedPortId : hasPort ? 'p1' : null;
  const connectionState =
    options.connectionState ?? (!supported ? 'unsupported' : hasPort ? 'connected' : 'disconnected');
  const includeSnapshot = options.useSnapshotOnly || options.melodyChannel !== undefined || options.channel !== undefined;

  const engine: MidiOutputEngineLike = {
    isSupported: vi.fn(() => supported),
    ...(includeSnapshot
      ? {
          getSnapshot: vi.fn(() => ({
            supported,
            connectionState,
            selectedPortId,
            ...(options.channel !== undefined ? { channel: options.channel } : {}),
            ...(options.melodyChannel !== undefined ? { melodyChannel: options.melodyChannel } : {}),
          })),
        }
      : {}),
    ...(!options.useSnapshotOnly
      ? {
          hasSelectedPort: vi.fn(() => hasPort),
        }
      : {}),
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
    ...(options.includeMelodyMethods
      ? {
          playMelodyNote: vi.fn(() => {
            const cancel = vi.fn();
            melodyAuditionHandles.push({ cancel });
            return { cancel };
          }),
          scheduleMelodyNote: vi.fn(() => {
            const cancel = vi.fn();
            melodyScheduledHandles.push({ cancel });
            return { cancel };
          }),
        }
      : {}),
    stopAll: vi.fn(),
  };

  return {
    engine,
    auditionHandles,
    scheduledHandles,
    melodyAuditionHandles,
    melodyScheduledHandles,
  };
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

  it('reflects midi support in isAvailable() when in midi mode', async () => {
    const sineMock = createMockSineSynth({ available: true });
    const unsupportedMidi = createMockMidiEngine({ supported: false, hasSelectedPort: false });
    const router = new CompositeSynth(sineMock.synth, unsupportedMidi.engine, { mode: 'midi' });

    expect(router.isAvailable()).toBe(false);
    expect(await router.ensureReady()).toBe(true);
    expect(sineMock.synth.ensureReady).not.toHaveBeenCalled();
  });

  it('succeeds in both mode when sine fails ensureReady() if a MIDI output port is connected and skips unavailable sine calls', async () => {
    const sineMock = createMockSineSynth({
      available: false,
      ensureReadyResult: false,
      throwWhenUnavailable: true,
    });
    const midiMock = createMockMidiEngine({ supported: true, hasSelectedPort: true });
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      mode: 'both',
      getNowMs: () => 2_000,
    });

    expect(await router.ensureReady()).toBe(true);
    expect(router.isAvailable()).toBe(true);

    expect(() => router.playAudition([60, 64, 67], 0.5)).not.toThrow();
    expect(sineMock.synth.playAudition).not.toHaveBeenCalled();
    expect(midiMock.engine.playNotes).toHaveBeenCalledWith([60, 64, 67], 500);

    const handle = router.scheduleChord([60, 64, 67], 2.25, 0.6);
    expect(sineMock.synth.scheduleChord).not.toHaveBeenCalled();
    expect(sineMock.synth.getCurrentTime).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledWith([60, 64, 67], 250, 600);

    handle.cancel();
    expect(midiMock.scheduledHandles[0].cancel).toHaveBeenCalledTimes(1);
    expect(() => router.stopAll()).not.toThrow();
    expect(midiMock.engine.stopAll).toHaveBeenCalledTimes(1);
  });

  it('succeeds in both mode when sine is blocked on autoplay (available=true, ensureReady=false) and MIDI port is connected via getSnapshot fallback', async () => {
    const sineMock = createMockSineSynth({ available: true, ensureReadyResult: false });
    const midiMock = createMockMidiEngine({
      supported: true,
      useSnapshotOnly: true,
      connectionState: 'connected',
      selectedPortId: 'p2',
    });
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, { mode: 'both' });

    expect(await router.ensureReady()).toBe(true);
    expect(router.isAvailable()).toBe(true);
  });

  it('returns false from ensureReady() in both mode when sine fails AND no MIDI port is connected, matching sineSynth.isAvailable()', async () => {
    const unavailableSine = createMockSineSynth({ available: false, ensureReadyResult: false });
    const disconnectedMidi = createMockMidiEngine({ supported: true, hasSelectedPort: false });
    const unavailableRouter = new CompositeSynth(unavailableSine.synth, disconnectedMidi.engine, {
      mode: 'both',
    });

    expect(await unavailableRouter.ensureReady()).toBe(false);
    expect(unavailableRouter.isAvailable()).toBe(false);

    const blockedSine = createMockSineSynth({ available: true, ensureReadyResult: false });
    const snapshotDisconnectedMidi = createMockMidiEngine({
      supported: true,
      useSnapshotOnly: true,
      connectionState: 'connected',
      selectedPortId: null,
    });
    const blockedRouter = new CompositeSynth(blockedSine.synth, snapshotDisconnectedMidi.engine, {
      mode: 'both',
    });

    expect(await blockedRouter.ensureReady()).toBe(false);
    expect(blockedRouter.isAvailable()).toBe(true);
  });

  it('forwards playMelodyNote and scheduleMelodyNote transparently to sineSynth in sine mode without touching midiEngine', () => {
    const sineMock = createMockSineSynth(4.25, true);
    const midiMock = createMockMidiEngine({ melodyChannel: 2, includeMelodyMethods: true });
    const router = new CompositeSynth(sineMock.synth, midiMock.engine);

    router.playMelodyNote(72);
    expect(sineMock.synth.playMelodyNote).toHaveBeenCalledWith(72);
    expect((sineMock.synth.playMelodyNote as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(1);

    router.playMelodyNote(74, 0.45, 96);
    expect(sineMock.synth.playMelodyNote).toHaveBeenNthCalledWith(2, 74, 0.45, 96);

    const handle = router.scheduleMelodyNote(72, 4.5, 0.5, 96);
    expect(sineMock.synth.scheduleMelodyNote).toHaveBeenCalledWith(72, 4.5, 0.5, 96);
    handle.cancel();
    expect(sineMock.scheduledMelody[0].cancel).toHaveBeenCalledTimes(1);

    expect(midiMock.engine.playNotes).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleNotes).not.toHaveBeenCalled();
    expect(midiMock.engine.playMelodyNote).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleMelodyNote).not.toHaveBeenCalled();
  });

  it('routes melody notes exclusively to midiEngine on melodyChannel in midi mode and cancels cleanly', async () => {
    // 1. Mock midiEngine with playNotes/scheduleNotes + getSnapshot({ melodyChannel: 2 })
    const sineMock = createMockSineSynth(0, false);
    const midiMock = createMockMidiEngine({ channel: 1, melodyChannel: 2 });
    let nowMs = 12_500;
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      mode: 'midi',
      getNowMs: () => nowMs,
    });

    expect(await router.ensureReady()).toBe(true);
    expect(sineMock.synth.ensureReady).not.toHaveBeenCalled();

    // Chord audition handle stays independent from melody audition handle
    router.playAudition([60, 64, 67], 0.9);
    router.playMelodyNote(72, 0.45, 96);
    expect(sineMock.synth.playMelodyNote).not.toHaveBeenCalled();
    expect(midiMock.auditionHandles[0].cancel).not.toHaveBeenCalled();
    expect(midiMock.engine.playNotes).toHaveBeenNthCalledWith(2, [72], 450, 96, 2);

    // Second melody audition cancels only prior melody handle, not chord handle
    router.playMelodyNote(76, 0.3, 80);
    expect(midiMock.auditionHandles[0].cancel).not.toHaveBeenCalled();
    expect(midiMock.auditionHandles[1].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.engine.playNotes).toHaveBeenNthCalledWith(3, [76], 300, 80, 2);

    // Scheduled melody note resolves leadSec from getNowMs()
    const handle = router.scheduleMelodyNote(72, 12.75, 0.5, 96);
    expect(sineMock.synth.scheduleMelodyNote).not.toHaveBeenCalled();
    expect(midiMock.engine.scheduleNotes).toHaveBeenCalledWith([72], 250, 500, 96, 2);
    handle.cancel();
    expect(midiMock.scheduledHandles[0].cancel).toHaveBeenCalledTimes(1);

    // 2. When midiEngine exposes playMelodyNote/scheduleMelodyNote, router uses them cleanly too
    const fullMidi = createMockMidiEngine({
      channel: 1,
      melodyChannel: 4,
      includeMelodyMethods: true,
    });
    const fullRouter = new CompositeSynth(sineMock.synth, fullMidi.engine, {
      mode: 'midi',
      getNowMs: () => 20_000,
    });
    fullRouter.playMelodyNote(79, 0.5, 110);
    expect(fullMidi.engine.playMelodyNote).toHaveBeenCalledWith(79, 500, 110);
    const fullHandle = fullRouter.scheduleMelodyNote(79, 20.2, 0.4, 90);
    expect(fullMidi.engine.scheduleMelodyNote).toHaveBeenCalledWith(79, 200, 400, 90);
    fullHandle.cancel();
    expect(fullMidi.melodyScheduledHandles[0].cancel).toHaveBeenCalledTimes(1);
  });

  it('bridges monotonic clock offset onto sineSynth.getCurrentTime() for melody in both mode and cancels both handles together', () => {
    const sineMock = createMockSineSynth(12.5, true);
    const midiMock = createMockMidiEngine({ channel: 1, melodyChannel: 2, includeMelodyMethods: true });
    let nowMs = 50_000;
    const router = new CompositeSynth(sineMock.synth, midiMock.engine, {
      mode: 'both',
      getNowMs: () => nowMs,
    });

    // lead = 50.25 - 50.0 = 0.25s => sine starts at 12.5 + 0.25 = 12.75
    const handle = router.scheduleMelodyNote(72, 50.25, 0.5, 96);
    expect(sineMock.synth.scheduleMelodyNote).toHaveBeenCalledWith(72, 12.75, 0.5, 96);
    expect(midiMock.engine.scheduleMelodyNote).toHaveBeenCalledWith(72, 250, 500, 96);

    handle.cancel();
    expect(sineMock.scheduledMelody[0].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.melodyScheduledHandles[0].cancel).toHaveBeenCalledTimes(1);
    handle.cancel();
    expect(sineMock.scheduledMelody[0].cancel).toHaveBeenCalledTimes(1);
    expect(midiMock.melodyScheduledHandles[0].cancel).toHaveBeenCalledTimes(1);

    // Audition melody hits both engines cleanly
    router.playMelodyNote(74, 0.45, 88);
    expect(sineMock.synth.playMelodyNote).toHaveBeenCalledWith(74, 0.45, 88);
    expect(midiMock.engine.playMelodyNote).toHaveBeenCalledWith(74, 450, 88);
  });
});
