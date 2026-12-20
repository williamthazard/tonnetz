import {
  PITCH_NAMES,
  getTargetRootPc,
  getTargetsPitchClasses,
  normalizePc,
} from './tonnetz';
import type { ChordIdentity, SelectionTarget } from './types';

interface ChordPattern {
  intervals: readonly number[];
  suffix: string;
  priority: number;
}

const CHORD_PATTERNS: readonly ChordPattern[] = [
  // Triads
  { intervals: [0, 4, 7], suffix: '', priority: 20 },
  { intervals: [0, 3, 7], suffix: 'm', priority: 20 },
  { intervals: [0, 3, 6], suffix: 'dim', priority: 18 },
  { intervals: [0, 4, 8], suffix: 'aug', priority: 16 },
  { intervals: [0, 5, 7], suffix: 'sus4', priority: 15 },
  { intervals: [0, 2, 7], suffix: 'sus2', priority: 14 },

  // 4-note chords
  { intervals: [0, 4, 7, 11], suffix: 'maj7', priority: 22 },
  { intervals: [0, 3, 7, 10], suffix: 'm7', priority: 22 },
  { intervals: [0, 4, 7, 10], suffix: '7', priority: 22 },
  { intervals: [0, 3, 7, 11], suffix: 'm(maj7)', priority: 20 },
  { intervals: [0, 3, 6, 10], suffix: 'm7b5', priority: 19 },
  { intervals: [0, 3, 6, 9], suffix: 'dim7', priority: 18 },
  { intervals: [0, 4, 7, 9], suffix: '6', priority: 17 },
  { intervals: [0, 3, 7, 9], suffix: 'm6', priority: 17 },
  { intervals: [0, 2, 4, 7], suffix: 'add9', priority: 17 },
  { intervals: [0, 2, 3, 7], suffix: 'm(add9)', priority: 17 },
  { intervals: [0, 5, 7, 10], suffix: '7sus4', priority: 16 },

  // 5-note chords
  { intervals: [0, 2, 4, 7, 11], suffix: 'maj9', priority: 21 },
  { intervals: [0, 2, 3, 7, 10], suffix: 'm9', priority: 21 },
  { intervals: [0, 2, 4, 7, 10], suffix: '9', priority: 21 },
  { intervals: [0, 2, 4, 7, 9], suffix: '6/9', priority: 17 },
];

function intervalsMatch(actual: readonly number[], pattern: readonly number[]): boolean {
  if (actual.length !== pattern.length) return false;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== pattern[i]) return false;
  }
  return true;
}

function orderFromRoot(pcs: readonly number[], root: number | null): number[] {
  if (root === null || !pcs.includes(root)) {
    return [...pcs].sort((a, b) => a - b);
  }
  return [...pcs].sort((a, b) => normalizePc(a - root) - normalizePc(b - root));
}

export function identifyChord(
  pitchClasses: readonly number[],
  preferredRoot: number | null = null
): ChordIdentity {
  const unique = Array.from(new Set(pitchClasses.map(normalizePc)));
  if (unique.length === 0) {
    return { label: '—', root: null, bass: null, pitchClasses: [], noteNames: [] };
  }

  const normalizedPref = preferredRoot !== null ? normalizePc(preferredRoot) : null;

  if (unique.length === 1) {
    const pc = unique[0];
    return {
      label: PITCH_NAMES[pc],
      root: pc,
      bass: pc,
      pitchClasses: [pc],
      noteNames: [PITCH_NAMES[pc]],
    };
  }

  if (unique.length === 2) {
    const root = normalizedPref !== null && unique.includes(normalizedPref) ? normalizedPref : unique[0];
    const other = unique.find((pc) => pc !== root)!;
    const interval = normalizePc(other - root);
    const ordered = [root, other];
    if (interval === 7) {
      return {
        label: `${PITCH_NAMES[root]}5`,
        root,
        bass: root,
        pitchClasses: ordered,
        noteNames: ordered.map((pc) => PITCH_NAMES[pc]),
      };
    }
    return {
      label: `${PITCH_NAMES[root]} + ${PITCH_NAMES[other]}`,
      root,
      bass: root,
      pitchClasses: ordered,
      noteNames: ordered.map((pc) => PITCH_NAMES[pc]),
    };
  }

  let bestMatch: { root: number; suffix: string; score: number } | null = null;

  for (const candidateRoot of unique) {
    const intervals = unique
      .map((pc) => normalizePc(pc - candidateRoot))
      .sort((a, b) => a - b);

    for (const pattern of CHORD_PATTERNS) {
      if (intervalsMatch(intervals, pattern.intervals)) {
        const prefBonus = normalizedPref === candidateRoot ? 100 : 0;
        const score = pattern.priority + prefBonus;
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { root: candidateRoot, suffix: pattern.suffix, score };
        }
      }
    }
  }

  if (bestMatch) {
    const bass =
      normalizedPref !== null && unique.includes(normalizedPref)
        ? normalizedPref
        : bestMatch.root;
    const baseLabel = `${PITCH_NAMES[bestMatch.root]}${bestMatch.suffix}`;
    const label = bass !== bestMatch.root ? `${baseLabel}/${PITCH_NAMES[bass]}` : baseLabel;
    const ordered = orderFromRoot(unique, bass);
    return {
      label,
      root: bestMatch.root,
      bass,
      pitchClasses: ordered,
      noteNames: ordered.map((pc) => PITCH_NAMES[pc]),
    };
  }

  const fallbackRoot = normalizedPref !== null && unique.includes(normalizedPref) ? normalizedPref : unique[0];
  const ordered = orderFromRoot(unique, fallbackRoot);
  const noteNames = ordered.map((pc) => PITCH_NAMES[pc]);
  return {
    label: noteNames.join(' · '),
    root: fallbackRoot,
    bass: fallbackRoot,
    pitchClasses: ordered,
    noteNames,
  };
}

export function describeTargets(
  targets: readonly SelectionTarget[],
  transpose: number = 0
): ChordIdentity {
  if (targets.length === 0) {
    return { label: '—', root: null, bass: null, pitchClasses: [], noteNames: [] };
  }
  const pcs = getTargetsPitchClasses(targets, transpose);
  const preferredRoot = getTargetRootPc(targets[0], transpose);
  return identifyChord(pcs, preferredRoot);
}
