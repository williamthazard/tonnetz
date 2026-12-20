import {
  type CompactMelodyTuple,
  type CompactOrderedTarget,
  decodeCompactMelody,
  decodeOrderedTarget,
  encodeCompactMelody,
  encodeOrderedTargets,
  isPlainRecord,
  isValidBpm,
  isValidOctave,
  isValidTranspose,
  isValidV1BeatCount,
  isValidVelocity,
} from '../midi/progressionCodec';
import { sanitizeMelodyNotes } from '../music/melody';
import {
  TICKS_PER_BEAT_16,
  beatToTick16,
  getTotalBeats,
  isValidStepBeats,
  sanitizeStepBeats,
  tick16ToBeat,
} from '../music/noteEvents';
import { buildTonnetzLattice, isValidTarget, normalizeTranspose } from '../music/tonnetz';
import type {
  BeatCount,
  MelodyNote,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
  TonnetzLattice,
  TriadQuality,
} from '../music/types';

export const STORAGE_KEY = 'tonnetz-studio:v1:saved';

interface StoredSchema {
  version: 1 | 2;
  progressions: Progression[];
}

type CompactTriangle = [number, number, TriadQuality];
type CompactNode = [number, number];
type CompactStepV1 = { t: CompactTriangle[]; n: CompactNode[]; d: BeatCount };
type CompactStepV2 = { t: CompactOrderedTarget[]; d: BeatCount };

interface HashPayloadV1 {
  v: 1;
  n: string;
  b: number;
  o: OctaveOffset;
  s: CompactStepV1[];
}

interface HashPayloadV2 {
  v: 2;
  n: string;
  b: number;
  o: OctaveOffset;
  k?: number;
  s: CompactStepV2[];
  m?: CompactMelodyTuple[];
}

const DEFAULT_LATTICE = buildTonnetzLattice();
const TICK_FLOAT_EPSILON = 1e-9;

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function isQuarterBeatAligned(value: number): boolean {
  const scaled = value * TICKS_PER_BEAT_16;
  return Math.abs(scaled - Math.round(scaled)) < TICK_FLOAT_EPSILON;
}

function sanitizeTarget(raw: unknown, lattice: TonnetzLattice): SelectionTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.u !== 'number' || typeof obj.v !== 'number') return null;
  if (!Number.isInteger(obj.u) || !Number.isInteger(obj.v)) return null;

  if (obj.kind === 'node') {
    const candidate: SelectionTarget = { kind: 'node', u: obj.u, v: obj.v };
    return isValidTarget(candidate, lattice) ? candidate : null;
  }
  if (obj.kind === 'triangle' && (obj.quality === 'M' || obj.quality === 'm')) {
    const candidate: SelectionTarget = {
      kind: 'triangle',
      u: obj.u,
      v: obj.v,
      quality: obj.quality,
    };
    return isValidTarget(candidate, lattice) ? candidate : null;
  }
  return null;
}

function sanitizeSavedMelody(rawMelody: unknown, totalBeats: number): MelodyNote[] | null {
  if (rawMelody === undefined) {
    return [];
  }
  if (!Array.isArray(rawMelody)) {
    return null;
  }

  const rawNotes: MelodyNote[] = [];
  for (let i = 0; i < rawMelody.length; i++) {
    const rawNote = rawMelody[i];
    if (!isPlainRecord(rawNote)) return null;
    if (
      typeof rawNote.startBeat !== 'number' ||
      !Number.isFinite(rawNote.startBeat) ||
      rawNote.startBeat < 0 ||
      !isQuarterBeatAligned(rawNote.startBeat)
    ) {
      return null;
    }
    if (
      typeof rawNote.durationBeats !== 'number' ||
      !Number.isFinite(rawNote.durationBeats) ||
      rawNote.durationBeats < 0.25 ||
      !isQuarterBeatAligned(rawNote.durationBeats)
    ) {
      return null;
    }
    if (
      typeof rawNote.midi !== 'number' ||
      !Number.isInteger(rawNote.midi) ||
      rawNote.midi < 0 ||
      rawNote.midi > 127
    ) {
      return null;
    }
    if (rawNote.velocity !== undefined && !isValidVelocity(rawNote.velocity)) {
      return null;
    }
    if (rawNote.id !== undefined && typeof rawNote.id !== 'string') {
      return null;
    }

    const note: MelodyNote = {
      id: typeof rawNote.id === 'string' ? rawNote.id : '',
      startBeat: tick16ToBeat(beatToTick16(rawNote.startBeat)),
      durationBeats: tick16ToBeat(beatToTick16(rawNote.durationBeats)),
      midi: rawNote.midi,
    };
    if (typeof rawNote.velocity === 'number') {
      note.velocity = rawNote.velocity;
    }
    rawNotes.push(note);
  }

  return sanitizeMelodyNotes(rawNotes, totalBeats);
}

function sanitizeProgression(
  raw: unknown,
  lattice: TonnetzLattice,
  schemaVersion: 1 | 2
): Progression | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) return null;
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) return null;
  if (!isValidBpm(obj.bpm) || !isValidOctave(obj.octave)) return null;
  if (!Array.isArray(obj.steps)) return null;

  let transpose = 0;
  if (obj.transpose !== undefined) {
    if (!isValidTranspose(obj.transpose)) return null;
    transpose = obj.transpose;
  }

  const steps: ProgressionStep[] = [];
  for (let i = 0; i < obj.steps.length; i++) {
    const rawStep = obj.steps[i] as Record<string, unknown> | null;
    if (!rawStep || typeof rawStep !== 'object' || !Array.isArray(rawStep.targets)) return null;
    let stepBeats: BeatCount;
    if (schemaVersion === 1) {
      if (!isValidV1BeatCount(rawStep.beats)) return null;
      stepBeats = rawStep.beats;
    } else {
      if (!isValidStepBeats(rawStep.beats)) return null;
      stepBeats = tick16ToBeat(beatToTick16(rawStep.beats));
    }
    const targets: SelectionTarget[] = [];
    for (const rawTarget of rawStep.targets) {
      const target = sanitizeTarget(rawTarget, lattice);
      if (!target) return null;
      targets.push(target);
    }
    if (targets.length === 0) return null;
    steps.push({
      id: typeof rawStep.id === 'string' && rawStep.id ? rawStep.id : `${obj.id}-s${i}`,
      beats: stepBeats,
      targets,
    });
  }

  const melody = sanitizeSavedMelody(obj.melody, getTotalBeats(steps));
  if (melody === null) {
    return null;
  }

  return {
    id: obj.id,
    name: obj.name.trim().slice(0, 80),
    bpm: Math.round(obj.bpm),
    octave: obj.octave,
    steps,
    isPreset: false,
    transpose,
    melody,
  };
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeProgressionHash(progression: Progression): string {
  const safeTranspose = normalizeTranspose(progression.transpose ?? 0);
  const compactSteps: CompactStepV2[] = [];
  let totalTicks = 0;

  for (let i = 0; i < progression.steps.length; i++) {
    const step = progression.steps[i];
    const safeBeats = isValidStepBeats(step.beats)
      ? tick16ToBeat(beatToTick16(step.beats))
      : sanitizeStepBeats(step.beats);
    totalTicks += beatToTick16(safeBeats);
    compactSteps.push({
      t: encodeOrderedTargets(step.targets),
      d: safeBeats,
    });
  }

  const compactMelody = encodeCompactMelody(progression.melody, tick16ToBeat(totalTicks));

  const payload: HashPayloadV2 = {
    v: 2,
    n: progression.name.trim().slice(0, 80) || 'Shared Progression',
    b: Math.max(40, Math.min(200, Math.round(progression.bpm))),
    o: progression.octave,
    s: compactSteps,
  };

  if (safeTranspose !== 0) {
    payload.k = safeTranspose;
  }
  if (compactMelody.length > 0) {
    payload.m = compactMelody;
  }

  return `#p=${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeProgressionHash(
  hash: string,
  lattice: TonnetzLattice = DEFAULT_LATTICE
): { progression: Progression | null; error: string | null } {
  if (!hash || !hash.startsWith('#p=')) {
    return { progression: null, error: null };
  }

  const encoded = hash.slice(3).trim();
  if (!encoded) {
    return { progression: null, error: 'Shared link is empty or invalid.' };
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encoded)) as unknown;
    if (!isPlainRecord(parsed) || (parsed.v !== 1 && parsed.v !== 2)) {
      return { progression: null, error: 'Unsupported shared progression link.' };
    }
    if (
      typeof parsed.n !== 'string' ||
      !isValidBpm(parsed.b) ||
      !isValidOctave(parsed.o) ||
      !Array.isArray(parsed.s)
    ) {
      return { progression: null, error: 'Shared progression link contains invalid metadata.' };
    }

    if (parsed.v === 1) {
      const legacyParsed = parsed as unknown as Partial<HashPayloadV1>;
      const steps: ProgressionStep[] = [];
      for (let i = 0; i < legacyParsed.s!.length; i++) {
        const rawStep = legacyParsed.s![i];
        if (
          !rawStep ||
          !isValidV1BeatCount(rawStep.d) ||
          !Array.isArray(rawStep.t) ||
          !Array.isArray(rawStep.n)
        ) {
          return { progression: null, error: 'Shared progression link contains invalid steps.' };
        }
        const targets: SelectionTarget[] = [];
        for (const tri of rawStep.t) {
          if (
            !Array.isArray(tri) ||
            tri.length !== 3 ||
            !Number.isInteger(tri[0]) ||
            !Number.isInteger(tri[1]) ||
            (tri[2] !== 'M' && tri[2] !== 'm')
          ) {
            return { progression: null, error: 'Shared progression link contains invalid chords.' };
          }
          const target: SelectionTarget = { kind: 'triangle', u: tri[0], v: tri[1], quality: tri[2] };
          if (!isValidTarget(target, lattice)) {
            return { progression: null, error: 'Shared progression link references out-of-range chords.' };
          }
          targets.push(target);
        }
        for (const node of rawStep.n) {
          if (!Array.isArray(node) || node.length !== 2 || !Number.isInteger(node[0]) || !Number.isInteger(node[1])) {
            return { progression: null, error: 'Shared progression link contains invalid notes.' };
          }
          const target: SelectionTarget = { kind: 'node', u: node[0], v: node[1] };
          if (!isValidTarget(target, lattice)) {
            return { progression: null, error: 'Shared progression link references out-of-range notes.' };
          }
          targets.push(target);
        }
        if (targets.length === 0) {
          return { progression: null, error: 'Shared progression link has an empty step.' };
        }
        steps.push({ id: `shared-s${i}`, beats: rawStep.d, targets });
      }

      return {
        progression: {
          id: makeId('shared'),
          name: parsed.n.trim().slice(0, 80) || 'Shared Progression',
          bpm: Math.round(parsed.b),
          octave: parsed.o,
          steps,
          isPreset: false,
          transpose: 0,
          melody: [],
        },
        error: null,
      };
    }

    // v2 hash decode
    let transpose = 0;
    if (parsed.k !== undefined) {
      if (!isValidTranspose(parsed.k)) {
        return { progression: null, error: 'Shared progression link contains invalid transpose.' };
      }
      transpose = parsed.k;
    }

    const steps: ProgressionStep[] = [];
    for (let i = 0; i < parsed.s.length; i++) {
      const rawStep = parsed.s[i];
      if (!isPlainRecord(rawStep) || !isValidStepBeats(rawStep.d) || !Array.isArray(rawStep.t)) {
        return { progression: null, error: 'Shared progression link contains invalid steps.' };
      }
      if (rawStep.t.length === 0) {
        return { progression: null, error: 'Shared progression link has an empty step.' };
      }
      const targets: SelectionTarget[] = [];
      for (let j = 0; j < rawStep.t.length; j++) {
        const target = decodeOrderedTarget(rawStep.t[j], lattice);
        if (!target) {
          return {
            progression: null,
            error: 'Shared progression link references invalid or out-of-range targets.',
          };
        }
        targets.push(target);
      }
      steps.push({
        id: `shared-s${i}`,
        beats: tick16ToBeat(beatToTick16(rawStep.d)),
        targets,
      });
    }

    const melodyResult = decodeCompactMelody(parsed.m, getTotalBeats(steps));
    if (melodyResult.melody === null) {
      return {
        progression: null,
        error: melodyResult.error || 'Shared progression link contains invalid melody data.',
      };
    }

    return {
      progression: {
        id: makeId('shared'),
        name: parsed.n.trim().slice(0, 80) || 'Shared Progression',
        bpm: Math.round(parsed.b),
        octave: parsed.o,
        steps,
        isPreset: false,
        transpose,
        melody: melodyResult.melody,
      },
      error: null,
    };
  } catch {
    return { progression: null, error: 'Could not decode shared progression link (invalid data).' };
  }
}

export function loadSavedProgressions(
  lattice: TonnetzLattice = DEFAULT_LATTICE
): { progressions: Progression[]; error: string | null } {
  let raw: string | null;
  try {
    if (!window.localStorage) {
      return { progressions: [], error: 'Browser storage is unavailable.' };
    }
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return { progressions: [], error: 'Browser storage is unavailable.' };
  }

  if (!raw) return { progressions: [], error: null };

  try {
    const parsed = JSON.parse(raw) as Partial<StoredSchema>;
    if (!parsed || (parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.progressions)) {
      return {
        progressions: [],
        error: 'Saved progressions in browser storage were corrupted and ignored.',
      };
    }

    const valid: Progression[] = [];
    for (const item of parsed.progressions) {
      const sanitized = sanitizeProgression(item, lattice, parsed.version);
      if (sanitized) valid.push(sanitized);
    }
    return { progressions: valid, error: null };
  } catch {
    return {
      progressions: [],
      error: 'Saved progressions in browser storage were corrupted and ignored.',
    };
  }
}

function writeSavedProgressions(progressions: Progression[]): string | null {
  try {
    const payload: StoredSchema = { version: 2, progressions };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return null;
  } catch {
    return 'Could not save progression to browser storage.';
  }
}

export function saveProgression(
  progression: Progression,
  lattice: TonnetzLattice = DEFAULT_LATTICE
): { progressions: Progression[]; saved: Progression; error: string | null } {
  const { progressions: existing, error: loadError } = loadSavedProgressions(lattice);
  if (loadError) {
    return { progressions: existing, saved: progression, error: loadError };
  }

  const id = progression.isPreset || !progression.id ? makeId('saved') : progression.id;
  const steps: ProgressionStep[] = progression.steps.map((s) => ({
    id: s.id,
    beats: isValidStepBeats(s.beats) ? tick16ToBeat(beatToTick16(s.beats)) : sanitizeStepBeats(s.beats),
    targets: s.targets.map((t) => ({ ...t })),
  }));
  const saved: Progression = {
    id,
    name: progression.name.trim().slice(0, 80) || 'Untitled Progression',
    bpm: Math.max(40, Math.min(200, Math.round(progression.bpm))),
    octave: progression.octave,
    isPreset: false,
    transpose: normalizeTranspose(progression.transpose ?? 0),
    steps,
    melody: sanitizeMelodyNotes(progression.melody ?? [], getTotalBeats(steps)),
  };

  const idx = existing.findIndex((p) => p.id === id);
  const next = idx >= 0 ? existing.map((p, i) => (i === idx ? saved : p)) : [saved, ...existing];
  const error = writeSavedProgressions(next);
  if (error) {
    return { progressions: existing, saved: progression, error };
  }
  return { progressions: next, saved, error: null };
}

export function deleteSavedProgression(
  id: string,
  lattice: TonnetzLattice = DEFAULT_LATTICE
): { progressions: Progression[]; error: string | null } {
  const { progressions: existing, error: loadError } = loadSavedProgressions(lattice);
  if (loadError) {
    return { progressions: existing, error: loadError };
  }

  const next = existing.filter((p) => p.id !== id);
  const error = writeSavedProgressions(next);
  if (error) {
    return { progressions: existing, error };
  }
  return { progressions: next, error: null };
}
