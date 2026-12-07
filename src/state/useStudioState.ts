import { useCallback, useReducer, useRef } from 'react';
import { STARTER_PRESETS, cloneProgression } from '../music/presets';
import { targetKey } from '../music/tonnetz';
import type {
  BeatCount,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
} from '../music/types';
import {
  decodeProgressionHash,
  deleteSavedProgression,
  loadSavedProgressions,
  saveProgression,
} from '../storage/progressions';

export interface StudioState {
  selection: SelectionTarget[];
  progression: Progression;
  savedProgressions: Progression[];
  loop: boolean;
  volume: number;
  isPlaying: boolean;
  playingStepIndex: number | null;
  shiftHeld: boolean;
  notice: string | null;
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
  | { type: 'CYCLE_STEP_BEATS'; stepId: string }
  | { type: 'CLEAR_PROGRESSION' }
  | { type: 'SET_PROGRESSION_NAME'; name: string }
  | { type: 'SET_BPM'; bpm: number }
  | { type: 'SET_OCTAVE'; octave: OctaveOffset }
  | { type: 'SET_VOLUME'; volume: number }
  | { type: 'TOGGLE_LOOP' }
  | { type: 'SET_PLAYING'; isPlaying: boolean; stepIndex?: number | null }
  | { type: 'SET_PLAYING_STEP'; stepIndex: number | null }
  | { type: 'SET_SHIFT_HELD'; shiftHeld: boolean }
  | { type: 'SELECT_PROGRESSION'; progression: Progression }
  | { type: 'NEW_PROGRESSION' }
  | { type: 'SAVE_CURRENT' }
  | { type: 'DELETE_SAVED'; id: string }
  | { type: 'SET_NOTICE'; notice: string | null };

export type StudioReducerAction =
  | Exclude<StudioAction, { type: 'SAVE_CURRENT' } | { type: 'DELETE_SAVED' }>
  | { type: 'APPLY_SAVE_RESULT'; progressions: Progression[]; saved: Progression; error: string | null }
  | { type: 'APPLY_DELETE_RESULT'; id: string; progressions: Progression[]; error: string | null };

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function nextBeatCount(beats: BeatCount): BeatCount {
  if (beats === 1) return 2;
  if (beats === 2) return 4;
  return 1;
}

function defaultPresetProgression(): Progression {
  const fallback = cloneProgression(STARTER_PRESETS[0]);
  fallback.id = STARTER_PRESETS[0].id;
  fallback.isPreset = true;
  return fallback;
}

export function createInitialState(initialHash?: string): StudioState {
  const hash = initialHash !== undefined ? initialHash : window.location.hash;
  const savedResult = loadSavedProgressions();
  const hashResult = decodeProgressionHash(hash);

  const initialProgression = hashResult.progression ?? defaultPresetProgression();

  return {
    selection: initialProgression.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
    progression: initialProgression,
    savedProgressions: savedResult.progressions,
    loop: true,
    volume: 0.75,
    isPlaying: false,
    playingStepIndex: null,
    shiftHeld: false,
    notice: hashResult.error ?? savedResult.error,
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
      return { ...state, selection: action.targets.map((t) => ({ ...t })) };

    case 'CLEAR_SELECTION':
      return { ...state, selection: [] };

    case 'ADD_ACTIVE_CHORD': {
      if (state.selection.length === 0) return state;
      const newStep: ProgressionStep = {
        id: makeId('step'),
        beats: 2,
        targets: state.selection.map((t) => ({ ...t })),
      };
      return {
        ...state,
        progression: {
          ...state.progression,
          steps: [...state.progression.steps, newStep],
        },
      };
    }

    case 'QUICK_ADD_TARGET': {
      const newStep: ProgressionStep = {
        id: makeId('step'),
        beats: 2,
        targets: [{ ...action.target }],
      };
      return {
        ...state,
        selection: [{ ...action.target }],
        progression: {
          ...state.progression,
          steps: [...state.progression.steps, newStep],
        },
      };
    }

    case 'REMOVE_STEP': {
      const removedIndex = state.progression.steps.findIndex((s) => s.id === action.stepId);
      if (removedIndex < 0) return state;

      const steps = state.progression.steps.filter((s) => s.id !== action.stepId);
      let isPlaying = state.isPlaying;
      let playingStepIndex = state.playingStepIndex;

      if (steps.length === 0) {
        isPlaying = false;
        playingStepIndex = null;
      } else if (playingStepIndex !== null) {
        if (playingStepIndex === removedIndex) {
          playingStepIndex = Math.min(removedIndex, steps.length - 1);
        } else if (playingStepIndex > removedIndex) {
          playingStepIndex = playingStepIndex - 1;
        }
      }

      return {
        ...state,
        isPlaying,
        playingStepIndex,
        progression: { ...state.progression, steps },
      };
    }

    case 'DUPLICATE_STEP': {
      const idx = state.progression.steps.findIndex((s) => s.id === action.stepId);
      if (idx < 0) return state;
      const source = state.progression.steps[idx];
      const copy: ProgressionStep = {
        id: makeId('step'),
        beats: source.beats,
        targets: source.targets.map((t) => ({ ...t })),
      };
      const steps = [
        ...state.progression.steps.slice(0, idx + 1),
        copy,
        ...state.progression.steps.slice(idx + 1),
      ];
      const playingStepIndex =
        state.playingStepIndex !== null && state.playingStepIndex > idx
          ? state.playingStepIndex + 1
          : state.playingStepIndex;
      return { ...state, playingStepIndex, progression: { ...state.progression, steps } };
    }

    case 'MOVE_STEP': {
      const targetIndex = action.index + action.direction;
      const steps = [...state.progression.steps];
      if (
        action.index < 0 ||
        action.index >= steps.length ||
        targetIndex < 0 ||
        targetIndex >= steps.length
      ) {
        return state;
      }
      const [moved] = steps.splice(action.index, 1);
      steps.splice(targetIndex, 0, moved);

      let playingStepIndex = state.playingStepIndex;
      if (playingStepIndex === action.index) {
        playingStepIndex = targetIndex;
      } else if (playingStepIndex === targetIndex) {
        playingStepIndex = action.index;
      }

      return { ...state, playingStepIndex, progression: { ...state.progression, steps } };
    }

    case 'CYCLE_STEP_BEATS': {
      const steps = state.progression.steps.map((s) =>
        s.id === action.stepId ? { ...s, beats: nextBeatCount(s.beats) } : s
      );
      return { ...state, progression: { ...state.progression, steps } };
    }

    case 'CLEAR_PROGRESSION':
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        progression: { ...state.progression, steps: [] },
      };

    case 'SET_PROGRESSION_NAME':
      return {
        ...state,
        progression: { ...state.progression, name: action.name },
      };

    case 'SET_BPM': {
      if (!Number.isFinite(action.bpm)) return state;
      const bpm = Math.max(40, Math.min(200, Math.round(action.bpm)));
      return { ...state, progression: { ...state.progression, bpm } };
    }

    case 'SET_OCTAVE':
      return { ...state, progression: { ...state.progression, octave: action.octave } };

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
      };

    case 'SET_PLAYING_STEP':
      return { ...state, playingStepIndex: action.stepIndex };

    case 'SET_SHIFT_HELD':
      return state.shiftHeld === action.shiftHeld ? state : { ...state, shiftHeld: action.shiftHeld };

    case 'SELECT_PROGRESSION': {
      const nextProg = action.progression.isPreset
        ? { ...cloneProgression(action.progression), id: action.progression.id, isPreset: true }
        : cloneProgression(action.progression);
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        progression: nextProg,
        selection: nextProg.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
        notice: null,
      };
    }

    case 'NEW_PROGRESSION':
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        selection: [],
        progression: {
          id: makeId('draft'),
          name: 'Untitled Progression',
          bpm: 100,
          octave: 0,
          steps: [],
          isPreset: false,
        },
        notice: null,
      };

    case 'APPLY_SAVE_RESULT': {
      return {
        ...state,
        progression: action.error ? state.progression : action.saved,
        savedProgressions: action.progressions,
        notice: action.error ?? `Saved "${action.saved.name}".`,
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
        notice: 'Deleted saved progression.',
      };
    }

    case 'SET_NOTICE':
      return { ...state, notice: action.notice };

    default:
      return state;
  }
}

export function useStudioState() {
  const [state, rawDispatch] = useReducer(studioReducer, undefined, () => createInitialState());
  const stateRef = useRef(state);
  stateRef.current = state;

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

  const clearNotice = useCallback(() => dispatch({ type: 'SET_NOTICE', notice: null }), [dispatch]);
  return { state, dispatch, clearNotice };
}
