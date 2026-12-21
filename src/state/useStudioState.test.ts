import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from '../audio/scheduler';
import type { SynthEngine } from '../audio/synth';
import { WebMidiOutputEngine, type MidiAccessLike, type MidiOutputPortLike } from '../midi/webMidi';
import { describeTargets } from '../music/chords';
import { beatToTick16, getTotalBeats } from '../music/noteEvents';
import { STARTER_PRESETS } from '../music/presets';
import { voiceMelodyNote } from '../music/tonnetz';
import { QUICK_STEP_BEATS, type MelodyStyle, type Progression } from '../music/types';
import {
  STORAGE_KEY,
  encodeProgressionHash,
  loadSavedProgressions,
} from '../storage/progressions';
import {
  AUTOSAVE_STORAGE_KEY,
  createInitialState,
  melodyMidiFromTarget,
  studioReducer,
  useStudioState,
} from './useStudioState';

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

function createStubSynth(): SynthEngine & {
  playMelodyNote: ReturnType<typeof vi.fn>;
  scheduleMelodyNote: ReturnType<typeof vi.fn>;
  setTime: (t: number) => void;
} {
  let now = 0;
  return {
    ensureReady: vi.fn().mockResolvedValue(true),
    isAvailable: () => true,
    getCurrentTime: () => now,
    setTime: (t: number) => {
      now = t;
    },
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
    playMelodyNote: vi.fn(),
    scheduleMelodyNote: vi.fn(() => ({ cancel: vi.fn() })),
    stopAll: vi.fn(),
  };
}

describe('studioReducer v2 features', () => {
  it('initializes v2 defaults cleanly and preserves v2 fields across URL hash and SELECT_PROGRESSION', () => {
    const state = createInitialState('');
    expect(state.progression.transpose).toBe(0);
    expect(state.progression.melody).toEqual([]);
    expect(state.entryMode).toBe('chords');
    expect(state.melodyGrid).toBe(0.5);
    expect(state.melodyOctave).toBe(0);
    expect(state.melodyStyle).toBe('lyrical');
    expect(state.melodyCursorBeat).toBe(0);
    expect(state.selectedMelodyNoteId).toBeNull();
    expect(state.chordsMuted).toBe(false);
    expect(state.melodyMuted).toBe(false);
    expect(state.playheadBeat).toBeNull();
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.isDirty).toBe(false);

    // v1 legacy URL hash defaults transpose=0 and melody=[]
    const v1HashPayload = {
      v: 1,
      n: 'Legacy V1',
      b: 100,
      o: 0,
      s: [{ t: [[0, 0, 'M']], n: [], d: 2 }],
    };
    const v1Encoded = btoa(JSON.stringify(v1HashPayload))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const fromV1 = createInitialState(`#p=${v1Encoded}`);
    expect(fromV1.progression.transpose).toBe(0);
    expect(fromV1.progression.melody).toEqual([]);

    // v2 URL hash preserves transpose, fractional beats, and melody
    const v2Prog: Progression = {
      id: 'v2-test',
      name: 'G Fractional Melody',
      bpm: 110,
      octave: 0,
      transpose: 7,
      steps: [
        { id: 's1', beats: 0.75, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
        { id: 's2', beats: 1.25, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
      ],
      melody: [
        { id: 'm1', startBeat: 0, durationBeats: 0.75, midi: 72, velocity: 102 },
        { id: 'm2', startBeat: 0.75, durationBeats: 1, midi: 76 },
      ],
    };
    const fromV2 = createInitialState(encodeProgressionHash(v2Prog));
    expect(fromV2.progression.transpose).toBe(7);
    expect(fromV2.progression.steps.map((s) => s.beats)).toEqual([0.75, 1.25]);
    expect(fromV2.progression.melody).toHaveLength(2);
    expect(fromV2.progression.melody[0]).toMatchObject({ startBeat: 0, durationBeats: 0.75, midi: 72, velocity: 102 });

    // SELECT_PROGRESSION preserves v2 transpose & melody and resets undo/dirty
    let dirtyState = studioReducer(state, { type: 'SET_TRANSPOSE', transpose: 5 });
    expect(dirtyState.isDirty).toBe(true);
    expect(dirtyState.canUndo).toBe(true);

    const selected = studioReducer(dirtyState, { type: 'SELECT_PROGRESSION', progression: v2Prog });
    expect(selected.progression.transpose).toBe(7);
    expect(selected.progression.melody).toHaveLength(2);
    expect(selected.canUndo).toBe(false);
    expect(selected.canRedo).toBe(false);
    expect(selected.isDirty).toBe(false);
  });

  it('transposes progression via SET_TRANSPOSE and NUDGE_TRANSPOSE without mutating base target coordinates', () => {
    let state = createInitialState('');
    const baseTargets = state.progression.steps.map((s) => s.targets);

    // Jazz ii-V-I in C: Dm7, G7, Cmaj7, Am7 -> in G (transpose=7): Am7, D7, Gmaj7, Em7
    state = studioReducer(state, { type: 'SET_TRANSPOSE', transpose: 7 });
    expect(state.progression.transpose).toBe(7);
    expect(state.progression.steps.map((s) => s.targets)).toEqual(baseTargets);
    expect(
      state.progression.steps.map((s) => describeTargets(s.targets, state.progression.transpose).label)
    ).toEqual(['Am7', 'D7', 'Gmaj7', 'Em7']);

    // Wraps negative / >= 12 and ignores non-finite values
    state = studioReducer(state, { type: 'SET_TRANSPOSE', transpose: -1 });
    expect(state.progression.transpose).toBe(11);
    state = studioReducer(state, { type: 'NUDGE_TRANSPOSE', delta: 1 });
    expect(state.progression.transpose).toBe(0);
    state = studioReducer(state, { type: 'NUDGE_TRANSPOSE', delta: -2 });
    expect(state.progression.transpose).toBe(10);

    const beforeNaN = state;
    expect(studioReducer(state, { type: 'SET_TRANSPOSE', transpose: Number.NaN })).toBe(beforeNaN);
    expect(studioReducer(state, { type: 'NUDGE_TRANSPOSE', delta: Infinity })).toBe(beforeNaN);
  });

  it('synchronizes melody automatically on SET_STEP_BEATS, CYCLE_STEP_BEATS, REMOVE_STEP, DUPLICATE_STEP, MOVE_STEP, and CLEAR_PROGRESSION', () => {
    const baseProg: Progression = {
      id: 'sync-test',
      name: 'Sync Test',
      bpm: 100,
      octave: 0,
      steps: [
        { id: 's0', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // [0, 2)
        { id: 's1', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // [2, 4)
        { id: 's2', beats: 3, targets: [{ kind: 'triangle', u: -1, v: 1, quality: 'm' }] }, // [4, 7)
      ],
      melody: [
        { id: 'm0', startBeat: 0.5, durationBeats: 1, midi: 72 },
        { id: 'm0-tied', startBeat: 1.5, durationBeats: 1, midi: 74 }, // crosses 2.0 by 0.5b
        { id: 'm1', startBeat: 2.5, durationBeats: 1, midi: 76 },
        { id: 'm2', startBeat: 4.5, durationBeats: 2, midi: 79 },
      ],
    };

    let state = studioReducer(createInitialState(''), {
      type: 'SELECT_PROGRESSION',
      progression: baseProg,
    });

    // 1. SET_STEP_BEATS fractional expand (2 -> 3.5, delta +1.5) & sanitizer clamp
    state = studioReducer(state, { type: 'SET_STEP_BEATS', stepId: 's0', beats: 3.5 });
    expect(state.progression.steps[0].beats).toBe(3.5);
    expect(state.progression.melody.find((n) => n.id === 'm0-tied')).toMatchObject({
      startBeat: 1.5,
      durationBeats: 2.5, // 3.5 - 1.5 + 0.5 overhang preserved
    });
    expect(state.progression.melody.find((n) => n.id === 'm1')).toMatchObject({ startBeat: 4 });
    expect(state.progression.melody.find((n) => n.id === 'm2')).toMatchObject({ startBeat: 6 });

    // Fractional sanitization (0.33 -> 0.25, 24 -> 16)
    const shrunk = studioReducer(state, { type: 'SET_STEP_BEATS', stepId: 's0', beats: 0.33 });
    expect(shrunk.progression.steps[0].beats).toBe(0.25);
    expect(shrunk.progression.melody.some((n) => n.id === 'm0')).toBe(false);

    // 2. CYCLE_STEP_BEATS with quick: true cycles QUICK_STEP_BEATS and syncs melody
    let quickState = studioReducer(createInitialState(''), {
      type: 'SELECT_PROGRESSION',
      progression: {
        ...baseProg,
        steps: [
          { id: 'q0', beats: 0.5, targets: baseProg.steps[0].targets },
          { id: 'q1', beats: 2, targets: baseProg.steps[1].targets },
        ],
        melody: [{ id: 'qm1', startBeat: 0.5, durationBeats: 1, midi: 72 }],
      },
    });
    quickState = studioReducer(quickState, { type: 'CYCLE_STEP_BEATS', stepId: 'q0', quick: true });
    expect(quickState.progression.steps[0].beats).toBe(QUICK_STEP_BEATS[1]); // 1
    expect(quickState.progression.melody[0].startBeat).toBe(1);

    // 3. DUPLICATE_STEP duplicates source step melody notes and shifts downstream notes right
    let dupState = studioReducer(createInitialState(''), {
      type: 'SELECT_PROGRESSION',
      progression: {
        ...baseProg,
        steps: baseProg.steps.slice(0, 2),
        melody: [
          { id: 'd0', startBeat: 0.5, durationBeats: 1, midi: 72 },
          { id: 'd1', startBeat: 2.5, durationBeats: 1, midi: 76 },
        ],
      },
    });
    dupState = studioReducer(dupState, { type: 'DUPLICATE_STEP', stepId: 's0' });
    expect(dupState.progression.steps).toHaveLength(3);
    expect(dupState.progression.melody).toHaveLength(3);
    expect(dupState.progression.melody.find((n) => n.startBeat === 2.5)?.midi).toBe(72);
    expect(dupState.progression.melody.find((n) => n.startBeat === 4.5)?.midi).toBe(76);

    // 4. MOVE_STEP across unequal durations (1.5b vs 3b) moves melody with its chord
    let moveState = studioReducer(createInitialState(''), {
      type: 'SELECT_PROGRESSION',
      progression: {
        ...baseProg,
        steps: [
          { id: 'u0', beats: 1.5, targets: baseProg.steps[0].targets },
          { id: 'u1', beats: 3, targets: baseProg.steps[1].targets },
        ],
        melody: [
          { id: 'mu0', startBeat: 0.25, durationBeats: 0.75, midi: 60 },
          { id: 'mu1', startBeat: 2, durationBeats: 1, midi: 72 },
        ],
      },
    });
    moveState = studioReducer(moveState, { type: 'MOVE_STEP', index: 0, direction: 1 });
    expect(moveState.progression.steps.map((s) => s.id)).toEqual(['u1', 'u0']);
    expect(moveState.progression.melody.find((n) => n.id === 'mu1')?.startBeat).toBe(0.5);
    expect(moveState.progression.melody.find((n) => n.id === 'mu0')?.startBeat).toBe(3.25);

    // 5. REMOVE_STEP deletes step notes, shifts remaining left, and clamps cursor
    let remState = studioReducer(dupState, { type: 'SET_MELODY_CURSOR_BEAT', beat: 5 });
    remState = studioReducer(remState, { type: 'REMOVE_STEP', stepId: 's0' });
    expect(remState.progression.steps).toHaveLength(2);
    expect(remState.progression.melody.find((n) => n.startBeat === 0.5)?.midi).toBe(72);
    expect(remState.progression.melody.find((n) => n.startBeat === 2.5)?.midi).toBe(76);
    expect(remState.melodyCursorBeat).toBeLessThan(getTotalBeats(remState.progression.steps));

    // 6. CLEAR_PROGRESSION clears steps, melody, cursor, and playhead, and is undoable
    const cleared = studioReducer(remState, { type: 'CLEAR_PROGRESSION' });
    expect(cleared.progression.steps).toEqual([]);
    expect(cleared.progression.melody).toEqual([]);
    expect(cleared.melodyCursorBeat).toBe(0);
    expect(cleared.playheadBeat).toBeNull();
    const restored = studioReducer(cleared, { type: 'UNDO' });
    expect(restored.progression.steps).toHaveLength(2);
    expect(restored.progression.melody).toHaveLength(2);
  });

  it('supports melody CRUD, vertex step entry, rests, cursor clamping, and seeded generation', () => {
    let state = createInitialState(''); // 4 steps x 2b = 8 beats

    // TOGGLE_MELODY_NOTE adds at grid default (0.5b), selects note, toggles off on second call
    state = studioReducer(state, { type: 'TOGGLE_MELODY_NOTE', startBeat: 1, midi: 72 });
    expect(state.progression.melody).toHaveLength(1);
    const noteId = state.progression.melody[0].id;
    expect(state.progression.melody[0]).toMatchObject({ startBeat: 1, durationBeats: 0.5, midi: 72 });
    expect(state.selectedMelodyNoteId).toBe(noteId);

    // SET_MELODY_NOTE_DURATION resizes note and ignores unchanged no-op
    state = studioReducer(state, { type: 'SET_MELODY_NOTE_DURATION', noteId, durationBeats: 1.5 });
    expect(state.progression.melody[0].durationBeats).toBe(1.5);
    const beforeNoop = state;
    expect(
      studioReducer(state, { type: 'SET_MELODY_NOTE_DURATION', noteId, durationBeats: 1.5 })
    ).toBe(beforeNoop);

    // REMOVE_MELODY_NOTE deletes note and clears selectedMelodyNoteId
    state = studioReducer(state, { type: 'REMOVE_MELODY_NOTE', noteId });
    expect(state.progression.melody).toHaveLength(0);
    expect(state.selectedMelodyNoteId).toBeNull();

    // Entry mode + Tonnetz vertex step entry + Rest + wrap at totalBeats (8b)
    state = studioReducer(state, { type: 'SET_ENTRY_MODE', entryMode: 'melody' });
    state = studioReducer(state, { type: 'SET_MELODY_GRID', grid: 1 });
    state = studioReducer(state, { type: 'SET_MELODY_OCTAVE', octave: 0 });
    state = studioReducer(state, { type: 'SET_TRANSPOSE', transpose: 7 });

    // Enter at beat 0 -> node (0,0) stores base-C pitch 72, advances cursor to 1
    const cNode = { kind: 'node' as const, u: 0, v: 0 };
    state = studioReducer(state, { type: 'ADD_MELODY_VERTEX_NOTE', target: cNode });
    expect(state.progression.melody).toHaveLength(1);
    expect(state.progression.melody[0]).toMatchObject({
      startBeat: 0,
      durationBeats: 1,
      midi: melodyMidiFromTarget(cNode, 0),
    });
    expect(state.melodyCursorBeat).toBe(1);

    // INSERT_MELODY_REST advances cursor without modifying melody or undo stack
    const undoLenBeforeRest = state.undoStack.length;
    state = studioReducer(state, { type: 'INSERT_MELODY_REST' });
    expect(state.melodyCursorBeat).toBe(2);
    expect(state.progression.melody).toHaveLength(1);
    expect(state.undoStack).toHaveLength(undoLenBeforeRest);

    // Move cursor to beat 7 and step-enter -> wraps cursor back to 0
    state = studioReducer(state, { type: 'SET_MELODY_CURSOR_BEAT', beat: 7 });
    state = studioReducer(state, {
      type: 'ADD_MELODY_VERTEX_NOTE',
      target: { kind: 'node', u: 1, v: 0 },
    });
    expect(state.progression.melody).toHaveLength(2);
    expect(state.melodyCursorBeat).toBe(0);

    // GENERATE_MELODY increments seed on repeated invocations and supports all 4 styles
    const styles: MelodyStyle[] = ['lyrical', 'arpeggio', 'syncopated', 'counterline'];
    for (const style of styles) {
      state = studioReducer(state, { type: 'GENERATE_MELODY', style });
      expect(state.melodyStyle).toBe(style);
      expect(state.progression.melody.length).toBeGreaterThan(0);
    }

    const gen1 = studioReducer(state, { type: 'GENERATE_MELODY', style: 'lyrical' });
    const gen2 = studioReducer(gen1, { type: 'GENERATE_MELODY', style: 'lyrical' });
    expect(gen2.melodySeed).toBe(gen1.melodySeed + 1);
    expect(gen2.progression.melody.map((n) => [n.startBeat, n.midi])).not.toEqual(
      gen1.progression.melody.map((n) => [n.startBeat, n.midi])
    );

    // CLEAR_MELODY clears melody and is undoable
    const clearedMel = studioReducer(gen2, { type: 'CLEAR_MELODY' });
    expect(clearedMel.progression.melody).toEqual([]);
    expect(studioReducer(clearedMel, { type: 'UNDO' }).progression.melody).toEqual(
      gen2.progression.melody
    );
  });

  it('tracks mutes, playheadBeat without bloating undoStack, and restores steps + transpose + melody in lockstep on UNDO/REDO', () => {
    let state = createInitialState('');
    expect(state.isDirty).toBe(false);

    // Step 1: transpose to 7
    state = studioReducer(state, { type: 'SET_TRANSPOSE', transpose: 7 });
    expect(state.isDirty).toBe(true);
    expect(state.undoStack).toHaveLength(1);

    // Step 2: add melody note
    state = studioReducer(state, { type: 'TOGGLE_MELODY_NOTE', startBeat: 0, midi: 72 });
    expect(state.undoStack).toHaveLength(2);

    // Step 3: resize step 0 -> 4b
    const step0Id = state.progression.steps[0].id;
    state = studioReducer(state, { type: 'SET_STEP_BEATS', stepId: step0Id, beats: 4 });
    expect(state.undoStack).toHaveLength(3);

    // Non-undoable updates: playheadBeat & track mutes must NOT bloat undoStack or affect redoStack
    state = studioReducer(state, { type: 'SET_PLAYHEAD_BEAT', beat: 0.75 });
    state = studioReducer(state, { type: 'SET_PLAYHEAD_BEAT', beat: 1.5 });
    state = studioReducer(state, { type: 'TOGGLE_CHORDS_MUTED' });
    state = studioReducer(state, { type: 'TOGGLE_MELODY_MUTED' });
    expect(state.playheadBeat).toBe(1.5);
    expect(state.chordsMuted).toBe(true);
    expect(state.melodyMuted).toBe(true);
    expect(state.undoStack).toHaveLength(3);

    // Undo step resize -> steps[0].beats back to 2
    state = studioReducer(state, { type: 'UNDO' });
    expect(state.progression.steps[0].beats).toBe(2);
    expect(state.progression.melody).toHaveLength(1);
    expect(state.progression.transpose).toBe(7);
    expect(state.canRedo).toBe(true);

    // Undo melody note -> melody empty
    state = studioReducer(state, { type: 'UNDO' });
    expect(state.progression.melody).toEqual([]);
    expect(state.progression.transpose).toBe(7);

    // Undo transpose -> back to clean initial state!
    state = studioReducer(state, { type: 'UNDO' });
    expect(state.progression.transpose).toBe(0);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);

    // Redo restores all 3 edits in lockstep
    state = studioReducer(state, { type: 'REDO' });
    state = studioReducer(state, { type: 'REDO' });
    state = studioReducer(state, { type: 'REDO' });
    expect(state.progression.transpose).toBe(7);
    expect(state.progression.melody).toHaveLength(1);
    expect(state.progression.steps[0].beats).toBe(4);
    expect(state.canRedo).toBe(false);

    // SET_PLAYING(false) clears playheadBeat to null
    state = studioReducer(state, { type: 'SET_PLAYING', isPlaying: false });
    expect(state.playheadBeat).toBeNull();
  });
});

describe('useStudioState v2 integrations (audio, scheduler, Web MIDI, persistence)', () => {
  it('auditions melody notes transposed via voiceMelodyNote when unmuted and suppresses audition when melodyMuted', async () => {
    const synth = createStubSynth();
    const { result } = renderHook(() => useStudioState({ synth }), { wrapper: StrictMode });

    act(() => {
      result.current.setTranspose(7); // G -> shift -5
      result.current.toggleMelodyNote(0, 72, 0.5); // C5 -> G4 (67)
    });

    await waitFor(() => {
      expect(synth.playMelodyNote).toHaveBeenCalledTimes(1);
    });
    expect(synth.playMelodyNote).toHaveBeenLastCalledWith(voiceMelodyNote(72, 7, 0), expect.any(Number), undefined);
    expect(synth.playMelodyNote.mock.calls[0][0]).toBe(67);

    // Toggling off the exact same note does NOT audition
    act(() => {
      result.current.toggleMelodyNote(0, 72, 0.5);
    });
    await Promise.resolve();
    expect(synth.playMelodyNote).toHaveBeenCalledTimes(1);

    // Vertex step entry in melody mode auditions transposed pitch and advances cursor
    act(() => {
      result.current.setEntryMode('melody');
      result.current.addMelodyVertexNote({ kind: 'node', u: 1, v: 0 }); // G5 (79) -> D5 (74)
    });
    await waitFor(() => {
      expect(synth.playMelodyNote).toHaveBeenCalledTimes(2);
    });
    expect(synth.playMelodyNote.mock.calls[1][0]).toBe(74);
    expect(result.current.state.melodyCursorBeat).toBe(0.5);

    // Muting melody suppresses audition on subsequent melody note additions
    act(() => {
      result.current.toggleMelodyMuted();
      result.current.toggleMelodyNote(1, 76, 0.5);
    });
    await Promise.resolve();
    expect(synth.playMelodyNote).toHaveBeenCalledTimes(2);
  });

  it('syncs ProgressionScheduler live config, drives playheadBeat without bloating undoStack, and forwards Web MIDI setMelodyChannel', async () => {
    vi.useFakeTimers();
    try {
      const synth = createStubSynth();
      const scheduler = new ProgressionScheduler(synth);
      const updateConfigSpy = vi.spyOn(scheduler, 'updateConfig');

      const iacOutput: MidiOutputPortLike = {
        id: 'iac-1',
        name: 'IAC Driver Bus 1',
        state: 'connected',
        connection: 'open',
        send: vi.fn(),
        clear: vi.fn(),
      };
      const mockAccess: MidiAccessLike = {
        outputs: new Map([['iac-1', iacOutput]]),
        onstatechange: null,
      };
      const midiEngine = new WebMidiOutputEngine({
        requestMIDIAccess: vi.fn().mockResolvedValue(mockAccess),
      });
      await midiEngine.connect();

      const { result } = renderHook(
        () => useStudioState({ synth, scheduler, midiEngine }),
        { wrapper: StrictMode }
      );

      act(() => {
        result.current.setMelodyChannel(6);
      });
      expect(midiEngine.getSnapshot().melodyChannel).toBe(6);
      expect(result.current.midiSnapshot?.melodyChannel).toBe(6);

      act(() => {
        result.current.setTranspose(7);
        result.current.generateMelody('lyrical', 1);
      });

      const undoDepthBeforePlay = result.current.state.undoStack.length;

      await act(async () => {
        await result.current.startPlayback();
      });

      expect(result.current.state.isPlaying).toBe(true);
      expect(result.current.state.playheadBeat).toBe(0);

      // Advance audio clock so scheduler fires onPlayheadBeat
      act(() => {
        synth.setTime(0.35);
        vi.advanceTimersByTime(30);
      });
      expect(result.current.state.playheadBeat).toBeGreaterThan(0);
      expect(result.current.state.undoStack).toHaveLength(undoDepthBeforePlay);

      // Live mute toggle updates scheduler without stopping transport
      act(() => {
        result.current.toggleChordsMuted();
        result.current.toggleMelodyMuted();
      });
      expect(updateConfigSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          transpose: 7,
          chordsMuted: true,
          melodyMuted: true,
        })
      );
      expect(result.current.state.isPlaying).toBe(true);
      expect(result.current.state.progression.melody.length).toBeGreaterThan(0);

      act(() => {
        result.current.stopPlayback();
      });
      expect(result.current.state.playheadBeat).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists v2 fields via SAVE_CURRENT and optional localStorage autosave round-trip', () => {
    const firstHook = renderHook(() => useStudioState({ autosave: true }), {
      wrapper: StrictMode,
    });

    act(() => {
      firstHook.result.current.setTranspose(5);
      firstHook.result.current.setStepBeats(firstHook.result.current.state.progression.steps[0].id, 1.5);
      firstHook.result.current.toggleMelodyNote(0, 72, 0.75, 110);
      firstHook.result.current.toggleChordsMuted();
      firstHook.result.current.setMelodyGrid(0.25);
      firstHook.result.current.dispatch({ type: 'SAVE_CURRENT' });
    });

    expect(firstHook.result.current.state.isDirty).toBe(false);
    const saved = loadSavedProgressions();
    expect(saved.progressions).toHaveLength(1);
    expect(saved.progressions[0].transpose).toBe(5);
    expect(saved.progressions[0].steps[0].beats).toBe(1.5);
    expect(saved.progressions[0].melody).toHaveLength(1);
    expect(beatToTick16(saved.progressions[0].melody![0].durationBeats)).toBe(3);

    expect(window.localStorage.getItem(AUTOSAVE_STORAGE_KEY)).not.toBeNull();
    firstHook.unmount();

    // Fresh hook mount with autosave restores full v2 draft state
    const secondHook = renderHook(() => useStudioState({ autosave: true }), {
      wrapper: StrictMode,
    });
    expect(secondHook.result.current.state.progression.transpose).toBe(5);
    expect(secondHook.result.current.state.progression.steps[0].beats).toBe(1.5);
    expect(secondHook.result.current.state.progression.melody).toHaveLength(1);
    expect(secondHook.result.current.state.chordsMuted).toBe(true);
    expect(secondHook.result.current.state.melodyGrid).toBe(0.25);
  });

  it('draws fresh randomized seeds across separate hook instances when seed is omitted while preserving deterministic explicit seeds', () => {
    try {
      let randIdx = 0;
      const randSeq = [0.13, 0.71, 0.44, 0.89, 0.27, 0.63];
      vi.spyOn(Math, 'random').mockImplementation(() => {
        const v = randSeq[randIdx % randSeq.length];
        randIdx += 1;
        return v;
      });

      const hookA = renderHook(() => useStudioState(), { wrapper: StrictMode });
      const hookB = renderHook(() => useStudioState(), { wrapper: StrictMode });

      act(() => {
        hookA.result.current.generateMelody('lyrical');
      });
      act(() => {
        hookB.result.current.generateMelody('lyrical');
      });

      expect(hookA.result.current.state.melodySeed).not.toBe(1);
      expect(hookB.result.current.state.melodySeed).not.toBe(
        hookA.result.current.state.melodySeed
      );
      expect(
        hookB.result.current.state.progression.melody.map((n) => [n.startBeat, n.midi])
      ).not.toEqual(
        hookA.result.current.state.progression.melody.map((n) => [n.startBeat, n.midi])
      );

      // Explicit seed remains 100% reproducible across instances
      act(() => {
        hookA.result.current.generateMelody('arpeggio', 42);
      });
      act(() => {
        hookB.result.current.generateMelody('arpeggio', 42);
      });
      expect(hookA.result.current.state.progression.melody.map((n) => [n.startBeat, n.midi])).toEqual(
        hookB.result.current.state.progression.melody.map((n) => [n.startBeat, n.midi])
      );
    } finally {
      vi.restoreAllMocks();
    }
  });
});
