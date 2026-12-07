import { midiToFreq } from '../music/tonnetz';

export interface ScheduledHandle {
  cancel: () => void;
}

export interface SynthEngine {
  ensureReady(): Promise<boolean>;
  isAvailable(): boolean;
  getCurrentTime(): number;
  setVolume(volume: number): void;
  playAudition(midiNotes: readonly number[], durationSec?: number): void;
  scheduleChord(midiNotes: readonly number[], startTime: number, durationSec: number): ScheduledHandle;
  stopAll(): void;
}

interface ActiveVoice {
  osc: OscillatorNode;
  gain: GainNode;
  stop: (fadeSec?: number) => void;
}

const ATTACK_SEC = 0.015;
const RELEASE_SEC = 0.18;
const AUDITION_FADE_SEC = 0.04;
const BASE_VOICE_GAIN = 0.45;
const MIN_GAIN = 0.0001;

function defaultAudioContextFactory(): AudioContext {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    throw new Error('WebAudio API is not available in this browser');
  }
  return new Ctor();
}

export class SineSynth implements SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private volume = 0.75;
  private unavailable = false;
  private readonly createContext: () => AudioContext;
  private readonly activeVoices = new Set<ActiveVoice>();
  private auditionHandles: ScheduledHandle[] = [];

  constructor(createContext: () => AudioContext = defaultAudioContextFactory) {
    this.createContext = createContext;
  }

  isAvailable(): boolean {
    return !this.unavailable;
  }

  private initContext(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) return this.ctx;

    try {
      const ctx = this.createContext();
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.volume;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      return ctx;
    } catch {
      this.unavailable = true;
      return null;
    }
  }

  async ensureReady(): Promise<boolean> {
    const ctx = this.initContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return true;
  }

  getCurrentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    const clamped = Math.max(0, Math.min(1, volume));
    this.volume = clamped;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setValueAtTime(clamped, this.ctx.currentTime);
    }
  }

  playAudition(midiNotes: readonly number[], durationSec = 0.9): void {
    for (const handle of this.auditionHandles) {
      handle.cancel();
    }
    this.auditionHandles = [];

    if (midiNotes.length === 0) return;
    const ctx = this.initContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const handle = this.scheduleChord(midiNotes, ctx.currentTime, durationSec);
    this.auditionHandles.push(handle);
  }

  scheduleChord(
    midiNotes: readonly number[],
    startTime: number,
    durationSec: number
  ): ScheduledHandle {
    const ctx = this.initContext();
    if (!ctx || !this.masterGain || midiNotes.length === 0) {
      return { cancel: () => {} };
    }

    const safeStart = Math.max(startTime, ctx.currentTime);
    const safeDuration = Math.max(0.05, durationSec);
    const voicePeak = BASE_VOICE_GAIN / Math.sqrt(Math.max(1, midiNotes.length));
    const attackEnd = safeStart + Math.min(ATTACK_SEC, safeDuration * 0.25);
    const releaseStart = Math.max(attackEnd, safeStart + safeDuration - Math.min(RELEASE_SEC, safeDuration * 0.5));
    const releaseEnd = releaseStart + RELEASE_SEC;

    const createdVoices: ActiveVoice[] = [];

    for (const midi of midiNotes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(midiToFreq(midi), safeStart);

      gain.gain.setValueAtTime(MIN_GAIN, safeStart);
      gain.gain.linearRampToValueAtTime(voicePeak, attackEnd);
      gain.gain.setValueAtTime(voicePeak, releaseStart);
      gain.gain.linearRampToValueAtTime(MIN_GAIN, releaseEnd);

      osc.connect(gain);
      gain.connect(this.masterGain);

      let stopped = false;
      let cleanedUp = false;
      const cleanup = () => {
        this.activeVoices.delete(voice);
        if (cleanedUp) return;
        cleanedUp = true;
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      };

      const voice: ActiveVoice = {
        osc,
        gain,
        stop: (fadeSec = AUDITION_FADE_SEC) => {
          if (stopped) return;
          stopped = true;
          this.activeVoices.delete(voice);
          const now = ctx.currentTime;
          if (now <= safeStart) {
            try {
              gain.gain.cancelScheduledValues(now);
              gain.gain.setValueAtTime(MIN_GAIN, now);
              osc.stop(now);
            } catch {
              // Oscillator may have already ended
            }
            cleanup();
          } else {
            try {
              const currentGain = Math.max(MIN_GAIN, gain.gain.value);
              gain.gain.cancelScheduledValues(now);
              gain.gain.setValueAtTime(currentGain, now);
              gain.gain.linearRampToValueAtTime(MIN_GAIN, now + fadeSec);
              osc.stop(now + fadeSec + 0.01);
            } catch {
              // Oscillator may have already ended
              cleanup();
            }
          }
        },
      };

      osc.onended = cleanup;
      this.activeVoices.add(voice);
      createdVoices.push(voice);

      osc.start(safeStart);
      osc.stop(releaseEnd + 0.02);
    }

    return {
      cancel: () => {
        for (const v of createdVoices) {
          v.stop(AUDITION_FADE_SEC);
        }
      },
    };
  }

  stopAll(): void {
    this.auditionHandles = [];
    for (const voice of Array.from(this.activeVoices)) {
      voice.stop(AUDITION_FADE_SEC);
    }
  }
}
