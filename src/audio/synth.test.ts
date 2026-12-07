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

    synth.playAudition([62, 65, 69]);
    expect(firstOsc.stop).toHaveBeenCalled();
    expect(firstOsc.stop.mock.calls.at(-1)?.[0]).toBeCloseTo(1.05, 5);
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
      expect(scheduledOscs[i].stop).toHaveBeenLastCalledWith(1.0);
      expect(scheduledOscs[i].disconnect).toHaveBeenCalledTimes(1);
      expect(scheduledGains[i].disconnect).toHaveBeenCalledTimes(1);
    }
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
