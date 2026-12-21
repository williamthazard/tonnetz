import { decodeM4lState, encodeM4lState } from '../midi/progressionCodec';
import { describeTargets } from '../music/chords';
import {
  adjustMelodyForStepDuplicate,
  adjustMelodyForStepMove,
  adjustMelodyForStepRemove,
  adjustMelodyForStepResize,
  removeMelodyNote as removeMelodyNoteFromList,
  sanitizeMelodyNotes,
  setMelodyNoteDuration as updateMelodyNoteDuration,
  toggleOrAddMelodyNote,
} from '../music/melody';
import {
  generateDistinctRandomMelody,
  generateMelodyForProgression,
} from '../music/melodyGenerator';
import {
  TICKS_PER_BEAT_16,
  beatToTick16,
  buildMelodyNoteEvents,
  buildProgressionNoteEvents,
  clampMidiPitch,
  clampMidiVelocity,
  getTotalBeats,
  resolveStepAtBeat,
  sanitizeStepBeats,
  tick16ToBeat,
  type MidiNoteEvent,
} from '../music/noteEvents';
import { STARTER_PRESETS } from '../music/presets';
import {
  PITCH_NAMES,
  buildTonnetzLattice,
  getTargetRootPc,
  getTargetsPitchClasses,
  isValidTarget,
  midiToNoteName,
  normalizeTranspose,
  targetKey,
  voiceChord,
  voiceMelodyNote,
} from '../music/tonnetz';
import {
  QUICK_STEP_BEATS,
  type BeatCount,
  type ChordIdentity,
  type EntryMode,
  type M4lClipTarget,
  type M4lViewMode,
  type MelodyGridResolution,
  type MelodyNote,
  type MelodyStyle,
  type OctaveOffset,
  type Progression,
  type ProgressionStep,
  type SelectionTarget,
  type TonnetzLattice,
} from '../music/types';
import {
  findHitRegion,
  hitTestLattice,
  hitTestMelodyCell,
  type MelodyRollGrid,
  type UiActionHit,
  type UiHitRegion,
  type ViewportTransform,
} from './hitTest';

export interface M4lClipPayload {
  clipName: string;
  totalBeats: number;
  notes: MidiNoteEvent[];
  clipTarget?: M4lClipTarget;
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
  | { type: 'standalone_transport'; active: boolean; bpm: number }
  | { type: 'metro_interval'; bpm: number };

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
  playingTick16: number | null;
  playheadBeat: number | null;
  shiftHeld: boolean;
  status: string;
  presetIndex: number;
  heldPitches: number[];
  transpose: number;
  keyName: string;
  melody: MelodyNote[];
  entryMode: EntryMode;
  viewMode: M4lViewMode;
  clipTarget: M4lClipTarget;
  melodyStyle: MelodyStyle;
  melodyGrid: MelodyGridResolution;
  melodyOctave: OctaveOffset;
  melodyCursorBeat: number;
  melodyCursorTick16: number;
  selectedMelodyNoteId: string | null;
  chordsMuted: boolean;
  melodyMuted: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

interface ActiveMelodyInstance {
  pitch: number;
  absEndTick: number;
}

interface M4lHistorySnapshot {
  progression: Progression;
  selection: SelectionTarget[];
  presetIndex: number;
  melodyCursorTick16: number;
  selectedMelodyNoteId: string | null;
}

const DEFAULT_AUDITION_RELEASE_MS = 900;
const DEFAULT_MIDI_VELOCITY = 96;
const MIN_BPM = 40;
const MAX_BPM = 200;
const MAX_HISTORY_DEPTH = 100;
const STANDARD_CYCLE_BEATS = [1, 2, 4] as const;
const MELODY_STYLES: readonly MelodyStyle[] = ['lyrical', 'arpeggio', 'syncopated', 'counterline'];
const MELODY_GRIDS: readonly MelodyGridResolution[] = [1, 0.5, 0.25];
const CLIP_TARGETS: readonly M4lClipTarget[] = ['all', 'chords', 'melody'];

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

function cloneMelodyList(melody: readonly MelodyNote[] | undefined): MelodyNote[] {
  if (!Array.isArray(melody)) {
    return [];
  }
  const copy: MelodyNote[] = [];
  for (let i = 0; i < melody.length; i++) {
    const n = melody[i];
    const cloned: MelodyNote = {
      id: n.id,
      startBeat: n.startBeat,
      durationBeats: n.durationBeats,
      midi: n.midi,
    };
    if (typeof n.velocity === 'number' && isFinite(n.velocity)) {
      cloned.velocity = n.velocity;
    }
    copy.push(cloned);
  }
  return copy;
}

function cloneProgressionData(prog: Progression): Progression {
  const steps: ProgressionStep[] = [];
  for (let i = 0; i < prog.steps.length; i++) {
    steps.push(cloneStep(prog.steps[i]));
  }
  const totalBeats = getTotalBeats(steps);
  const cloned: Progression = {
    id: prog.id,
    name: prog.name,
    bpm: prog.bpm,
    octave: prog.octave,
    transpose: normalizeTranspose(typeof prog.transpose === 'number' ? prog.transpose : 0),
    steps,
    melody: sanitizeMelodyNotes(cloneMelodyList(prog.melody), totalBeats),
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

function nextBeatCount(beats: BeatCount, quick: boolean = false): BeatCount {
  const list: readonly number[] = quick ? QUICK_STEP_BEATS : STANDARD_CYCLE_BEATS;
  const currentTicks = beatToTick16(beats);
  for (let i = 0; i < list.length; i++) {
    if (beatToTick16(list[i]) > currentTicks) {
      return list[i];
    }
  }
  return list[0];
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

function isValidEntryMode(value: unknown): value is EntryMode {
  return value === 'chords' || value === 'melody';
}

function isValidViewMode(value: unknown): value is M4lViewMode {
  return value === 'lattice' || value === 'split' || value === 'melody';
}

function isValidClipTarget(value: unknown): value is M4lClipTarget {
  return value === 'all' || value === 'chords' || value === 'melody';
}

function isValidMelodyStyle(value: unknown): value is MelodyStyle {
  return (
    value === 'lyrical' ||
    value === 'arpeggio' ||
    value === 'syncopated' ||
    value === 'counterline'
  );
}

function isValidMelodyGrid(value: unknown): value is MelodyGridResolution {
  return value === 0.25 || value === 0.5 || value === 1;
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
  octave: OctaveOffset,
  transpose: number = 0
): number[] {
  if (targets.length === 0) {
    return [];
  }
  const pcs = getTargetsPitchClasses(targets, transpose);
  const rootPc = getTargetRootPc(targets[0], transpose);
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
  nums.sort(function compareNums(a, b): number {
    return a - b;
  });
  return nums;
}

function getTotalTicks16(steps: readonly ProgressionStep[]): number {
  let total = 0;
  for (let i = 0; i < steps.length; i++) {
    const beats = steps[i].beats;
    if (typeof beats === 'number' && isFinite(beats) && beats > 0) {
      total += beatToTick16(beats);
    }
  }
  return total;
}

function areMelodiesEqual(a: readonly MelodyNote[], b: readonly MelodyNote[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const na = a[i];
    const nb = b[i];
    if (
      na.id !== nb.id ||
      beatToTick16(na.startBeat) !== beatToTick16(nb.startBeat) ||
      beatToTick16(na.durationBeats) !== beatToTick16(nb.durationBeats) ||
      na.midi !== nb.midi ||
      na.velocity !== nb.velocity
    ) {
      return false;
    }
  }
  return true;
}

function clampCursorTick(
  tick16: number,
  totalTicks: number,
  grid: MelodyGridResolution
): number {
  if (totalTicks <= 0 || typeof tick16 !== 'number' || !isFinite(tick16) || tick16 <= 0) {
    return 0;
  }
  const rounded = Math.round(tick16);
  if (rounded < totalTicks) {
    return rounded;
  }
  const gridTicks = Math.max(1, beatToTick16(grid));
  return Math.max(0, totalTicks - gridTicks);
}

function advanceCursorTick(
  currentTick16: number,
  stepTicks: number,
  totalTicks: number
): number {
  if (totalTicks <= 0) {
    return 0;
  }
  const safeCurrent =
    typeof currentTick16 === 'number' && isFinite(currentTick16) && currentTick16 >= 0
      ? Math.round(currentTick16)
      : 0;
  const base = safeCurrent < totalTicks ? safeCurrent : 0;
  const inc = stepTicks >= 1 ? Math.round(stepTicks) : 1;
  const next = base + inc;
  return next >= totalTicks ? 0 : next;
}

function findNoteById(melody: readonly MelodyNote[], noteId: string | null): MelodyNote | null {
  if (!noteId) return null;
  for (let i = 0; i < melody.length; i++) {
    if (melody[i].id === noteId) {
      return melody[i];
    }
  }
  return null;
}

function findNoteAtTickAndMidi(
  melody: readonly MelodyNote[],
  startTick16: number,
  midi: number
): MelodyNote | null {
  for (let i = 0; i < melody.length; i++) {
    if (beatToTick16(melody[i].startBeat) === startTick16 && melody[i].midi === midi) {
      return melody[i];
    }
  }
  return null;
}

/**
 * Pure framework-free Max for Live controller managing key-centered Tonnetz lattice selection,
 * Shift staging, flexible quarter-beat progression editing, 16th-tick chord + melody playback,
 * Piano-Roll editing, vertex melody entry, deterministic auto-generation, undo/redo,
 * 3-pool refcounted MIDI output, LOM clip targets, and v1/v2 pattr persistence.
 */
export class M4lController {
  private lattice: TonnetzLattice;
  private progression: Progression;
  private selection: SelectionTarget[];
  private velocity: number;
  private loop: boolean;
  private transportSync: boolean;
  private livePlaying: boolean;
  private standalonePlaying: boolean;
  private playingStepIndex: number | null;
  private playingTick16: number | null;
  private shiftHeld: boolean;
  private shiftStagingActive: boolean;
  private status: string;
  private presetIndex: number;
  private stepIdCounter: number;

  private entryMode: EntryMode;
  private viewMode: M4lViewMode;
  private clipTarget: M4lClipTarget;
  private melodyStyle: MelodyStyle;
  private melodyGrid: MelodyGridResolution;
  private melodyOctave: OctaveOffset;
  private melodyCursorTick16: number;
  private selectedMelodyNoteId: string | null;
  private melodySeed: number;
  private chordsMuted: boolean;
  private melodyMuted: boolean;

  private lastTick16: number | null;
  private lastCycleIndex: number | null;
  private localTick16: number;

  private auditionCounts: Record<number, number>;
  private sequenceCounts: Record<number, number>;
  private melodyCounts: Record<number, number>;
  private activeMelodyInstances: ActiveMelodyInstance[];

  private undoStack: M4lHistorySnapshot[];
  private redoStack: M4lHistorySnapshot[];

  constructor(lattice: TonnetzLattice = buildTonnetzLattice()) {
    this.lattice = lattice;
    const initialOrigin = lattice.nodeById.get('n:0,0');
    const initialTranspose = initialOrigin ? normalizeTranspose(initialOrigin.pc) : 0;

    const starter = cloneProgressionData(STARTER_PRESETS[0]);
    starter.isPreset = true;
    starter.transpose = initialTranspose;
    this.progression = starter;
    this.selection =
      starter.steps.length > 0 ? cloneTargets(starter.steps[0].targets) : [];
    this.velocity = DEFAULT_MIDI_VELOCITY;
    this.loop = true;
    this.transportSync = true;
    this.livePlaying = false;
    this.standalonePlaying = false;
    this.playingStepIndex = null;
    this.playingTick16 = null;
    this.shiftHeld = false;
    this.shiftStagingActive = false;
    this.status = 'Loaded "' + starter.name + '"';
    this.presetIndex = 0;
    this.stepIdCounter = 0;

    this.entryMode = 'chords';
    this.viewMode = 'lattice';
    this.clipTarget = 'all';
    this.melodyStyle = 'lyrical';
    this.melodyGrid = 0.5;
    this.melodyOctave = 0;
    this.melodyCursorTick16 = 0;
    this.selectedMelodyNoteId = null;
    this.melodySeed = 0;
    this.chordsMuted = false;
    this.melodyMuted = false;

    this.lastTick16 = null;
    this.lastCycleIndex = null;
    this.localTick16 = 0;

    this.auditionCounts = {};
    this.sequenceCounts = {};
    this.melodyCounts = {};
    this.activeMelodyInstances = [];

    this.undoStack = [];
    this.redoStack = [];
  }

  private getTranspose(): number {
    return normalizeTranspose(
      typeof this.progression.transpose === 'number' ? this.progression.transpose : 0
    );
  }

  private getMelody(): MelodyNote[] {
    return Array.isArray(this.progression.melody) ? this.progression.melody : [];
  }

  getLattice(): TonnetzLattice {
    return this.lattice;
  }

  getState(): M4lViewState {
    const transpose = this.getTranspose();
    const melody = cloneMelodyList(this.getMelody());
    const activeChord = describeTargets(this.selection, transpose);
    const activeVoicedPitches = computeVoicedPitches(
      this.selection,
      this.progression.octave,
      transpose
    );
    const activeVoicedNotes: string[] = [];
    for (let i = 0; i < activeVoicedPitches.length; i++) {
      activeVoicedNotes.push(midiToNoteName(activeVoicedPitches[i]));
    }

    const isPlaying = this.transportSync ? this.livePlaying : this.standalonePlaying;
    const playheadBeat = this.playingTick16 !== null ? tick16ToBeat(this.playingTick16) : null;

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
      playingTick16: this.playingTick16,
      playheadBeat,
      shiftHeld: this.shiftHeld,
      status: this.status,
      presetIndex: this.presetIndex,
      heldPitches: this.getHeldPitches(),
      transpose,
      keyName: PITCH_NAMES[transpose],
      melody,
      entryMode: this.entryMode,
      viewMode: this.viewMode,
      clipTarget: this.clipTarget,
      melodyStyle: this.melodyStyle,
      melodyGrid: this.melodyGrid,
      melodyOctave: this.melodyOctave,
      melodyCursorBeat: tick16ToBeat(this.melodyCursorTick16),
      melodyCursorTick16: this.melodyCursorTick16,
      selectedMelodyNoteId: this.selectedMelodyNoteId,
      chordsMuted: this.chordsMuted,
      melodyMuted: this.melodyMuted,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  private totalPitchRefCount(pitch: number): number {
    return (
      (this.auditionCounts[pitch] || 0) +
      (this.sequenceCounts[pitch] || 0) +
      (this.melodyCounts[pitch] || 0)
    );
  }

  private getHeldPitches(): number[] {
    const seen: Record<number, boolean> = {};
    const pitches: number[] = [];

    const pools = [this.auditionCounts, this.sequenceCounts, this.melodyCounts];
    for (let pIdx = 0; pIdx < pools.length; pIdx++) {
      const keys = sortedNumericKeys(pools[pIdx]);
      for (let i = 0; i < keys.length; i++) {
        const p = keys[i];
        if (!seen[p]) {
          seen[p] = true;
          pitches.push(p);
        }
      }
    }

    pitches.sort(function comparePitches(a, b): number {
      return a - b;
    });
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
      if (this.totalPitchRefCount(pitch) <= 0) {
        effects.push({ type: 'note', pitch, velocity: 0 });
      }
    }
  }

  private releaseSinglePoolPitch(
    pool: Record<number, number>,
    pitch: number,
    effects: M4lEffect[]
  ): void {
    const current = pool[pitch] || 0;
    if (current <= 0) {
      return;
    }
    if (current <= 1) {
      delete pool[pitch];
    } else {
      pool[pitch] = current - 1;
    }
    if (this.totalPitchRefCount(pitch) <= 0) {
      effects.push({ type: 'note', pitch, velocity: 0 });
    }
  }

  private releaseAllActiveMelody(effects: M4lEffect[]): void {
    this.releasePool(this.melodyCounts, effects);
    this.activeMelodyInstances = [];
  }

  private releaseExpiredMelodyInstances(absTick16: number, effects: M4lEffect[]): void {
    if (this.activeMelodyInstances.length === 0) {
      return;
    }
    const remaining: ActiveMelodyInstance[] = [];
    for (let i = 0; i < this.activeMelodyInstances.length; i++) {
      const inst = this.activeMelodyInstances[i];
      if (inst.absEndTick <= absTick16) {
        this.releaseSinglePoolPitch(this.melodyCounts, inst.pitch, effects);
      } else {
        remaining.push(inst);
      }
    }
    this.activeMelodyInstances = remaining;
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
    const pitches = computeVoicedPitches(
      targets,
      this.progression.octave,
      this.getTranspose()
    );
    if (pitches.length === 0) {
      return;
    }
    this.addPoolNotes(this.auditionCounts, pitches, this.velocity, effects);
    effects.push({
      type: 'schedule_audition_release',
      delayMs: DEFAULT_AUDITION_RELEASE_MS,
    });
  }

  private triggerAuditionForMelodyPitch(voicedPitch: number, effects: M4lEffect[]): void {
    if (this.melodyMuted) {
      return;
    }
    this.releasePool(this.auditionCounts, effects);
    const safePitch = clampMidiPitch(voicedPitch);
    this.addPoolNotes(this.auditionCounts, [safePitch], this.velocity, effects);
    effects.push({
      type: 'schedule_audition_release',
      delayMs: DEFAULT_AUDITION_RELEASE_MS,
    });
  }

  private captureHistorySnapshot(): M4lHistorySnapshot {
    return {
      progression: cloneProgressionData(this.progression),
      selection: cloneTargets(this.selection),
      presetIndex: this.presetIndex,
      melodyCursorTick16: this.melodyCursorTick16,
      selectedMelodyNoteId: this.selectedMelodyNoteId,
    };
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(this.captureHistorySnapshot());
    if (this.undoStack.length > MAX_HISTORY_DEPTH) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private applyHistorySnapshot(snapshot: M4lHistorySnapshot, effects: M4lEffect[]): void {
    const nextProg = cloneProgressionData(snapshot.progression);
    const nextTranspose = normalizeTranspose(
      typeof nextProg.transpose === 'number' ? nextProg.transpose : 0
    );
    nextProg.transpose = nextTranspose;
    this.progression = nextProg;
    this.lattice = buildTonnetzLattice(nextTranspose);
    this.selection = cloneTargets(snapshot.selection);
    this.presetIndex = snapshot.presetIndex;

    const totalTicks = getTotalTicks16(nextProg.steps);
    this.melodyCursorTick16 = clampCursorTick(
      snapshot.melodyCursorTick16,
      totalTicks,
      this.melodyGrid
    );
    this.selectedMelodyNoteId = findNoteById(this.getMelody(), snapshot.selectedMelodyNoteId)
      ? snapshot.selectedMelodyNoteId
      : null;

    if (nextProg.steps.length === 0 || totalTicks <= 0) {
      const wasStandalone = this.standalonePlaying;
      this.releasePool(this.sequenceCounts, effects);
      this.releaseAllActiveMelody(effects);
      this.standalonePlaying = false;
      this.resetTransportCursors();
      if (wasStandalone) {
        effects.push({
          type: 'standalone_transport',
          active: false,
          bpm: this.progression.bpm,
        });
      }
    } else if (this.playingStepIndex !== null) {
      if (this.playingStepIndex >= nextProg.steps.length) {
        this.playingStepIndex = nextProg.steps.length - 1;
      }
    }
  }

  private emitStateOut(effects: M4lEffect[]): void {
    const encoded = encodeM4lState({
      version: 2,
      progression: this.progression,
      velocity: this.velocity,
      loop: this.loop,
      transportSync: this.transportSync,
      clipTarget: this.clipTarget,
      chordsMuted: this.chordsMuted,
      melodyMuted: this.melodyMuted,
    });
    effects.push({ type: 'state_out', encoded });
  }

  private emitSyncAndRedraw(effects: M4lEffect[]): void {
    effects.push({ type: 'sync_state', state: this.getState() });
    effects.push({ type: 'redraw' });
  }

  private resetTransportCursors(): void {
    this.playingStepIndex = null;
    this.playingTick16 = null;
    this.lastTick16 = null;
    this.lastCycleIndex = null;
    this.localTick16 = 0;
  }

  private advanceTransportToTick16(
    absTick16: number,
    effects: M4lEffect[],
    stopStandaloneAtEnd: boolean
  ): boolean {
    const steps = this.progression.steps;
    const totalTicks = getTotalTicks16(steps);
    if (steps.length === 0 || totalTicks <= 0) {
      this.releasePool(this.sequenceCounts, effects);
      this.releaseAllActiveMelody(effects);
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

    const beat = tick16ToBeat(absTick16);
    const pos = resolveStepAtBeat(steps, beat, this.loop);
    if (pos === null) {
      this.releasePool(this.sequenceCounts, effects);
      this.releaseAllActiveMelody(effects);
      this.playingStepIndex = null;
      this.playingTick16 = null;
      this.lastTick16 = absTick16;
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

    const rewound = this.lastTick16 !== null && absTick16 < this.lastTick16;
    if (!rewound && this.lastTick16 === absTick16 && this.playingStepIndex !== null) {
      return true;
    }

    if (rewound) {
      this.releasePool(this.sequenceCounts, effects);
      this.releaseAllActiveMelody(effects);
      this.playingStepIndex = null;
      this.lastCycleIndex = null;
    } else {
      this.releaseExpiredMelodyInstances(absTick16, effects);
    }

    const cycleIndex = this.loop ? Math.floor(absTick16 / totalTicks) : 0;
    const tickInCycle = this.loop ? absTick16 % totalTicks : absTick16;
    const shouldTriggerStep =
      this.playingStepIndex === null ||
      pos.stepIndex !== this.playingStepIndex ||
      cycleIndex !== this.lastCycleIndex ||
      rewound;

    if (shouldTriggerStep) {
      this.releasePool(this.sequenceCounts, effects);
      this.playingStepIndex = pos.stepIndex;

      if (!this.chordsMuted) {
        const step = steps[pos.stepIndex];
        const pitches = computeVoicedPitches(
          step.targets,
          this.progression.octave,
          this.getTranspose()
        );
        if (pitches.length > 0) {
          this.addPoolNotes(this.sequenceCounts, pitches, this.velocity, effects);
        }
      }
    }

    if (!this.melodyMuted) {
      const melodyEvents = buildMelodyNoteEvents(
        this.getMelody(),
        tick16ToBeat(totalTicks),
        this.progression.octave,
        this.velocity,
        this.getTranspose()
      );
      for (let i = 0; i < melodyEvents.length; i++) {
        const ev = melodyEvents[i];
        if (beatToTick16(ev.startBeat) === tickInCycle) {
          const durTicks = Math.max(1, beatToTick16(ev.durationBeats));
          this.addPoolNotes(this.melodyCounts, [ev.pitch], ev.velocity, effects);
          this.activeMelodyInstances.push({
            pitch: ev.pitch,
            absEndTick: absTick16 + durTicks,
          });
        }
      }
    }

    this.lastTick16 = absTick16;
    this.lastCycleIndex = cycleIndex;
    this.playingTick16 = tickInCycle;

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
      const chord = describeTargets(this.selection, this.getTranspose());
      this.status = 'Auditioning ' + chord.label;
      this.triggerAuditionForTargets(this.selection, effects);
    }

    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /**
   * Clicks a Tonnetz node or triangle on the lattice.
   * In `'chords'` entry mode: selects & auditions chords (or stages silently when Shift held).
   * In `'melody'` entry mode: adds/toggles a melody note at `melodyCursorBeat`, auditions it,
   * and advances the cursor by `melodyGrid`.
   */
  clickLatticeTarget(target: SelectionTarget): M4lEffect[] {
    if (!isValidTarget(target, this.lattice)) {
      return [];
    }

    if (this.entryMode === 'melody' && !this.shiftHeld) {
      return this.addMelodyVertexNote(target);
    }

    const effects: M4lEffect[] = [];
    const transpose = this.getTranspose();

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
      const chord = describeTargets(this.selection, transpose);
      this.status =
        this.selection.length > 0
          ? 'Staged ' + chord.label + ' (release Shift to play)'
          : 'Staged chord cleared';
      effects.push({ type: 'redraw' });
      return effects;
    }

    this.shiftStagingActive = false;
    this.selection = [cloneTarget(target)];
    const chord = describeTargets(this.selection, transpose);
    this.status = 'Selected ' + chord.label;
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Enters a melody note from a Tonnetz vertex or triangle root at `melodyCursorBeat`, auditions it, and advances cursor. */
  addMelodyVertexNote(target: SelectionTarget): M4lEffect[] {
    if (!isValidTarget(target, this.lattice)) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const totalTicks = getTotalTicks16(this.progression.steps);
    if (totalTicks <= 0) {
      this.status = 'Add at least one chord step before entering melody notes.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const totalBeats = tick16ToBeat(totalTicks);
    const cursorTick = clampCursorTick(this.melodyCursorTick16, totalTicks, this.melodyGrid);
    const cursorBeat = tick16ToBeat(cursorTick);
    const baseMidi = clampMidiPitch(
      72 + getTargetRootPc(target, 0) + this.melodyOctave * 12
    );
    const nextMelody = toggleOrAddMelodyNote(
      this.getMelody(),
      cursorBeat,
      baseMidi,
      this.melodyGrid,
      totalBeats
    );

    const added = findNoteAtTickAndMidi(nextMelody, cursorTick, baseMidi);
    const gridTicks = Math.max(1, beatToTick16(this.melodyGrid));
    const nextCursorTick = advanceCursorTick(cursorTick, gridTicks, totalTicks);

    this.pushUndoSnapshot();
    this.progression = {
      ...this.progression,
      melody: nextMelody,
      isPreset: false,
    };
    this.melodyCursorTick16 = nextCursorTick;
    this.selectedMelodyNoteId = added ? added.id : null;

    const voicedPitch = voiceMelodyNote(
      baseMidi,
      this.getTranspose(),
      this.progression.octave
    );
    if (added) {
      this.status =
        'Melody ' +
        midiToNoteName(voicedPitch) +
        ' at ' +
        cursorBeat +
        'b';
      this.triggerAuditionForMelodyPitch(voicedPitch, effects);
    } else {
      this.status = 'Removed melody note at ' + cursorBeat + 'b';
    }

    this.emitStateOut(effects);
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

    this.pushUndoSnapshot();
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

    const chord = describeTargets(this.selection, this.getTranspose());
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

    this.pushUndoSnapshot();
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

    const chord = describeTargets(this.selection, this.getTranspose());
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

    const chord = describeTargets(this.selection, this.getTranspose());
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

  /** Releases currently held audition notes (respecting sequence & melody pool refcounts). */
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
    const chord = describeTargets(this.selection, this.getTranspose());
    this.status = 'Step ' + (stepIndex + 1) + ': ' + chord.label;
    this.triggerAuditionForTargets(this.selection, effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets a step's duration to a quarter-beat value in `[0.25, 16]` and syncs melody notes. */
  setStepBeats(stepIndex: number, beats: number): M4lEffect[] {
    const stepsBefore = this.progression.steps;
    if (
      stepIndex < 0 ||
      stepIndex >= stepsBefore.length ||
      typeof beats !== 'number' ||
      !isFinite(beats)
    ) {
      return [];
    }

    const nextBeats = sanitizeStepBeats(beats);
    if (beatToTick16(nextBeats) === beatToTick16(stepsBefore[stepIndex].beats)) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();

    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < stepsBefore.length; i++) {
      const step = stepsBefore[i];
      if (i === stepIndex) {
        nextSteps.push({
          id: step.id,
          beats: nextBeats,
          targets: cloneTargets(step.targets),
        });
      } else {
        nextSteps.push(cloneStep(step));
      }
    }

    const nextMelody = adjustMelodyForStepResize(
      this.getMelody(),
      stepsBefore,
      stepIndex,
      nextBeats
    );
    const totalTicks = getTotalTicks16(nextSteps);
    this.melodyCursorTick16 = clampCursorTick(
      this.melodyCursorTick16,
      totalTicks,
      this.melodyGrid
    );
    if (!findNoteById(nextMelody, this.selectedMelodyNoteId)) {
      this.selectedMelodyNoteId = null;
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      melody: nextMelody,
      isPreset: false,
    };
    this.status = 'Step ' + (stepIndex + 1) + ' duration: ' + nextBeats + 'b';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Nudges a step's duration by `deltaBeats` (clamped to `[0.25, 16]`) and syncs melody notes. */
  adjustStepBeats(stepIndex: number, deltaBeats: number): M4lEffect[] {
    if (
      stepIndex < 0 ||
      stepIndex >= this.progression.steps.length ||
      typeof deltaBeats !== 'number' ||
      !isFinite(deltaBeats)
    ) {
      return [];
    }
    const currentBeats = this.progression.steps[stepIndex].beats;
    return this.setStepBeats(stepIndex, sanitizeStepBeats(currentBeats + deltaBeats));
  }

  /** Cycles a step's duration over `[1, 2, 4]` (or `QUICK_STEP_BEATS` when `quick === true`). */
  cycleStepBeats(stepIndex: number, quick: boolean = false): M4lEffect[] {
    if (stepIndex < 0 || stepIndex >= this.progression.steps.length) {
      return [];
    }
    const updatedBeats = nextBeatCount(this.progression.steps[stepIndex].beats, quick);
    return this.setStepBeats(stepIndex, updatedBeats);
  }

  /** Moves a progression step left (-1) or right (+1) and keeps melody aligned with chords. */
  moveStep(stepIndex: number, direction: -1 | 1): M4lEffect[] {
    const stepsBefore = this.progression.steps;
    const targetIndex = stepIndex + direction;
    if (
      stepIndex < 0 ||
      stepIndex >= stepsBefore.length ||
      targetIndex < 0 ||
      targetIndex >= stepsBefore.length
    ) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();

    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < stepsBefore.length; i++) {
      nextSteps.push(cloneStep(stepsBefore[i]));
    }
    const moved = nextSteps[stepIndex];
    nextSteps[stepIndex] = nextSteps[targetIndex];
    nextSteps[targetIndex] = moved;

    const nextMelody = adjustMelodyForStepMove(
      this.getMelody(),
      stepsBefore,
      stepIndex,
      direction
    );
    if (!findNoteById(nextMelody, this.selectedMelodyNoteId)) {
      this.selectedMelodyNoteId = null;
    }

    if (this.playingStepIndex === stepIndex) {
      this.playingStepIndex = targetIndex;
    } else if (this.playingStepIndex === targetIndex) {
      this.playingStepIndex = stepIndex;
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      melody: nextMelody,
      isPreset: false,
    };
    this.status = 'Moved step ' + (stepIndex + 1) + ' to ' + (targetIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Duplicates a progression step immediately after its current index and duplicates its melody notes. */
  duplicateStep(stepIndex: number): M4lEffect[] {
    const stepsBefore = this.progression.steps;
    if (stepIndex < 0 || stepIndex >= stepsBefore.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();

    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < stepsBefore.length; i++) {
      nextSteps.push(cloneStep(stepsBefore[i]));
      if (i === stepIndex) {
        nextSteps.push({
          id: this.nextStepId(),
          beats: stepsBefore[i].beats,
          targets: cloneTargets(stepsBefore[i].targets),
        });
      }
    }

    const nextMelody = adjustMelodyForStepDuplicate(
      this.getMelody(),
      stepsBefore,
      stepIndex
    );

    if (this.playingStepIndex !== null && this.playingStepIndex > stepIndex) {
      this.playingStepIndex += 1;
    }

    this.progression = {
      ...this.progression,
      steps: nextSteps,
      melody: nextMelody,
      isPreset: false,
    };
    this.status = 'Duplicated step ' + (stepIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Removes a progression step, adjusts melody timeline, and flushes held notes if needed. */
  removeStep(stepIndex: number): M4lEffect[] {
    const stepsBefore = this.progression.steps;
    if (stepIndex < 0 || stepIndex >= stepsBefore.length) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();

    const nextSteps: ProgressionStep[] = [];
    for (let i = 0; i < stepsBefore.length; i++) {
      if (i !== stepIndex) {
        nextSteps.push(cloneStep(stepsBefore[i]));
      }
    }

    const nextMelody = adjustMelodyForStepRemove(
      this.getMelody(),
      stepsBefore,
      stepIndex
    );
    const totalTicks = getTotalTicks16(nextSteps);
    this.melodyCursorTick16 = clampCursorTick(
      this.melodyCursorTick16,
      totalTicks,
      this.melodyGrid
    );
    if (!findNoteById(nextMelody, this.selectedMelodyNoteId)) {
      this.selectedMelodyNoteId = null;
    }

    if (nextSteps.length === 0) {
      this.releasePool(this.sequenceCounts, effects);
      this.releaseAllActiveMelody(effects);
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
      melody: nextMelody,
      isPreset: false,
    };
    this.status = 'Removed step ' + (stepIndex + 1);
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Clears all progression steps and melody notes, flushing any held playback notes. */
  clearProgression(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const wasStandalone = this.standalonePlaying;
    this.pushUndoSnapshot();
    this.releasePool(this.sequenceCounts, effects);
    this.releaseAllActiveMelody(effects);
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
      melody: [],
      isPreset: false,
    };
    this.melodyCursorTick16 = 0;
    this.selectedMelodyNoteId = null;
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
    this.releaseAllActiveMelody(effects);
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
    const nextTranspose = normalizeTranspose(
      typeof preset.transpose === 'number' ? preset.transpose : 0
    );
    preset.transpose = nextTranspose;
    this.progression = preset;
    this.lattice = buildTonnetzLattice(nextTranspose);
    this.presetIndex = index;
    this.shiftStagingActive = false;
    this.melodyCursorTick16 = 0;
    this.selectedMelodyNoteId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.selection =
      preset.steps.length > 0 ? cloneTargets(preset.steps[0].targets) : [];
    this.status = 'Loaded "' + preset.name + '"';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets key transposition (`0..11`), rebuilding the lattice centered at that key cleanly. */
  setTranspose(transpose: number): M4lEffect[] {
    if (typeof transpose !== 'number' || !isFinite(transpose)) {
      return [];
    }
    const nextTranspose = normalizeTranspose(transpose);
    if (nextTranspose === this.getTranspose()) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();
    this.progression = {
      ...this.progression,
      transpose: nextTranspose,
    };
    this.lattice = buildTonnetzLattice(nextTranspose);
    this.status = 'Key: ' + PITCH_NAMES[nextTranspose];
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Nudges key transposition by `delta` semitones (wrapping modulo 12). */
  nudgeTranspose(delta: number): M4lEffect[] {
    if (typeof delta !== 'number' || !isFinite(delta)) {
      return [];
    }
    return this.setTranspose(this.getTranspose() + Math.round(delta));
  }

  /** Undoes the last progression, transpose, or melody edit. */
  undo(): M4lEffect[] {
    if (this.undoStack.length === 0) {
      return [];
    }
    const effects: M4lEffect[] = [];
    const target = this.undoStack.pop()!;
    this.redoStack.push(this.captureHistorySnapshot());
    if (this.redoStack.length > MAX_HISTORY_DEPTH) {
      this.redoStack.shift();
    }
    this.applyHistorySnapshot(target, effects);
    this.status = 'Undid edit';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Redoes the most recently undone edit. */
  redo(): M4lEffect[] {
    if (this.redoStack.length === 0) {
      return [];
    }
    const effects: M4lEffect[] = [];
    const target = this.redoStack.pop()!;
    this.undoStack.push(this.captureHistorySnapshot());
    if (this.undoStack.length > MAX_HISTORY_DEPTH) {
      this.undoStack.shift();
    }
    this.applyHistorySnapshot(target, effects);
    this.status = 'Redid edit';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets lattice click entry mode (`'chords' | 'melody'`). */
  setEntryMode(entryMode: EntryMode): M4lEffect[] {
    if (!isValidEntryMode(entryMode) || entryMode === this.entryMode) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.entryMode = entryMode;
    this.shiftStagingActive = false;
    this.status = entryMode === 'melody' ? 'Lattice mode: Melody' : 'Lattice mode: Chords';
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets M4L view layout mode (`'lattice' | 'split' | 'melody'`). */
  setViewMode(viewMode: M4lViewMode): M4lEffect[] {
    if (!isValidViewMode(viewMode) || viewMode === this.viewMode) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.viewMode = viewMode;
    this.status =
      viewMode === 'split'
        ? 'View: Split (Lattice + Melody)'
        : viewMode === 'melody'
          ? 'View: Melody Roll'
          : 'View: Lattice';
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets Live Session clip export filter (`'all' | 'chords' | 'melody'`). */
  setClipTarget(clipTarget: M4lClipTarget): M4lEffect[] {
    if (!isValidClipTarget(clipTarget) || clipTarget === this.clipTarget) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.clipTarget = clipTarget;
    this.status =
      clipTarget === 'all'
        ? 'Clip Target: All (Chords + Melody)'
        : clipTarget === 'chords'
          ? 'Clip Target: Chords'
          : 'Clip Target: Melody';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Cycles Live Session clip export target across `'all'`, `'chords'`, `'melody'`. */
  cycleClipTarget(direction: -1 | 1 = 1): M4lEffect[] {
    let currentIdx = 0;
    for (let i = 0; i < CLIP_TARGETS.length; i++) {
      if (CLIP_TARGETS[i] === this.clipTarget) {
        currentIdx = i;
        break;
      }
    }
    const nextIdx = (currentIdx + direction + CLIP_TARGETS.length) % CLIP_TARGETS.length;
    return this.setClipTarget(CLIP_TARGETS[nextIdx]);
  }

  /** Sets auto-melody generator style. */
  setMelodyStyle(style: MelodyStyle): M4lEffect[] {
    if (!isValidMelodyStyle(style) || style === this.melodyStyle) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.melodyStyle = style;
    this.status = 'Melody style: ' + style;
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Cycles auto-melody generator style across all 4 styles. */
  cycleMelodyStyle(direction: -1 | 1 = 1): M4lEffect[] {
    let currentIdx = 0;
    for (let i = 0; i < MELODY_STYLES.length; i++) {
      if (MELODY_STYLES[i] === this.melodyStyle) {
        currentIdx = i;
        break;
      }
    }
    const nextIdx = (currentIdx + direction + MELODY_STYLES.length) % MELODY_STYLES.length;
    return this.setMelodyStyle(MELODY_STYLES[nextIdx]);
  }

  /** Sets Melody Roll quantization grid (`1 | 0.5 | 0.25` beats). */
  setMelodyGrid(grid: MelodyGridResolution): M4lEffect[] {
    if (!isValidMelodyGrid(grid) || grid === this.melodyGrid) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.melodyGrid = grid;
    this.melodyCursorTick16 = clampCursorTick(
      this.melodyCursorTick16,
      getTotalTicks16(this.progression.steps),
      grid
    );
    this.status = 'Melody grid: ' + (grid === 1 ? '1/4' : grid === 0.5 ? '1/8' : '1/16');
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Cycles Melody Roll quantization grid across `1/4`, `1/8`, `1/16`. */
  cycleMelodyGrid(): M4lEffect[] {
    let currentIdx = 1;
    for (let i = 0; i < MELODY_GRIDS.length; i++) {
      if (MELODY_GRIDS[i] === this.melodyGrid) {
        currentIdx = i;
        break;
      }
    }
    const nextIdx = (currentIdx + 1) % MELODY_GRIDS.length;
    return this.setMelodyGrid(MELODY_GRIDS[nextIdx]);
  }

  /** Sets Melody Roll register / vertex entry octave offset (`-1 | 0 | 1`). */
  setMelodyOctave(octave: number): M4lEffect[] {
    if (typeof octave !== 'number' || !isFinite(octave)) {
      return [];
    }
    const clamped = clampOctaveValue(octave);
    if (clamped === this.melodyOctave) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.melodyOctave = clamped;
    this.status = 'Melody octave: ' + (clamped > 0 ? '+' + clamped : String(clamped));
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Shifts Melody Roll octave window by `-1` or `+1` octave. */
  shiftMelodyOctave(delta: -1 | 1): M4lEffect[] {
    return this.setMelodyOctave(this.melodyOctave + delta);
  }

  /** Sets the melody step-entry beat cursor safely inside `[0, totalBeats)`. */
  setMelodyCursorBeat(beat: number): M4lEffect[] {
    if (typeof beat !== 'number' || !isFinite(beat)) {
      return [];
    }
    const totalTicks = getTotalTicks16(this.progression.steps);
    const nextTick = clampCursorTick(beatToTick16(beat), totalTicks, this.melodyGrid);
    if (nextTick === this.melodyCursorTick16) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.melodyCursorTick16 = nextTick;
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Selects or clears the active melody note ID for duration editing or deletion. */
  selectMelodyNote(noteId: string | null): M4lEffect[] {
    const nextId = noteId && findNoteById(this.getMelody(), noteId) ? noteId : null;
    if (nextId === this.selectedMelodyNoteId) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.selectedMelodyNoteId = nextId;
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Toggles a Piano-Roll melody cell at `(startBeat, baseMidi)` and auditions newly added notes. */
  toggleMelodyCell(
    startBeat: number,
    midi: number,
    durationBeats?: number
  ): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const totalTicks = getTotalTicks16(this.progression.steps);
    if (totalTicks <= 0) {
      this.status = 'Add at least one chord step before adding melody notes.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const totalBeats = tick16ToBeat(totalTicks);
    const dur =
      typeof durationBeats === 'number' && isFinite(durationBeats) && durationBeats > 0
        ? durationBeats
        : this.melodyGrid;
    const prevMelody = this.getMelody();
    const nextMelody = toggleOrAddMelodyNote(prevMelody, startBeat, midi, dur, totalBeats);
    if (areMelodiesEqual(prevMelody, nextMelody)) {
      return [];
    }

    this.pushUndoSnapshot();
    const targetTick = beatToTick16(Math.max(0, startBeat));
    const safeMidi = clampMidiPitch(midi);
    const matched = findNoteAtTickAndMidi(nextMelody, targetTick, safeMidi);
    const nextSelectedId = matched
      ? matched.id
      : findNoteById(nextMelody, this.selectedMelodyNoteId)
        ? this.selectedMelodyNoteId
        : null;

    this.progression = {
      ...this.progression,
      melody: nextMelody,
      isPreset: false,
    };
    this.selectedMelodyNoteId = nextSelectedId;

    if (matched) {
      const voicedPitch = voiceMelodyNote(
        matched.midi,
        this.getTranspose(),
        this.progression.octave
      );
      this.status =
        'Melody ' + midiToNoteName(voicedPitch) + ' at ' + matched.startBeat + 'b';
      this.triggerAuditionForMelodyPitch(voicedPitch, effects);
    } else {
      this.status = 'Removed melody note';
    }

    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets a melody note's duration in beats (`>= 0.25`, clamped to progression length). */
  setMelodyNoteDuration(noteId: string, durationBeats: number): M4lEffect[] {
    const totalTicks = getTotalTicks16(this.progression.steps);
    if (totalTicks <= 0 || !noteId || typeof durationBeats !== 'number' || !isFinite(durationBeats)) {
      return [];
    }
    const prevMelody = this.getMelody();
    const nextMelody = updateMelodyNoteDuration(
      prevMelody,
      noteId,
      durationBeats,
      tick16ToBeat(totalTicks)
    );
    if (areMelodiesEqual(prevMelody, nextMelody)) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();
    this.progression = {
      ...this.progression,
      melody: nextMelody,
      isPreset: false,
    };
    if (!findNoteById(nextMelody, this.selectedMelodyNoteId)) {
      this.selectedMelodyNoteId = null;
    }
    this.status = 'Updated melody note duration';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Adjusts the selected (or specified) melody note's duration by `deltaBeats`. */
  adjustMelodyNoteDuration(deltaBeats: number, noteId?: string): M4lEffect[] {
    if (typeof deltaBeats !== 'number' || !isFinite(deltaBeats)) {
      return [];
    }
    const target = findNoteById(
      this.getMelody(),
      noteId !== undefined ? noteId : this.selectedMelodyNoteId
    );
    if (!target) {
      return [];
    }
    const nextDur = Math.max(0.25, target.durationBeats + deltaBeats);
    return this.setMelodyNoteDuration(target.id, nextDur);
  }

  /** Deletes the specified (or currently selected) melody note cleanly. */
  removeMelodyNote(noteId?: string): M4lEffect[] {
    const targetId = noteId !== undefined ? noteId : this.selectedMelodyNoteId;
    if (!targetId) {
      return [];
    }
    const totalTicks = getTotalTicks16(this.progression.steps);
    const prevMelody = this.getMelody();
    const nextMelody = removeMelodyNoteFromList(
      prevMelody,
      targetId,
      totalTicks > 0 ? tick16ToBeat(totalTicks) : undefined
    );
    if (areMelodiesEqual(prevMelody, nextMelody)) {
      return [];
    }

    const effects: M4lEffect[] = [];
    this.pushUndoSnapshot();
    this.progression = {
      ...this.progression,
      melody: nextMelody,
      isPreset: false,
    };
    if (this.selectedMelodyNoteId === targetId) {
      this.selectedMelodyNoteId = null;
    }
    this.status = 'Deleted melody note';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Advances the melody step-entry cursor forward by `beats` (default `melodyGrid`) without adding a note. */
  insertMelodyRest(beats?: number): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const totalTicks = getTotalTicks16(this.progression.steps);
    if (totalTicks <= 0) {
      this.status = 'Add at least one chord step before inserting a melody rest.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const stepBeats =
      typeof beats === 'number' && isFinite(beats) && beats > 0 ? beats : this.melodyGrid;
    const stepTicks = Math.max(1, beatToTick16(stepBeats));
    this.melodyCursorTick16 = advanceCursorTick(
      this.melodyCursorTick16,
      stepTicks,
      totalTicks
    );
    this.status =
      'Melody rest (+' +
      tick16ToBeat(stepTicks) +
      'b) → cursor ' +
      tick16ToBeat(this.melodyCursorTick16) +
      'b';
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Generates an editable chord-aligned melody using `style` (or active `melodyStyle`) and `seed`. */
  generateMelody(style?: MelodyStyle, seed?: number): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const totalTicks = getTotalTicks16(this.progression.steps);
    if (totalTicks <= 0) {
      this.status = 'Add at least one chord step before generating a melody.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const effectiveStyle = isValidMelodyStyle(style) ? style : this.melodyStyle;

    this.pushUndoSnapshot();
    let effectiveSeed: number;
    let generated: MelodyNote[];
    if (typeof seed === 'number' && isFinite(seed)) {
      effectiveSeed = Math.floor(seed);
      generated = generateMelodyForProgression(
        this.progression,
        effectiveStyle,
        effectiveSeed
      );
    } else {
      const result = generateDistinctRandomMelody(
        this.progression,
        effectiveStyle,
        this.getMelody(),
        this.melodySeed
      );
      effectiveSeed = result.seed;
      generated = result.notes;
    }

    this.melodyStyle = effectiveStyle;
    this.melodySeed = effectiveSeed;
    this.selectedMelodyNoteId = null;
    this.progression = {
      ...this.progression,
      melody: generated,
      isPreset: false,
    };
    this.status =
      'Generated ' + effectiveStyle + ' melody (' + generated.length + ' notes)';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Clears all melody notes and flushes any held playback melody notes. */
  clearMelody(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    this.releaseAllActiveMelody(effects);

    const hasMelody = this.getMelody().length > 0;
    if (!hasMelody && this.selectedMelodyNoteId === null && this.melodyCursorTick16 === 0) {
      return effects;
    }

    if (hasMelody) {
      this.pushUndoSnapshot();
      this.progression = {
        ...this.progression,
        melody: [],
        isPreset: false,
      };
      this.melodyCursorTick16 = 0;
      this.selectedMelodyNoteId = null;
      this.status = 'Cleared melody.';
      this.emitStateOut(effects);
      this.emitSyncAndRedraw(effects);
      return effects;
    }

    this.melodyCursorTick16 = 0;
    this.selectedMelodyNoteId = null;
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Sets chord playback mute state, immediately flushing held chord notes when muting. */
  setChordsMuted(muted: boolean): M4lEffect[] {
    const nextMuted = Boolean(muted);
    if (nextMuted === this.chordsMuted) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.chordsMuted = nextMuted;
    if (nextMuted) {
      this.releasePool(this.sequenceCounts, effects);
    } else if (
      this.playingStepIndex !== null &&
      this.playingStepIndex >= 0 &&
      this.playingStepIndex < this.progression.steps.length &&
      (this.transportSync ? this.livePlaying : this.standalonePlaying)
    ) {
      const step = this.progression.steps[this.playingStepIndex];
      const pitches = computeVoicedPitches(
        step.targets,
        this.progression.octave,
        this.getTranspose()
      );
      if (pitches.length > 0) {
        this.addPoolNotes(this.sequenceCounts, pitches, this.velocity, effects);
      }
    }
    this.status = nextMuted ? 'Chords muted' : 'Chords active';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Toggles chord playback mute state. */
  toggleChordsMuted(): M4lEffect[] {
    return this.setChordsMuted(!this.chordsMuted);
  }

  /** Sets melody playback/audition mute state, immediately flushing held melody notes when muting. */
  setMelodyMuted(muted: boolean): M4lEffect[] {
    const nextMuted = Boolean(muted);
    if (nextMuted === this.melodyMuted) {
      return [];
    }
    const effects: M4lEffect[] = [];
    this.melodyMuted = nextMuted;
    if (nextMuted) {
      this.releaseAllActiveMelody(effects);
    }
    this.status = nextMuted ? 'Melody muted' : 'Melody active';
    this.emitStateOut(effects);
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Toggles melody playback/audition mute state. */
  toggleMelodyMuted(): M4lEffect[] {
    return this.setMelodyMuted(!this.melodyMuted);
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
        type: 'metro_interval',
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
        type: 'metro_interval',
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
   * Flushes any held sequence & melody notes immediately when switching transport modes.
   */
  setTransportSync(enabled: boolean): M4lEffect[] {
    const nextSync = Boolean(enabled);
    if (nextSync === this.transportSync) {
      return [];
    }

    const effects: M4lEffect[] = [];
    const wasStandalone = this.standalonePlaying;
    this.releasePool(this.sequenceCounts, effects);
    this.releaseAllActiveMelody(effects);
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
      this.releaseAllActiveMelody(effects);
      this.resetTransportCursors();
      this.emitSyncAndRedraw(effects);
      return effects;
    }

    this.livePlaying = true;
    this.resetTransportCursors();
    this.emitSyncAndRedraw(effects);
    return effects;
  }

  /** Receives Ableton Live integer 16th-note (`tick16`) updates when transportSync is enabled. */
  onLiveTick16(tick16: number): M4lEffect[] {
    if (!this.transportSync || !this.livePlaying) {
      return [];
    }
    if (typeof tick16 !== 'number' || !isFinite(tick16) || tick16 < 0) {
      return [];
    }

    const safeTick16 = Math.floor(tick16 + 1e-9);
    const effects: M4lEffect[] = [];
    this.advanceTransportToTick16(safeTick16, effects, false);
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

    const tick16 = Math.floor(beat * TICKS_PER_BEAT_16 + 1e-9);
    const effects: M4lEffect[] = [];
    this.advanceTransportToTick16(tick16, effects, false);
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
      this.releaseAllActiveMelody(effects);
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

    if (this.progression.steps.length === 0 || getTotalTicks16(this.progression.steps) <= 0) {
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

  /** Advances standalone playback by `ticks` 16th-note ticks (default 1 tick = 0.25 beats). */
  onLocalTick16(ticks: number = 1): M4lEffect[] {
    if (this.transportSync || !this.standalonePlaying) {
      return [];
    }
    const stepTicks =
      typeof ticks === 'number' && isFinite(ticks) && ticks >= 1
        ? Math.round(ticks)
        : 1;

    const effects: M4lEffect[] = [];
    const currentTick = this.localTick16;
    const stillActive = this.advanceTransportToTick16(currentTick, effects, true);
    if (stillActive) {
      this.localTick16 = currentTick + stepTicks;
    }
    return effects;
  }

  /** Advances standalone playback by `beatsPerTick` quarter-note beats (default 1 beat = 4 ticks). */
  onLocalBeatTick(beatsPerTick: number = 1): M4lEffect[] {
    const stepTicks =
      typeof beatsPerTick === 'number' && isFinite(beatsPerTick) && beatsPerTick > 0
        ? Math.max(1, beatToTick16(beatsPerTick))
        : TICKS_PER_BEAT_16;
    return this.onLocalTick16(stepTicks);
  }

  /** Releases every open MIDI pitch across all 3 pools and triggers Max [flush]. */
  panic(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const openPitches = this.getHeldPitches();

    for (let i = 0; i < openPitches.length; i++) {
      effects.push({ type: 'note', pitch: openPitches[i], velocity: 0 });
    }

    this.auditionCounts = {};
    this.sequenceCounts = {};
    this.melodyCounts = {};
    this.activeMelodyInstances = [];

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

  /** Emits a Live Object Model clip creation payload filtered by `clipTarget` (`all | chords | melody`). */
  triggerCreateClip(): M4lEffect[] {
    const effects: M4lEffect[] = [];
    const totalBeats = getTotalBeats(this.progression.steps);

    if (this.progression.steps.length === 0 || totalBeats <= 0) {
      this.status = 'Add at least one chord step before creating a MIDI clip.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const transpose = this.getTranspose();
    const chordNotes =
      this.clipTarget === 'melody'
        ? []
        : buildProgressionNoteEvents(
            this.progression.steps,
            this.progression.octave,
            this.velocity,
            transpose
          );
    const melodyNotes =
      this.clipTarget === 'chords'
        ? []
        : buildMelodyNoteEvents(
            this.getMelody(),
            totalBeats,
            this.progression.octave,
            this.velocity,
            transpose
          );

    if (this.clipTarget === 'melody' && melodyNotes.length === 0) {
      this.status = 'Add or generate melody notes before creating a Melody clip.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const notes: MidiNoteEvent[] = [];
    for (let i = 0; i < chordNotes.length; i++) {
      notes.push(chordNotes[i]);
    }
    for (let i = 0; i < melodyNotes.length; i++) {
      notes.push(melodyNotes[i]);
    }
    notes.sort(function compareClipEvents(a, b): number {
      if (a.startBeat !== b.startBeat) return a.startBeat - b.startBeat;
      return a.pitch - b.pitch;
    });

    if (notes.length === 0) {
      this.status = 'Add at least one chord step before creating a MIDI clip.';
      effects.push({ type: 'status', message: this.status });
      effects.push({ type: 'redraw' });
      return effects;
    }

    const trimmedName = this.progression.name.trim();
    const baseName = trimmedName.length > 0 ? trimmedName : 'Tonnetz Progression';
    const clipName =
      this.clipTarget === 'melody'
        ? baseName + ' (Melody)'
        : this.clipTarget === 'chords'
          ? baseName + ' (Chords)'
          : baseName;

    this.status = 'Creating MIDI clip "' + clipName + '" (' + totalBeats + 'b)...';
    effects.push({
      type: 'create_clip_payload',
      payload: {
        clipName,
        totalBeats,
        notes,
        clipTarget: this.clipTarget,
      },
    });
    effects.push({ type: 'status', message: this.status });
    effects.push({ type: 'redraw' });
    return effects;
  }

  /**
   * Restores device state from a Max [pattr] Base64URL blob (v1 or v2) without emitting state_out back.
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
    this.releaseAllActiveMelody(effects);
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
    const nextTranspose = this.getTranspose();
    this.lattice = buildTonnetzLattice(nextTranspose);
    this.velocity = decoded.state.velocity;
    this.loop = decoded.state.loop;
    this.transportSync = decoded.state.transportSync;
    this.clipTarget = isValidClipTarget(decoded.state.clipTarget)
      ? decoded.state.clipTarget
      : 'all';
    this.chordsMuted = Boolean(decoded.state.chordsMuted);
    this.melodyMuted = Boolean(decoded.state.melodyMuted);
    this.melodyCursorTick16 = 0;
    this.selectedMelodyNoteId = null;
    this.undoStack = [];
    this.redoStack = [];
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
        return this.cycleStepBeats(action.stepIndex, Boolean(action.quick));
      case 'adjust_step_beats':
        return this.adjustStepBeats(action.stepIndex, action.delta);
      case 'set_step_beats':
        return this.setStepBeats(action.stepIndex, action.beats);
      case 'move_step':
        return this.moveStep(action.stepIndex, action.direction);
      case 'duplicate_step':
        return this.duplicateStep(action.stepIndex);
      case 'remove_step':
        return this.removeStep(action.stepIndex);
      case 'set_transpose':
        return this.setTranspose(action.transpose);
      case 'cycle_transpose':
        return this.nudgeTranspose(action.direction !== undefined ? action.direction : 1);
      case 'set_entry_mode':
        return this.setEntryMode(action.entryMode);
      case 'set_view_mode':
        return this.setViewMode(action.viewMode);
      case 'cycle_melody_style':
        return this.cycleMelodyStyle(action.direction !== undefined ? action.direction : 1);
      case 'set_melody_grid':
        return this.setMelodyGrid(action.grid);
      case 'cycle_melody_grid':
        return this.cycleMelodyGrid();
      case 'shift_melody_octave':
        return this.shiftMelodyOctave(action.delta);
      case 'generate_melody':
        return this.generateMelody(action.style);
      case 'clear_melody':
        return this.clearMelody();
      case 'insert_melody_rest':
        return this.insertMelodyRest(action.beats);
      case 'toggle_melody_cell':
        return this.toggleMelodyCell(action.startBeat, action.midi);
      case 'set_melody_duration':
        if (action.durationBeats !== undefined) {
          const targetId =
            action.noteId !== undefined ? action.noteId : this.selectedMelodyNoteId;
          return targetId ? this.setMelodyNoteDuration(targetId, action.durationBeats) : [];
        }
        if (action.delta !== undefined) {
          return this.adjustMelodyNoteDuration(action.delta, action.noteId);
        }
        return [];
      case 'remove_melody_note':
        return this.removeMelodyNote(action.noteId);
      case 'toggle_mute_chords':
        return this.toggleChordsMuted();
      case 'toggle_mute_melody':
        return this.toggleMelodyMuted();
      case 'cycle_clip_target':
        return this.cycleClipTarget(action.direction !== undefined ? action.direction : 1);
      case 'set_clip_target':
        return this.setClipTarget(action.clipTarget);
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
    }
  }

  /**
   * Routes a pointer click or double-click across UI button regions first, then
   * optional Melody Roll grid cells, then the Tonnetz lattice (when visible).
   */
  handleCanvasClick(
    x: number,
    y: number,
    transform: ViewportTransform,
    regions: readonly UiHitRegion[],
    isDoubleClick: boolean = false,
    melodyGrid?: MelodyRollGrid | null
  ): M4lEffect[] {
    if (!isDoubleClick) {
      const regionHit = findHitRegion(x, y, regions);
      if (regionHit) {
        return this.dispatchUiAction(regionHit.action);
      }

      if (melodyGrid) {
        const cellHit = hitTestMelodyCell(x, y, melodyGrid);
        if (cellHit) {
          return this.toggleMelodyCell(cellHit.startBeat, cellHit.midi);
        }
      }
    }

    if (this.viewMode === 'melody') {
      return [];
    }

    const latticeHit = hitTestLattice(x, y, this.lattice, transform);
    if (!latticeHit) {
      return [];
    }

    if (this.entryMode === 'melody') {
      return this.clickLatticeTarget(latticeHit);
    }

    if (isDoubleClick && !this.shiftHeld) {
      return this.quickAddTarget(latticeHit);
    }
    return this.clickLatticeTarget(latticeHit);
  }
}
