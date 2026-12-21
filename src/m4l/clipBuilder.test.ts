import { describe, expect, it } from 'vitest';
import { buildMelodyNoteEvents, buildProgressionNoteEvents } from '../music/noteEvents';
import type { MelodyNote, ProgressionStep } from '../music/types';
import {
  buildClipNoteDictionary,
  createMidiClipOnCurrentTrack,
  type ClipCreatePayload,
  type LiveApiFactory,
  type LiveApiLike,
} from './clipBuilder';

interface MockSlotConfig {
  id?: number | string;
  hasClip: number | number[];
  unquotedpath?: string;
  path?: string;
  clipId?: number | string;
}

interface MockLiveEnvOptions {
  trackId?: number | string;
  trackPath?: string;
  trackUnquotedpath?: string;
  hasMidiInput?: number | number[];
  getCountAsArray?: boolean;
  slots?: MockSlotConfig[];
  throwOn?: 'track_get' | 'slot_get' | 'create_clip' | 'clip_set' | 'clip_call';
}

interface RecordedMockCalls {
  createdPaths: string[];
  createClipCalls: Array<{ slotPath: string; lengthBeats: number }>;
  clipSetCalls: Array<{ clipPath: string; property: string; value: unknown }>;
  clipCallInvocations: Array<{ clipPath: string; method: string; args: unknown[] }>;
}

function createMockLiveApiFactory(options: MockLiveEnvOptions = {}): {
  factory: LiveApiFactory;
  calls: RecordedMockCalls;
} {
  const trackId = options.trackId !== undefined ? options.trackId : 17;
  const hasMidiInput = options.hasMidiInput !== undefined ? options.hasMidiInput : [1];
  const slots: MockSlotConfig[] = options.slots ?? [
    { hasClip: [1] },
    { hasClip: [1] },
    { hasClip: [0] },
    { hasClip: [0] },
  ];

  const calls: RecordedMockCalls = {
    createdPaths: [],
    createClipCalls: [],
    clipSetCalls: [],
    clipCallInvocations: [],
  };

  const createdSlots = new Set<number>();

  const stripOuterQuotes = (raw: string): string => {
    const trimmed = raw.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1);
    }
    return trimmed;
  };

  const baseTrackPath =
    options.trackUnquotedpath ??
    (options.trackPath ? stripOuterQuotes(options.trackPath) : 'this_device canonical_parent');

  const factory: LiveApiFactory = (requestedPath: string): LiveApiLike => {
    calls.createdPaths.push(requestedPath);

    if (requestedPath === 'this_device canonical_parent') {
      return {
        id: trackId,
        path: options.trackPath,
        unquotedpath: options.trackUnquotedpath,
        get(property: string): unknown {
          if (options.throwOn === 'track_get') {
            throw new Error('LiveAPI track get failure');
          }
          if (property === 'has_midi_input') {
            return hasMidiInput;
          }
          return [0];
        },
        getcount(property: string): number | number[] {
          if (property === 'clip_slots') {
            return options.getCountAsArray ? [slots.length] : slots.length;
          }
          return 0;
        },
        set(): void {},
        call(): void {},
      };
    }

    const clipSuffix = ' clip';
    if (requestedPath.endsWith(clipSuffix)) {
      const slotPathPart = requestedPath.slice(0, -clipSuffix.length);
      const slotMatch = / clip_slots (\d+)$/.exec(slotPathPart);
      const slotIndex = slotMatch ? Number(slotMatch[1]) : -1;
      const slotCfg = slotIndex >= 0 && slotIndex < slots.length ? slots[slotIndex] : undefined;
      const clipExists = slotIndex >= 0 && createdSlots.has(slotIndex);
      const resolvedClipId =
        slotCfg?.clipId !== undefined ? slotCfg.clipId : clipExists ? 300 + slotIndex : 0;

      return {
        id: resolvedClipId,
        path: requestedPath,
        unquotedpath: requestedPath,
        get(): unknown {
          return [0];
        },
        getcount(): number {
          return 0;
        },
        set(property: string, value: unknown): void {
          if (options.throwOn === 'clip_set') {
            throw new Error('LiveAPI clip set failure');
          }
          calls.clipSetCalls.push({ clipPath: requestedPath, property, value });
        },
        call(method: string, ...args: unknown[]): void {
          if (options.throwOn === 'clip_call') {
            throw new Error('LiveAPI clip call failure');
          }
          calls.clipCallInvocations.push({ clipPath: requestedPath, method, args });
        },
      };
    }

    const slotPrefix = `${baseTrackPath} clip_slots `;
    if (requestedPath.startsWith(slotPrefix)) {
      const idxStr = requestedPath.slice(slotPrefix.length);
      const slotIndex = Number(idxStr);
      const slotCfg =
        Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < slots.length
          ? slots[slotIndex]
          : undefined;

      if (!slotCfg) {
        return {
          id: 0,
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }

      return {
        id: slotCfg.id !== undefined ? slotCfg.id : 100 + slotIndex,
        path: slotCfg.path,
        unquotedpath: slotCfg.unquotedpath,
        get(property: string): unknown {
          if (options.throwOn === 'slot_get') {
            throw new Error('LiveAPI slot get failure');
          }
          if (property === 'has_clip') {
            return createdSlots.has(slotIndex) ? [1] : slotCfg.hasClip;
          }
          return [0];
        },
        getcount(): number {
          return 0;
        },
        set(): void {},
        call(method: string, ...args: unknown[]): void {
          if (method === 'create_clip') {
            if (options.throwOn === 'create_clip') {
              throw new Error('LiveAPI create_clip failure');
            }
            createdSlots.add(slotIndex);
            calls.createClipCalls.push({
              slotPath: requestedPath,
              lengthBeats: Number(args[0]),
            });
          }
        },
      };
    }

    return {
      id: 0,
      get: () => [0],
      getcount: () => 0,
      set: () => {},
      call: () => {},
    };
  };

  return { factory, calls };
}

describe('buildClipNoteDictionary', () => {
  it('maps note events to Live 11/12 add_new_notes format without note_id', () => {
    const dict = buildClipNoteDictionary([
      {
        pitch: 64,
        startBeat: 0,
        durationBeats: 2,
        velocity: 96,
        label: 'Cmaj7/E',
        stepIndex: 0,
      },
      {
        pitch: 67,
        startBeat: 0,
        durationBeats: 2,
        velocity: 96,
        label: 'Cmaj7/E',
        stepIndex: 0,
      },
      {
        pitch: 71,
        startBeat: 2,
        durationBeats: 1.5,
        velocity: 110,
        label: 'G',
        stepIndex: 1,
      },
    ]);

    expect(dict).toEqual({
      notes: [
        { pitch: 64, start_time: 0, duration: 2, velocity: 96, mute: 0 },
        { pitch: 67, start_time: 0, duration: 2, velocity: 96, mute: 0 },
        { pitch: 71, start_time: 2, duration: 1.5, velocity: 110, mute: 0 },
      ],
    });

    for (const note of dict.notes) {
      expect('note_id' in note).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(note, 'note_id')).toBe(false);
    }
  });

  it('clamps pitch to 0..127, velocity to 1..127, start_time >= 0, and duration > 0', () => {
    const dict = buildClipNoteDictionary([
      {
        pitch: -12,
        startBeat: -1,
        durationBeats: 0,
        velocity: 0,
      },
      {
        pitch: 140.4,
        startBeat: 2.25,
        durationBeats: -3,
        velocity: 160,
      },
      {
        pitch: Number.NaN,
        startBeat: Number.NaN,
        durationBeats: Number.NaN,
        velocity: Number.NaN,
      },
    ]);

    expect(dict.notes).toHaveLength(3);

    expect(dict.notes[0].pitch).toBe(0);
    expect(dict.notes[0].start_time).toBe(0);
    expect(dict.notes[0].duration).toBeGreaterThan(0);
    expect(dict.notes[0].velocity).toBe(1);
    expect(dict.notes[0].mute).toBe(0);

    expect(dict.notes[1].pitch).toBe(127);
    expect(dict.notes[1].start_time).toBe(2.25);
    expect(dict.notes[1].duration).toBeGreaterThan(0);
    expect(dict.notes[1].velocity).toBe(127);
    expect(dict.notes[1].mute).toBe(0);

    expect(dict.notes[2].pitch).toBe(0);
    expect(dict.notes[2].start_time).toBe(0);
    expect(dict.notes[2].duration).toBeGreaterThan(0);
    expect(dict.notes[2].velocity).toBe(96);
    expect(dict.notes[2].mute).toBe(0);

    for (const note of dict.notes) {
      expect('note_id' in note).toBe(false);
    }
  });
});

describe('createMidiClipOnCurrentTrack', () => {
  const samplePayload: ClipCreatePayload = {
    clipName: 'Jazz ii-V-I',
    totalBeats: 4,
    notes: [
      {
        pitch: 64,
        startBeat: 0,
        durationBeats: 2,
        velocity: 96,
        label: 'Cmaj7/E',
        stepIndex: 0,
      },
      {
        pitch: 67,
        startBeat: 0,
        durationBeats: 2,
        velocity: 96,
        label: 'Cmaj7/E',
        stepIndex: 0,
      },
      {
        pitch: 71,
        startBeat: 2,
        durationBeats: 2,
        velocity: 96,
        label: 'Em',
        stepIndex: 1,
      },
    ],
  };

  it('resolves this_device canonical_parent, scans clip_slots sequentially, creates clip only on first empty slot 2, sets name, and calls add_new_notes without note_id', () => {
    const { factory, calls } = createMockLiveApiFactory({
      trackId: 42,
      trackPath: '"live_set tracks 2"',
      trackUnquotedpath: 'live_set tracks 2',
      hasMidiInput: [1],
      getCountAsArray: true,
      slots: [
        { hasClip: [1] },
        { hasClip: [1] },
        { hasClip: [0] },
        { hasClip: [0] },
      ],
    });

    const result = createMidiClipOnCurrentTrack(samplePayload, factory);

    expect(result).toEqual({
      ok: true,
      slotIndex: 2,
      noteCount: 3,
      totalBeats: 4,
      message: expect.stringContaining('3'),
    });

    // Must resolve current track via canonical_parent, never hardcoding tracks 0
    expect(calls.createdPaths[0]).toBe('this_device canonical_parent');
    expect(calls.createdPaths.some((p) => p.includes('tracks 0'))).toBe(false);

    // Scans 0, 1, 2 sequentially and stops on slot 2
    expect(calls.createdPaths).toEqual([
      'this_device canonical_parent',
      'live_set tracks 2 clip_slots 0',
      'live_set tracks 2 clip_slots 1',
      'live_set tracks 2 clip_slots 2',
      'live_set tracks 2 clip_slots 2 clip',
    ]);

    // Calls create_clip ONLY on slot 2
    expect(calls.createClipCalls).toEqual([
      { slotPath: 'live_set tracks 2 clip_slots 2', lengthBeats: 4 },
    ]);

    // Sets clip name and calls add_new_notes with no note_id
    expect(calls.clipSetCalls).toEqual([
      {
        clipPath: 'live_set tracks 2 clip_slots 2 clip',
        property: 'name',
        value: 'Jazz ii-V-I',
      },
    ]);

    expect(calls.clipCallInvocations).toHaveLength(1);
    expect(calls.clipCallInvocations[0].method).toBe('add_new_notes');
    expect(calls.clipCallInvocations[0].args).toEqual([
      {
        notes: [
          { pitch: 64, start_time: 0, duration: 2, velocity: 96, mute: 0 },
          { pitch: 67, start_time: 0, duration: 2, velocity: 96, mute: 0 },
          { pitch: 71, start_time: 2, duration: 2, velocity: 96, mute: 0 },
        ],
      },
    ]);

    const sentDict = calls.clipCallInvocations[0].args[0] as {
      notes: Array<Record<string, unknown>>;
    };
    for (const note of sentDict.notes) {
      expect('note_id' in note).toBe(false);
    }
  });

  it('handles scalar LiveAPI returns (1 / 0) and preserves first-selected bass inversions from buildProgressionNoteEvents', () => {
    const steps: ProgressionStep[] = [
      {
        id: 'step-inv',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        ],
      },
    ];
    const notes = buildProgressionNoteEvents(steps, 0, 100);
    const { factory, calls } = createMockLiveApiFactory({
      trackId: '19',
      trackUnquotedpath: 'live_set tracks 5',
      hasMidiInput: 1,
      getCountAsArray: false,
      slots: [{ hasClip: 1 }, { hasClip: 0 }],
    });

    const result = createMidiClipOnCurrentTrack(
      { clipName: '   ', totalBeats: 2, notes },
      factory
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.slotIndex).toBe(1);
      expect(result.noteCount).toBe(4);
      expect(result.totalBeats).toBe(2);
    }
    expect(calls.clipSetCalls[0].value).toBe('Tonnetz Progression');

    const sentDict = calls.clipCallInvocations[0].args[0] as {
      notes: Array<{ pitch: number }>;
    };
    expect(sentDict.notes.map((n) => n.pitch)).toEqual([64, 67, 71, 72]);
  });

  it('supports fallback path construction when track.unquotedpath and track.path are absent or quoted', () => {
    // Case A: neither unquotedpath nor path is set -> uses 'this_device canonical_parent clip_slots i'
    const fallbackMock = createMockLiveApiFactory({
      trackId: 11,
      trackPath: undefined,
      trackUnquotedpath: undefined,
      hasMidiInput: [1],
      slots: [{ hasClip: [0] }],
    });

    const fallbackRes = createMidiClipOnCurrentTrack(samplePayload, fallbackMock.factory);
    expect(fallbackRes.ok).toBe(true);
    expect(fallbackMock.calls.createdPaths).toEqual([
      'this_device canonical_parent',
      'this_device canonical_parent clip_slots 0',
      'this_device canonical_parent clip_slots 0 clip',
    ]);

    // Case B: quoted track.path without unquotedpath -> strips outer quotes cleanly
    const quotedMock = createMockLiveApiFactory({
      trackId: 12,
      trackPath: '"live_set tracks 3"',
      trackUnquotedpath: undefined,
      hasMidiInput: [1],
      slots: [{ hasClip: [0] }],
    });

    const quotedRes = createMidiClipOnCurrentTrack(samplePayload, quotedMock.factory);
    expect(quotedRes.ok).toBe(true);
    expect(quotedMock.calls.createdPaths).toEqual([
      'this_device canonical_parent',
      'live_set tracks 3 clip_slots 0',
      'live_set tracks 3 clip_slots 0 clip',
    ]);
  });

  it('uses slot.unquotedpath when building the clip LiveAPI path if provided', () => {
    const { factory, calls } = createMockLiveApiFactory({
      trackId: 15,
      trackPath: undefined,
      trackUnquotedpath: undefined,
      hasMidiInput: [1],
      slots: [
        {
          hasClip: [0],
          unquotedpath: 'live_set tracks 4 clip_slots 0',
        },
      ],
    });

    const res = createMidiClipOnCurrentTrack(samplePayload, factory);
    expect(res.ok).toBe(true);
    expect(calls.createdPaths).toEqual([
      'this_device canonical_parent',
      'this_device canonical_parent clip_slots 0',
      'live_set tracks 4 clip_slots 0 clip',
    ]);
  });

  it('returns { ok: false } cleanly for empty progression or non-positive totalBeats without invoking LiveAPI', () => {
    const { factory: emptyNotesFactory, calls: emptyCalls } = createMockLiveApiFactory();
    const emptyResult = createMidiClipOnCurrentTrack(
      { clipName: 'Empty', totalBeats: 4, notes: [] },
      emptyNotesFactory
    );

    expect(emptyResult.ok).toBe(false);
    expect(emptyResult.slotIndex).toBeNull();
    expect(emptyResult.message.length).toBeGreaterThan(0);
    expect(emptyCalls.createdPaths).toHaveLength(0);

    const { factory: zeroBeatFactory, calls: zeroBeatCalls } = createMockLiveApiFactory();
    const zeroBeatResult = createMidiClipOnCurrentTrack(
      { clipName: 'Zero', totalBeats: 0, notes: samplePayload.notes },
      zeroBeatFactory
    );

    expect(zeroBeatResult.ok).toBe(false);
    expect(zeroBeatResult.slotIndex).toBeNull();
    expect(zeroBeatResult.message.length).toBeGreaterThan(0);
    expect(zeroBeatCalls.createdPaths).toHaveLength(0);
  });

  it('returns { ok: false } when device is on an Audio, Master, or Return track (has_midi_input === 0 or [0])', () => {
    for (const midiFlag of [[0], 0]) {
      const { factory, calls } = createMockLiveApiFactory({
        trackId: 21,
        trackUnquotedpath: 'live_set tracks 1',
        hasMidiInput: midiFlag,
        slots: [{ hasClip: [0] }],
      });

      const result = createMidiClipOnCurrentTrack(samplePayload, factory);

      expect(result.ok).toBe(false);
      expect(result.slotIndex).toBeNull();
      expect(result.message.toLowerCase()).toContain('midi');
      expect(calls.createClipCalls).toHaveLength(0);
    }
  });

  it('returns { ok: false } when all Session clip slots are occupied or track has zero slots', () => {
    const occupiedMock = createMockLiveApiFactory({
      trackId: 22,
      trackUnquotedpath: 'live_set tracks 2',
      hasMidiInput: [1],
      slots: [{ hasClip: [1] }, { hasClip: [1] }, { hasClip: [1] }],
    });

    const occupiedRes = createMidiClipOnCurrentTrack(samplePayload, occupiedMock.factory);
    expect(occupiedRes.ok).toBe(false);
    expect(occupiedRes.slotIndex).toBeNull();
    expect(occupiedRes.message.toLowerCase()).toContain('slot');
    expect(occupiedMock.calls.createClipCalls).toHaveLength(0);

    const zeroSlotsMock = createMockLiveApiFactory({
      trackId: 23,
      trackUnquotedpath: 'live_set master_track',
      hasMidiInput: [1],
      slots: [],
    });

    const zeroRes = createMidiClipOnCurrentTrack(samplePayload, zeroSlotsMock.factory);
    expect(zeroRes.ok).toBe(false);
    expect(zeroRes.slotIndex).toBeNull();
    expect(zeroRes.message.length).toBeGreaterThan(0);
    expect(zeroSlotsMock.calls.createClipCalls).toHaveLength(0);
  });

  it('returns { ok: false } when LiveAPI returns invalid id (0 or "0") on track or newly created clip', () => {
    for (const badId of [0, '0']) {
      const badTrackMock = createMockLiveApiFactory({
        trackId: badId,
      });
      const trackRes = createMidiClipOnCurrentTrack(samplePayload, badTrackMock.factory);
      expect(trackRes.ok).toBe(false);
      expect(trackRes.slotIndex).toBeNull();
      expect(badTrackMock.calls.createClipCalls).toHaveLength(0);

      const badClipMock = createMockLiveApiFactory({
        trackId: 30,
        trackUnquotedpath: 'live_set tracks 1',
        hasMidiInput: [1],
        slots: [{ hasClip: [0], clipId: badId }],
      });
      const clipRes = createMidiClipOnCurrentTrack(samplePayload, badClipMock.factory);
      expect(clipRes.ok).toBe(false);
      expect(clipRes.slotIndex).toBeNull();
      expect(badClipMock.calls.clipSetCalls).toHaveLength(0);
      expect(badClipMock.calls.clipCallInvocations).toHaveLength(0);
    }
  });

  it('catches LiveAPI mid-call exceptions and returns { ok: false } without throwing', () => {
    for (const throwOn of ['track_get', 'slot_get', 'create_clip', 'clip_set', 'clip_call'] as const) {
      const { factory } = createMockLiveApiFactory({
        trackId: 50,
        trackUnquotedpath: 'live_set tracks 2',
        hasMidiInput: [1],
        slots: [{ hasClip: [0] }],
        throwOn,
      });

      const result = createMidiClipOnCurrentTrack(samplePayload, factory);
      expect(result.ok).toBe(false);
      expect(result.slotIndex).toBeNull();
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it('creates Live clips with transposed fractional-beat chords + tied melody notes and respects clipTarget empty notices', () => {
    const steps: ProgressionStep[] = [
      { id: 's0', beats: 0.75, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
      { id: 's1', beats: 1.25, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] },
      { id: 's2', beats: 1.5, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] },
    ];
    const melody: MelodyNote[] = [
      { id: 'm0', startBeat: 0.5, durationBeats: 0.75, midi: 72, velocity: 112 },
      { id: 'm1', startBeat: 2.0, durationBeats: 1.5, midi: 76 },
    ];
    // Transpose 7 (G): C->G [55,59,62], G->D [62,66,69], C5(72)->G4(67), E5(76)->B4(71)
    const chordEvents = buildProgressionNoteEvents(steps, 0, 96, 7);
    const melodyEvents = buildMelodyNoteEvents(melody, 3.5, 0, 96, 7);
    const combined = [...chordEvents, ...melodyEvents];

    const { factory, calls } = createMockLiveApiFactory({
      trackId: 88,
      trackUnquotedpath: 'live_set tracks 4',
      hasMidiInput: [1],
      slots: [{ hasClip: [0] }],
    });

    const result = createMidiClipOnCurrentTrack(
      {
        clipName: 'G Fractional Mix',
        totalBeats: 3.5,
        notes: combined,
        clipTarget: 'all',
      },
      factory
    );

    expect(result.ok).toBe(true);
    expect(calls.createClipCalls).toEqual([
      { slotPath: 'live_set tracks 4 clip_slots 0', lengthBeats: 3.5 },
    ]);

    const sentDict = calls.clipCallInvocations[0].args[0] as {
      notes: Array<{ pitch: number; start_time: number; duration: number; velocity: number; mute: number }>;
    };
    expect(sentDict.notes).toHaveLength(11);
    expect(sentDict.notes).toContainEqual({
      pitch: 67,
      start_time: 0.5,
      duration: 0.75,
      velocity: 112,
      mute: 0,
    });
    expect(sentDict.notes).toContainEqual({
      pitch: 71,
      start_time: 2,
      duration: 1.5,
      velocity: 96,
      mute: 0,
    });

    // Empty melody clipTarget yields an actionable melody-specific notice without calling LiveAPI
    const { factory: emptyMelFactory, calls: emptyMelCalls } = createMockLiveApiFactory();
    const emptyMelRes = createMidiClipOnCurrentTrack(
      {
        clipName: 'Empty Melody',
        totalBeats: 4,
        notes: [],
        clipTarget: 'melody',
      },
      emptyMelFactory
    );
    expect(emptyMelRes.ok).toBe(false);
    expect(emptyMelRes.message.toLowerCase()).toContain('melody');
    expect(emptyMelCalls.createdPaths).toHaveLength(0);
  });

  it('targets explicit trackId via "id N" directly (ignoring this_device canonical_parent) and resolves id-only clip_slots / clip lists', () => {
    const requestedPaths: string[] = [];
    const createClipCalls: Array<{ slotId: number | string; lengthBeats: number }> = [];
    const clipSetCalls: Array<{ clipId: number | string; property: string; value: unknown }> = [];
    const addNewNotesCalls: Array<{ clipId: number | string; dict: unknown }> = [];
    let createdInSlot1 = false;

    const factory: LiveApiFactory = (apiPath: string): LiveApiLike => {
      requestedPaths.push(apiPath);

      // Should NOT be queried when valid explicit trackId is provided
      if (apiPath === 'this_device canonical_parent') {
        return {
          id: 999,
          type: 'Track',
          path: '"live_set tracks 99"',
          unquotedpath: 'live_set tracks 99',
          get: (prop) => (prop === 'has_midi_input' ? [1] : [0]),
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }

      if (apiPath === 'id 101') {
        return {
          id: 101,
          type: 'Track',
          path: '',
          unquotedpath: '',
          get: (prop: string) => {
            if (prop === 'has_midi_input') return [1];
            if (prop === 'clip_slots') return ['id', 501, 'id', 502];
            return [0];
          },
          getcount: (prop: string) => (prop === 'clip_slots' ? 2 : 0),
          set: () => {},
          call: () => {},
        };
      }

      if (apiPath === 'id 501') {
        return {
          id: 501,
          path: '',
          unquotedpath: '',
          get: (prop: string) => (prop === 'has_clip' ? [1] : [0]),
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }

      if (apiPath === 'id 502') {
        return {
          id: 502,
          path: '',
          unquotedpath: '',
          get: (prop: string) => {
            if (prop === 'has_clip') return [createdInSlot1 ? 1 : 0];
            if (prop === 'clip') return createdInSlot1 ? ['id', 602] : ['id', 0];
            return [0];
          },
          getcount: () => 0,
          set: () => {},
          call: (method: string, arg: unknown) => {
            if (method === 'create_clip') {
              createdInSlot1 = true;
              createClipCalls.push({ slotId: 502, lengthBeats: Number(arg) });
            }
          },
        };
      }

      if (apiPath === 'id 602') {
        return {
          id: 602,
          path: '',
          unquotedpath: '',
          get: () => [0],
          getcount: () => 0,
          set: (property: string, value: unknown) => {
            clipSetCalls.push({ clipId: 602, property, value });
          },
          call: (method: string, ...args: unknown[]) => {
            if (method === 'add_new_notes') {
              addNewNotesCalls.push({ clipId: 602, dict: args[0] });
            }
          },
        };
      }

      return { id: 0, get: () => [0], getcount: () => 0, set: () => {}, call: () => {} };
    };

    const result = createMidiClipOnCurrentTrack(samplePayload, factory, { trackId: 101 });
    expect(result.ok).toBe(true);
    expect(result.slotIndex).toBe(1);
    expect(requestedPaths).not.toContain('this_device canonical_parent');
    expect(requestedPaths[0]).toBe('id 101');
    expect(createClipCalls).toEqual([{ slotId: 502, lengthBeats: 4 }]);
    expect(clipSetCalls).toEqual([{ clipId: 602, property: 'name', value: 'Jazz ii-V-I' }]);
    expect(addNewNotesCalls).toHaveLength(1);
  });

  it('walks up canonical_parent from a MIDI Effect Rack chain to the owning MIDI track and preserves Audio track rejection', () => {
    const requestedPaths: string[] = [];
    const createdClips: number[] = [];

    const rackFactory: LiveApiFactory = (apiPath: string): LiveApiLike => {
      requestedPaths.push(apiPath);
      if (apiPath === 'id 205') {
        return {
          id: 205,
          type: 'Chain',
          unquotedpath: 'live_set tracks 3 devices 0 chains 0',
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }
      if (apiPath === 'id 205 canonical_parent') {
        return {
          id: 204,
          type: 'RackDevice',
          unquotedpath: 'live_set tracks 3 devices 0',
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }
      if (apiPath === 'id 204 canonical_parent') {
        return {
          id: 200,
          type: 'Track',
          unquotedpath: 'live_set tracks 3',
          get: (prop) => (prop === 'has_midi_input' ? [1] : [0]),
          getcount: (prop) => (prop === 'clip_slots' ? 1 : 0),
          set: () => {},
          call: () => {},
        };
      }
      if (apiPath === 'live_set tracks 3 clip_slots 0') {
        return {
          id: 210,
          unquotedpath: apiPath,
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: (m, len) => {
            if (m === 'create_clip') createdClips.push(Number(len));
          },
        };
      }
      if (apiPath === 'live_set tracks 3 clip_slots 0 clip') {
        return {
          id: 211,
          unquotedpath: apiPath,
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      }
      return { id: 0, get: () => [0], getcount: () => 0, set: () => {}, call: () => {} };
    };

    const rackResult = createMidiClipOnCurrentTrack(samplePayload, rackFactory, {
      trackId: 'id 205',
    });
    expect(rackResult.ok).toBe(true);
    expect(createdClips).toEqual([4]);
    expect(requestedPaths).toContain('live_set tracks 3 clip_slots 0');

    // Audio track (has_midi_input: [0]) must still be rejected without walking up to Song
    const audioFactory: LiveApiFactory = (apiPath: string): LiveApiLike => {
      if (apiPath === 'id 301') {
        return {
          id: 301,
          type: 'Track',
          unquotedpath: 'live_set tracks 4',
          get: (prop) => (prop === 'has_midi_input' ? [0] : [0]),
          getcount: () => 4,
          set: () => {},
          call: () => {},
        };
      }
      return { id: 0, get: () => [0], getcount: () => 0, set: () => {}, call: () => {} };
    };
    const audioResult = createMidiClipOnCurrentTrack(samplePayload, audioFactory, {
      trackId: 301,
    });
    expect(audioResult.ok).toBe(false);
    expect(audioResult.message).toContain('MIDI');
  });

  it('falls back to this_device canonical_parent when options.trackId is invalid or 0', () => {
    const { factory, calls } = createMockLiveApiFactory({
      trackId: 42,
      trackUnquotedpath: 'live_set tracks 2',
      slots: [{ hasClip: [0] }],
    });

    const result = createMidiClipOnCurrentTrack(samplePayload, factory, { trackId: 0 });
    expect(result.ok).toBe(true);
    expect(calls.createdPaths[0]).toBe('this_device canonical_parent');
    expect(calls.createClipCalls).toEqual([
      { slotPath: 'live_set tracks 2 clip_slots 0', lengthBeats: 4 },
    ]);
  });
});
