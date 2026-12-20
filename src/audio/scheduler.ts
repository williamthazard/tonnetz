import {
  type MidiNoteEvent,
  beatToTick16,
  buildMelodyNoteEvents,
  tick16ToBeat,
} from '../music/noteEvents';
import {
  getTargetRootPc,
  getTargetsPitchClasses,
  normalizeTranspose,
  voiceChord,
} from '../music/tonnetz';
import type { MelodyNote, OctaveOffset, ProgressionStep } from '../music/types';
import type { ScheduledHandle, SynthEngine } from './synth';

export interface SchedulerConfig {
  bpm: number;
  loop: boolean;
  octave: OctaveOffset;
  transpose?: number;
  melody?: readonly MelodyNote[];
  chordsMuted?: boolean;
  melodyMuted?: boolean;
}

export interface SchedulerCallbacks {
  onStepChange: (index: number | null) => void;
  onPlayheadBeat?: (beat: number | null) => void;
  onStop: () => void;
}

interface VisualCue {
  index: number;
  time: number;
}

interface StepBeatSpan {
  stepIndex: number;
  startBeat: number;
  durationBeats: number;
  step: ProgressionStep;
}

const TICK_MS = 25;
const LOOKAHEAD_SEC = 0.1;
const START_LEAD_SEC = 0.02;
const DEFAULT_BPM = 100;
const MIN_BPM = 40;
const DEFAULT_MELODY_VELOCITY = 96;
const PLAYHEAD_EPSILON = 1e-6;

function getSafeBpm(bpm: number): number {
  return Number.isFinite(bpm) ? Math.max(MIN_BPM, bpm) : DEFAULT_BPM;
}

export class ProgressionScheduler {
  private readonly synth: SynthEngine;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private steps: ProgressionStep[] = [];
  private stepSpans: StepBeatSpan[] = [];
  private totalBeats = 0;
  private melodyEvents: MidiNoteEvent[] = [];
  private config: SchedulerConfig = { bpm: DEFAULT_BPM, loop: true, octave: 0 };
  private callbacks: SchedulerCallbacks | null = null;

  private anchorTime = 0;
  private anchorBeat = 0;
  private nextStepCycle = 0;
  private nextStepIndex = 0;
  private nextMelodyCycle = 0;
  private nextMelodyIndex = 0;
  private lastScheduledMelodyAbsBeat = -Infinity;
  private targetEndCycle: number | null = null;
  private sequenceEndBeat: number | null = null;
  private activeVisualIndex: number | null = null;
  private lastReportedPlayheadBeat: number | null = null;
  private visualQueue: VisualCue[] = [];
  private scheduledHandles: Array<{ handle: ScheduledHandle; endTime: number }> = [];
  private runId = 0;

  constructor(synth: SynthEngine) {
    this.synth = synth;
  }

  isRunning(): boolean {
    return this.running;
  }

  private buildStepSpans(steps: readonly ProgressionStep[]): void {
    let cursorTick = 0;
    const spans: StepBeatSpan[] = [];

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const safeBeats =
        typeof step.beats === 'number' && Number.isFinite(step.beats) && step.beats > 0
          ? step.beats
          : 0;
      const ticks = safeBeats > 0 ? beatToTick16(safeBeats) : 0;
      const durationBeats = tick16ToBeat(ticks);
      spans.push({
        stepIndex: i,
        startBeat: tick16ToBeat(cursorTick),
        durationBeats,
        step,
      });
      cursorTick += ticks;
    }

    this.stepSpans = spans;
    this.totalBeats = tick16ToBeat(cursorTick);
  }

  private rebuildMelodyEvents(): void {
    const transpose = normalizeTranspose(this.config.transpose ?? 0);
    this.melodyEvents = buildMelodyNoteEvents(
      this.config.melody ?? [],
      this.totalBeats,
      this.config.octave,
      DEFAULT_MELODY_VELOCITY,
      transpose
    );
  }

  private beatToTime(absBeat: number, secPerBeat: number): number {
    return this.anchorTime + (absBeat - this.anchorBeat) * secPerBeat;
  }

  private timeToBeat(time: number, secPerBeat: number): number {
    return this.anchorBeat + (time - this.anchorTime) / secPerBeat;
  }

  private hasPendingStep(): boolean {
    if (this.stepSpans.length === 0 || this.totalBeats <= 0) {
      return false;
    }
    return this.targetEndCycle === null || this.nextStepCycle <= this.targetEndCycle;
  }

  private getNextStepAbsBeat(): number {
    return this.nextStepCycle * this.totalBeats + this.stepSpans[this.nextStepIndex].startBeat;
  }

  private hasPendingMelody(): boolean {
    if (this.melodyEvents.length === 0 || this.totalBeats <= 0) {
      return false;
    }
    return this.targetEndCycle === null || this.nextMelodyCycle <= this.targetEndCycle;
  }

  private getNextMelodyAbsBeat(): number {
    return this.nextMelodyCycle * this.totalBeats + this.melodyEvents[this.nextMelodyIndex].startBeat;
  }

  updateConfig(config: SchedulerConfig): void {
    const prevConfig = this.config;
    const prevSafeBpm = getSafeBpm(prevConfig.bpm);
    const nextSafeBpm = getSafeBpm(config.bpm);

    if (this.running && prevSafeBpm !== nextSafeBpm) {
      const now = this.synth.getCurrentTime();
      if (now > this.anchorTime) {
        const oldSecPerBeat = 60 / prevSafeBpm;
        this.anchorBeat += (now - this.anchorTime) / oldSecPerBeat;
        this.anchorTime = now;
      }
    }

    this.config = { ...config };

    if (!this.running) {
      return;
    }

    if (config.loop) {
      this.targetEndCycle = null;
      this.sequenceEndBeat = null;
    } else if (this.targetEndCycle === null && this.totalBeats > 0) {
      if (this.nextStepIndex === 0 && this.nextStepCycle > 0) {
        this.targetEndCycle = this.nextStepCycle - 1;
        this.sequenceEndBeat = this.nextStepCycle * this.totalBeats;
      } else {
        this.targetEndCycle = this.nextStepCycle;
      }
    }

    const melodyChanged =
      prevConfig.melody !== config.melody ||
      prevConfig.octave !== config.octave ||
      normalizeTranspose(prevConfig.transpose ?? 0) !==
        normalizeTranspose(config.transpose ?? 0);

    if (melodyChanged && this.totalBeats > 0) {
      this.rebuildMelodyEvents();

      const now = this.synth.getCurrentTime();
      const secPerBeat = 60 / nextSafeBpm;
      const currentBeat = Math.max(0, this.timeToBeat(now, secPerBeat));
      const activeCycle = Math.floor((currentBeat + 1e-9) / this.totalBeats);
      const scanCycle =
        this.lastScheduledMelodyAbsBeat >= 0
          ? Math.max(
              activeCycle,
              Math.floor((this.lastScheduledMelodyAbsBeat + 1e-9) / this.totalBeats)
            )
          : activeCycle;

      const cycleStartBeat = scanCycle * this.totalBeats;
      const minBeatInCycle = Math.max(
        this.lastScheduledMelodyAbsBeat - cycleStartBeat + 1e-9,
        currentBeat - cycleStartBeat - PLAYHEAD_EPSILON
      );

      let melodyEventIndex = 0;
      while (
        melodyEventIndex < this.melodyEvents.length &&
        this.melodyEvents[melodyEventIndex].startBeat < minBeatInCycle
      ) {
        melodyEventIndex += 1;
      }

      if (melodyEventIndex >= this.melodyEvents.length && this.melodyEvents.length > 0) {
        this.nextMelodyCycle = scanCycle + 1;
        this.nextMelodyIndex = 0;
      } else {
        this.nextMelodyCycle = scanCycle;
        this.nextMelodyIndex = melodyEventIndex;
      }
    }
  }

  start(
    steps: readonly ProgressionStep[],
    config: SchedulerConfig,
    callbacks: SchedulerCallbacks
  ): void {
    this.stop(false);
    if (steps.length === 0) return;

    this.steps = [...steps];
    this.config = { ...config };
    this.buildStepSpans(this.steps);
    if (this.totalBeats <= 0) {
      this.steps = [];
      this.stepSpans = [];
      return;
    }

    this.runId += 1;
    const startRun = this.runId;
    this.rebuildMelodyEvents();
    this.callbacks = callbacks;
    this.running = true;
    this.anchorTime = this.synth.getCurrentTime() + START_LEAD_SEC;
    this.anchorBeat = 0;
    this.nextStepCycle = 0;
    this.nextStepIndex = 0;
    this.nextMelodyCycle = 0;
    this.nextMelodyIndex = 0;
    this.lastScheduledMelodyAbsBeat = -Infinity;
    this.targetEndCycle = this.config.loop ? null : 0;
    this.sequenceEndBeat = null;
    this.activeVisualIndex = null;
    this.lastReportedPlayheadBeat = null;
    this.visualQueue = [];
    this.scheduledHandles = [];

    this.tick();
    if (this.runId === startRun) {
      this.timerId = setInterval(() => this.tick(), TICK_MS);
    }
  }

  stop(notify = true): void {
    this.runId += 1;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    const wasRunning = this.running;
    const callbacks = this.callbacks;
    this.running = false;
    this.visualQueue = [];
    this.targetEndCycle = null;
    this.sequenceEndBeat = null;
    this.lastReportedPlayheadBeat = null;

    for (const entry of this.scheduledHandles) {
      entry.handle.cancel();
    }
    this.scheduledHandles = [];
    if (wasRunning) {
      this.synth.stopAll();
      this.callbacks = null;
    }

    if (notify && wasRunning && callbacks) {
      this.activeVisualIndex = null;
      const stopRun = this.runId;
      callbacks.onStepChange(null);
      if (this.runId === stopRun) {
        callbacks.onPlayheadBeat?.(null);
      }
      if (this.runId === stopRun) {
        callbacks.onStop();
      }
    }
  }

  private tick(): void {
    if (!this.running || !this.callbacks) return;

    const currentRun = this.runId;
    const now = this.synth.getCurrentTime();
    const safeBpm = getSafeBpm(this.config.bpm);
    const secPerBeat = 60 / safeBpm;
    this.scheduledHandles = this.scheduledHandles.filter((entry) => entry.endTime > now);

    const nextPendingAbsBeat = Math.min(
      this.hasPendingStep() ? this.getNextStepAbsBeat() : Number.POSITIVE_INFINITY,
      this.hasPendingMelody() ? this.getNextMelodyAbsBeat() : Number.POSITIVE_INFINITY
    );

    if (
      this.sequenceEndBeat === null &&
      Number.isFinite(nextPendingAbsBeat) &&
      this.beatToTime(nextPendingAbsBeat, secPerBeat) < now - LOOKAHEAD_SEC
    ) {
      this.anchorTime = now + START_LEAD_SEC;
      this.anchorBeat = nextPendingAbsBeat;
      this.visualQueue = [];
    }

    const lookaheadEndTime = now + LOOKAHEAD_SEC;
    const transpose = normalizeTranspose(this.config.transpose ?? 0);

    // 1. Schedule upcoming chord steps inside lookahead window
    while (this.sequenceEndBeat === null && this.hasPendingStep()) {
      const stepSpan = this.stepSpans[this.nextStepIndex];
      const stepAbsBeat = this.getNextStepAbsBeat();
      const stepStartTime = this.beatToTime(stepAbsBeat, secPerBeat);
      if (stepStartTime > lookaheadEndTime) {
        break;
      }

      const durationSec = stepSpan.durationBeats * secPerBeat;
      if (!this.config.chordsMuted && stepSpan.step.targets.length > 0 && durationSec > 0) {
        const pcs = getTargetsPitchClasses(stepSpan.step.targets, transpose);
        const root = getTargetRootPc(stepSpan.step.targets[0], transpose);
        const midiNotes = voiceChord(pcs, root, this.config.octave);
        const handle = this.synth.scheduleChord(midiNotes, stepStartTime, durationSec);
        this.scheduledHandles.push({
          handle,
          endTime: stepStartTime + durationSec + 0.25,
        });
      }

      this.visualQueue.push({ index: stepSpan.stepIndex, time: stepStartTime });

      if (this.nextStepIndex + 1 < this.stepSpans.length) {
        this.nextStepIndex += 1;
      } else {
        this.nextStepIndex = 0;
        this.nextStepCycle += 1;
        if (this.targetEndCycle !== null && this.nextStepCycle > this.targetEndCycle) {
          this.sequenceEndBeat = this.nextStepCycle * this.totalBeats;
        }
      }
    }

    const sequenceEndTime =
      this.sequenceEndBeat !== null ? this.beatToTime(this.sequenceEndBeat, secPerBeat) : null;

    // 2. Schedule upcoming melody notes inside the same lookahead window
    while ((sequenceEndTime === null || now < sequenceEndTime) && this.hasPendingMelody()) {
      const melEvent = this.melodyEvents[this.nextMelodyIndex];
      const melAbsBeat = this.getNextMelodyAbsBeat();
      if (this.sequenceEndBeat !== null && melAbsBeat >= this.sequenceEndBeat) {
        break;
      }
      const melStartTime = this.beatToTime(melAbsBeat, secPerBeat);
      if (melStartTime > lookaheadEndTime) {
        break;
      }

      const durationSec = melEvent.durationBeats * secPerBeat;
      if (!this.config.melodyMuted && durationSec > 0) {
        const handle =
          typeof this.synth.scheduleMelodyNote === 'function'
            ? this.synth.scheduleMelodyNote(
                melEvent.pitch,
                melStartTime,
                durationSec,
                melEvent.velocity
              )
            : this.synth.scheduleChord([melEvent.pitch], melStartTime, durationSec);
        this.scheduledHandles.push({
          handle,
          endTime: melStartTime + durationSec + 0.25,
        });
      }

      this.lastScheduledMelodyAbsBeat = melAbsBeat;
      if (this.nextMelodyIndex + 1 < this.melodyEvents.length) {
        this.nextMelodyIndex += 1;
      } else {
        this.nextMelodyIndex = 0;
        this.nextMelodyCycle += 1;
      }
    }

    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now + START_LEAD_SEC) {
      const cue = this.visualQueue.shift()!;
      if (cue.index !== this.activeVisualIndex) {
        this.activeVisualIndex = cue.index;
        this.callbacks.onStepChange(cue.index);
        if (this.runId !== currentRun) return;
      }
    }

    if (this.runId !== currentRun) return;

    if (sequenceEndTime !== null && now >= sequenceEndTime) {
      this.stop(true);
      return;
    }

    if (this.callbacks.onPlayheadBeat && this.totalBeats > 0) {
      const elapsedBeats = now <= this.anchorTime ? 0 : (now - this.anchorTime) / secPerBeat;
      const rawBeat = this.anchorBeat + elapsedBeats;
      let playheadBeat: number;
      if (this.config.loop) {
        const mod = rawBeat % this.totalBeats;
        playheadBeat =
          Math.abs(mod) < PLAYHEAD_EPSILON || Math.abs(mod - this.totalBeats) < PLAYHEAD_EPSILON
            ? 0
            : mod;
      } else {
        playheadBeat = Math.min(this.totalBeats, Math.max(0, rawBeat));
      }

      if (
        this.lastReportedPlayheadBeat === null ||
        Math.abs(playheadBeat - this.lastReportedPlayheadBeat) > PLAYHEAD_EPSILON
      ) {
        this.lastReportedPlayheadBeat = playheadBeat;
        this.callbacks.onPlayheadBeat(playheadBeat);
        if (this.runId !== currentRun) return;
      }
    }
  }
}
