import type { ScheduledMidiHandle, WebMidiSnapshot } from '../midi/webMidi';
import type { ScheduledHandle, SynthEngine } from './synth';

export type AudioOutputMode = 'sine' | 'midi' | 'both';

export interface MidiOutputEngineLike {
  isSupported?: () => boolean;
  hasSelectedPort?: () => boolean;
  getSnapshot?: () => Pick<WebMidiSnapshot, 'supported' | 'connectionState' | 'selectedPortId'>;
  playNotes: (
    midiNotes: readonly number[],
    durationMs?: number,
    velocity?: number
  ) => ScheduledMidiHandle;
  scheduleNotes: (
    midiNotes: readonly number[],
    delayMs: number,
    durationMs: number,
    velocity?: number
  ) => ScheduledMidiHandle;
  stopAll: () => void;
}

function isMidiSupported(midiEngine: MidiOutputEngineLike): boolean {
  if (typeof midiEngine.isSupported === 'function') {
    return Boolean(midiEngine.isSupported());
  }
  if (typeof midiEngine.getSnapshot === 'function') {
    return Boolean(midiEngine.getSnapshot().supported);
  }
  return true;
}

function hasConnectedMidiPort(midiEngine: MidiOutputEngineLike): boolean {
  if (!isMidiSupported(midiEngine)) {
    return false;
  }
  if (typeof midiEngine.hasSelectedPort === 'function') {
    return Boolean(midiEngine.hasSelectedPort());
  }
  if (typeof midiEngine.getSnapshot === 'function') {
    const snapshot = midiEngine.getSnapshot();
    return (
      snapshot.supported &&
      snapshot.connectionState === 'connected' &&
      snapshot.selectedPortId !== null
    );
  }
  return false;
}

export interface CompositeSynthOptions {
  mode?: AudioOutputMode;
  getNowMs?: () => number;
}

const DEFAULT_AUDITION_DURATION_SEC = 0.9;

function defaultGetNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export class CompositeSynth implements SynthEngine {
  private readonly sineSynth: SynthEngine;
  private readonly midiEngine: MidiOutputEngineLike;
  private readonly getNowMs: () => number;
  private mode: AudioOutputMode;
  private midiAuditionHandle: ScheduledMidiHandle | null = null;
  private sineActive = false;
  private midiActive = false;

  constructor(
    sineSynth: SynthEngine,
    midiEngine: MidiOutputEngineLike,
    options: CompositeSynthOptions = {}
  ) {
    this.sineSynth = sineSynth;
    this.midiEngine = midiEngine;
    this.mode = options.mode ?? 'sine';
    this.getNowMs = options.getNowMs ?? defaultGetNowMs;
  }

  getMode(): AudioOutputMode {
    return this.mode;
  }

  setMode(mode: AudioOutputMode): void {
    if (mode === this.mode) {
      return;
    }
    const prevMode = this.mode;
    this.mode = mode;

    this.midiAuditionHandle?.cancel();
    this.midiAuditionHandle = null;

    if (this.sineActive && prevMode !== 'midi' && mode === 'midi') {
      this.sineSynth.stopAll();
      this.sineActive = false;
    }
    if (this.midiActive && prevMode !== 'sine' && mode === 'sine') {
      this.midiEngine.stopAll();
      this.midiActive = false;
    }
  }

  async ensureReady(): Promise<boolean> {
    if (this.mode === 'midi') {
      return true;
    }
    const sineOk = await this.sineSynth.ensureReady();
    if (this.mode === 'sine') {
      return sineOk;
    }
    return sineOk || hasConnectedMidiPort(this.midiEngine);
  }

  isAvailable(): boolean {
    if (this.mode === 'midi') {
      return isMidiSupported(this.midiEngine);
    }
    if (this.mode === 'both') {
      return this.sineSynth.isAvailable() || hasConnectedMidiPort(this.midiEngine);
    }
    return this.sineSynth.isAvailable();
  }

  getCurrentTime(): number {
    if (this.mode === 'sine') {
      return this.sineSynth.getCurrentTime();
    }
    return this.getNowMs() / 1000;
  }

  setVolume(volume: number): void {
    this.sineSynth.setVolume(volume);
  }

  private triggerSineAudition(midiNotes: readonly number[], durationSec?: number): void {
    this.sineActive = true;
    // Preserve exact 1-arg vs 2-arg call signature for existing SynthEngine spies
    if (durationSec === undefined) {
      this.sineSynth.playAudition(midiNotes);
    } else {
      this.sineSynth.playAudition(midiNotes, durationSec);
    }
  }

  playAudition(midiNotes: readonly number[], durationSec?: number): void {
    this.midiAuditionHandle?.cancel();
    this.midiAuditionHandle = null;

    if (this.mode === 'sine') {
      this.triggerSineAudition(midiNotes, durationSec);
      return;
    }

    const effectiveDurationSec =
      typeof durationSec === 'number' && isFinite(durationSec)
        ? Math.max(0.01, durationSec)
        : DEFAULT_AUDITION_DURATION_SEC;
    const durationMs = Math.max(1, Math.round(effectiveDurationSec * 1000));

    if (this.mode === 'both' && this.sineSynth.isAvailable()) {
      this.triggerSineAudition(midiNotes, durationSec);
    }

    this.midiActive = true;
    this.midiAuditionHandle = this.midiEngine.playNotes(midiNotes, durationMs);
  }

  scheduleChord(
    midiNotes: readonly number[],
    startTime: number,
    durationSec: number
  ): ScheduledHandle {
    if (this.mode === 'sine') {
      this.sineActive = true;
      return this.sineSynth.scheduleChord(midiNotes, startTime, durationSec);
    }

    const compositeNowSec = this.getCurrentTime();
    const leadSec =
      typeof startTime === 'number' && isFinite(startTime)
        ? Math.max(0, startTime - compositeNowSec)
        : 0;
    const delayMs = Math.max(0, Math.round(leadSec * 1000));
    const safeDurationSec =
      typeof durationSec === 'number' && isFinite(durationSec)
        ? Math.max(0.01, durationSec)
        : DEFAULT_AUDITION_DURATION_SEC;
    const durationMs = Math.max(1, Math.round(safeDurationSec * 1000));

    let sineHandle: ScheduledHandle | null = null;
    if (this.mode === 'both' && this.sineSynth.isAvailable()) {
      this.sineActive = true;
      const sineStartTime = this.sineSynth.getCurrentTime() + leadSec;
      sineHandle = this.sineSynth.scheduleChord(midiNotes, sineStartTime, durationSec);
    }

    this.midiActive = true;
    const midiHandle = this.midiEngine.scheduleNotes(midiNotes, delayMs, durationMs);

    let cancelled = false;
    return {
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        sineHandle?.cancel();
        midiHandle.cancel();
      },
    };
  }

  stopAll(): void {
    this.midiAuditionHandle?.cancel();
    this.midiAuditionHandle = null;

    if (this.mode === 'sine') {
      this.sineActive = false;
      this.sineSynth.stopAll();
      return;
    }

    if (this.mode === 'midi') {
      this.midiActive = false;
      this.midiEngine.stopAll();
      return;
    }

    const shouldStopSine = this.sineActive || this.sineSynth.isAvailable();
    this.sineActive = false;
    this.midiActive = false;
    if (shouldStopSine) {
      this.sineSynth.stopAll();
    }
    this.midiEngine.stopAll();
  }
}
