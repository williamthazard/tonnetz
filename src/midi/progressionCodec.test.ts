import { describe, expect, it } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
import { describeTargets } from '../music/chords';
import { buildProgressionNoteEvents } from '../music/noteEvents';
import {
  type M4lPersistedState,
  decodeM4lState,
  decodeUtf8,
  encodeM4lState,
  encodeUtf8,
  fromBase64UrlBytes,
  toBase64UrlBytes,
} from './progressionCodec';

function nativeBytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function nativeBase64UrlToUtf8(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

describe('pure-JS UTF-8 and Base64URL codec', () => {
  it('round-trips ASCII, em-dash, accented chars, and 4-byte emoji matching Web TextEncoder and btoa', () => {
    const samples = [
      '',
      'Pop I-V-vi-IV',
      'Jazz ii–V–I (7ths)',
      'Em—Dash',
      'Élégie',
      'Synth 🎹',
      'Tonnetz 日本語 🎹 — αβγ',
    ];

    const nativeEncoder = new TextEncoder();

    for (const sample of samples) {
      const utf8 = encodeUtf8(sample);
      const expectedBytes = nativeEncoder.encode(sample);
      expect(Array.from(utf8)).toEqual(Array.from(expectedBytes));
      expect(decodeUtf8(utf8)).toBe(sample);

      const b64 = toBase64UrlBytes(utf8);
      expect(b64).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(b64).toBe(nativeBytesToBase64Url(expectedBytes));

      const decodedBytes = fromBase64UrlBytes(b64);
      expect(Array.from(decodedBytes)).toEqual(Array.from(expectedBytes));
      expect(decodeUtf8(decodedBytes)).toBe(sample);
    }
  });

  it('rejects malformed Base64URL strings and invalid UTF-8 byte sequences', () => {
    expect(() => fromBase64UrlBytes('%%%')).toThrow();
    expect(() => fromBase64UrlBytes('abc def')).toThrow();
    expect(() => fromBase64UrlBytes('YWJj=')).toThrow();
    expect(() => fromBase64UrlBytes('abc+def')).toThrow();
    expect(() => fromBase64UrlBytes('abc/def')).toThrow();
    expect(() => fromBase64UrlBytes('abcde')).toThrow(); // len % 4 === 1

    expect(() => decodeUtf8([0xf0, 0x9f])).toThrow(); // truncated 4-byte sequence
    expect(() => decodeUtf8([0xe2, 0x28, 0xa1])).toThrow(); // invalid continuation byte
    expect(() => decodeUtf8([0xc0, 0xaf])).toThrow(); // overlong encoding
    expect(() => decodeUtf8([0xed, 0xa0, 0x80])).toThrow(); // UTF-16 surrogate
  });
});

describe('M4L state codec (encodeM4lState / decodeM4lState)', () => {
  it('round-trips M4lPersistedState as pattr-safe Base64URL and preserves exact mixed target order', () => {
    const invertedState: M4lPersistedState = {
      version: 1,
      velocity: 108,
      loop: false,
      transportSync: true,
      progression: {
        id: 'm4l-inversion-test',
        name: 'Synth 🎹 — Élégie',
        bpm: 118,
        octave: -1,
        isPreset: false,
        steps: [
          {
            id: 's-node-then-tri',
            beats: 2,
            targets: [
              { kind: 'node', u: 0, v: 1 }, // E bass anchor first
              { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C triad second
            ],
          },
          {
            id: 's-em-then-c',
            beats: 4,
            targets: [
              { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em first
              { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C second -> Cmaj7/E
            ],
          },
        ],
      },
    };

    const encoded = encodeM4lState(invertedState);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);

    const decoded = decodeM4lState(encoded);
    expect(decoded.error).toBeNull();
    expect(decoded.state).toEqual(invertedState);

    // Explicitly verify mixed [node, triangle] order and bass-anchor voicing survived
    expect(decoded.state?.progression.steps[0].targets).toEqual([
      { kind: 'node', u: 0, v: 1 },
      { kind: 'triangle', u: 0, v: 0, quality: 'M' },
    ]);
    expect(describeTargets(decoded.state!.progression.steps[1].targets).label).toBe('Cmaj7/E');
    expect(
      buildProgressionNoteEvents([decoded.state!.progression.steps[1]], 0, 100).map((e) => e.pitch)
    ).toEqual([64, 67, 71, 72]);
  });

  it('round-trips STARTER_PRESETS[0] and empty-step progressions cleanly', () => {
    const presetState: M4lPersistedState = {
      version: 1,
      progression: STARTER_PRESETS[0],
      velocity: 96,
      loop: true,
      transportSync: false,
    };

    const encodedPreset = encodeM4lState(presetState);
    const decodedPreset = decodeM4lState(encodedPreset);
    expect(decodedPreset.error).toBeNull();
    expect(decodedPreset.state).toEqual(presetState);

    const emptyStepsState: M4lPersistedState = {
      version: 1,
      velocity: 96,
      loop: true,
      transportSync: true,
      progression: {
        id: 'empty-prog',
        name: 'Empty Scratchpad',
        bpm: 120,
        octave: 1,
        steps: [],
      },
    };
    const decodedEmpty = decodeM4lState(encodeM4lState(emptyStepsState));
    expect(decodedEmpty.error).toBeNull();
    expect(decodedEmpty.state).toEqual(emptyStepsState);
  });

  it('rejects corrupted strings, wrong version, out-of-bounds values, and invalid steps without throwing', () => {
    const validState: M4lPersistedState = {
      version: 1,
      progression: STARTER_PRESETS[0],
      velocity: 96,
      loop: true,
      transportSync: true,
    };
    const nativeEncoder = new TextEncoder();
    const validRaw = JSON.parse(
      nativeBase64UrlToUtf8(encodeM4lState(validState))
    ) as Record<string, unknown>;

    const reencodeRaw = (mutator: (obj: Record<string, unknown>) => void): string => {
      const clone = JSON.parse(JSON.stringify(validRaw)) as Record<string, unknown>;
      mutator(clone);
      return nativeBytesToBase64Url(nativeEncoder.encode(JSON.stringify(clone)));
    };

    const invalidInputs = [
      '',
      '   ',
      '%%%',
      'abcde', // len % 4 === 1
      nativeBytesToBase64Url(new Uint8Array([0xff, 0xfe, 0xfd])), // valid base64url, invalid UTF-8
      nativeBytesToBase64Url(nativeEncoder.encode('{not valid json')),
      reencodeRaw((obj) => {
        obj.v = 2;
      }),
      reencodeRaw((obj) => {
        obj.n = '   ';
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['n', 99, 99]];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['t', 99, 99, 'M']];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['x', 0, 0]];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['n', 0]];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['n', 0, 1, 2]];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [['t', 0, 0]];
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].d = 3;
      }),
      reencodeRaw((obj) => {
        obj.o = 2;
      }),
      reencodeRaw((obj) => {
        obj.b = 39;
      }),
      reencodeRaw((obj) => {
        obj.b = 201;
      }),
      reencodeRaw((obj) => {
        obj.vel = 0;
      }),
      reencodeRaw((obj) => {
        obj.vel = 128;
      }),
      reencodeRaw((obj) => {
        obj.lp = 1;
      }),
      reencodeRaw((obj) => {
        obj.ts = 'true';
      }),
      reencodeRaw((obj) => {
        const steps = obj.s as Array<Record<string, unknown>>;
        steps[0].t = [];
      }),
    ];

    for (const input of invalidInputs) {
      const result = decodeM4lState(input);
      expect(result.state).toBeNull();
      expect(typeof result.error).toBe('string');
      expect(result.error!.length).toBeGreaterThan(0);
    }
  });

  it('enforces maxLength limit in encodeM4lState and decodeM4lState', () => {
    const bigState: M4lPersistedState = {
      version: 1,
      velocity: 96,
      loop: true,
      transportSync: true,
      progression: {
        ...STARTER_PRESETS[0],
        isPreset: false,
      },
    };

    expect(() => encodeM4lState(bigState, 64)).toThrow(/maxLength|limit|exceed/i);

    const encoded = encodeM4lState(bigState);
    const decodedTooLong = decodeM4lState(encoded, undefined, 64);
    expect(decodedTooLong.state).toBeNull();
    expect(decodedTooLong.error).toMatch(/maxLength|limit|exceed|length/i);

    const hugeSteps = Array.from({ length: 900 }, (_, i) => ({
      id: `step-${i}`,
      beats: 2 as const,
      targets: [{ kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const }],
    }));
    const hugeState: M4lPersistedState = {
      ...bigState,
      progression: { ...bigState.progression, steps: hugeSteps },
    };
    expect(() => encodeM4lState(hugeState)).toThrow(/30000/);
  });
});
