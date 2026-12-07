import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
import { STORAGE_KEY, encodeProgressionHash } from '../storage/progressions';
import { createInitialState, studioReducer, useStudioState } from './useStudioState';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function ensureCleanStorage() {
  if (!window.localStorage) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage(),
    });
  }
  window.localStorage.clear();
}

function getStorageSpyTarget(): Storage {
  return typeof window.Storage !== 'undefined' && window.localStorage instanceof window.Storage
    ? window.Storage.prototype
    : window.localStorage;
}

beforeEach(() => {
  ensureCleanStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('studioReducer', () => {
  it('loads default starter preset or valid URL hash on initialization', () => {
    const defaultState = createInitialState('');
    expect(defaultState.progression.name).toBe(STARTER_PRESETS[0].name);
    expect(defaultState.notice).toBeNull();

    const hash = encodeProgressionHash(STARTER_PRESETS[1]);
    const fromHash = createInitialState(hash);
    expect(fromHash.progression.name).toBe(STARTER_PRESETS[1].name);
    expect(fromHash.notice).toBeNull();

    const invalidHash = createInitialState('#p=not-valid');
    expect(invalidHash.progression.name).toBe(STARTER_PRESETS[0].name);
    expect(invalidHash.notice).toBeTruthy();
  });

  it('supports plain replace, Shift toggle layering, multitouch add, and step manipulation', () => {
    let state = createInitialState('');
    const cMaj = { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const };
    const eMin = { kind: 'triangle' as const, u: 0, v: 1, quality: 'm' as const };

    state = studioReducer(state, { type: 'REPLACE_SELECTION', target: cMaj });
    expect(state.selection).toEqual([cMaj]);

    // Shift-click layers Em onto C -> [C, Em]
    state = studioReducer(state, { type: 'TOGGLE_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj, eMin]);

    // Shift-click again removes Em -> [C]
    state = studioReducer(state, { type: 'TOGGLE_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj]);
    state = studioReducer(state, { type: 'TOGGLE_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj, eMin]);

    // Multitouch ADD_SELECTION is idempotent (doesn't toggle off)
    state = studioReducer(state, { type: 'ADD_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj, eMin]);

    // Append active chord to progression
    const initialLen = state.progression.steps.length;
    state = studioReducer(state, { type: 'ADD_ACTIVE_CHORD' });
    expect(state.progression.steps).toHaveLength(initialLen + 1);
    expect(state.progression.steps[initialLen].targets).toEqual([cMaj, eMin]);

    // Cycle beat count 2 -> 4 -> 1 -> 2
    const addedId = state.progression.steps[initialLen].id;
    state = studioReducer(state, { type: 'CYCLE_STEP_BEATS', stepId: addedId });
    expect(state.progression.steps[initialLen].beats).toBe(4);
    state = studioReducer(state, { type: 'CYCLE_STEP_BEATS', stepId: addedId });
    expect(state.progression.steps[initialLen].beats).toBe(1);
    state = studioReducer(state, { type: 'CYCLE_STEP_BEATS', stepId: addedId });
    expect(state.progression.steps[initialLen].beats).toBe(2);

    // Move left & remove
    state = studioReducer(state, { type: 'MOVE_STEP', index: initialLen, direction: -1 });
    expect(state.progression.steps[initialLen - 1].id).toBe(addedId);
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: addedId });
    expect(state.progression.steps).toHaveLength(initialLen);
  });

  it('handles step edge cases: duplicate, quick-add, bounds, empty selection, and playback index tracking', () => {
    let state = createInitialState('');
    state = studioReducer(state, { type: 'CLEAR_SELECTION' });
    const countBefore = state.progression.steps.length;
    state = studioReducer(state, { type: 'ADD_ACTIVE_CHORD' });
    expect(state.progression.steps).toHaveLength(countBefore);

    const gMaj = { kind: 'triangle' as const, u: 1, v: 0, quality: 'M' as const };
    state = studioReducer(state, { type: 'QUICK_ADD_TARGET', target: gMaj });
    expect(state.selection).toEqual([gMaj]);
    expect(state.progression.steps).toHaveLength(countBefore + 1);

    const firstId = state.progression.steps[0].id;
    state = studioReducer(state, { type: 'DUPLICATE_STEP', stepId: firstId });
    expect(state.progression.steps).toHaveLength(countBefore + 2);
    expect(state.progression.steps[1].id).not.toBe(firstId);
    expect(state.progression.steps[1].targets).toEqual(state.progression.steps[0].targets);

    // Out-of-bounds MOVE_STEP is a no-op
    const beforeMove = state;
    expect(studioReducer(state, { type: 'MOVE_STEP', index: 0, direction: -1 })).toBe(beforeMove);
    expect(
      studioReducer(state, {
        type: 'MOVE_STEP',
        index: state.progression.steps.length - 1,
        direction: 1,
      })
    ).toBe(beforeMove);

    // DUPLICATE_STEP before playingStepIndex increments playingStepIndex; on playingStepIndex keeps it
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: 2 });
    state = studioReducer(state, { type: 'DUPLICATE_STEP', stepId: state.progression.steps[0].id });
    expect(state.playingStepIndex).toBe(3);
    state = studioReducer(state, { type: 'DUPLICATE_STEP', stepId: state.progression.steps[3].id });
    expect(state.playingStepIndex).toBe(3);

    // MOVE_STEP moving the playing step and moving a neighbor past the playing step
    state = studioReducer(state, { type: 'MOVE_STEP', index: 3, direction: -1 });
    expect(state.playingStepIndex).toBe(2);
    state = studioReducer(state, { type: 'MOVE_STEP', index: 1, direction: 1 });
    expect(state.playingStepIndex).toBe(1);

    // Removing step before playingStepIndex shifts playingStepIndex down
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: 2 });
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: state.progression.steps[0].id });
    expect(state.isPlaying).toBe(true);
    expect(state.playingStepIndex).toBe(1);

    // Removing the currently playing middle step keeps index aligned on next step
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: state.progression.steps[1].id });
    expect(state.isPlaying).toBe(true);
    expect(state.playingStepIndex).toBe(1);

    // Removing the currently playing last step (with >1 steps) clamps to new last index
    const lastIdx = state.progression.steps.length - 1;
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: lastIdx });
    state = studioReducer(state, {
      type: 'REMOVE_STEP',
      stepId: state.progression.steps[lastIdx].id,
    });
    expect(state.isPlaying).toBe(true);
    expect(state.playingStepIndex).toBe(lastIdx - 1);

    // Removing the last remaining step stops playback
    while (state.progression.steps.length > 1) {
      state = studioReducer(state, { type: 'REMOVE_STEP', stepId: state.progression.steps[0].id });
    }
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: state.progression.steps[0].id });
    expect(state.progression.steps).toHaveLength(0);
    expect(state.isPlaying).toBe(false);
    expect(state.playingStepIndex).toBeNull();
  });

  it('clamps BPM and volume, ignores non-finite values, and creates unique draft IDs', () => {
    let state = createInitialState('');
    state = studioReducer(state, { type: 'SET_BPM', bpm: 20 });
    expect(state.progression.bpm).toBe(40);
    state = studioReducer(state, { type: 'SET_BPM', bpm: 300 });
    expect(state.progression.bpm).toBe(200);
    const validBpm = state.progression.bpm;
    expect(studioReducer(state, { type: 'SET_BPM', bpm: Number.NaN }).progression.bpm).toBe(validBpm);
    expect(studioReducer(state, { type: 'SET_BPM', bpm: Infinity }).progression.bpm).toBe(validBpm);
    expect(studioReducer(state, { type: 'SET_BPM', bpm: -Infinity }).progression.bpm).toBe(validBpm);

    state = studioReducer(state, { type: 'SET_VOLUME', volume: -1 });
    expect(state.volume).toBe(0);
    state = studioReducer(state, { type: 'SET_VOLUME', volume: 2 });
    expect(state.volume).toBe(1);
    const validVolume = state.volume;
    expect(studioReducer(state, { type: 'SET_VOLUME', volume: Number.NaN }).volume).toBe(validVolume);
    expect(studioReducer(state, { type: 'SET_VOLUME', volume: Infinity }).volume).toBe(validVolume);
    expect(studioReducer(state, { type: 'SET_VOLUME', volume: -Infinity }).volume).toBe(validVolume);

    state = studioReducer(state, { type: 'NEW_PROGRESSION' });
    const firstDraftId = state.progression.id;
    state = studioReducer(state, { type: 'NEW_PROGRESSION' });
    expect(state.progression.id).not.toBe(firstDraftId);
  });
});

describe('useStudioState hook', () => {
  it('provides state, dispatch, and clearNotice helper', () => {
    const { result } = renderHook(() => useStudioState(), { wrapper: StrictMode });
    expect(result.current.state.progression.name).toBe(STARTER_PRESETS[0].name);

    act(() => {
      result.current.dispatch({ type: 'SET_NOTICE', notice: 'Temporary warning' });
    });
    expect(result.current.state.notice).toBe('Temporary warning');

    act(() => {
      result.current.clearNotice();
    });
    expect(result.current.state.notice).toBeNull();
  });

  it('saves a starter preset exactly once under StrictMode without duplicate entries', () => {
    const { result } = renderHook(() => useStudioState(), { wrapper: StrictMode });
    expect(result.current.state.progression.isPreset).toBe(true);

    act(() => {
      result.current.dispatch({ type: 'SAVE_CURRENT' });
    });

    expect(result.current.state.savedProgressions).toHaveLength(1);
    expect(result.current.state.progression.isPreset).toBe(false);
    expect(result.current.state.notice).toBe(`Saved "${STARTER_PRESETS[0].name}".`);

    const rawStored = window.localStorage.getItem(STORAGE_KEY);
    expect(rawStored).not.toBeNull();
    const parsed = JSON.parse(rawStored!) as { version: number; progressions: unknown[] };
    expect(parsed.progressions).toHaveLength(1);
  });

  it('supports chained synchronous dispatch before SAVE_CURRENT and safe DELETE_SAVED under StrictMode', () => {
    const { result } = renderHook(() => useStudioState(), { wrapper: StrictMode });
    const gMaj = { kind: 'triangle' as const, u: 1, v: 0, quality: 'M' as const };

    act(() => {
      result.current.dispatch({ type: 'NEW_PROGRESSION' });
      result.current.dispatch({ type: 'QUICK_ADD_TARGET', target: gMaj });
      result.current.dispatch({ type: 'SET_PROGRESSION_NAME', name: 'My Custom Draft' });
      result.current.dispatch({ type: 'SAVE_CURRENT' });
    });

    expect(result.current.state.savedProgressions).toHaveLength(1);
    expect(result.current.state.savedProgressions[0].name).toBe('My Custom Draft');
    expect(result.current.state.progression.name).toBe('My Custom Draft');
    expect(result.current.state.notice).toBe('Saved "My Custom Draft".');

    const savedId = result.current.state.progression.id;

    // Failed DELETE_SAVED preserves current progression, playback state, and saved list
    act(() => {
      result.current.dispatch({ type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    });
    const setItemSpy = vi.spyOn(getStorageSpyTarget(), 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    act(() => {
      result.current.dispatch({ type: 'DELETE_SAVED', id: savedId });
    });

    expect(result.current.state.progression.id).toBe(savedId);
    expect(result.current.state.isPlaying).toBe(true);
    expect(result.current.state.playingStepIndex).toBe(0);
    expect(result.current.state.savedProgressions).toHaveLength(1);
    expect(result.current.state.notice).toBe('Could not save progression to browser storage.');
    setItemSpy.mockRestore();

    // Successful DELETE_SAVED on active progression falls back to STARTER_PRESETS[0], stops playback, and resets selection
    act(() => {
      result.current.dispatch({ type: 'DELETE_SAVED', id: savedId });
    });

    expect(result.current.state.savedProgressions).toHaveLength(0);
    expect(result.current.state.progression.id).toBe(STARTER_PRESETS[0].id);
    expect(result.current.state.isPlaying).toBe(false);
    expect(result.current.state.playingStepIndex).toBeNull();
    expect(result.current.state.selection).toEqual(STARTER_PRESETS[0].steps[0].targets);
    expect(result.current.state.notice).toBe('Deleted saved progression.');
  });
});
