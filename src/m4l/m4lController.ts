import { decodeM4lState, encodeM4lState } from '../midi/progressionCodec';
import { describeTargets } from '../music/chords';
import {
  buildProgressionNoteEvents,
  clampMidiPitch,
  clampMidiVelocity,
  getTotalBeats,
  resolveStepAtBeat,
  type MidiNoteEvent,
} from '../music/noteEvents';
import { STARTER_PRESETS } from '../music/presets';
import {
  buildTonnetzLattice,
  getTargetRootPc,
  getTargetsPitchClasses,
  isValidTarget,
  midiToNoteName,
  targetKey,
  voiceChord,
} from '../music/tonnetz';
import type {
  BeatCount,
  ChordIdentity,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
  TonnetzLattice,
} from '../music/types';
import {
  findHitRegion,
  hitTestLattice,
  type UiActionHit,
  type UiHitRegion,
  type ViewportTransform,
} from './hitTest';

export interface M4lClipPayload {
  clipName: string;
  totalBeats: number;
  notes: MidiNoteEvent[];
}

export type M4lEffect =
  | { type: 'note'; pitch: number; velocity: number }
  | { type: 'schedule_audition_release'; delayMs: number }
  | { type: 'panic_flush' }
  | { type: 'state_out'; encoded: string }
  | { type: 'sync_state'; state: M4lViewState }
  | { type: 'redraw' }
  | { type: 'status'; message: string }
  | { type: 'create_clip_payload'; payload: M4lClipPayload }
  | { type: 'standalone_transport'; active: boolean; bpm: number };

export interface M4lViewState {
  progression: Progression;
  selection: SelectionTarget[];
  activeChord: ChordIdentity;
  activeVoicedNotes: string[];
  activeVoicedPitches: number[];
  velocity: number;
  loop: boolean;
  transportSync: boolean;
  isPlaying: boolean;
  livePlaying: boolean;
  standalonePlaying: boolean;
  playingStepIndex: number | null;
  shiftHeld: boolean;
  status: string;
  presetIndex: number;
  heldPitches: number[];
}

const DEFAULT_AUDITION_RELEASE_MS = 900;
const DEFAULT_MIDI_VELOCITY = 96;
const MIN_BPM = 40;
const MAX_BPM = 200;

function cloneTarget(target: SelectionTarget): SelectionTarget {
  if (target.kind === 'node') {
    return { kind: 'node', u: target.u, v: target.v };
  }
  return { kind: 'triangle', u: target.u, v: target.v, quality: target.quality };
}

function cloneTargets(targets: readonly SelectionTarget[]): SelectionTarget[] {
  const copy: SelectionTarget[] = [];
  for (let i = 0; i < targets.length; i++) {
    copy.push(cloneTarget(targets[i]));
  }
  return copy;
}

function cloneStep(step: ProgressionStep): ProgressionStep {
  return {
    id: step.id,
    beats: step.beats,
    targets: cloneTargets(step.targets),
  };
}

function cloneProgressionData(prog: Progression): Progression {
  const steps: ProgressionStep[] = [];
  for (let i = 0; i < prog.steps.length; i++) {
    steps.push(cloneStep(prog.steps[i]));
  }
  const cloned: Progression = {
    id: prog.id,
    name: prog.name,
    bpm: prog.bpm,
    octave: prog.octave,
    steps,
  };
  if (typeof prog.isPreset === 'boolean') {
    cloned.isPreset = prog.isPreset;
  }
  return cloned;
}

function containsTargetKey(targets: readonly SelectionTarget[], key: string): boolean {
  for (let i = 0; i < targets.length; i++) {
    if (targetKey(targets[i]) === key) {
      return true;
    }
  }
  return false;
}

function removeTargetByKey(targets: readonly SelectionTarget[], key: string): SelectionTarget[] {
  const next: SelectionTarget[] = [];
  for (let i = 0; i < targets.length; i++) {
    if (targetKey(targets[i]) !== key) {
      next.push(cloneTarget(targets[i]));
    }
  }
  return next;
}

function nextBeatCount(beats: BeatCount): BeatCount {
  if (beats === 1) return 2;
  if (beats === 2) return 4;
  return 1;
}

function clampBpmValue(bpm: number): number {
  const rounded = Math.round(bpm);
  if (rounded < MIN_BPM) return MIN_BPM;
  if (rounded > MAX_BPM) return MAX_BPM;
  return rounded;
}

function clampOctaveValue(octave: number): OctaveOffset {
  const rounded = Math.round(octave);
  if (rounded <= -1) return -1;
  if (rounded >= 1) return 1;
  return 0;
}

function findPresetIndexById(id: string): number {
  for (let i = 0; i < STARTER_PRESETS.length; i++) {
    if (STARTER_PRESETS[i].id === id) {
      return i;
    }
  }
  return -1;
}

function computeVoicedPitches(
  targets: readonly SelectionTarget[],
  octave: OctaveOffset
): number[] {
  if (targets.length === 0) {
    return [];
  }
  const pcs = getTargetsPitchClasses(targets);
  const rootPc = getTargetRootPc(targets[0]);
  const raw = voiceChord(pcs, rootPc, octave);
  const seen: Record<number, boolean> = {};
  const result: number[] = [];

  for (let i = 0; i < raw.length; i++) {
    const pitch = clampMidiPitch(raw[i]);
    if (!seen[pitch]) {
      seen[pitch] = true;
      result.push(pitch);
    }
  }
  return result;
}

function sortedNumericKeys(pool: Record<number, number>): number[] {
  const keys = Object.keys(pool);
  const nums: number[] = [];
  for (let i = 0; i < keys.length; i++) {
    const n = Number(keys[i]);
    if (pool[n] > 0) {
      nums.push(n);
    }
  }
  nums.sort((a, b) => a - b);
  return nums;
}

/**
 * Pure framework-free Max for Live controller managing lattice selection, Shift staging,
 * progression editing, toggleable Ableton transport sync vs standalone ticks, live BPM,
 * refcounted audition/sequence note pools, LOM clip payload emission, and pattr persistence.
 */
export class M4lController {
  private readonly lattice: TonnetzLattice;
  private progression: Progression;
  private selection: SelectionTarget[];
  private velocity: number;
  private loop: boolean;
  private transportSync: boolean;
  private livePlaying: boolean;
  private standalonePlaying: boolean;
  private playingStepIndex: number | null;
  private shiftHeld: boolean;
  private shiftStagingActive: boolean;
  private status: string;
  private presetIndex: number;
  private stepIdCounter: number;

  private lastBeat: number | null;
  private lastCycleIndex: number | null;
  private localBeat: number;

  private auditionCounts: Record<number, number>;
  private sequenceCounts: Record<number, number>;

  constructor(lattice: TonnetzLattice = buildTonnetzLattice()) {
    this.lattice = lattice;
    const starter = cloneProgressionData(STARTER_PRESETS[0]);
    starter.isPreset = true;
    this.progression = starter;
    this.selection =
      starter.steps.length > 0 ? cloneTargets(starter.steps[0].targets) : [];
    this.velocity = DEFAULT_MIDI_VELOCITY;
    this.loop = true;
    this.transportSync = true;
    this.livePlaying = false;
    this.standalonePlaying = false;
    this.playingStepIndex = null;
    this.shiftHeld = false;
    this.shiftStagingActive = false;
    this.status = 'Loaded "' + starter.name + '"';
    this.presetIndex = 0;
    this.stepIdCounter = 0;

    this.lastBeat = null;
    this.lastCycleIndex = null;
    this.localBeat = 0;

    this.auditionCounts = {};
    this.sequenceCounts = {};
  }

  getLattice(): TonnetzLattice {
    return this.lattice;
  }

  getState(): M4lViewState {
    const activeChord = describeTargets(this.selection);
    const activeVoicedPitches = computeVoicedPitches(
      this.selection,
      this.progression.octave
    );
    const activeVoicedNotes: string[] = [];
    for (let i = 0; i < activeVoicedPitches.length; i++) {
      activeVoicedNotes.push(midiToNoteName(activeVoicedPitches[i]));
    }

    const isPlaying = this.transportSync ? this.livePlaying : this.standalonePlaying;

    return {
      progression: cloneProgressionData(this.progression),
      selection: cloneTargets(this.selection),
      activeChord,
      activeVoicedNotes,
      activeVoicedPitches,
      velocity: this.velocity,
      loop: this.loop,
      transportSync: this.transportSync,
      isPlaying,
      livePlaying: this.livePlaying,
      standalonePlaying: this.standalonePlaying,
      playingStepIndex: this.playingStepIndex,
      shiftHeld: this.shiftHeld,
      status: this.status,
      presetIndex: this.presetIndex,
      heldPitches: this.getHeldPitches(),
    };
  }

  private getHeldPitches(): number[] {
    const seen: Record<number, boolean> = {};
    const pitches: number[] = [];

    const audKeys = sortedNumericKeys(this.auditionCounts);
    for (let i = 0; i < audKeys.length; i++) {
      const p = audKeys[i];
      if (!seen[p]) {
        seen[p] = true;
        pitches.push(p);
      }
    }

    const seqKeys = sortedNumericKeys(this.sequenceCounts);
    for (let i = 0; i < seqKeys.length; i++) {
      const p = seqKeys[i];
      if (!seen[p]) {
        seen[p] = true;
        pitches.push(p);
      }
    }

    pitches.sort((a, b) => a - b);
    return pitches;
  }

  private nextStepId(): string {
    this.stepIdCounter += 1;
    return 'm4l-step-' + this.stepIdCounter;
  }

  private releasePool(pool: Record<number, number>, effects: M4lEffect[]): void {
    const pitches = sortedNumericKeys(pool);
    for (let i = 0; i < pitches.length; i++) {
      const pitch = pitches[i];
      delete pool[pitch];
      const remaining = (this.auditionCounts[pitch] || 0) + (this.sequenceCounts[pitch] || 0);
      if (remaining <= 0) {
        effects.push({ type: 'note', pitch, velocity: 0 });
      }
    }
  }

  private addPoolNotes(
    pool: Record<number, number>,
    pitches: readonly number[],
    velocity: number,
    effects: M4lEffect[]
  ): void {
    for (let i = 0; i < pitches.length; i++) {
      const pitch = pitches[i];
      pool[pitch] = (pool[pitch] || 0) + 1;
      effects.push({ type: 'note', pitch, velocity });
    }
  }

  private triggerAuditionForTargets(
    targets: readonly SelectionTarget[],
    effects: M4lEffect[]
  ): void {
    this.releasePool(this.auditionCounts, effects);
    const pitches = computeVoicedPitches(targets, this.progression.octave);
    if (pitches.length === 0) {
      return;
    }
    this.addPoolNotes(this.auditionCounts, pitches, this.velocity, effects);
    effects.push({
      type: 'schedule_audition_release',
      delayMs: DEFAULT_AUDITION_RELEASE_MS,
    });
  }

  private emitStateOut(effects: M4lEffect[]): void {
    const encoded = encodeM4lState({
      version: 1,
      progression: this.progression,
      velocity: this.velocity,
      loop: this.loop,
      transportSync: this.transportSync,
    });
    effects.push({ type: 'state_out', encoded });
  }

  private emitSyncAndRedraw(effects: M4lEffect[]): void {
    effects.push({ type: 'sync_state', state: this.getState() });
    effects.push({ type: 'redraw' });
  }

  private resetTransportCursors(): void {
    this.playingStepIndex = null;
    this.lastBeat = null;
    this.lastCycleIndex = null;
    this.localBeat = 0;
  }

  private advanceSequenceToBeat(
    beat: number,
    effects: M4lEffect[],
    stopStandaloneAtEnd: boolean
  ): boolean {
    const steps = this.progression.steps;
    const totalBeats = getTotalBeats(steps);
    if (steps.length === 0 || totalBeats <= 0) {
      this.releasePool(this.sequenceCounts, effects);
      this.resetTransportCursors();
      if (stopStandaloneAtEnd && this.standalonePlaying) {
        this.standalonePlaying = false;
        effects.push({
          type: 'standalone_transport',
          active: false,
          bpm: this.progression.bpm,
        });
      }
      this.emitSyncAndRedraw(effects);
      return false;
    }

    const pos = resolveStepAtBeat(steps, beat, this.loop);
    if (pos === null) {
      this.releasePool(this.sequenceCounts, effects);
      this.playingStepIndex = null;
      this.lastBeat = beat;
      this.lastCycleIndex = null;
      if (stopStandaloneAtEnd && this.standalonePlaying) {
        this.standalonePlaying = false;
        effects.push({
          type: 'standalone_transport',
          active: false,
          bpm: this.progression.bpm,
        });
      }
      this.emitSyncAndRedraw(effects);
      return false;
    }

    const cycleIndex = this.loop ? Math.floor(beat / totalBeats) : 0;
    const rewound = this.lastBeat !== null && beat < this.lastBeat;
    const shouldTrigger =
      this.playingStepIndex === null ||
      pos.stepIndex !== this.playingStepIndex ||
      cycleIndex !== this.lastCycleIndex ||
      rewound;

    this.lastBeat = beat;
    this.lastCycleIndex = cycleIndex;

    if (!shouldTrigger) {
      return true;
    }

    this.releasePool(this.sequenceCounts, effects);
    this.playingStepIndex = pos.stepIndex;

    const step = steps[pos.stepIndex];
    const pitches = computeVoicedPitches(step.targets, this.progression.octave);
    if (pitches.length > 0) {
      this.addPoolNotes(this.sequenceCounts, pitches, this.velocity, effects);
    }

    this.emitSyncAndRedraw(effects);
    return true;
  }

  /** Handles Shift key hold/release for silent chord staging and release audition. */
  setShiftHeld(held: boolean): M4lEffect[] {
    const nextHeld = Boolean(held);
    if (nextHeld === this.shiftHeld) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.shiftHeld = nextHeld;

    if (nextHeld) {
      this.shiftStagingActive = false;
      this.status = 'Shift held — click lattice shapes silently, release to play';
      this.emitSyncAndRedraw(effects);
      return effects;
    }

    const shouldAudition = this.shiftStagingActive && this.selection.length > 0;
    this.shiftStagingActive = false;

    if (shouldAudition) {
      const chord = describeTargets(this.selection);
      this.status = 'Auditioning ' + chord.label;
      this.triggerAuditionForTargets(this.selection, effects);
    }

    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Clicks a Tonnetz node or triangle on the lattice. */
  clickLatticeTarget(target: SelectionTarget): M4lEffect[] {
    if (!isValidTarget(target, this.lattice)) {
      return [];
    }

    const effects: M4lEffect[] = [];

    if (this.shiftHeld) {
      if (!this.shiftStagingActive) {
        this.shiftStagingActive = true;
        this.selection = [cloneTarget(target)];
      } else {
        const key = targetKey(target);
        if (containsTargetKey(this.selection, key)) {
          this.selection = removeTargetByKey(this.selection, key);
        } else {
          this.selection = [...cloneTargets(this.selection), cloneTarget(target)];
        }
      }
      const chord = describeTargets(this.selection);
      this.status =
        this.selection.length > 0
          ? 'Staged ' + chord.label + ' (release Shift to play)'
          : 'Staged chord cleared';
      effects.push({ type: 'redraw' });
      return effects;
    }

    this.shiftStagingActive = false;
    this.selection = [cloneTarget(target)];
    const chord = describeTargets(this.selection);
    this.status = 'Selected ' + chord.label;
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Double-click quick-add: selects target, appends 2-beat step, auditions, and persists state. */
  quickAddTarget(target: SelectionTarget): M4lEffect[] {
    if (!isValidTarget(target, this.lattice)) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.shiftStagingActive = false;
    const cloned = cloneTarget(target);
    this.selection = [cloned];

    const newStep: ProgressionStep = {
      id: this.nextStepId(),
      beats: 2,
      targets: [cloneTarget(cloned)],
    };
    this.progression = {
      ...this.progression,
      steps: [...this.progression.steps, newStep],
      isPreset: false,
    };

    const chord = describeTargets(this.selection);
    this.status = 'Added ' + chord.label + ' (2b)';
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Appends the active selection as a 2-beat progression step. */
  addActiveChord(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    if (this.selection.length === 0) {
      this.status = 'Select a chord on the lattice first.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const newStep: ProgressionStep = {
      id: this.nextStepId(),
      beats: 2,
      targets: cloneTargets(this.selection),
    };
    this.progression = {
      ...this.progression,
      steps: [...this.progression.steps, newStep],
      isPreset: false,
    };

    const chord = describeTargets(this.selection);
    this.status = 'Added ' + chord.label + ' (2b)';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Auditions the currently active selection immediately. */
  auditionSelection(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    if (this.selection.length === 0) {
      this.status = 'No chord selected to audition.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const chord = describeTargets(this.selection);
    this.status = 'Auditioning ' + chord.label;
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Clears the current lattice selection without mutating progression steps. */
  clearSelection(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    this.shiftStagingActive = false;
    this.selection = [];
    this.status = 'Selection cleared';
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Releases currently held audition notes (respecting sequence pool refcounts). */
  releaseAudition(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    this.releasePool(this.auditionCounts, effects);
    return effects;
  }

  /** Selects a progression step into the active lattice view and auditions it. */
  selectStep(stepIndex: number): M4lEffect[] {
    if (stepIndex < 0 || stepIndex >= this.progression.steps.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const step = this.progression.steps[stepIndex];
    this.shiftStagingActive = false;
    this.selection = cloneTargets(step.targets);
    const chord = describeTargets(this.selection);
    this.status = 'Step ' + (stepIndex + 1) + ': ' + chord.label;
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Cycles a step's duration between 1, 2, and 4 beats. */
  cycleStepBeats(stepIndex: number): M4lEffect[] {
    if (stepIndex < 0 || stepIndex >= this.progression.steps.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const steps: ProgressionStep[] = [];
    let updatedBeats: BeatCount = 2;

    for (let i = 0; i < this.progression.steps.length; i++) {
      const step = this.progression.steps[i];
      if (i === stepIndex) {
        updatedBeats = nextBeatCount(step.beats);
        steps.push({
          id: step.id,
          beats: updatedBeats,
          targets: cloneTargets(step.targets),
        });
      } else {
        steps.push(cloneStep(step));
      }
    }

    this.progression = {
      ...this.progression,
      steps,
      isPreset: false,
    };
    this.status = 'Step ' + (stepIndex + 1) + ' duration: ' + updatedBeats + 'b';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Moves a progression step left (-1) or right (+1). */
  moveStep(stepIndex: number, direction: -1 | 1): M4lEffect[] {
    const steps = this.progression.steps;
    const targetIndex = stepIndex + direction;
    if (
      stepIndex < 0 ||
      stepIndex >= steps.length ||
      targetIndex < 0 ||
      targetIndex >= steps.length
    ) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < steps.length; i++) {
      nextSteps.push(cloneStep(steps[i]));
    }
    const moved = nextSteps[stepIndex];
    nextSteps[stepIndex] = nextSteps[targetIndex];
    nextSteps[targetIndex] = moved;

    if (this.playingStepIndex === stepIndex) {
      this.playingStepIndex = targetIndex;
    } else if (this.playingStepIndex === targetIndex) {
      this.playingStepIndex = stepIndex;
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      isPreset: false,
    };
    this.status = 'Moved step ' + (stepIndex + 1) + ' to ' + (targetIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Duplicates a progression step immediately after its current index. */
  duplicateStep(stepIndex: number): M4lEffect[] {
    const steps = this.progression.steps;
    if (stepIndex < 0 || stepIndex >= steps.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < steps.length; i++) {
      nextSteps.push(cloneStep(steps[i]));
      if (i === stepIndex) {
        nextSteps.push({
          id: this.nextStepId(),
          beats: steps[i].beats,
          targets: cloneTargets(steps[i].targets),
        });
      }
    }

    if (this.playingStepIndex !== null && this.playingStepIndex > stepIndex) {
      this.playingStepIndex += 1;
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      isPreset: false,
    };
    this.status = 'Duplicated step ' + (stepIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Removes a progression step and flushes held sequence notes if empty or removing active step. */
  removeStep(stepIndex: number): M4lEffect[] {
    const steps = this.progression.steps;
    if (stepIndex < 0 || stepIndex >= steps.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < steps.length; i++) {
      if (i !== stepIndex) {
        nextSteps.push(cloneStep(steps[i]));
      }
    }

    if (nextSteps.length === 0) {
      this.releasePool(this.sequenceCounts, effects);
      this.resetTransportCursors();
      if (this.standalonePlaying) {
        this.standalonePlaying = false;
        effects.push({
          type: 'standalone_transport',
          active: false,
          bpm: this.progression.bpm,
        });
      }
    } else if (this.playingStepIndex !== null) {
      if (this.playingStepIndex === stepIndex) {
        this.releasePool(this.sequenceCounts, effects);
        this.playingStepIndex = null;
      } else if (this.playingStepIndex > stepIndex) {
        this.playingStepIndex -= 1;
      }
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      isPreset: false,
    };
    this.status = 'Removed step ' + (stepIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Clears all progression steps and flushes any held sequence notes. */
  clearProgression(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const wasStandalone = this.standalonePlaying;
    this.releasePool(this.sequenceCounts, effects);
    this.standalonePlaying = false;
    this.resetTransportCursors();

    if (wasStandalone) {
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: this.progression.bpm,
      });
    }

    this.progression = {
      ...this.progression,
      steps: [],
      isPreset: false,
    };
    this.status = 'Cleared progression.';
    effects.push({ type: 'status', message: this.status });
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Cycles through built-in starter presets cleanly. */
  cyclePreset(direction: -1 | 1 = 1): M4lEffect[] {
    const baseIndex = this.presetIndex >= 0 ? this.presetIndex : 0;
    const count = STARTER_PRESETS.length;
    const nextIndex = (baseIndex + direction + count) % count;
    return this.selectPreset(nextIndex);
  }

  /** Loads a built-in starter preset by index. */
  selectPreset(index: number): M4lEffect[] {
    if (index < 0 || index >= STARTER_PRESETS.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const wasStandalone = this.standalonePlaying;
    this.releasePool(this.sequenceCounts, effects);
    this.standalonePlaying = false;
    this.resetTransportCursors();
    if (wasStandalone) {
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: this.progression.bpm,
      });
    }

    const preset = cloneProgressionData(STARTER_PRESETS[index]);
    preset.isPreset = true;
    this.progression = preset;
    this.presetIndex = index;
    this.shiftStagingActive = false;
    this.selection =
      preset.steps.length > 0 ? cloneTargets(preset.steps[0].targets) : [];
    this.status = 'Loaded "' + preset.name + '"';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Updates MIDI velocity (clamped 1..127). */
  setVelocity(velocity: number): M4lEffect[] {
    if (typeof velocity !== 'number' || !isFinite(velocity)) {
      return [];
    }
    const clamped = clampMidiVelocity(velocity);
    if (clamped === this.velocity) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.velocity = clamped;
    this.status = 'Velocity: ' + clamped;
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Updates voicing octave offset (-1, 0, +1). */
  setOctave(octave: number): M4lEffect[] {
    if (typeof octave !== 'number' || !isFinite(octave)) {
      return [];
    }
    const clamped = clampOctaveValue(octave);
    if (clamped === this.progression.octave) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.progression = {
      ...this.progression,
      octave: clamped,
    };
    this.status = 'Octave: ' + (clamped > 0 ? '+' + clamped : String(clamped));
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Updates progression BPM manually (clamped 40..200) and persists state. */
  setBpm(bpm: number): M4lEffect[] {
    if (typeof bpm !== 'number' || !isFinite(bpm)) {
      return [];
    }
    const clamped = clampBpmValue(bpm);
    if (clamped === this.progression.bpm) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.progression = {
      ...this.progression,
      bpm: clamped,
    };
    if (this.standalonePlaying) {
      effects.push({
        type: 'standalone_transport',
        active: true,
        bpm: clamped,
      });
    }
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Receives host Ableton Live BPM updates (clamped 40..200) without breaking preset identity. */
  onLiveTempo(bpm: number): M4lEffect[] {
    if (typeof bpm !== 'number' || !isFinite(bpm)) {
      return [];
    }
    const clamped = clampBpmValue(bpm);
    if (clamped === this.progression.bpm) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.progression = {
      ...this.progression,
      bpm: clamped,
    };
    if (this.standalonePlaying) {
      effects.push({
        type: 'standalone_transport',
        active: true,
        bpm: clamped,
      });
    }
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets progression looping on or off. */
  setLoop(loop: boolean): M4lEffect[] {
    const nextLoop = Boolean(loop);
    if (nextLoop === this.loop) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.loop = nextLoop;
    this.status = nextLoop ? 'Loop ON' : 'Loop OFF';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Toggles progression looping. */
  toggleLoop(): M4lEffect[] {
    return this.setLoop(!this.loop);
  }

  /**
   * Enables or disables Ableton Live transport synchronization.
   * Flushes any held sequence notes immediately when switching transport modes.
   */
  setTransportSync(enabled: boolean): M4lEffect[] {
    const nextSync = Boolean(enabled);
    if (nextSync === this.transportSync) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const wasStandalone = this.standalonePlaying;
    this.releasePool(this.sequenceCounts, effects);
    this.livePlaying = false;
    this.standalonePlaying = false;
    this.resetTransportCursors();
    this.transportSync = nextSync;

    if (wasStandalone) {
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: this.progression.bpm,
      });
    }

    this.status = nextSync
      ? 'Ableton transport sync ON'
      : 'Standalone mode (Ableton sync OFF)';
    effects.push({ type: 'status', message: this.status });
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Toggles Ableton Live transport synchronization. */
  toggleTransportSync(): M4lEffect[] {
    return this.setTransportSync(!this.transportSync);
  }

  /** Receives Ableton Live transport play/stop state when transportSync is enabled. */
  onLivePlaying(playing: boolean): M4lEffect[] {
    if (!this.transportSync) {
      return [];
    }

    const nextPlaying = Boolean(playing);
    const effects: M4lEffect[] = [];

    if (!nextPlaying) {
      this.livePlaying = false;
      this.releasePool(this.sequenceCounts, effects);
      this.resetTransportCursors();
      this.emitSyncAndRedraw(effects);
      return effects;
    }

    this.livePlaying = true;
    this.resetTransportCursors();
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Receives Ableton Live PPQ beat updates when transportSync is enabled. */
  onLiveBeat(beat: number): M4lEffect[] {
    if (!this.transportSync || !this.livePlaying) {
      return [];
    }
    if (typeof beat !== 'number' || !isFinite(beat) || beat < 0) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.advanceSequenceToBeat(beat, effects, false);
    return effects;
  }

  /** Toggles standalone progression playback (when transportSync is disabled). */
  toggleStandalonePlay(): M4lEffect[] {
    const effects: M4lEffect[] = [];

    if (this.transportSync) {
      this.status = 'Ableton Sync is ON — press Play in Live or turn Sync OFF.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    if (this.standalonePlaying) {
      this.standalonePlaying = false;
      this.releasePool(this.sequenceCounts, effects);
      this.resetTransportCursors();
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: this.progression.bpm,
      });
      this.status = 'Stopped';
      this.emitSyncAndRedraw(effects);
      return effects;
    }

    if (this.progression.steps.length === 0 || getTotalBeats(this.progression.steps) <= 0) {
      this.status = 'Add at least one chord step before playing.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    this.standalonePlaying = true;
    this.resetTransportCursors();
    effects.push({
      type: 'standalone_transport',
      active: true,
      bpm: this.progression.bpm,
    });
    this.status = 'Playing standalone (' + this.progression.bpm + ' BPM)';
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Advances standalone playback by one local beat tick (default 1 quarter-note beat). */
  onLocalBeatTick(beatsPerTick: number = 1): M4lEffect[] {
    if (this.transportSync || !this.standalonePlaying) {
      return [];
    }
    const stepBeats =
      typeof beatsPerTick === 'number' && isFinite(beatsPerTick) && beatsPerTick > 0
        ? beatsPerTick
        : 1;

    const effects: M4lEffect[] = [];
    const currentBeat = this.localBeat;
    const stillActive = this.advanceSequenceToBeat(currentBeat, effects, true);
    if (stillActive) {
      this.localBeat = currentBeat + stepBeats;
    }
    return effects;
  }

  /** Releases every open MIDI pitch across both pools and triggers Max [flush]. */
  panic(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const openPitches = this.getHeldPitches();

    for (let i = 0; i < openPitches.length; i++) {
      effects.push({ type: 'note', pitch: openPitches[i], velocity: 0 });
    }

    this.auditionCounts = {};
    this.sequenceCounts = {};

    const wasStandalone = this.standalonePlaying;
    this.livePlaying = false;
    this.standalonePlaying = false;
    this.resetTransportCursors();
    if (wasStandalone) {
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: this.progression.bpm,
      });
    }

    effects.push({ type: 'panic_flush' });
    this.status = 'Panic: released all MIDI notes.';
    effects.push({ type: 'status', message: this.status });
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Emits a Live Object Model clip creation payload or an actionable status notice if empty. */
  triggerCreateClip(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const totalBeats = getTotalBeats(this.progression.steps);
    const notes = buildProgressionNoteEvents(
      this.progression.steps,
      this.progression.octave,
      this.velocity
    );

    if (this.progression.steps.length === 0 || totalBeats <= 0 || notes.length === 0) {
      this.status = 'Add at least one chord step before creating a MIDI clip.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const trimmedName = this.progression.name.trim();
    const clipName = trimmedName.length > 0 ? trimmedName : 'Tonnetz Progression';

    this.status = 'Creating MIDI clip "' + clipName + '" (' + totalBeats + 'b)...';
    effects.push({
      type: 'create_clip_payload',
      payload: {
        clipName,
        totalBeats,
        notes,
      },
    });
    effects.push({ type: 'status', message: this.status });
    effects.push({ type: 'redraw' });
    return effects;
  }

  /**
   * Restores device state from a Max [pattr] Base64URL blob without emitting state_out back.
   * Rejects malformed blobs cleanly while leaving existing progression state untouched.
   */
  restoreSerializedState(encoded: string): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const decoded = decodeM4lState(encoded, this.lattice);

    if (!decoded.state) {
      this.status =
        'Could not restore saved state: ' + (decoded.error || 'corrupted state blob.');
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const wasStandalone = this.standalonePlaying;
    this.releasePool(this.auditionCounts, effects);
    this.releasePool(this.sequenceCounts, effects);
    this.livePlaying = false;
    this.standalonePlaying = false;
    this.resetTransportCursors();
    this.shiftStagingActive = false;

    if (wasStandalone) {
      effects.push({
        type: 'standalone_transport',
        active: false,
        bpm: decoded.state.progression.bpm,
      });
    }

    this.progression = cloneProgressionData(decoded.state.progression);
    this.velocity = decoded.state.velocity;
    this.loop = decoded.state.loop;
    this.transportSync = decoded.state.transportSync;
    this.presetIndex = this.progression.isPreset
      ? findPresetIndexById(this.progression.id)
      : -1;
    this.selection =
      this.progression.steps.length > 0
        ? cloneTargets(this.progression.steps[0].targets)
        : [];
    this.status = 'Restored "' + this.progression.name + '"';

    effects.push({ type: 'status', message: this.status });
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Updates visible status text from an external host message (e.g., LOM clip result). */
  setStatus(message: string): M4lEffect[] {
    if (typeof message !== 'string') {
      return [];
    }
    const trimmed = message.trim();
    if (trimmed.length === 0) {
      return [];
    }
    this.status = trimmed;
    const effects: M4lEffect[] = [];
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Dispatches a UI region hit action cleanly. */
  dispatchUiAction(action: UiActionHit): M4lEffect[] {
    switch (action.kind) {
      case 'add_chord':
        return this.addActiveChord();
      case 'audition':
        return this.auditionSelection();
      case 'clear_selection':
        return this.clearSelection();
      case 'toggle_sync':
        return this.toggleTransportSync();
      case 'toggle_loop':
        return this.toggleLoop();
      case 'toggle_play':
        return this.toggleStandalonePlay();
      case 'create_clip':
        return this.triggerCreateClip();
      case 'panic':
        return this.panic();
      case 'cycle_preset':
        return this.cyclePreset(action.direction);
      case 'clear_progression':
        return this.clearProgression();
      case 'scroll_steps_prev':
      case 'scroll_steps_next':
        return [];
      case 'select_step':
        return this.selectStep(action.stepIndex);
      case 'cycle_step_beats':
        return this.cycleStepBeats(action.stepIndex);
      case 'move_step':
        return this.moveStep(action.stepIndex, action.direction);
      case 'duplicate_step':
        return this.duplicateStep(action.stepIndex);
      case 'remove_step':
        return this.removeStep(action.stepIndex);
    }
  }

  /** Routes a pointer click or double-click across UI button regions first, then the lattice. */
  handleCanvasClick(
    x: number,
    y: number,
    transform: ViewportTransform,
    regions: readonly UiHitRegion[],
    isDoubleClick: boolean = false
  ): M4lEffect[] {
    if (!isDoubleClick) {
      const regionHit = findHitRegion(x, y, regions);
      if (regionHit) {
        return this.dispatchUiAction(regionHit.action);
      }
    }

    const latticeHit = hitTestLattice(x, y, this.lattice, transform);
    if (!latticeHit) {
      return [];
    }

    if (isDoubleClick && !this.shiftHeld) {
      return this.quickAddTarget(latticeHit);
    }
    return this.clickLatticeTarget(latticeHit);
  }
}
