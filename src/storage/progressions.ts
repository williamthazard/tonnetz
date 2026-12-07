import { buildTonnetzLattice, isValidTarget } from '../music/tonnetz';
import type {
  BeatCount,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
  TonnetzLattice,
  TriadQuality,
} from '../music/types';

export const STORAGE_KEY = 'tonnetz-studio:v1:saved';

interface StoredSchemaV1 {
  version: 1;
  progressions: Progression[];
}

type CompactTriangle = [number, number, TriadQuality];
type CompactNode = [number, number];
type CompactStep = { t: CompactTriangle[]; n: CompactNode[]; d: BeatCount };

interface HashPayloadV1 {
  v: 1;
  n: string;
  b: number;
  o: OctaveOffset;
  s: CompactStep[];
}

const DEFAULT_LATTICE = buildTonnetzLattice();

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function isValidBeatCount(value: unknown): value is BeatCount {
  return value === 1 || value === 2 || value === 4;
}

function isValidOctave(value: unknown): value is OctaveOffset {
  return value === -1 || value === 0 || value === 1;
}

function isValidBpm(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 40 && value <= 200;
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

function sanitizeProgression(raw: unknown, lattice: TonnetzLattice): Progression | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) return null;
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) return null;
  if (!isValidBpm(obj.bpm) || !isValidOctave(obj.octave)) return null;
  if (!Array.isArray(obj.steps)) return null;

  const steps: ProgressionStep[] = [];
  for (let i = 0; i < obj.steps.length; i++) {
    const rawStep = obj.steps[i] as Record<string, unknown> | null;
    if (!rawStep || typeof rawStep !== 'object') return null;
    if (!isValidBeatCount(rawStep.beats) || !Array.isArray(rawStep.targets)) return null;
    const targets: SelectionTarget[] = [];
    for (const rawTarget of rawStep.targets) {
      const target = sanitizeTarget(rawTarget, lattice);
      if (!target) return null;
      targets.push(target);
    }
    if (targets.length === 0) return null;
    steps.push({
      id: typeof rawStep.id === 'string' && rawStep.id ? rawStep.id : `${obj.id}-s${i}`,
      beats: rawStep.beats,
      targets,
    });
  }

  return {
    id: obj.id,
    name: obj.name.trim().slice(0, 80),
    bpm: Math.round(obj.bpm),
    octave: obj.octave,
    steps,
    isPreset: false,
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
  const payload: HashPayloadV1 = {
    v: 1,
    n: progression.name.trim().slice(0, 80) || 'Shared Progression',
    b: Math.max(40, Math.min(200, Math.round(progression.bpm))),
    o: progression.octave,
    s: progression.steps.map((step) => ({
      t: step.targets
        .filter((item): item is Extract<SelectionTarget, { kind: 'triangle' }> => item.kind === 'triangle')
        .map((tri) => [tri.u, tri.v, tri.quality]),
      n: step.targets
        .filter((item): item is Extract<SelectionTarget, { kind: 'node' }> => item.kind === 'node')
        .map((node) => [node.u, node.v]),
      d: step.beats,
    })),
  };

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
    const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<HashPayloadV1>;
    if (!parsed || parsed.v !== 1) {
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

    const steps: ProgressionStep[] = [];
    for (let i = 0; i < parsed.s.length; i++) {
      const rawStep = parsed.s[i];
      if (!rawStep || !isValidBeatCount(rawStep.d) || !Array.isArray(rawStep.t) || !Array.isArray(rawStep.n)) {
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
    const parsed = JSON.parse(raw) as Partial<StoredSchemaV1>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.progressions)) {
      return {
        progressions: [],
        error: 'Saved progressions in browser storage were corrupted and ignored.',
      };
    }

    const valid: Progression[] = [];
    for (const item of parsed.progressions) {
      const sanitized = sanitizeProgression(item, lattice);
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
    const payload: StoredSchemaV1 = { version: 1, progressions };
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
  const saved: Progression = {
    id,
    name: progression.name.trim().slice(0, 80) || 'Untitled Progression',
    bpm: Math.max(40, Math.min(200, Math.round(progression.bpm))),
    octave: progression.octave,
    isPreset: false,
    steps: progression.steps.map((s) => ({
      id: s.id,
      beats: s.beats,
      targets: s.targets.map((t) => ({ ...t })),
    })),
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
