import { describe, expect, it, vi } from 'vitest';
import { SineSynth } from './synth';

function createMockAudioContext() {
  const oscillators: Array<{
    type: OscillatorType;
    frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const gains: Array<{
    gain: {
      value: number;
      setValueAtTime: ReturnType<typeof vi.fn>;
      linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      cancelScheduledValues: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const compressor = {
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 0 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };

  const ctx = {
    currentTime: 1.0,
    state: 'suspended' as AudioContextState,
    destination: {},
    resume: vi.fn().mockImplementation(async () => {
      ctx.state = 'running';
    }),
    createOscillator: vi.fn(() => {
      const osc = {
        type: 'sine' as OscillatorType,
        frequency: { setValueAtTime: vi.fn() },
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
      };
      oscillators.push(osc);
      return osc;
    }),
    createGain: vi.fn(() => {
      const gain = {
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          cancelScheduledValues: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gains.push(gain);
      return gain;
    }),
    createDynamicsCompressor: vi.fn(() => compressor),
  };

  return { ctx, oscillators, gains, compressor };
}

describe('SineSynth', () => {
  it('initializes lazily, resumes suspended context, and creates pure sine oscillators with polyphony scaling', async () => {
    const mock = createMockAudioContext();
    const createContext = vi.fn(() => mock.ctx as unknown as AudioContext);
    const synth = new SineSynth(createContext);

    expect(createContext).not.toHaveBeenCalled();

    expect(await synth.ensureReady()).toBe(true);
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(mock.ctx.resume).toHaveBeenCalledTimes(1);
    expect(mock.compressor.threshold.value).toBe(-12);
    expect(mock.compressor.knee.value).toBe(18);
    expect(mock.compressor.ratio.value).toBe(6);

    synth.playAudition([60, 64, 67, 71], 0.9);
    expect(mock.oscillators).toHaveLength(4);
    for (const osc of mock.oscillators) {
      expect(osc.type).toBe('sine');
      expect(osc.start).toHaveBeenCalledTimes(1);
    }

    // Master gain is gains[0]; voice gains are gains[1..4]
    const expectedVoiceGain = 0.45 / Math.sqrt(4);
    expect(mock.gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      expectedVoiceGain,
      expect.any(Number)
    );
  });

  it('fades out previous audition chord when a new audition plays and supports cancelling scheduled chords', async () => {
    const mock = createMockAudioContext();
    const synth = new SineSynth(() => mock.ctx as unknown as AudioContext);
    await synth.ensureReady();

    synth.playAudition([60, 64, 67]);
    const firstOsc = mock.oscillators[0];
    const firstVoiceGain = mock.gains[1];

    mock.ctx.currentTime = 1.1;
    firstVoiceGain.gain.value = 0.25;
    firstVoiceGain.gain.cancelScheduledValues.mockImplementation(() => {
      firstVoiceGain.gain.value = 1;
    });

    synth.playAudition([62, 65, 69]);
    expect(firstVoiceGain.gain.cancelScheduledValues).toHaveBeenCalledWith(1.1);
    expect(firstVoiceGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0.25, 1.1);
    expect(firstOsc.stop).toHaveBeenCalled();
    expect(firstOsc.stop.mock.calls.at(-1)?.[0]).toBeCloseTo(1.15, 5);
    expect(firstOsc.disconnect).not.toHaveBeenCalled();
    expect(firstVoiceGain.disconnect).not.toHaveBeenCalled();

    firstOsc.onended?.();
    expect(firstOsc.disconnect).toHaveBeenCalledTimes(1);
    expect(firstVoiceGain.disconnect).toHaveBeenCalledTimes(1);

    const oscStartIdx = mock.oscillators.length;
    const gainStartIdx = mock.gains.length;
    const handle = synth.scheduleChord([60, 64], 2.0, 1.0);
    const scheduledOscs = mock.oscillators.slice(oscStartIdx);
    const scheduledGains = mock.gains.slice(gainStartIdx);

    handle.cancel();
    for (let i = 0; i < scheduledOscs.length; i++) {
      expect(scheduledOscs[i].stop).toHaveBeenLastCalledWith(1.1);
      expect(scheduledOscs[i].disconnect).toHaveBeenCalledTimes(1);
      expect(scheduledGains[i].disconnect).toHaveBeenCalledTimes(1);
    }
  });

  it('stops same-quantum interruptions silently and captures gain.value before cancelScheduledValues', async () => {
    // 1. Same-quantum interruption (now === safeStart at t = 1.0)
    const sameQuantumMock = createMockAudioContext();
    const sameQuantumSynth = new SineSynth(() => sameQuantumMock.ctx as unknown as AudioContext);
    await sameQuantumSynth.ensureReady();

    sameQuantumSynth.playAudition([60, 64, 67]);
    const sqOsc = sameQuantumMock.oscillators[0];
    const sqGain = sameQuantumMock.gains[1];

    sameQuantumSynth.playAudition([62, 65, 69]);
    expect(sqOsc.stop).toHaveBeenLastCalledWith(1.0);
    expect(sqGain.gain.cancelScheduledValues).toHaveBeenCalledWith(1.0);
    expect(sqGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0.0001, 1.0);
    expect(sqGain.gain.setValueAtTime).not.toHaveBeenCalledWith(1, 1.0);
    expect(sqGain.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
    expect(sqOsc.disconnect).toHaveBeenCalledTimes(1);
    expect(sqGain.disconnect).toHaveBeenCalledTimes(1);

    // 2. Active voice fade-out captures gain.gain.value before cancelScheduledValues mutates it
    const activeMock = createMockAudioContext();
    const activeSynth = new SineSynth(() => activeMock.ctx as unknown as AudioContext);
    await activeSynth.ensureReady();

    activeSynth.playAudition([60, 64, 67]);
    const activeOsc = activeMock.oscillators[0];
    const activeGain = activeMock.gains[1];

    activeMock.ctx.currentTime = 1.1;
    activeGain.gain.value = 0.25;
    activeGain.gain.cancelScheduledValues.mockImplementation(() => {
      activeGain.gain.value = 0.0001;
    });

    activeSynth.playAudition([62, 65, 69]);
    expect(activeGain.gain.cancelScheduledValues).toHaveBeenCalledWith(1.1);
    expect(activeGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0.25, 1.1);
    expect(activeGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      0.0001,
      expect.closeTo(1.14, 5)
    );
    expect(activeOsc.stop.mock.calls.at(-1)?.[0]).toBeCloseTo(1.15, 5);
  });

  it('ignores non-finite volume values and clamps finite values', async () => {
    const mock = createMockAudioContext();
    const synth = new SineSynth(() => mock.ctx as unknown as AudioContext);
    await synth.ensureReady();

    const masterGain = mock.gains[0];
    synth.setVolume(Number.NaN);
    synth.setVolume(Number.POSITIVE_INFINITY);
    synth.setVolume(Number.NEGATIVE_INFINITY);
    expect(masterGain.gain.setValueAtTime).not.toHaveBeenCalled();

    synth.setVolume(1.5);
    expect(masterGain.gain.setValueAtTime).toHaveBeenLastCalledWith(1, 1.0);
    synth.setVolume(-0.2);
    expect(masterGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 1.0);
  });

  it('degrades gracefully when AudioContext is unavailable', async () => {
    const synth = new SineSynth(() => {
      throw new Error('AudioContext unsupported');
    });
    expect(await synth.ensureReady()).toBe(false);
    expect(synth.isAvailable()).toBe(false);
    expect(() => synth.playAudition([60])).not.toThrow();
  });
});
