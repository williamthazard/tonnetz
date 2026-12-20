import { sanitizeMelodyNotes } from '../music/melody';
import {
  beatToTick16,
  clampMidiVelocity,
  getTotalBeats,
  isValidStepBeats,
  sanitizeStepBeats,
  tick16ToBeat,
} from '../music/noteEvents';
import {
  buildTonnetzLattice,
  clampMidiPitch,
  isValidTarget,
  normalizeTranspose,
} from '../music/tonnetz';
import type {
  BeatCount,
  M4lClipTarget,
  MelodyNote,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
  TonnetzLattice,
  TriadQuality,
} from '../music/types';

export interface M4lPersistedState {
  version: 1 | 2;
  progression: Progression;
  velocity: number;
  loop: boolean;
  transportSync: boolean;
  clipTarget?: M4lClipTarget;
  chordsMuted?: boolean;
  melodyMuted?: boolean;
}

export interface DecodeM4lStateResult {
  state: M4lPersistedState | null;
  error: string | null;
}

export const MAX_M4L_STATE_LENGTH = 30000;

export type CompactOrderedTarget = ['t', number, number, TriadQuality] | ['n', number, number];
export type CompactMelodyTuple = [number, number, number] | [number, number, number, number];

interface CompactOrderedStep {
  i?: string;
  d: BeatCount;
  t: CompactOrderedTarget[];
}

interface M4lPayloadV2 {
  v: 2;
  id: string;
  n: string;
  b: number;
  o: OctaveOffset;
  k?: number;
  p?: boolean;
  s: CompactOrderedStep[];
  m?: CompactMelodyTuple[];
  vel: number;
  lp: boolean;
  ts: boolean;
  ct?: M4lClipTarget;
  cm?: boolean;
  mm?: boolean;
}

const DEFAULT_LATTICE = buildTonnetzLattice();
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL_DECODE_TABLE: number[] = [];

for (let i = 0; i < 128; i++) {
  BASE64URL_DECODE_TABLE.push(-1);
}
for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
  BASE64URL_DECODE_TABLE[BASE64URL_ALPHABET.charCodeAt(i)] = i;
}

export function isFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidV1BeatCount(value: unknown): value is BeatCount {
  return value === 1 || value === 2 || value === 4;
}

export function isValidOctave(value: unknown): value is OctaveOffset {
  return value === -1 || value === 0 || value === 1;
}

export function isValidBpm(value: unknown): value is number {
  return typeof value === 'number' && isFinite(value) && value >= 40 && value <= 200;
}

export function isValidVelocity(value: unknown): value is number {
  return isFiniteInteger(value) && value >= 1 && value <= 127;
}

export function isValidTranspose(value: unknown): value is number {
  return isFiniteInteger(value) && value >= 0 && value <= 11;
}

function isValidClipTarget(value: unknown): value is M4lClipTarget {
  return value === 'all' || value === 'chords' || value === 'melody';
}

/** Pure-JS UTF-8 encoder (safe for SpiderMonkey ES5 without TextEncoder). */
export function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          const cp = 0x10000 + (((code - 0xd800) << 10) | (next - 0xdc00));
          bytes.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
          i += 1;
          continue;
        }
      }
      bytes.push(0xef, 0xbf, 0xbd);
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  return new Uint8Array(bytes);
}

/** Pure-JS UTF-8 decoder with strict structural validation (no TextDecoder). */
export function decodeUtf8(bytes: Uint8Array | readonly number[]): string {
  let out = '';

  for (let i = 0; i < bytes.length; i++) {
    const b0 = bytes[i];
    if (!isFiniteInteger(b0) || b0 < 0 || b0 > 255) {
      throw new Error('Invalid byte value in UTF-8 input.');
    }

    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= bytes.length) {
        throw new Error('Truncated 2-byte UTF-8 sequence.');
      }
      const b1 = bytes[++i];
      if ((b1 & 0xc0) !== 0x80) {
        throw new Error('Invalid UTF-8 continuation byte.');
      }
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      out += String.fromCharCode(cp);
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= bytes.length) {
        throw new Error('Truncated 3-byte UTF-8 sequence.');
      }
      const b1 = bytes[++i];
      const b2 = bytes[++i];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) {
        throw new Error('Invalid UTF-8 continuation byte.');
      }
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) {
        throw new Error('Overlong or surrogate 3-byte UTF-8 code point.');
      }
      out += String.fromCharCode(cp);
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= bytes.length) {
        throw new Error('Truncated 4-byte UTF-8 sequence.');
      }
      const b1 = bytes[++i];
      const b2 = bytes[++i];
      const b3 = bytes[++i];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) {
        throw new Error('Invalid UTF-8 continuation byte.');
      }
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) {
        throw new Error('Out-of-range 4-byte UTF-8 code point.');
      }
      const offset = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    } else {
      throw new Error('Invalid UTF-8 lead byte.');
    }
  }

  return out;
}

/** Pure-JS unpadded Base64URL encoder matching [A-Za-z0-9_-]* (no btoa). */
export function toBase64UrlBytes(bytes: Uint8Array | readonly number[]): string {
  let out = '';
  const len = bytes.length;

  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] & 0xff;
    if (i + 2 < len) {
      const n = (b0 << 16) | ((bytes[i + 1] & 0xff) << 8) | (bytes[i + 2] & 0xff);
      out +=
        BASE64URL_ALPHABET.charAt((n >> 18) & 63) +
        BASE64URL_ALPHABET.charAt((n >> 12) & 63) +
        BASE64URL_ALPHABET.charAt((n >> 6) & 63) +
        BASE64URL_ALPHABET.charAt(n & 63);
    } else if (i + 1 < len) {
      const n = (b0 << 8) | (bytes[i + 1] & 0xff);
      out +=
        BASE64URL_ALPHABET.charAt((n >> 10) & 63) +
        BASE64URL_ALPHABET.charAt((n >> 4) & 63) +
        BASE64URL_ALPHABET.charAt((n << 2) & 63);
    } else {
      out +=
        BASE64URL_ALPHABET.charAt((b0 >> 2) & 63) +
        BASE64URL_ALPHABET.charAt((b0 << 4) & 63);
    }
  }

  return out;
}

function decodeBase64UrlChar(encoded: string, index: number): number {
  const code = encoded.charCodeAt(index);
  const val = code < 128 ? BASE64URL_DECODE_TABLE[code] : -1;
  if (val < 0) {
    throw new Error('Invalid Base64URL character.');
  }
  return val;
}

/** Pure-JS strict unpadded Base64URL decoder (no atob). */
export function fromBase64UrlBytes(encoded: string): Uint8Array {
  if (typeof encoded !== 'string') {
    throw new Error('Base64URL input must be a string.');
  }

  const len = encoded.length;
  if (len === 0) {
    return new Uint8Array(0);
  }
  if (len % 4 === 1) {
    throw new Error('Invalid Base64URL length.');
  }

  const bytes: number[] = [];
  const fullChunksEnd = len - (len % 4);

  for (let i = 0; i < fullChunksEnd; i += 4) {
    const c0 = decodeBase64UrlChar(encoded, i);
    const c1 = decodeBase64UrlChar(encoded, i + 1);
    const c2 = decodeBase64UrlChar(encoded, i + 2);
    const c3 = decodeBase64UrlChar(encoded, i + 3);
    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes.push((n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
  }

  const remainder = len % 4;
  if (remainder === 2) {
    const c0 = decodeBase64UrlChar(encoded, fullChunksEnd);
    const c1 = decodeBase64UrlChar(encoded, fullChunksEnd + 1);
    const n = (c0 << 2) | (c1 >> 4);
    bytes.push(n & 0xff);
  } else if (remainder === 3) {
    const c0 = decodeBase64UrlChar(encoded, fullChunksEnd);
    const c1 = decodeBase64UrlChar(encoded, fullChunksEnd + 1);
    const c2 = decodeBase64UrlChar(encoded, fullChunksEnd + 2);
    const n = (c0 << 10) | (c1 << 4) | (c2 >> 2);
    bytes.push((n >> 8) & 0xff, n & 0xff);
  }

  return new Uint8Array(bytes);
}

/** Serializes SelectionTarget[] into order-preserving compact wire tuples. */
export function encodeOrderedTargets(targets: readonly SelectionTarget[]): CompactOrderedTarget[] {
  const compactTargets: CompactOrderedTarget[] = [];
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (target.kind === 'node') {
      compactTargets.push(['n', target.u, target.v]);
    } else {
      compactTargets.push(['t', target.u, target.v, target.quality]);
    }
  }
  return compactTargets;
}

/** Decodes a single compact wire target tuple against a lattice in canonical `(u, v)` coordinates. */
export function decodeOrderedTarget(
  rawTarget: unknown,
  lattice: TonnetzLattice
): SelectionTarget | null {
  if (!Array.isArray(rawTarget)) {
    return null;
  }

  if (rawTarget[0] === 'n') {
    if (rawTarget.length !== 3 || !isFiniteInteger(rawTarget[1]) || !isFiniteInteger(rawTarget[2])) {
      return null;
    }
    const candidate: SelectionTarget = { kind: 'node', u: rawTarget[1], v: rawTarget[2] };
    return isValidTarget(candidate, lattice) ? candidate : null;
  }

  if (rawTarget[0] === 't') {
    if (
      rawTarget.length !== 4 ||
      !isFiniteInteger(rawTarget[1]) ||
      !isFiniteInteger(rawTarget[2]) ||
      (rawTarget[3] !== 'M' && rawTarget[3] !== 'm')
    ) {
      return null;
    }
    const candidate: SelectionTarget = {
      kind: 'triangle',
      u: rawTarget[1],
      v: rawTarget[2],
      quality: rawTarget[3],
    };
    return isValidTarget(candidate, lattice) ? candidate : null;
  }

  return null;
}

/** Encodes melody notes into compact `[startTick16, durTick16, midi, vel?]` wire tuples. */
export function encodeCompactMelody(
  melody: readonly MelodyNote[] | undefined,
  totalBeats: number
): CompactMelodyTuple[] {
  const safeMelody = sanitizeMelodyNotes(melody ? melody : [], totalBeats);
  const compact: CompactMelodyTuple[] = [];
  for (let i = 0; i < safeMelody.length; i++) {
    const note = safeMelody[i];
    const startTick = beatToTick16(note.startBeat);
    const durTick = beatToTick16(note.durationBeats);
    const midi = clampMidiPitch(note.midi);
    if (typeof note.velocity === 'number' && isFinite(note.velocity)) {
      compact.push([startTick, durTick, midi, clampMidiVelocity(note.velocity)]);
    } else {
      compact.push([startTick, durTick, midi]);
    }
  }
  return compact;
}

/** Strictly decodes and validates compact `[startTick16, durTick16, midi, vel?]` tuples without throwing. */
export function decodeCompactMelody(
  rawMelody: unknown,
  totalBeats: number
): { melody: MelodyNote[] | null; error: string | null } {
  if (rawMelody === undefined) {
    return { melody: [], error: null };
  }
  if (!Array.isArray(rawMelody)) {
    return { melody: null, error: 'Serialized melody must be an array.' };
  }

  const rawNotes: MelodyNote[] = [];
  for (let i = 0; i < rawMelody.length; i++) {
    const item = rawMelody[i];
    if (!Array.isArray(item) || (item.length !== 3 && item.length !== 4)) {
      return { melody: null, error: 'Melody note tuple must have 3 or 4 elements.' };
    }
    const startTick = item[0];
    const durTick = item[1];
    const midi = item[2];
    if (!isFiniteInteger(startTick) || startTick < 0) {
      return { melody: null, error: 'Melody note start tick must be a non-negative integer.' };
    }
    if (!isFiniteInteger(durTick) || durTick < 1) {
      return { melody: null, error: 'Melody note duration tick must be a positive integer.' };
    }
    if (!isFiniteInteger(midi) || midi < 0 || midi > 127) {
      return { melody: null, error: 'Melody note pitch must be an integer in 0..127.' };
    }

    const note: MelodyNote = {
      id: '',
      startBeat: tick16ToBeat(startTick),
      durationBeats: tick16ToBeat(durTick),
      midi,
    };

    if (item.length === 4) {
      const vel = item[3];
      if (!isValidVelocity(vel)) {
        return { melody: null, error: 'Melody note velocity must be an integer in 1..127.' };
      }
      note.velocity = vel;
    }

    rawNotes.push(note);
  }

  return {
    melody: sanitizeMelodyNotes(rawNotes, totalBeats),
    error: null,
  };
}

/** Encodes M4L device state into a pattr-safe v2 Base64URL blob preserving step target order and melody. */
export function encodeM4lState(
  state: M4lPersistedState,
  maxLength: number = MAX_M4L_STATE_LENGTH
): string {
  if (!state || (state.version !== 1 && state.version !== 2) || !state.progression) {
    throw new Error('Unsupported M4L state version.');
  }
  if (typeof maxLength !== 'number' || !isFinite(maxLength) || maxLength < 1) {
    throw new Error('Invalid maxLength limit.');
  }

  const progression = state.progression;
  const safeId =
    typeof progression.id === 'string' && progression.id.trim().length > 0
      ? progression.id.trim().slice(0, 80)
      : 'm4l-progression';
  const safeName =
    typeof progression.name === 'string' && progression.name.trim().length > 0
      ? progression.name.trim().slice(0, 80)
      : 'Untitled Progression';
  const safeBpm = isValidBpm(progression.bpm)
    ? Math.round(progression.bpm)
    : typeof progression.bpm === 'number' && isFinite(progression.bpm)
      ? Math.max(40, Math.min(200, Math.round(progression.bpm)))
      : 100;
  const safeOctave: OctaveOffset = isValidOctave(progression.octave) ? progression.octave : 0;
  const safeTranspose = normalizeTranspose(
    typeof progression.transpose === 'number' ? progression.transpose : 0
  );

  const compactSteps: CompactOrderedStep[] = [];
  let encodedTotalTicks = 0;
  for (let i = 0; i < progression.steps.length; i++) {
    const step = progression.steps[i];
    const safeBeats = isValidStepBeats(step.beats)
      ? tick16ToBeat(beatToTick16(step.beats))
      : sanitizeStepBeats(step.beats);
    encodedTotalTicks += beatToTick16(safeBeats);
    compactSteps.push({
      i: typeof step.id === 'string' && step.id.trim().length > 0 ? step.id : safeId + '-s' + i,
      d: safeBeats,
      t: encodeOrderedTargets(step.targets),
    });
  }

  const compactMelody = encodeCompactMelody(progression.melody, tick16ToBeat(encodedTotalTicks));
  const safeClipTarget: M4lClipTarget = isValidClipTarget(state.clipTarget)
    ? state.clipTarget
    : 'all';
  const chordsMuted = Boolean(state.chordsMuted);
  const melodyMuted = Boolean(state.melodyMuted);

  const payload: M4lPayloadV2 = {
    v: 2,
    id: safeId,
    n: safeName,
    b: safeBpm,
    o: safeOctave,
    s: compactSteps,
    vel: clampMidiVelocity(state.velocity),
    lp: Boolean(state.loop),
    ts: Boolean(state.transportSync),
  };

  if (safeTranspose !== 0) {
    payload.k = safeTranspose;
  }
  if (compactMelody.length > 0) {
    payload.m = compactMelody;
  }
  if (safeClipTarget !== 'all') {
    payload.ct = safeClipTarget;
  }
  if (chordsMuted) {
    payload.cm = true;
  }
  if (melodyMuted) {
    payload.mm = true;
  }
  if (typeof progression.isPreset === 'boolean') {
    payload.p = progression.isPreset;
  }

  const encoded = toBase64UrlBytes(encodeUtf8(JSON.stringify(payload)));
  if (encoded.length > maxLength) {
    throw new Error(
      'Encoded M4L state length (' +
        encoded.length +
        ') exceeds maxLength limit (' +
        maxLength +
        ').'
    );
  }

  return encoded;
}

/** Decodes and validates a pattr-safe Base64URL M4L state blob (v1 or v2) without throwing. */
export function decodeM4lState(
  encoded: string,
  lattice: TonnetzLattice = DEFAULT_LATTICE,
  maxLength: number = MAX_M4L_STATE_LENGTH
): DecodeM4lStateResult {
  if (typeof encoded !== 'string') {
    return { state: null, error: 'Serialized M4L state must be a string.' };
  }

  const trimmed = encoded.trim();
  if (trimmed.length === 0) {
    return { state: null, error: 'Serialized M4L state is empty.' };
  }
  if (typeof maxLength !== 'number' || !isFinite(maxLength) || maxLength < 1) {
    return { state: null, error: 'Invalid maxLength limit.' };
  }
  if (trimmed.length > maxLength) {
    return {
      state: null,
      error: 'Serialized M4L state exceeds maxLength limit (' + maxLength + ').',
    };
  }

  try {
    const json = decodeUtf8(fromBase64UrlBytes(trimmed));
    const parsed = JSON.parse(json) as unknown;

    if (!isPlainRecord(parsed) || (parsed.v !== 1 && parsed.v !== 2)) {
      return { state: null, error: 'Unsupported M4L state version.' };
    }

    const wireVersion = parsed.v;

    if (
      typeof parsed.id !== 'string' ||
      parsed.id.trim().length === 0 ||
      typeof parsed.n !== 'string' ||
      parsed.n.trim().length === 0 ||
      !isValidBpm(parsed.b) ||
      !isValidOctave(parsed.o) ||
      !isValidVelocity(parsed.vel) ||
      typeof parsed.lp !== 'boolean' ||
      typeof parsed.ts !== 'boolean' ||
      (parsed.p !== undefined && typeof parsed.p !== 'boolean') ||
      !Array.isArray(parsed.s)
    ) {
      return { state: null, error: 'M4L state contains invalid metadata or flags.' };
    }

    let transpose = 0;
    let clipTarget: M4lClipTarget = 'all';
    let chordsMuted = false;
    let melodyMuted = false;

    if (wireVersion === 2) {
      if (parsed.k !== undefined) {
        if (!isValidTranspose(parsed.k)) {
          return { state: null, error: 'M4L state contains invalid transpose.' };
        }
        transpose = parsed.k;
      }
      if (parsed.ct !== undefined) {
        if (!isValidClipTarget(parsed.ct)) {
          return { state: null, error: 'M4L state contains invalid clipTarget.' };
        }
        clipTarget = parsed.ct;
      }
      if (parsed.cm !== undefined) {
        if (typeof parsed.cm !== 'boolean') {
          return { state: null, error: 'M4L state contains invalid chordsMuted flag.' };
        }
        chordsMuted = parsed.cm;
      }
      if (parsed.mm !== undefined) {
        if (typeof parsed.mm !== 'boolean') {
          return { state: null, error: 'M4L state contains invalid melodyMuted flag.' };
        }
        melodyMuted = parsed.mm;
      }
    }

    const progId = parsed.id.trim().slice(0, 80);
    const steps: ProgressionStep[] = [];

    for (let i = 0; i < parsed.s.length; i++) {
      const rawStep = parsed.s[i];
      if (!isPlainRecord(rawStep)) {
        return { state: null, error: 'M4L state contains an invalid step.' };
      }
      if (rawStep.i !== undefined && (typeof rawStep.i !== 'string' || rawStep.i.trim().length === 0)) {
        return { state: null, error: 'M4L state contains an invalid step id.' };
      }
      let stepBeats: BeatCount;
      if (wireVersion === 1) {
        if (!isValidV1BeatCount(rawStep.d)) {
          return { state: null, error: 'M4L state step has invalid beats or empty targets.' };
        }
        stepBeats = rawStep.d;
      } else {
        if (!isValidStepBeats(rawStep.d)) {
          return { state: null, error: 'M4L state step has invalid beats or empty targets.' };
        }
        stepBeats = tick16ToBeat(beatToTick16(rawStep.d));
      }
      if (!Array.isArray(rawStep.t) || rawStep.t.length === 0) {
        return { state: null, error: 'M4L state step has invalid beats or empty targets.' };
      }

      const targets: SelectionTarget[] = [];
      for (let j = 0; j < rawStep.t.length; j++) {
        const target = decodeOrderedTarget(rawStep.t[j], lattice);
        if (!target) {
          return { state: null, error: 'M4L state step references an invalid or out-of-range target.' };
        }
        targets.push(target);
      }

      steps.push({
        id: typeof rawStep.i === 'string' ? rawStep.i : progId + '-s' + i,
        beats: stepBeats,
        targets,
      });
    }

    let melody: MelodyNote[] = [];
    if (wireVersion === 2 && parsed.m !== undefined) {
      const melodyResult = decodeCompactMelody(parsed.m, getTotalBeats(steps));
      if (melodyResult.melody === null) {
        return {
          state: null,
          error: melodyResult.error || 'M4L state contains invalid melody data.',
        };
      }
      melody = melodyResult.melody;
    }

    const progression: Progression = {
      id: progId,
      name: parsed.n.trim().slice(0, 80),
      bpm: Math.round(parsed.b),
      octave: parsed.o,
      steps,
      transpose,
      melody,
    };
    if (typeof parsed.p === 'boolean') {
      progression.isPreset = parsed.p;
    }

    return {
      state: {
        version: 2,
        progression,
        velocity: parsed.vel,
        loop: parsed.lp,
        transportSync: parsed.ts,
        clipTarget,
        chordsMuted,
        melodyMuted,
      },
      error: null,
    };
  } catch (err) {
    return {
      state: null,
      error: err instanceof Error ? err.message : 'Could not decode M4L state.',
    };
  }
}
