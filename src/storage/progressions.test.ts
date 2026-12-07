import { beforeEach, describe, expect, it } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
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
});
