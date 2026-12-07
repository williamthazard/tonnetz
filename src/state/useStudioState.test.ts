import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
import { encodeProgressionHash } from '../storage/progressions';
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

describe('studioReducer', () => {
  beforeEach(() => {
    if (!window.localStorage) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        writable: true,
        value: createMemoryStorage(),
      });
    }
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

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

  it('handles step edge cases: duplicate, quick-add, bounds, empty selection, and removing playing steps', () => {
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

    // Removing step before playingStepIndex shifts playingStepIndex down
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: 2 });
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: state.progression.steps[0].id });
    expect(state.isPlaying).toBe(true);
    expect(state.playingStepIndex).toBe(1);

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

  it('clamps BPM and volume, creates unique draft IDs, and saves/deletes progressions safely', () => {
    let state = createInitialState('');
    state = studioReducer(state, { type: 'SET_BPM', bpm: 20 });
    expect(state.progression.bpm).toBe(40);
    state = studioReducer(state, { type: 'SET_BPM', bpm: 300 });
    expect(state.progression.bpm).toBe(200);

    state = studioReducer(state, { type: 'SET_VOLUME', volume: -1 });
    expect(state.volume).toBe(0);
    state = studioReducer(state, { type: 'SET_VOLUME', volume: 2 });
    expect(state.volume).toBe(1);

    state = studioReducer(state, { type: 'NEW_PROGRESSION' });
    const firstDraftId = state.progression.id;
    state = studioReducer(state, { type: 'NEW_PROGRESSION' });
    expect(state.progression.id).not.toBe(firstDraftId);

    const cMaj = { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const };
    state = studioReducer(state, { type: 'QUICK_ADD_TARGET', target: cMaj });
    state = studioReducer(state, { type: 'SET_PROGRESSION_NAME', name: 'My Custom Draft' });
    state = studioReducer(state, { type: 'SAVE_CURRENT' });

    expect(state.savedProgressions).toHaveLength(1);
    const savedId = state.progression.id;
    expect(state.notice).toBe('Saved "My Custom Draft".');

    // Failed DELETE_SAVED preserves current progression and playback state while reporting notice
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const failedDelete = studioReducer(state, { type: 'DELETE_SAVED', id: savedId });
    expect(failedDelete.progression.id).toBe(savedId);
    expect(failedDelete.isPlaying).toBe(true);
    expect(failedDelete.playingStepIndex).toBe(0);
    expect(failedDelete.savedProgressions).toHaveLength(1);
    expect(failedDelete.notice).toBe('Could not save progression to browser storage.');
    setItemSpy.mockRestore();

    // Successful DELETE_SAVED of active progression falls back to default preset and stops playback
    const afterDelete = studioReducer(failedDelete, { type: 'DELETE_SAVED', id: savedId });
    expect(afterDelete.savedProgressions).toHaveLength(0);
    expect(afterDelete.progression.id).toBe(STARTER_PRESETS[0].id);
    expect(afterDelete.isPlaying).toBe(false);
    expect(afterDelete.playingStepIndex).toBeNull();
    expect(afterDelete.notice).toBe('Deleted saved progression.');
  });
});

describe('useStudioState hook', () => {
  beforeEach(() => {
    if (!window.localStorage) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        writable: true,
        value: createMemoryStorage(),
      });
    }
    window.localStorage.clear();
  });

  it('provides state, dispatch, and clearNotice helper', () => {
    const { result } = renderHook(() => useStudioState());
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
});
