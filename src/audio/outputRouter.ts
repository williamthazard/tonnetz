import type { ScheduledMidiHandle, WebMidiSnapshot } from '../midi/webMidi';
import type { ScheduledHandle, SynthEngine } from './synth';

export type AudioOutputMode = 'sine' | 'midi' | 'both';

export interface MidiOutputEngineLike {
  isSupported?: () => boolean;
  hasSelectedPort?: () => boolean;
  getSnapshot?: () => Pick<WebMidiSnapshot, 'supported' | 'connectionState' | 'selectedPortId'> &
    Partial<Pick<WebMidiSnapshot, 'channel' | 'melodyChannel'>>;
  playNotes: (
    midiNotes: readonly number[],
    durationMs?: number,
    velocity?: number,
    channelOverride?: number | null
  ) => ScheduledMidiHandle;
  scheduleNotes: (
    midiNotes: readonly number[],
    delayMs: number,
    durationMs: number,
    velocity?: number,
    channelOverride?: number | null
  ) => ScheduledMidiHandle;
  playMelodyNote?: (
    midi: number,
    durationMs?: number,
    velocity?: number
  ) => ScheduledMidiHandle;
  scheduleMelodyNote?: (
    midi: number,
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
const DEFAULT_MELODY_AUDITION_DURATION_SEC = 0.45;

function defaultGetNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export class CompositeSynth implements SynthEngine {
  private readonly sineSynth: SynthEngine;
  private readonly midiEngine: MidiOutputEngineLike;
  private readonly getNowMs: () => number;
  private mode: AudioOutputMode;
  private midiAuditionHandle: ScheduledMidiHandle | null = null;
  private midiMelodyAuditionHandle: ScheduledMidiHandle | null = null;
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
    this.midiMelodyAuditionHandle?.cancel();
    this.midiMelodyAuditionHandle = null;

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

  private getMelodyChannelOverride(): number | null {
    const snapshot = this.midiEngine.getSnapshot?.();
    if (snapshot && snapshot.melodyChannel !== undefined) {
      return snapshot.melodyChannel;
    }
    if (snapshot && typeof snapshot.channel === 'number' && snapshot.channel === 2) {
      return 3;
    }
    return 2;
  }

  private computeTimingOffsets(
    startTime: number,
    durationSec: number,
    defaultDurationSec: number
  ): { leadSec: number; delayMs: number; durationMs: number } {
    const compositeNowSec = this.getCurrentTime();
    const leadSec =
      typeof startTime === 'number' && isFinite(startTime)
        ? Math.max(0, startTime - compositeNowSec)
        : 0;
    const delayMs = Math.max(0, Math.round(leadSec * 1000));
    const safeDurationSec =
      typeof durationSec === 'number' && isFinite(durationSec)
        ? Math.max(0.01, durationSec)
        : defaultDurationSec;
    const durationMs = Math.max(1, Math.round(safeDurationSec * 1000));
    return { leadSec, delayMs, durationMs };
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

  private triggerSineMelodyNote(midi: number, durationSec?: number, velocity?: number): void {
    this.sineActive = true;
    if (typeof this.sineSynth.playMelodyNote === 'function') {
      if (velocity === undefined) {
        if (durationSec === undefined) {
          this.sineSynth.playMelodyNote(midi);
        } else {
          this.sineSynth.playMelodyNote(midi, durationSec);
        }
      } else {
        this.sineSynth.playMelodyNote(
          midi,
          durationSec ?? DEFAULT_MELODY_AUDITION_DURATION_SEC,
          velocity
        );
      }
      return;
    }
    if (durationSec === undefined) {
      this.sineSynth.playAudition([midi]);
    } else {
      this.sineSynth.playAudition([midi], durationSec);
    }
  }

  private scheduleSineMelodyNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity?: number
  ): ScheduledHandle {
    this.sineActive = true;
    if (typeof this.sineSynth.scheduleMelodyNote === 'function') {
      return velocity === undefined
        ? this.sineSynth.scheduleMelodyNote(midi, startTime, durationSec)
        : this.sineSynth.scheduleMelodyNote(midi, startTime, durationSec, velocity);
    }
    return this.sineSynth.scheduleChord([midi], startTime, durationSec);
  }

  private playMidiMelodyNote(
    midi: number,
    durationMs: number,
    velocity?: number
  ): ScheduledMidiHandle {
    if (typeof this.midiEngine.playMelodyNote === 'function') {
      return velocity === undefined
        ? this.midiEngine.playMelodyNote(midi, durationMs)
        : this.midiEngine.playMelodyNote(midi, durationMs, velocity);
    }
    return this.midiEngine.playNotes(
      [midi],
      durationMs,
      velocity,
      this.getMelodyChannelOverride()
    );
  }

  private scheduleMidiMelodyNote(
    midi: number,
    delayMs: number,
    durationMs: number,
    velocity?: number
  ): ScheduledMidiHandle {
    if (typeof this.midiEngine.scheduleMelodyNote === 'function') {
      return velocity === undefined
        ? this.midiEngine.scheduleMelodyNote(midi, delayMs, durationMs)
        : this.midiEngine.scheduleMelodyNote(midi, delayMs, durationMs, velocity);
    }
    return this.midiEngine.scheduleNotes(
      [midi],
      delayMs,
      durationMs,
      velocity,
      this.getMelodyChannelOverride()
    );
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

    const { leadSec, delayMs, durationMs } = this.computeTimingOffsets(
      startTime,
      durationSec,
      DEFAULT_AUDITION_DURATION_SEC
    );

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

  playMelodyNote(midi: number, durationSec?: number, velocity?: number): void {
    this.midiMelodyAuditionHandle?.cancel();
    this.midiMelodyAuditionHandle = null;

    if (this.mode === 'sine') {
      this.triggerSineMelodyNote(midi, durationSec, velocity);
      return;
    }

    const effectiveDurationSec =
      typeof durationSec === 'number' && isFinite(durationSec)
        ? Math.max(0.01, durationSec)
        : DEFAULT_MELODY_AUDITION_DURATION_SEC;
    const durationMs = Math.max(1, Math.round(effectiveDurationSec * 1000));

    if (this.mode === 'both' && this.sineSynth.isAvailable()) {
      this.triggerSineMelodyNote(midi, durationSec, velocity);
    }

    this.midiActive = true;
    this.midiMelodyAuditionHandle = this.playMidiMelodyNote(midi, durationMs, velocity);
  }

  scheduleMelodyNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity?: number
  ): ScheduledHandle {
    if (this.mode === 'sine') {
      return this.scheduleSineMelodyNote(midi, startTime, durationSec, velocity);
    }

    const { leadSec, delayMs, durationMs } = this.computeTimingOffsets(
      startTime,
      durationSec,
      DEFAULT_MELODY_AUDITION_DURATION_SEC
    );

    let sineHandle: ScheduledHandle | null = null;
    if (this.mode === 'both' && this.sineSynth.isAvailable()) {
      const sineStartTime = this.sineSynth.getCurrentTime() + leadSec;
      sineHandle = this.scheduleSineMelodyNote(midi, sineStartTime, durationSec, velocity);
    }

    this.midiActive = true;
    const midiHandle = this.scheduleMidiMelodyNote(midi, delayMs, durationMs, velocity);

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
    this.midiMelodyAuditionHandle?.cancel();
    this.midiMelodyAuditionHandle = null;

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
