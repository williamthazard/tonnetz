import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ProgressionScheduler } from '../audio/scheduler';
import type { SynthEngine } from '../audio/synth';
import { decodeM4lState, encodeM4lState } from '../midi/progressionCodec';
import type { WebMidiOutputEngine, WebMidiSnapshot } from '../midi/webMidi';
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
  beatToTick16,
  clampMidiPitch,
  clampMidiVelocity,
  getTotalBeats,
  sanitizeStepBeats,
  tick16ToBeat,
} from '../music/noteEvents';
import { STARTER_PRESETS, cloneProgression } from '../music/presets';
import {
  getTargetRootPc,
  normalizeTranspose,
  targetKey,
  voiceMelodyNote,
} from '../music/tonnetz';
import {
  QUICK_STEP_BEATS,
  type BeatCount,
  type EntryMode,
  type MelodyGridResolution,
  type MelodyNote,
  type MelodyStyle,
  type OctaveOffset,
  type Progression,
  type ProgressionStep,
  type SelectionTarget,
} from '../music/types';
import {
  decodeProgressionHash,
  deleteSavedProgression,
  loadSavedProgressions,
  saveProgression,
} from '../storage/progressions';

export const AUTOSAVE_STORAGE_KEY = 'tonnetz-studio:v2:autosave';
const MAX_HISTORY_DEPTH = 100;
const STANDARD_CYCLE_BEATS = [1, 2, 4] as const;

export interface StudioProgression extends Progression {
  transpose: number;
  melody: MelodyNote[];
}

export interface StudioHistorySnapshot {
  progression: StudioProgression;
  selection: SelectionTarget[];
  melodyCursorBeat: number;
  selectedMelodyNoteId: string | null;
  wasDirty: boolean;
}

export interface StudioState {
  selection: SelectionTarget[];
  progression: StudioProgression;
  savedProgressions: Progression[];
  loop: boolean;
  volume: number;
  isPlaying: boolean;
  playingStepIndex: number | null;
  shiftHeld: boolean;
  notice: string | null;
  entryMode: EntryMode;
  melodyGrid: MelodyGridResolution;
  melodyOctave: OctaveOffset;
  melodyStyle: MelodyStyle;
  melodyCursorBeat: number;
  selectedMelodyNoteId: string | null;
  melodySeed: number;
  chordsMuted: boolean;
  melodyMuted: boolean;
  playheadBeat: number | null;
  undoStack: StudioHistorySnapshot[];
  redoStack: StudioHistorySnapshot[];
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
}

export type StudioAction =
  | { type: 'REPLACE_SELECTION'; target: SelectionTarget }
  | { type: 'TOGGLE_SELECTION'; target: SelectionTarget }
  | { type: 'ADD_SELECTION'; target: SelectionTarget }
  | { type: 'SET_SELECTION'; targets: SelectionTarget[] }
  | { type: 'CLEAR_SELECTION' }
  | { type: 'ADD_ACTIVE_CHORD' }
  | { type: 'QUICK_ADD_TARGET'; target: SelectionTarget }
  | { type: 'REMOVE_STEP'; stepId: string }
  | { type: 'DUPLICATE_STEP'; stepId: string }
  | { type: 'MOVE_STEP'; index: number; direction: -1 | 1 }
  | { type: 'CYCLE_STEP_BEATS'; stepId: string; quick?: boolean }
  | { type: 'SET_STEP_BEATS'; stepId: string; beats: BeatCount }
  | { type: 'CLEAR_PROGRESSION' }
  | { type: 'SET_PROGRESSION_NAME'; name: string }
  | { type: 'SET_BPM'; bpm: number }
  | { type: 'SET_OCTAVE'; octave: OctaveOffset }
  | { type: 'SET_TRANSPOSE'; transpose: number }
  | { type: 'NUDGE_TRANSPOSE'; delta: number }
  | { type: 'SET_VOLUME'; volume: number }
  | { type: 'TOGGLE_LOOP' }
  | { type: 'SET_PLAYING'; isPlaying: boolean; stepIndex?: number | null }
  | { type: 'SET_PLAYING_STEP'; stepIndex: number | null }
  | { type: 'SET_PLAYHEAD_BEAT'; beat: number | null }
  | { type: 'SET_SHIFT_HELD'; shiftHeld: boolean }
  | { type: 'SET_ENTRY_MODE'; entryMode: EntryMode }
  | { type: 'SET_MELODY_GRID'; grid: MelodyGridResolution }
  | { type: 'SET_MELODY_OCTAVE'; octave: OctaveOffset }
  | { type: 'SET_MELODY_STYLE'; style: MelodyStyle }
  | { type: 'SET_MELODY_CURSOR_BEAT'; beat: number }
  | { type: 'SELECT_MELODY_NOTE'; noteId: string | null }
  | {
      type: 'TOGGLE_MELODY_NOTE';
      startBeat: number;
      midi: number;
      durationBeats?: number;
      velocity?: number;
    }
  | { type: 'SET_MELODY_NOTE_DURATION'; noteId: string; durationBeats: number }
  | { type: 'REMOVE_MELODY_NOTE'; noteId: string }
  | { type: 'INSERT_MELODY_REST'; beats?: number }
  | {
      type: 'ADD_MELODY_VERTEX_NOTE';
      target: SelectionTarget;
      octaveOffset?: OctaveOffset;
      durationBeats?: number;
      velocity?: number;
    }
  | { type: 'GENERATE_MELODY'; style?: MelodyStyle; seed?: number }
  | { type: 'CLEAR_MELODY' }
  | { type: 'TOGGLE_CHORDS_MUTED' }
  | { type: 'TOGGLE_MELODY_MUTED' }
  | { type: 'SET_CHORDS_MUTED'; muted: boolean }
  | { type: 'SET_MELODY_MUTED'; muted: boolean }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'SELECT_PROGRESSION'; progression: Progression }
  | { type: 'NEW_PROGRESSION' }
  | { type: 'SAVE_CURRENT' }
  | { type: 'DELETE_SAVED'; id: string }
  | { type: 'SET_NOTICE'; notice: string | null };

export type StudioReducerAction =
  | Exclude<StudioAction, { type: 'SAVE_CURRENT' } | { type: 'DELETE_SAVED' }>
  | { type: 'APPLY_SAVE_RESULT'; progressions: Progression[]; saved: Progression; error: string | null }
  | { type: 'APPLY_DELETE_RESULT'; id: string; progressions: Progression[]; error: string | null };

export type MidiEngineLike = Pick<
  WebMidiOutputEngine,
  'getSnapshot' | 'subscribe' | 'setMelodyChannel'
>;

export interface UseStudioStateOptions {
  initialHash?: string;
  synth?: SynthEngine;
  scheduler?: ProgressionScheduler;
  midiEngine?: MidiEngineLike;
  autosave?: boolean;
}

interface AutosaveDraftEnvelope {
  v: 2;
  state: string;
  entryMode?: EntryMode;
  melodyGrid?: MelodyGridResolution;
  melodyOctave?: OctaveOffset;
  melodyStyle?: MelodyStyle;
}

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function cloneTargets(targets: readonly SelectionTarget[]): SelectionTarget[] {
  return targets.map((t) => ({ ...t }));
}

function cloneMelodyList(melody: readonly MelodyNote[]): MelodyNote[] {
  return melody.map((n) => (n.velocity !== undefined ? { ...n } : { id: n.id, startBeat: n.startBeat, durationBeats: n.durationBeats, midi: n.midi }));
}

function cloneStudioProgression(progression: StudioProgression): StudioProgression {
  return {
    id: progression.id,
    name: progression.name,
    bpm: progression.bpm,
    octave: progression.octave,
    isPreset: progression.isPreset,
    transpose: normalizeTranspose(progression.transpose),
    steps: progression.steps.map((s) => ({
      id: s.id,
      beats: s.beats,
      targets: cloneTargets(s.targets),
    })),
    melody: cloneMelodyList(progression.melody),
  };
}

function normalizeProgression(
  progression: Progression,
  preservePresetId = true
): StudioProgression {
  const cloned = progression.isPreset
    ? {
        ...cloneProgression(progression, preservePresetId ? progression.id : undefined),
        id: progression.id,
        isPreset: true,
      }
    : cloneProgression(progression);

  const steps: ProgressionStep[] = cloned.steps.map((step, index) => ({
    id: progression.steps[index]?.id || step.id,
    beats: sanitizeStepBeats(step.beats),
    targets: cloneTargets(step.targets),
  }));
  const totalBeats = getTotalBeats(steps);
  const transpose = normalizeTranspose(progression.transpose ?? 0);
  const melody = sanitizeMelodyNotes(progression.melody ?? [], totalBeats);

  return {
    id: cloned.id,
    name: cloned.name,
    bpm: cloned.bpm,
    octave: cloned.octave,
    isPreset: cloned.isPreset,
    transpose,
    steps,
    melody,
  };
}

function defaultPresetProgression(): StudioProgression {
  const fallback = normalizeProgression(STARTER_PRESETS[0], true);
  fallback.id = STARTER_PRESETS[0].id;
  fallback.isPreset = true;
  return fallback;
}

function clampOctaveOffset(octave: number): OctaveOffset {
  if (octave <= -1) return -1;
  if (octave >= 1) return 1;
  return 0;
}

function isValidMelodyGrid(value: unknown): value is MelodyGridResolution {
  return value === 0.25 || value === 0.5 || value === 1;
}

function isValidMelodyStyle(value: unknown): value is MelodyStyle {
  return (
    value === 'lyrical' ||
    value === 'arpeggio' ||
    value === 'syncopated' ||
    value === 'counterline'
  );
}

function isValidEntryMode(value: unknown): value is EntryMode {
  return value === 'chords' || value === 'melody';
}

function nextCycleStepBeats(beats: BeatCount, quick = false): BeatCount {
  const list: readonly number[] = quick ? QUICK_STEP_BEATS : STANDARD_CYCLE_BEATS;
  const currentTicks = beatToTick16(beats);
  for (let i = 0; i < list.length; i++) {
    if (beatToTick16(list[i]) > currentTicks) {
      return list[i];
    }
  }
  return list[0];
}

function clampMelodyCursor(
  beat: number,
  totalBeats: number,
  grid: MelodyGridResolution
): number {
  if (totalBeats <= 0 || !Number.isFinite(beat) || beat <= 0) {
    return 0;
  }
  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0) return 0;

  const beatTicks = Math.max(0, beatToTick16(beat));
  if (beatTicks < totalTicks) {
    return tick16ToBeat(beatTicks);
  }
  const gridTicks = Math.max(1, beatToTick16(grid));
  const clampedTicks = Math.max(0, totalTicks - gridTicks);
  return tick16ToBeat(clampedTicks);
}

function advanceMelodyCursorBeat(
  currentBeat: number,
  stepBeats: number,
  totalBeats: number
): number {
  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0) return 0;

  const safeCurrentTick =
    Number.isFinite(currentBeat) && currentBeat >= 0 ? beatToTick16(currentBeat) : 0;
  const baseTick = safeCurrentTick < totalTicks ? safeCurrentTick : 0;
  const stepTicks = Math.max(
    1,
    Number.isFinite(stepBeats) && stepBeats > 0 ? beatToTick16(stepBeats) : 1
  );
  const nextTick = baseTick + stepTicks;
  return nextTick >= totalTicks ? 0 : tick16ToBeat(nextTick);
}

function areMelodiesEqual(a: readonly MelodyNote[], b: readonly MelodyNote[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const na = a[i];
    const nb = b[i];
    if (
      na.id !== nb.id ||
      na.startBeat !== nb.startBeat ||
      na.durationBeats !== nb.durationBeats ||
      na.midi !== nb.midi ||
      na.velocity !== nb.velocity
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Computes the untransposed base-C MIDI pitch for a Tonnetz node or triangle root
 * centered at C5 (72) and shifted by `melodyOctave`.
 */
export function melodyMidiFromTarget(
  target: SelectionTarget,
  melodyOctave: OctaveOffset = 0
): number {
  const pc = getTargetRootPc(target, 0);
  return clampMidiPitch(72 + pc + clampOctaveOffset(melodyOctave) * 12);
}

function makeHistorySnapshot(state: StudioState): StudioHistorySnapshot {
  return {
    progression: cloneStudioProgression(state.progression),
    selection: cloneTargets(state.selection),
    melodyCursorBeat: state.melodyCursorBeat,
    selectedMelodyNoteId: state.selectedMelodyNoteId,
    wasDirty: state.isDirty,
  };
}

function commitProgressionEdit(
  state: StudioState,
  nextProgression: StudioProgression,
  extra: Partial<StudioState> = {}
): StudioState {
  const totalBeats = getTotalBeats(nextProgression.steps);
  const candidateCursor =
    extra.melodyCursorBeat !== undefined ? extra.melodyCursorBeat : state.melodyCursorBeat;
  const candidateGrid = extra.melodyGrid ?? state.melodyGrid;
  const clampedCursor = clampMelodyCursor(candidateCursor, totalBeats, candidateGrid);

  const candidateSelectedId =
    extra.selectedMelodyNoteId !== undefined
      ? extra.selectedMelodyNoteId
      : state.selectedMelodyNoteId;
  const selectedExists =
    candidateSelectedId !== null &&
    nextProgression.melody.some((n) => n.id === candidateSelectedId);

  const nextUndo = [...state.undoStack, makeHistorySnapshot(state)].slice(-MAX_HISTORY_DEPTH);

  return {
    ...state,
    ...extra,
    progression: nextProgression,
    melodyCursorBeat: clampedCursor,
    selectedMelodyNoteId: selectedExists ? candidateSelectedId : null,
    undoStack: nextUndo,
    redoStack: [],
    canUndo: true,
    canRedo: false,
    isDirty: true,
  };
}

function applyHistoryRestore(
  state: StudioState,
  target: StudioHistorySnapshot,
  nextUndoStack: StudioHistorySnapshot[],
  nextRedoStack: StudioHistorySnapshot[]
): StudioState {
  const restoredProgression = cloneStudioProgression(target.progression);
  restoredProgression.bpm = state.progression.bpm;
  restoredProgression.octave = state.progression.octave;
  restoredProgression.name = state.progression.name;

  const totalBeats = getTotalBeats(restoredProgression.steps);
  const emptySteps = restoredProgression.steps.length === 0;
  const playingStepIndex =
    emptySteps
      ? null
      : state.playingStepIndex !== null
        ? Math.min(state.playingStepIndex, restoredProgression.steps.length - 1)
        : null;

  const selectedExists =
    target.selectedMelodyNoteId !== null &&
    restoredProgression.melody.some((n) => n.id === target.selectedMelodyNoteId);

  return {
    ...state,
    progression: restoredProgression,
    selection: cloneTargets(target.selection),
    melodyCursorBeat: clampMelodyCursor(target.melodyCursorBeat, totalBeats, state.melodyGrid),
    selectedMelodyNoteId: selectedExists ? target.selectedMelodyNoteId : null,
    isPlaying: emptySteps ? false : state.isPlaying,
    playingStepIndex,
    playheadBeat: emptySteps ? null : state.playheadBeat,
    undoStack: nextUndoStack,
    redoStack: nextRedoStack,
    canUndo: nextUndoStack.length > 0,
    canRedo: nextRedoStack.length > 0,
    isDirty: target.wasDirty,
  };
}

function loadAutosavedDraft(): {
  progression: StudioProgression;
  loop: boolean;
  chordsMuted: boolean;
  melodyMuted: boolean;
  entryMode: EntryMode;
  melodyGrid: MelodyGridResolution;
  melodyOctave: OctaveOffset;
  melodyStyle: MelodyStyle;
} | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<AutosaveDraftEnvelope> | null;
    if (!parsed || parsed.v !== 2 || typeof parsed.state !== 'string') {
      return null;
    }
    const decoded = decodeM4lState(parsed.state);
    if (!decoded.state) {
      return null;
    }

    return {
      progression: normalizeProgression(decoded.state.progression, true),
      loop: decoded.state.loop,
      chordsMuted: Boolean(decoded.state.chordsMuted),
      melodyMuted: Boolean(decoded.state.melodyMuted),
      entryMode: isValidEntryMode(parsed.entryMode) ? parsed.entryMode : 'chords',
      melodyGrid: isValidMelodyGrid(parsed.melodyGrid) ? parsed.melodyGrid : 0.5,
      melodyOctave:
        parsed.melodyOctave === -1 || parsed.melodyOctave === 0 || parsed.melodyOctave === 1
          ? parsed.melodyOctave
          : 0,
      melodyStyle: isValidMelodyStyle(parsed.melodyStyle) ? parsed.melodyStyle : 'lyrical',
    };
  } catch {
    return null;
  }
}

function persistAutosavedDraft(state: StudioState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    const encoded = encodeM4lState({
      version: 2,
      progression: state.progression,
      velocity: 96,
      loop: state.loop,
      transportSync: true,
      chordsMuted: state.chordsMuted,
      melodyMuted: state.melodyMuted,
    });
    const envelope: AutosaveDraftEnvelope = {
      v: 2,
      state: encoded,
      entryMode: state.entryMode,
      melodyGrid: state.melodyGrid,
      melodyOctave: state.melodyOctave,
      melodyStyle: state.melodyStyle,
    };
    window.localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Autosave failures (e.g. quota/private browsing) must never break state updates.
  }
}

function insertMelodyStepNote(
  melody: readonly MelodyNote[],
  startBeat: number,
  midi: number,
  durationBeats: number,
  totalBeats: number,
  velocity?: number
): { melody: MelodyNote[]; insertedId: string | null } {
  const startTick = beatToTick16(startBeat);
  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0 || startTick < 0 || startTick >= totalTicks) {
    return { melody: sanitizeMelodyNotes(melody, totalBeats), insertedId: null };
  }

  const rawDurTick = beatToTick16(durationBeats);
  const minDurTick = rawDurTick >= 1 ? rawDurTick : 1;
  const remainingTicks = totalTicks - startTick;
  const durTick = minDurTick < remainingTicks ? minDurTick : remainingTicks;
  const endTick = startTick + durTick;
  const safeMidi = clampMidiPitch(midi);

  const kept = melody.filter((note) => {
    if (note.midi !== safeMidi) return true;
    const nStart = beatToTick16(note.startBeat);
    const nEnd = nStart + beatToTick16(note.durationBeats);
    return !(nStart < endTick && nEnd > startTick);
  });

  const newId = makeId('mel');
  const noteRecord: MelodyNote = {
    id: newId,
    startBeat: tick16ToBeat(startTick),
    durationBeats: tick16ToBeat(durTick),
    midi: safeMidi,
  };
  if (typeof velocity === 'number' && Number.isFinite(velocity)) {
    noteRecord.velocity = clampMidiVelocity(velocity);
  }

  const next = sanitizeMelodyNotes([...kept, noteRecord], totalBeats);
  const inserted = next.find(
    (n) => n.id === newId || (beatToTick16(n.startBeat) === startTick && n.midi === safeMidi)
  );
  return { melody: next, insertedId: inserted ? inserted.id : null };
}

export function createInitialState(
  initialHash?: string,
  useAutosave = false
): StudioState {
  const hash = initialHash !== undefined ? initialHash : window.location.hash;
  const savedResult = loadSavedProgressions();
  const hashResult = decodeProgressionHash(hash);
  const autosaved = !hashResult.progression && useAutosave ? loadAutosavedDraft() : null;

  const initialProgression = hashResult.progression
    ? normalizeProgression(hashResult.progression, false)
    : autosaved
      ? autosaved.progression
      : defaultPresetProgression();

  return {
    selection: initialProgression.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
    progression: initialProgression,
    savedProgressions: savedResult.progressions,
    loop: autosaved ? autosaved.loop : true,
    volume: 0.75,
    isPlaying: false,
    playingStepIndex: null,
    shiftHeld: false,
    notice: hashResult.error ?? savedResult.error,
    entryMode: autosaved ? autosaved.entryMode : 'chords',
    melodyGrid: autosaved ? autosaved.melodyGrid : 0.5,
    melodyOctave: autosaved ? autosaved.melodyOctave : 0,
    melodyStyle: autosaved ? autosaved.melodyStyle : 'lyrical',
    melodyCursorBeat: 0,
    selectedMelodyNoteId: null,
    melodySeed: 0,
    chordsMuted: autosaved ? autosaved.chordsMuted : false,
    melodyMuted: autosaved ? autosaved.melodyMuted : false,
    playheadBeat: null,
    undoStack: [],
    redoStack: [],
    canUndo: false,
    canRedo: false,
    isDirty: false,
  };
}

export function studioReducer(state: StudioState, action: StudioReducerAction): StudioState {
  switch (action.type) {
    case 'REPLACE_SELECTION':
      return { ...state, selection: [{ ...action.target }] };

    case 'TOGGLE_SELECTION': {
      const key = targetKey(action.target);
      const exists = state.selection.some((t) => targetKey(t) === key);
      const nextSelection = exists
        ? state.selection.filter((t) => targetKey(t) !== key)
        : [...state.selection, { ...action.target }];
      return { ...state, selection: nextSelection };
    }

    case 'ADD_SELECTION': {
      const key = targetKey(action.target);
      if (state.selection.some((t) => targetKey(t) === key)) {
        return state;
      }
      return { ...state, selection: [...state.selection, { ...action.target }] };
    }

    case 'SET_SELECTION':
      return { ...state, selection: cloneTargets(action.targets) };

    case 'CLEAR_SELECTION':
      return { ...state, selection: [] };

    case 'ADD_ACTIVE_CHORD': {
      if (state.selection.length === 0) return state;
      const newStep: ProgressionStep = {
        id: makeId('step'),
        beats: 2,
        targets: cloneTargets(state.selection),
      };
      return commitProgressionEdit(state, {
        ...state.progression,
        steps: [...state.progression.steps, newStep],
      });
    }

    case 'QUICK_ADD_TARGET': {
      const newStep: ProgressionStep = {
        id: makeId('step'),
        beats: 2,
        targets: [{ ...action.target }],
      };
      return commitProgressionEdit(
        state,
        {
          ...state.progression,
          steps: [...state.progression.steps, newStep],
        },
        { selection: [{ ...action.target }] }
      );
    }

    case 'REMOVE_STEP': {
      const stepsBefore = state.progression.steps;
      const removedIndex = stepsBefore.findIndex((s) => s.id === action.stepId);
      if (removedIndex < 0) return state;

      const steps = stepsBefore.filter((s) => s.id !== action.stepId);
      const melody = adjustMelodyForStepRemove(
        state.progression.melody,
        stepsBefore,
        removedIndex
      );

      let isPlaying = state.isPlaying;
      let playingStepIndex = state.playingStepIndex;
      let playheadBeat = state.playheadBeat;

      if (steps.length === 0) {
        isPlaying = false;
        playingStepIndex = null;
        playheadBeat = null;
      } else if (playingStepIndex !== null) {
        if (playingStepIndex === removedIndex) {
          playingStepIndex = Math.min(removedIndex, steps.length - 1);
        } else if (playingStepIndex > removedIndex) {
          playingStepIndex = playingStepIndex - 1;
        }
      }

      return commitProgressionEdit(
        state,
        { ...state.progression, steps, melody },
        { isPlaying, playingStepIndex, playheadBeat }
      );
    }

    case 'DUPLICATE_STEP': {
      const stepsBefore = state.progression.steps;
      const idx = stepsBefore.findIndex((s) => s.id === action.stepId);
      if (idx < 0) return state;

      const source = stepsBefore[idx];
      const copy: ProgressionStep = {
        id: makeId('step'),
        beats: source.beats,
        targets: cloneTargets(source.targets),
      };
      const steps = [
        ...stepsBefore.slice(0, idx + 1),
        copy,
        ...stepsBefore.slice(idx + 1),
      ];
      const melody = adjustMelodyForStepDuplicate(state.progression.melody, stepsBefore, idx);
      const playingStepIndex =
        state.playingStepIndex !== null && state.playingStepIndex > idx
          ? state.playingStepIndex + 1
          : state.playingStepIndex;

      return commitProgressionEdit(
        state,
        { ...state.progression, steps, melody },
        { playingStepIndex }
      );
    }

    case 'MOVE_STEP': {
      const stepsBefore = state.progression.steps;
      if (action.direction !== -1 && action.direction !== 1) return state;
      const targetIndex = action.index + action.direction;
      if (
        action.index < 0 ||
        action.index >= stepsBefore.length ||
        targetIndex < 0 ||
        targetIndex >= stepsBefore.length
      ) {
        return state;
      }

      const steps = [...stepsBefore];
      const [moved] = steps.splice(action.index, 1);
      steps.splice(targetIndex, 0, moved);

      const melody = adjustMelodyForStepMove(
        state.progression.melody,
        stepsBefore,
        action.index,
        action.direction
      );

      let playingStepIndex = state.playingStepIndex;
      if (playingStepIndex === action.index) {
        playingStepIndex = targetIndex;
      } else if (playingStepIndex === targetIndex) {
        playingStepIndex = action.index;
      }

      return commitProgressionEdit(
        state,
        { ...state.progression, steps, melody },
        { playingStepIndex }
      );
    }

    case 'CYCLE_STEP_BEATS':
    case 'SET_STEP_BEATS': {
      const stepsBefore = state.progression.steps;
      const stepIndex = stepsBefore.findIndex((s) => s.id === action.stepId);
      if (stepIndex < 0) return state;

      let nextBeats: BeatCount;
      if (action.type === 'SET_STEP_BEATS') {
        if (typeof action.beats !== 'number' || !Number.isFinite(action.beats)) {
          return state;
        }
        nextBeats = sanitizeStepBeats(action.beats);
      } else {
        nextBeats = nextCycleStepBeats(stepsBefore[stepIndex].beats, action.quick);
      }

      if (beatToTick16(nextBeats) === beatToTick16(stepsBefore[stepIndex].beats)) {
        return state;
      }

      const steps = stepsBefore.map((s, idx) =>
        idx === stepIndex ? { ...s, beats: nextBeats } : s
      );
      const melody = adjustMelodyForStepResize(
        state.progression.melody,
        stepsBefore,
        stepIndex,
        nextBeats
      );

      return commitProgressionEdit(state, { ...state.progression, steps, melody });
    }

    case 'CLEAR_PROGRESSION': {
      if (
        state.progression.steps.length === 0 &&
        state.progression.melody.length === 0 &&
        !state.isPlaying &&
        state.playingStepIndex === null &&
        state.playheadBeat === null &&
        state.melodyCursorBeat === 0 &&
        state.selectedMelodyNoteId === null
      ) {
        return state;
      }

      return commitProgressionEdit(
        state,
        { ...state.progression, steps: [], melody: [] },
        {
          isPlaying: false,
          playingStepIndex: null,
          playheadBeat: null,
          melodyCursorBeat: 0,
          selectedMelodyNoteId: null,
        }
      );
    }

    case 'SET_PROGRESSION_NAME': {
      if (action.name === state.progression.name) return state;
      return {
        ...state,
        isDirty: true,
        progression: { ...state.progression, name: action.name },
      };
    }

    case 'SET_BPM': {
      if (!Number.isFinite(action.bpm)) return state;
      const bpm = Math.max(40, Math.min(200, Math.round(action.bpm)));
      if (bpm === state.progression.bpm) return state;
      return {
        ...state,
        isDirty: true,
        progression: { ...state.progression, bpm },
      };
    }

    case 'SET_OCTAVE': {
      if (action.octave === state.progression.octave) return state;
      return {
        ...state,
        isDirty: true,
        progression: { ...state.progression, octave: action.octave },
      };
    }

    case 'SET_TRANSPOSE':
    case 'NUDGE_TRANSPOSE': {
      const raw =
        action.type === 'SET_TRANSPOSE'
          ? action.transpose
          : state.progression.transpose + action.delta;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return state;
      }
      const transpose = normalizeTranspose(raw);
      if (transpose === state.progression.transpose) {
        return state;
      }
      return commitProgressionEdit(state, { ...state.progression, transpose });
    }

    case 'SET_VOLUME': {
      if (!Number.isFinite(action.volume)) return state;
      return { ...state, volume: Math.max(0, Math.min(1, action.volume)) };
    }

    case 'TOGGLE_LOOP':
      return { ...state, loop: !state.loop };

    case 'SET_PLAYING':
      return {
        ...state,
        isPlaying: action.isPlaying,
        playingStepIndex: action.isPlaying ? (action.stepIndex ?? 0) : null,
        playheadBeat: action.isPlaying
          ? action.stepIndex === undefined || action.stepIndex === 0
            ? 0
            : state.playheadBeat
          : null,
      };

    case 'SET_PLAYING_STEP':
      return { ...state, playingStepIndex: action.stepIndex };

    case 'SET_PLAYHEAD_BEAT': {
      if (action.beat === null) {
        return state.playheadBeat === null ? state : { ...state, playheadBeat: null };
      }
      if (typeof action.beat !== 'number' || !Number.isFinite(action.beat) || action.beat < 0) {
        return state;
      }
      if (state.playheadBeat === action.beat) {
        return state;
      }
      return { ...state, playheadBeat: action.beat };
    }

    case 'SET_SHIFT_HELD':
      return state.shiftHeld === action.shiftHeld ? state : { ...state, shiftHeld: action.shiftHeld };

    case 'SET_ENTRY_MODE':
      if (!isValidEntryMode(action.entryMode) || state.entryMode === action.entryMode) {
        return state;
      }
      return { ...state, entryMode: action.entryMode };

    case 'SET_MELODY_GRID':
      if (!isValidMelodyGrid(action.grid) || state.melodyGrid === action.grid) {
        return state;
      }
      return {
        ...state,
        melodyGrid: action.grid,
        melodyCursorBeat: clampMelodyCursor(
          state.melodyCursorBeat,
          getTotalBeats(state.progression.steps),
          action.grid
        ),
      };

    case 'SET_MELODY_OCTAVE': {
      const nextOctave = clampOctaveOffset(action.octave);
      return state.melodyOctave === nextOctave ? state : { ...state, melodyOctave: nextOctave };
    }

    case 'SET_MELODY_STYLE':
      if (!isValidMelodyStyle(action.style) || state.melodyStyle === action.style) {
        return state;
      }
      return { ...state, melodyStyle: action.style };

    case 'SET_MELODY_CURSOR_BEAT': {
      if (typeof action.beat !== 'number' || !Number.isFinite(action.beat)) {
        return state;
      }
      const nextCursor = clampMelodyCursor(
        action.beat,
        getTotalBeats(state.progression.steps),
        state.melodyGrid
      );
      return nextCursor === state.melodyCursorBeat
        ? state
        : { ...state, melodyCursorBeat: nextCursor };
    }

    case 'SELECT_MELODY_NOTE': {
      if (action.noteId === null) {
        return state.selectedMelodyNoteId === null
          ? state
          : { ...state, selectedMelodyNoteId: null };
      }
      const exists = state.progression.melody.some((n) => n.id === action.noteId);
      const nextId = exists ? action.noteId : null;
      return nextId === state.selectedMelodyNoteId
        ? state
        : { ...state, selectedMelodyNoteId: nextId };
    }

    case 'TOGGLE_MELODY_NOTE': {
      const totalBeats = getTotalBeats(state.progression.steps);
      if (totalBeats <= 0) return state;

      const durationBeats =
        typeof action.durationBeats === 'number' && Number.isFinite(action.durationBeats)
          ? action.durationBeats
          : state.melodyGrid;

      const nextMelody = toggleOrAddMelodyNote(
        state.progression.melody,
        action.startBeat,
        action.midi,
        durationBeats,
        totalBeats,
        action.velocity
      );
      if (areMelodiesEqual(state.progression.melody, nextMelody)) {
        return state;
      }

      const startTick = beatToTick16(Math.max(0, action.startBeat));
      const safeMidi = clampMidiPitch(action.midi);
      const matchedNote = nextMelody.find(
        (n) => beatToTick16(n.startBeat) === startTick && n.midi === safeMidi
      );
      const nextSelectedId = matchedNote
        ? matchedNote.id
        : nextMelody.some((n) => n.id === state.selectedMelodyNoteId)
          ? state.selectedMelodyNoteId
          : null;

      return commitProgressionEdit(
        state,
        { ...state.progression, melody: nextMelody },
        { selectedMelodyNoteId: nextSelectedId }
      );
    }

    case 'SET_MELODY_NOTE_DURATION': {
      const totalBeats = getTotalBeats(state.progression.steps);
      if (totalBeats <= 0) return state;

      const nextMelody = updateMelodyNoteDuration(
        state.progression.melody,
        action.noteId,
        action.durationBeats,
        totalBeats
      );
      if (areMelodiesEqual(state.progression.melody, nextMelody)) {
        return state;
      }
      return commitProgressionEdit(state, { ...state.progression, melody: nextMelody });
    }

    case 'REMOVE_MELODY_NOTE': {
      const totalBeats = getTotalBeats(state.progression.steps);
      const nextMelody = removeMelodyNoteFromList(
        state.progression.melody,
        action.noteId,
        totalBeats
      );
      if (areMelodiesEqual(state.progression.melody, nextMelody)) {
        return state;
      }
      const nextSelectedId =
        state.selectedMelodyNoteId === action.noteId ? null : state.selectedMelodyNoteId;
      return commitProgressionEdit(
        state,
        { ...state.progression, melody: nextMelody },
        { selectedMelodyNoteId: nextSelectedId }
      );
    }

    case 'INSERT_MELODY_REST': {
      const totalBeats = getTotalBeats(state.progression.steps);
      if (totalBeats <= 0) return state;
      const stepBeats =
        typeof action.beats === 'number' && Number.isFinite(action.beats) && action.beats > 0
          ? action.beats
          : state.melodyGrid;
      const nextCursor = advanceMelodyCursorBeat(state.melodyCursorBeat, stepBeats, totalBeats);
      return nextCursor === state.melodyCursorBeat
        ? state
        : { ...state, melodyCursorBeat: nextCursor };
    }

    case 'ADD_MELODY_VERTEX_NOTE': {
      const totalBeats = getTotalBeats(state.progression.steps);
      if (totalBeats <= 0) return state;

      const cursorBeat = clampMelodyCursor(state.melodyCursorBeat, totalBeats, state.melodyGrid);
      const effectiveOctave =
        action.octaveOffset !== undefined
          ? clampOctaveOffset(action.octaveOffset)
          : state.melodyOctave;
      const midi = melodyMidiFromTarget(action.target, effectiveOctave);
      const dur =
        typeof action.durationBeats === 'number' && Number.isFinite(action.durationBeats)
          ? action.durationBeats
          : state.melodyGrid;

      const inserted = insertMelodyStepNote(
        state.progression.melody,
        cursorBeat,
        midi,
        dur,
        totalBeats,
        action.velocity
      );
      const nextCursor = advanceMelodyCursorBeat(cursorBeat, dur, totalBeats);

      return commitProgressionEdit(
        state,
        { ...state.progression, melody: inserted.melody },
        {
          melodyCursorBeat: nextCursor,
          selectedMelodyNoteId: inserted.insertedId,
        }
      );
    }

    case 'GENERATE_MELODY': {
      const totalBeats = getTotalBeats(state.progression.steps);
      if (totalBeats <= 0) return state;

      const style = isValidMelodyStyle(action.style) ? action.style : state.melodyStyle;
      const seed =
        typeof action.seed === 'number' && Number.isFinite(action.seed)
          ? Math.floor(action.seed)
          : state.melodySeed + 1;
      const generated = generateMelodyForProgression(state.progression, style, seed);

      return commitProgressionEdit(
        state,
        { ...state.progression, melody: generated },
        {
          melodyStyle: style,
          melodySeed: seed,
          selectedMelodyNoteId: null,
        }
      );
    }

    case 'CLEAR_MELODY': {
      if (
        state.progression.melody.length === 0 &&
        state.selectedMelodyNoteId === null &&
        state.melodyCursorBeat === 0
      ) {
        return state;
      }
      if (state.progression.melody.length === 0) {
        return {
          ...state,
          melodyCursorBeat: 0,
          selectedMelodyNoteId: null,
        };
      }
      return commitProgressionEdit(
        state,
        { ...state.progression, melody: [] },
        {
          melodyCursorBeat: 0,
          selectedMelodyNoteId: null,
        }
      );
    }

    case 'TOGGLE_CHORDS_MUTED':
      return { ...state, chordsMuted: !state.chordsMuted };

    case 'TOGGLE_MELODY_MUTED':
      return { ...state, melodyMuted: !state.melodyMuted };

    case 'SET_CHORDS_MUTED':
      return state.chordsMuted === Boolean(action.muted)
        ? state
        : { ...state, chordsMuted: Boolean(action.muted) };

    case 'SET_MELODY_MUTED':
      return state.melodyMuted === Boolean(action.muted)
        ? state
        : { ...state, melodyMuted: Boolean(action.muted) };

    case 'UNDO': {
      if (state.undoStack.length === 0) return state;
      const target = state.undoStack[state.undoStack.length - 1];
      const nextUndo = state.undoStack.slice(0, -1);
      const nextRedo = [...state.redoStack, makeHistorySnapshot(state)].slice(-MAX_HISTORY_DEPTH);
      return applyHistoryRestore(state, target, nextUndo, nextRedo);
    }

    case 'REDO': {
      if (state.redoStack.length === 0) return state;
      const target = state.redoStack[state.redoStack.length - 1];
      const nextRedo = state.redoStack.slice(0, -1);
      const nextUndo = [...state.undoStack, makeHistorySnapshot(state)].slice(-MAX_HISTORY_DEPTH);
      return applyHistoryRestore(state, target, nextUndo, nextRedo);
    }

    case 'SELECT_PROGRESSION': {
      const nextProg = normalizeProgression(action.progression, true);
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        playheadBeat: null,
        progression: nextProg,
        selection: nextProg.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
        melodyCursorBeat: 0,
        selectedMelodyNoteId: null,
        undoStack: [],
        redoStack: [],
        canUndo: false,
        canRedo: false,
        isDirty: false,
        notice: null,
      };
    }

    case 'NEW_PROGRESSION':
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        playheadBeat: null,
        selection: [],
        progression: {
          id: makeId('draft'),
          name: 'Untitled Progression',
          bpm: 100,
          octave: 0,
          transpose: 0,
          steps: [],
          melody: [],
          isPreset: false,
        },
        melodyCursorBeat: 0,
        selectedMelodyNoteId: null,
        undoStack: [],
        redoStack: [],
        canUndo: false,
        canRedo: false,
        isDirty: false,
        notice: null,
      };

    case 'APPLY_SAVE_RESULT': {
      if (action.error) {
        return {
          ...state,
          savedProgressions: action.progressions,
          notice: action.error,
        };
      }
      const normalizedSaved = normalizeProgression(action.saved, true);
      normalizedSaved.isPreset = false;
      return {
        ...state,
        progression: normalizedSaved,
        savedProgressions: action.progressions,
        isDirty: false,
        notice: `Saved "${normalizedSaved.name}".`,
      };
    }

    case 'APPLY_DELETE_RESULT': {
      if (action.error) {
        return {
          ...state,
          savedProgressions: action.progressions,
          notice: action.error,
        };
      }
      const deletingCurrent = state.progression.id === action.id;
      const fallback = defaultPresetProgression();
      return {
        ...state,
        savedProgressions: action.progressions,
        progression: deletingCurrent ? fallback : state.progression,
        selection: deletingCurrent
          ? fallback.steps[0]?.targets.map((t) => ({ ...t })) ?? []
          : state.selection,
        isPlaying: deletingCurrent ? false : state.isPlaying,
        playingStepIndex: deletingCurrent ? null : state.playingStepIndex,
        playheadBeat: deletingCurrent ? null : state.playheadBeat,
        melodyCursorBeat: deletingCurrent ? 0 : state.melodyCursorBeat,
        selectedMelodyNoteId: deletingCurrent ? null : state.selectedMelodyNoteId,
        undoStack: deletingCurrent ? [] : state.undoStack,
        redoStack: deletingCurrent ? [] : state.redoStack,
        canUndo: deletingCurrent ? false : state.canUndo,
        canRedo: deletingCurrent ? false : state.canRedo,
        isDirty: deletingCurrent ? false : state.isDirty,
        notice: 'Deleted saved progression.',
      };
    }

    case 'SET_NOTICE':
      return { ...state, notice: action.notice };

    default:
      return state;
  }
}

export function useStudioState(options: UseStudioStateOptions = {}) {
  const { initialHash, synth, scheduler, midiEngine, autosave = false } = options;

  const [state, rawDispatch] = useReducer(studioReducer, undefined, () =>
    createInitialState(initialHash, autosave)
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  const mountedRef = useRef(true);
  const playRequestIdRef = useRef(0);

  const [midiSnapshot, setMidiSnapshot] = useState<WebMidiSnapshot | null>(() =>
    midiEngine ? midiEngine.getSnapshot() : null
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      playRequestIdRef.current += 1;
      scheduler?.stop(false);
    };
  }, [scheduler]);

  useEffect(() => {
    if (!midiEngine) {
      setMidiSnapshot(null);
      return;
    }
    setMidiSnapshot(midiEngine.getSnapshot());
    return midiEngine.subscribe(setMidiSnapshot);
  }, [midiEngine]);

  useEffect(() => {
    scheduler?.updateConfig({
      bpm: state.progression.bpm,
      loop: state.loop,
      octave: state.progression.octave,
      transpose: state.progression.transpose,
      melody: state.progression.melody,
      chordsMuted: state.chordsMuted,
      melodyMuted: state.melodyMuted,
    });
  }, [
    scheduler,
    state.progression.bpm,
    state.loop,
    state.progression.octave,
    state.progression.transpose,
    state.progression.melody,
    state.chordsMuted,
    state.melodyMuted,
  ]);

  const dispatch = useCallback((action: StudioAction) => {
    if (action.type === 'SAVE_CURRENT') {
      const result = saveProgression(stateRef.current.progression);
      const pureAction: StudioReducerAction = {
        type: 'APPLY_SAVE_RESULT',
        progressions: result.progressions,
        saved: result.saved,
        error: result.error,
      };
      stateRef.current = studioReducer(stateRef.current, pureAction);
      rawDispatch(pureAction);
      return;
    }

    if (action.type === 'DELETE_SAVED') {
      const result = deleteSavedProgression(action.id);
      const pureAction: StudioReducerAction = {
        type: 'APPLY_DELETE_RESULT',
        id: action.id,
        progressions: result.progressions,
        error: result.error,
      };
      stateRef.current = studioReducer(stateRef.current, pureAction);
      rawDispatch(pureAction);
      return;
    }

    stateRef.current = studioReducer(stateRef.current, action);
    rawDispatch(action);
  }, []);

  const prevStepsRef = useRef(state.progression.steps);
  useEffect(() => {
    if (prevStepsRef.current !== state.progression.steps) {
      prevStepsRef.current = state.progression.steps;
      playRequestIdRef.current += 1;
      if (scheduler?.isRunning()) {
        scheduler.stop(false);
        dispatch({ type: 'SET_PLAYING', isPlaying: false });
      }
    }
  }, [state.progression.steps, scheduler, dispatch]);

  useEffect(() => {
    if (!autosave) return;
    persistAutosavedDraft(state);
  }, [
    autosave,
    state.progression,
    state.loop,
    state.chordsMuted,
    state.melodyMuted,
    state.entryMode,
    state.melodyGrid,
    state.melodyOctave,
    state.melodyStyle,
  ]);

  const auditionMelodyPitch = useCallback(
    (baseMidi: number, durationBeats?: number, velocity?: number) => {
      if (!synth) return;
      const current = stateRef.current;
      if (current.melodyMuted) return;

      const voicedMidi = voiceMelodyNote(
        baseMidi,
        current.progression.transpose,
        current.progression.octave
      );
      const safeBeats =
        typeof durationBeats === 'number' && Number.isFinite(durationBeats) && durationBeats > 0
          ? durationBeats
          : current.melodyGrid;
      const durationSec = Math.max(0.15, (safeBeats * 60) / current.progression.bpm);

      void synth.ensureReady().then((ok) => {
        if (!mountedRef.current || !ok) return;
        if (typeof synth.playMelodyNote === 'function') {
          synth.playMelodyNote(voicedMidi, durationSec, velocity);
        } else {
          synth.playAudition([voicedMidi], durationSec);
        }
      });
    },
    [synth]
  );

  const clearNotice = useCallback(() => dispatch({ type: 'SET_NOTICE', notice: null }), [dispatch]);

  const setTranspose = useCallback(
    (transpose: number) => dispatch({ type: 'SET_TRANSPOSE', transpose }),
    [dispatch]
  );

  const nudgeTranspose = useCallback(
    (delta: number) => dispatch({ type: 'NUDGE_TRANSPOSE', delta }),
    [dispatch]
  );

  const setStepBeats = useCallback(
    (stepId: string, beats: BeatCount) => dispatch({ type: 'SET_STEP_BEATS', stepId, beats }),
    [dispatch]
  );

  const setEntryMode = useCallback(
    (entryMode: EntryMode) => dispatch({ type: 'SET_ENTRY_MODE', entryMode }),
    [dispatch]
  );

  const setMelodyGrid = useCallback(
    (grid: MelodyGridResolution) => dispatch({ type: 'SET_MELODY_GRID', grid }),
    [dispatch]
  );

  const setMelodyOctave = useCallback(
    (octave: OctaveOffset) => dispatch({ type: 'SET_MELODY_OCTAVE', octave }),
    [dispatch]
  );

  const setMelodyStyle = useCallback(
    (style: MelodyStyle) => dispatch({ type: 'SET_MELODY_STYLE', style }),
    [dispatch]
  );

  const setMelodyCursorBeat = useCallback(
    (beat: number) => dispatch({ type: 'SET_MELODY_CURSOR_BEAT', beat }),
    [dispatch]
  );

  const selectMelodyNote = useCallback(
    (noteId: string | null) => dispatch({ type: 'SELECT_MELODY_NOTE', noteId }),
    [dispatch]
  );

  const toggleMelodyNote = useCallback(
    (startBeat: number, midi: number, durationBeats?: number, velocity?: number) => {
      const prevMelody = stateRef.current.progression.melody;
      const targetTick = beatToTick16(Math.max(0, startBeat));
      const safeMidi = clampMidiPitch(midi);
      const existedAtExactSpot = prevMelody.some(
        (n) => beatToTick16(n.startBeat) === targetTick && n.midi === safeMidi
      );

      dispatch({ type: 'TOGGLE_MELODY_NOTE', startBeat, midi, durationBeats, velocity });

      if (!existedAtExactSpot) {
        const added = stateRef.current.progression.melody.find(
          (n) => beatToTick16(n.startBeat) === targetTick && n.midi === safeMidi
        );
        if (added) {
          auditionMelodyPitch(added.midi, added.durationBeats, added.velocity);
        }
      }
    },
    [dispatch, auditionMelodyPitch]
  );

  const setMelodyNoteDuration = useCallback(
    (noteId: string, durationBeats: number) =>
      dispatch({ type: 'SET_MELODY_NOTE_DURATION', noteId, durationBeats }),
    [dispatch]
  );

  const removeMelodyNote = useCallback(
    (noteId: string) => dispatch({ type: 'REMOVE_MELODY_NOTE', noteId }),
    [dispatch]
  );

  const clearMelody = useCallback(() => dispatch({ type: 'CLEAR_MELODY' }), [dispatch]);

  const generateMelody = useCallback(
    (style?: MelodyStyle, seed?: number) => {
      if (typeof seed === 'number' && Number.isFinite(seed)) {
        dispatch({ type: 'GENERATE_MELODY', style, seed: Math.floor(seed) });
        return;
      }
      const snapshot = stateRef.current;
      const effectiveStyle = isValidMelodyStyle(style) ? style : snapshot.melodyStyle;
      if (getTotalBeats(snapshot.progression.steps) <= 0) {
        return;
      }
      const result = generateDistinctRandomMelody(
        snapshot.progression,
        effectiveStyle,
        snapshot.progression.melody,
        snapshot.melodySeed
      );
      dispatch({ type: 'GENERATE_MELODY', style: effectiveStyle, seed: result.seed });
    },
    [dispatch]
  );

  const insertMelodyRest = useCallback(
    (beats?: number) => dispatch({ type: 'INSERT_MELODY_REST', beats }),
    [dispatch]
  );

  const addMelodyVertexNote = useCallback(
    (
      target: SelectionTarget,
      octaveOffset?: OctaveOffset,
      durationBeats?: number,
      velocity?: number
    ) => {
      const totalBeats = getTotalBeats(stateRef.current.progression.steps);
      if (totalBeats <= 0) return;
      const effectiveOctave =
        octaveOffset !== undefined ? clampOctaveOffset(octaveOffset) : stateRef.current.melodyOctave;
      const baseMidi = melodyMidiFromTarget(target, effectiveOctave);
      const effectiveDur = durationBeats ?? stateRef.current.melodyGrid;

      dispatch({
        type: 'ADD_MELODY_VERTEX_NOTE',
        target,
        octaveOffset,
        durationBeats,
        velocity,
      });
      auditionMelodyPitch(baseMidi, effectiveDur, velocity);
    },
    [dispatch, auditionMelodyPitch]
  );

  const toggleChordsMuted = useCallback(
    () => dispatch({ type: 'TOGGLE_CHORDS_MUTED' }),
    [dispatch]
  );

  const toggleMelodyMuted = useCallback(
    () => dispatch({ type: 'TOGGLE_MELODY_MUTED' }),
    [dispatch]
  );

  const setMelodyChannel = useCallback(
    (channel: number | null) => {
      midiEngine?.setMelodyChannel(channel);
    },
    [midiEngine]
  );

  const stopPlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    scheduler?.stop(false);
    dispatch({ type: 'SET_PLAYING', isPlaying: false });
  }, [scheduler, dispatch]);

  const startPlayback = useCallback(async (): Promise<boolean> => {
    if (!scheduler || stateRef.current.progression.steps.length === 0) {
      return false;
    }

    const requestId = ++playRequestIdRef.current;
    if (synth) {
      const ready = await synth.ensureReady();
      if (!mountedRef.current || playRequestIdRef.current !== requestId) {
        return false;
      }
      if (!ready) {
        dispatch({ type: 'SET_NOTICE', notice: 'WebAudio could not start in this browser.' });
        return false;
      }
    }

    const current = stateRef.current;
    if (current.progression.steps.length === 0) {
      return false;
    }

    dispatch({ type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    scheduler.start(
      current.progression.steps,
      {
        bpm: current.progression.bpm,
        loop: current.loop,
        octave: current.progression.octave,
        transpose: current.progression.transpose,
        melody: current.progression.melody,
        chordsMuted: current.chordsMuted,
        melodyMuted: current.melodyMuted,
      },
      {
        onStepChange: (stepIndex) => dispatch({ type: 'SET_PLAYING_STEP', stepIndex }),
        onPlayheadBeat: (beat) => dispatch({ type: 'SET_PLAYHEAD_BEAT', beat }),
        onStop: () => dispatch({ type: 'SET_PLAYING', isPlaying: false }),
      }
    );
    return true;
  }, [scheduler, synth, dispatch]);

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), [dispatch]);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), [dispatch]);

  return {
    state,
    dispatch,
    clearNotice,
    midiSnapshot,
    setTranspose,
    nudgeTranspose,
    setStepBeats,
    setEntryMode,
    setMelodyGrid,
    setMelodyOctave,
    setMelodyStyle,
    setMelodyCursorBeat,
    selectMelodyNote,
    toggleMelodyNote,
    setMelodyNoteDuration,
    removeMelodyNote,
    clearMelody,
    generateMelody,
    insertMelodyRest,
    addMelodyVertexNote,
    toggleChordsMuted,
    toggleMelodyMuted,
    setMelodyChannel,
    startPlayback,
    stopPlayback,
    undo,
    redo,
  };
}
