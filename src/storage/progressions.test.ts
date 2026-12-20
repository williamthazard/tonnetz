import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeTargets } from '../music/chords';
import { STARTER_PRESETS } from '../music/presets';
import { buildTonnetzLattice } from '../music/tonnetz';
import type { Progression } from '../music/types';
import {
  STORAGE_KEY,
  decodeProgressionHash,
  deleteSavedProgression,
  encodeProgressionHash,
  loadSavedProgressions,
  saveProgression,
} from './progressions';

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

function getStorageSpyTarget(): Storage {
  return typeof window.Storage !== 'undefined' && window.localStorage instanceof window.Storage
    ? window.Storage.prototype
    : window.localStorage;
}

describe('progressions storage and URL hash codec', () => {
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

  it('round-trips a progression through compact base64url hash including unicode names', () => {
    const preset = STARTER_PRESETS[0]; // "Jazz ii–V–I (7ths)"
    const hash = encodeProgressionHash(preset);
    expect(hash.startsWith('#p=')).toBe(true);

    const decoded = decodeProgressionHash(hash);
    expect(decoded.error).toBeNull();
    expect(decoded.progression).not.toBeNull();
    expect(decoded.progression?.name).toBe(preset.name);
    expect(decoded.progression?.bpm).toBe(preset.bpm);
    expect(decoded.progression?.octave).toBe(preset.octave);
    expect(decoded.progression?.steps.map((s) => s.targets)).toEqual(
      preset.steps.map((s) => s.targets)
    );
    expect(decoded.progression?.steps.map((s) => s.beats)).toEqual(
      preset.steps.map((s) => s.beats)
    );
  });

  it('rejects malformed or out-of-range URL hashes safely without throwing', () => {
    expect(decodeProgressionHash('')).toEqual({ progression: null, error: null });
    expect(decodeProgressionHash('#other=123')).toEqual({ progression: null, error: null });

    const badBase64 = decodeProgressionHash('#p=%%%not-valid%%%');
    expect(badBase64.progression).toBeNull();
    expect(badBase64.error).toMatch(/invalid/i);

    const badPayload = btoa(JSON.stringify({ v: 1, n: 'Bad', b: 999, o: 0, s: [[[99, 99, 'M']], [], 2] }));
    const outOfRange = decodeProgressionHash(`#p=${badPayload}`);
    expect(outOfRange.progression).toBeNull();
    expect(outOfRange.error).not.toBeNull();
  });

  it('saves, updates, loads, and deletes progressions in localStorage', () => {
    const first = saveProgression({
      ...STARTER_PRESETS[0],
      id: 'user-1',
      name: 'My Jazz Loop',
      isPreset: false,
    });
    expect(first.error).toBeNull();
    expect(first.progressions).toHaveLength(1);

    const loaded = loadSavedProgressions();
    expect(loaded.error).toBeNull();
    expect(loaded.progressions).toHaveLength(1);
    expect(loaded.progressions[0].name).toBe('My Jazz Loop');

    const updated = saveProgression({
      ...first.saved,
      name: 'Renamed Jazz Loop',
    });
    expect(updated.progressions).toHaveLength(1);
    expect(updated.progressions[0].name).toBe('Renamed Jazz Loop');

    const afterDelete = deleteSavedProgression('user-1');
    expect(afterDelete.progressions).toHaveLength(0);
  });

  it('handles corrupted localStorage JSON safely', () => {
    window.localStorage.setItem(STORAGE_KEY, '{corrupt json');
    const result = loadSavedProgressions();
    expect(result.progressions).toEqual([]);
    expect(result.error).toMatch(/corrupted/i);
  });

  it('rejects out-of-range coordinates and invalid beat durations in URL hashes', () => {
    const outOfRangePayload = btoa(
      JSON.stringify({ v: 1, n: 'OutOfRange', b: 100, o: 0, s: [{ t: [[99, 99, 'M']], n: [], d: 2 }] })
    );
    const outOfRange = decodeProgressionHash(`#p=${outOfRangePayload}`);
    expect(outOfRange.progression).toBeNull();
    expect(outOfRange.error).toMatch(/out-of-range/i);

    const invalidBeatPayload = btoa(
      JSON.stringify({ v: 1, n: 'BadBeats', b: 100, o: 0, s: [{ t: [[0, 0, 'M']], n: [], d: 3 }] })
    );
    const invalidBeat = decodeProgressionHash(`#p=${invalidBeatPayload}`);
    expect(invalidBeat.progression).toBeNull();
    expect(invalidBeat.error).toMatch(/invalid steps/i);
  });

  it('preserves corrupted localStorage contents without overwriting on save or delete', () => {
    const rawCorrupt = '{corrupt json';
    window.localStorage.setItem(STORAGE_KEY, rawCorrupt);

    const candidate = {
      ...STARTER_PRESETS[0],
      id: 'user-corrupt-test',
      isPreset: false,
    };
    const saveResult = saveProgression(candidate);
    expect(saveResult.progressions).toEqual([]);
    expect(saveResult.saved).toEqual(candidate);
    expect(saveResult.error).toMatch(/corrupted/i);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(rawCorrupt);

    const deleteResult = deleteSavedProgression('user-corrupt-test');
    expect(deleteResult.progressions).toEqual([]);
    expect(deleteResult.error).toMatch(/corrupted/i);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(rawCorrupt);
  });

  it('keeps existing progressions when localStorage.setItem throws on save or delete', () => {
    const initial = saveProgression({
      ...STARTER_PRESETS[0],
      id: 'existing-1',
      name: 'Existing Loop',
      isPreset: false,
    });
    expect(initial.error).toBeNull();
    expect(initial.progressions).toHaveLength(1);

    vi.spyOn(getStorageSpyTarget(), 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const newCandidate = {
      ...STARTER_PRESETS[1],
      id: 'new-2',
      name: 'Should Not Persist',
      isPreset: false,
    };
    const saveResult = saveProgression(newCandidate);
    expect(saveResult.error).toBe('Could not save progression to browser storage.');
    expect(saveResult.progressions).toEqual(initial.progressions);
    expect(saveResult.saved).toEqual(newCandidate);

    const deleteResult = deleteSavedProgression('existing-1');
    expect(deleteResult.error).toBe('Could not save progression to browser storage.');
    expect(deleteResult.progressions).toEqual(initial.progressions);
  });

  it('distinguishes storage access errors from corrupted JSON in loadSavedProgressions', () => {
    vi.spyOn(getStorageSpyTarget(), 'getItem').mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError');
    });

    const result = loadSavedProgressions();
    expect(result.progressions).toEqual([]);
    expect(result.error).toBe('Browser storage is unavailable.');
  });

  it('assigns distinct IDs when saving multiple presets rapidly in succession', () => {
    const first = saveProgression(STARTER_PRESETS[0]);
    const second = saveProgression(STARTER_PRESETS[1]);

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(first.saved.id).not.toBe(second.saved.id);
    expect(second.progressions).toHaveLength(2);
    expect(loadSavedProgressions().progressions).toHaveLength(2);
  });

  it('decodes legacy v: 1 #p= hashes and localStorage payloads cleanly with v2 defaults', () => {
    const legacyHashPayload = {
      v: 1,
      n: 'Legacy Hash Loop',
      b: 104,
      o: 0,
      s: [
        { t: [[0, 0, 'M']], n: [[0, 1]], d: 2 },
        { t: [[1, 0, 'M']], n: [], d: 4 },
      ],
    };
    const legacyHash = `#p=${btoa(JSON.stringify(legacyHashPayload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    const decodedHash = decodeProgressionHash(legacyHash);
    expect(decodedHash.error).toBeNull();
    expect(decodedHash.progression).not.toBeNull();
    expect(decodedHash.progression?.transpose).toBe(0);
    expect(decodedHash.progression?.melody).toEqual([]);
    expect(decodedHash.progression?.steps.map((s) => s.beats)).toEqual([2, 4]);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        progressions: [
          {
            id: 'legacy-saved-1',
            name: 'Legacy Local Loop',
            bpm: 98,
            octave: -1,
            steps: [
              {
                id: 'ls-0',
                beats: 2,
                targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
              },
            ],
          },
        ],
      })
    );
    const loaded = loadSavedProgressions();
    expect(loaded.error).toBeNull();
    expect(loaded.progressions).toHaveLength(1);
    expect(loaded.progressions[0].name).toBe('Legacy Local Loop');
    expect(loaded.progressions[0].transpose).toBe(0);
    expect(loaded.progressions[0].melody).toEqual([]);
  });

  it('round-trips v2 progression through localStorage and URL hash preserving transpose, fractional beats, bass-anchor order, and tied melody', () => {
    const v2Progression: Progression = {
      id: 'v2-saved-f',
      name: 'Key of F Fractional Tied',
      bpm: 114,
      octave: 0,
      isPreset: false,
      transpose: 5,
      steps: [
        {
          id: 'step-0',
          beats: 0.75,
          targets: [
            { kind: 'node', u: 0, v: 1 }, // E bass in C-space -> A bass in F
            { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C triad -> F/A
          ],
        },
        {
          id: 'step-1',
          beats: 1.5,
          targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }], // G in C-space -> C in F
        },
        {
          id: 'step-2',
          beats: 6,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
        },
      ],
      melody: [
        { id: 'mel-0-72', startBeat: 0, durationBeats: 1.5, midi: 72, velocity: 108 },
        { id: 'mel-6-76', startBeat: 1.5, durationBeats: 4.25, midi: 76 },
      ],
    };

    const saved = saveProgression(v2Progression);
    expect(saved.error).toBeNull();
    const loaded = loadSavedProgressions();
    expect(loaded.error).toBeNull();
    expect(loaded.progressions).toHaveLength(1);
    expect(loaded.progressions[0]).toEqual(v2Progression);

    const hash = encodeProgressionHash(v2Progression);
    expect(hash).toMatch(/^#p=[A-Za-z0-9_-]+$/);

    const decodedDefault = decodeProgressionHash(hash);
    expect(decodedDefault.error).toBeNull();
    expect(decodedDefault.progression?.transpose).toBe(5);
    expect(decodedDefault.progression?.steps.map((s) => s.beats)).toEqual([0.75, 1.5, 6]);
    expect(decodedDefault.progression?.steps[0].targets).toEqual([
      { kind: 'node', u: 0, v: 1 },
      { kind: 'triangle', u: 0, v: 0, quality: 'M' },
    ]);
    expect(
      describeTargets(decodedDefault.progression!.steps[0].targets, 5).label
    ).toBe('F/A');
    expect(decodedDefault.progression?.melody).toEqual(v2Progression.melody);

    const decodedTransposed = decodeProgressionHash(hash, buildTonnetzLattice(5));
    expect(decodedTransposed.error).toBeNull();
    expect(decodedTransposed.progression?.transpose).toBe(5);
    expect(decodedTransposed.progression?.melody).toEqual(v2Progression.melody);
  });

  it('strictly rejects malformed v2 hashes and safely sanitizes invalid v2 entries out of localStorage', () => {
    const validV2Wire = {
      v: 2,
      n: 'Valid V2',
      b: 110,
      o: 0,
      k: 5,
      s: [{ t: [['t', 0, 0, 'M']], d: 1.5 }],
      m: [[0, 2, 72]],
    };
    const encodeWire = (mutator: (obj: Record<string, unknown>) => void): string => {
      const clone = JSON.parse(JSON.stringify(validV2Wire)) as Record<string, unknown>;
      mutator(clone);
      const bytes = new TextEncoder().encode(JSON.stringify(clone));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `#p=${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    };

    const badHashes = [
      encodeWire((obj) => {
        obj.k = -1;
      }),
      encodeWire((obj) => {
        obj.k = 12;
      }),
      encodeWire((obj) => {
        obj.k = 1.5;
      }),
      encodeWire((obj) => {
        obj.k = 'F';
      }),
      encodeWire((obj) => {
        (obj.s as Array<Record<string, unknown>>)[0].d = 0.3;
      }),
      encodeWire((obj) => {
        obj.m = [[0, 2, 128]];
      }),
      encodeWire((obj) => {
        obj.m = [[0, 2, -1]];
      }),
      encodeWire((obj) => {
        obj.m = [[0, 0, 60]];
      }),
      encodeWire((obj) => {
        obj.m = [[0.25, 2, 60]];
      }),
    ];

    for (const badHash of badHashes) {
      const decoded = decodeProgressionHash(badHash);
      expect(decoded.progression).toBeNull();
      expect(typeof decoded.error).toBe('string');
      expect(decoded.error!.length).toBeGreaterThan(0);
    }

    const validProg: Progression = {
      id: 'good-v2',
      name: 'Valid Keep',
      bpm: 100,
      octave: 0,
      isPreset: false,
      transpose: 2,
      steps: [{ id: 's0', beats: 1.5, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }],
      melody: [{ id: 'mel-0-60', startBeat: 0, durationBeats: 1, midi: 60 }],
    };

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 2,
        progressions: [
          validProg,
          { ...validProg, id: 'bad-transpose', transpose: 12 },
          { ...validProg, id: 'bad-transpose-str', transpose: 'G' },
          {
            ...validProg,
            id: 'bad-beats',
            steps: [{ id: 's0', beats: 0.3, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }],
          },
          {
            ...validProg,
            id: 'bad-midi',
            melody: [{ id: 'm0', startBeat: 0, durationBeats: 1, midi: 128 }],
          },
          {
            ...validProg,
            id: 'bad-zero-dur',
            melody: [{ id: 'm0', startBeat: 0, durationBeats: 0, midi: 64 }],
          },
        ],
      })
    );

    const loaded = loadSavedProgressions();
    expect(loaded.error).toBeNull();
    expect(loaded.progressions).toEqual([validProg]);
  });
});
