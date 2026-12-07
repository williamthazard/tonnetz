import { getTargetRootPc, getTargetsPitchClasses, voiceChord } from '../music/tonnetz';
import type { OctaveOffset, ProgressionStep } from '../music/types';
import type { ScheduledHandle, SynthEngine } from './synth';

export interface SchedulerConfig {
  bpm: number;
  loop: boolean;
  octave: OctaveOffset;
}

export interface SchedulerCallbacks {
  onStepChange: (index: number | null) => void;
  onStop: () => void;
}

interface VisualCue {
  index: number;
  time: number;
}

const TICK_MS = 25;
const LOOKAHEAD_SEC = 0.1;
const START_LEAD_SEC = 0.02;

export class ProgressionScheduler {
  private readonly synth: SynthEngine;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private steps: ProgressionStep[] = [];
  private config: SchedulerConfig = { bpm: 100, loop: true, octave: 0 };
  private callbacks: SchedulerCallbacks | null = null;
  private nextStepIndex = 0;
  private nextNoteTime = 0;
  private sequenceEndTime: number | null = null;
  private activeVisualIndex: number | null = null;
  private visualQueue: VisualCue[] = [];
  private scheduledHandles: Array<{ handle: ScheduledHandle; endTime: number }> = [];
  private runId = 0;

  constructor(synth: SynthEngine) {
    this.synth = synth;
  }

  isRunning(): boolean {
    return this.running;
  }

  updateConfig(config: SchedulerConfig): void {
    this.config = { ...config };
    if (this.running && config.loop && this.sequenceEndTime !== null) {
      this.sequenceEndTime = null;
      this.nextStepIndex = 0;
    }
  }

  start(
    steps: readonly ProgressionStep[],
    config: SchedulerConfig,
    callbacks: SchedulerCallbacks
  ): void {
    this.stop(false);
    if (steps.length === 0) return;

    this.runId += 1;
    const startRun = this.runId;
    this.steps = [...steps];
    this.config = { ...config };
    this.callbacks = callbacks;
    this.running = true;
    this.nextStepIndex = 0;
    this.sequenceEndTime = null;
    this.activeVisualIndex = null;
    this.visualQueue = [];
    this.scheduledHandles = [];
    this.nextNoteTime = this.synth.getCurrentTime() + START_LEAD_SEC;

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
    this.sequenceEndTime = null;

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
        callbacks.onStop();
      }
    }
  }

  private tick(): void {
    if (!this.running || !this.callbacks) return;

    const currentRun = this.runId;
    const now = this.synth.getCurrentTime();
    this.scheduledHandles = this.scheduledHandles.filter((entry) => entry.endTime > now);

    if (this.sequenceEndTime === null && this.nextNoteTime < now - LOOKAHEAD_SEC) {
      this.nextNoteTime = now + START_LEAD_SEC;
      this.visualQueue = [];
    }

    while (
      this.sequenceEndTime === null &&
      this.nextNoteTime <= now + LOOKAHEAD_SEC
    ) {
      const stepIndex = this.nextStepIndex;
      const step = this.steps[stepIndex];
      const safeBpm = Number.isFinite(this.config.bpm) ? Math.max(40, this.config.bpm) : 100;
      const durationSec = (step.beats * 60) / safeBpm;

      if (step.targets.length > 0) {
        const pcs = getTargetsPitchClasses(step.targets);
        const root = getTargetRootPc(step.targets[0]);
        const midiNotes = voiceChord(pcs, root, this.config.octave);
        const handle = this.synth.scheduleChord(midiNotes, this.nextNoteTime, durationSec);
        this.scheduledHandles.push({
          handle,
          endTime: this.nextNoteTime + durationSec + 0.25,
        });
      }

      this.visualQueue.push({ index: stepIndex, time: this.nextNoteTime });
      this.nextNoteTime += durationSec;

      if (this.nextStepIndex + 1 < this.steps.length) {
        this.nextStepIndex += 1;
      } else if (this.config.loop) {
        this.nextStepIndex = 0;
      } else {
        this.sequenceEndTime = this.nextNoteTime;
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
    if (this.sequenceEndTime !== null && now >= this.sequenceEndTime) {
      this.stop(true);
    }
  }
}
