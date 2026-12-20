import type {
  OctaveOffset,
  Point2D,
  SelectionTarget,
  TonnetzLattice,
  TonnetzNode,
  TonnetzTriangle,
  TriadQuality,
} from './types';

export const PITCH_NAMES = [
  'C',
  'C#',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

export const LATTICE_SPACING = 96;

const SQRT3_OVER_2 = Math.sqrt(3) / 2;
const V_MIN = -2;
const V_MAX = 2;
const X_UNIT_MIN = -3.5;
const X_UNIT_MAX = 3.5;

export function normalizePc(pc: number): number {
  if (typeof pc !== 'number' || !isFinite(pc)) {
    return 0;
  }
  const rounded = Math.round(pc);
  const mod = ((rounded % 12) + 12) % 12;
  return mod === 0 ? 0 : mod;
}

export function normalizeTranspose(transpose: number = 0): number {
  return normalizePc(transpose);
}

/** Clamps a MIDI note number into the valid 0..127 integer range. */
export function clampMidiPitch(pitch: number): number {
  if (typeof pitch !== 'number' || !isFinite(pitch)) {
    return 0;
  }
  const rounded = Math.round(pitch);
  if (rounded <= 0) return 0;
  if (rounded >= 127) return 127;
  return rounded;
}

export function pitchClassAt(u: number, v: number, transpose: number = 0): number {
  return normalizePc(7 * u + 4 * v + normalizeTranspose(transpose));
}

export function axialToScreen(u: number, v: number): Point2D {
  return {
    x: (u + 0.5 * v) * LATTICE_SPACING,
    y: -v * SQRT3_OVER_2 * LATTICE_SPACING,
  };
}

export function nodeId(u: number, v: number): string {
  return `n:${u},${v}`;
}

export function triangleId(u: number, v: number, quality: TriadQuality): string {
  return `t:${u},${v}:${quality}`;
}

export function targetKey(target: SelectionTarget): string {
  return target.kind === 'node'
    ? nodeId(target.u, target.v)
    : triangleId(target.u, target.v, target.quality);
}

export function buildTonnetzLattice(transpose: number = 0): TonnetzLattice {
  const safeTranspose = normalizeTranspose(transpose);
  const nodes: TonnetzNode[] = [];
  const nodeById = new Map<string, TonnetzNode>();

  for (let v = V_MAX; v >= V_MIN; v--) {
    const uMin = Math.ceil(X_UNIT_MIN - 0.5 * v);
    const uMax = Math.floor(X_UNIT_MAX - 0.5 * v);
    for (let u = uMin; u <= uMax; u++) {
      const pc = pitchClassAt(u, v, safeTranspose);
      const { x, y } = axialToScreen(u, v);
      const id = nodeId(u, v);
      const node: TonnetzNode = {
        id,
        u,
        v,
        pc,
        name: PITCH_NAMES[pc],
        x,
        y,
      };
      nodes.push(node);
      nodeById.set(id, node);
    }
  }

  const triangles: TonnetzTriangle[] = [];
  const triangleById = new Map<string, TonnetzTriangle>();

  for (const root of nodes) {
    const { u, v, pc } = root;

    // Upward Major triad: (u, v), (u + 1, v), (u, v + 1)
    const fifthNode = nodeById.get(nodeId(u + 1, v));
    const majorThirdNode = nodeById.get(nodeId(u, v + 1));
    if (fifthNode && majorThirdNode) {
      const id = triangleId(u, v, 'M');
      const vertices: [Point2D, Point2D, Point2D] = [
        { x: root.x, y: root.y },
        { x: fifthNode.x, y: fifthNode.y },
        { x: majorThirdNode.x, y: majorThirdNode.y },
      ];
      const tri: TonnetzTriangle = {
        id,
        u,
        v,
        quality: 'M',
        rootPc: pc,
        pitchClasses: [pc, majorThirdNode.pc, fifthNode.pc],
        label: PITCH_NAMES[pc],
        vertices,
        centroid: {
          x: (vertices[0].x + vertices[1].x + vertices[2].x) / 3,
          y: (vertices[0].y + vertices[1].y + vertices[2].y) / 3,
        },
      };
      triangles.push(tri);
      triangleById.set(id, tri);
    }

    // Downward Minor triad rooted at top-left (u, v): (u, v), (u + 1, v), (u + 1, v - 1)
    const minorThirdNode = nodeById.get(nodeId(u + 1, v - 1));
    if (fifthNode && minorThirdNode) {
      const id = triangleId(u, v, 'm');
      const vertices: [Point2D, Point2D, Point2D] = [
        { x: root.x, y: root.y },
        { x: fifthNode.x, y: fifthNode.y },
        { x: minorThirdNode.x, y: minorThirdNode.y },
      ];
      const tri: TonnetzTriangle = {
        id,
        u,
        v,
        quality: 'm',
        rootPc: pc,
        pitchClasses: [pc, minorThirdNode.pc, fifthNode.pc],
        label: `${PITCH_NAMES[pc]}m`,
        vertices,
        centroid: {
          x: (vertices[0].x + vertices[1].x + vertices[2].x) / 3,
          y: (vertices[0].y + vertices[1].y + vertices[2].y) / 3,
        },
      };
      triangles.push(tri);
      triangleById.set(id, tri);
    }
  }

  const padX = 52;
  const padY = 48;
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const minX = Math.min(...xs) - padX;
  const maxX = Math.max(...xs) + padX;
  const minY = Math.min(...ys) - padY;
  const maxY = Math.max(...ys) + padY;

  return {
    nodes,
    triangles,
    nodeById,
    triangleById,
    viewBox: {
      minX,
      minY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}

export function getTargetPitchClasses(
  target: SelectionTarget,
  transpose: number = 0
): number[] {
  const root = pitchClassAt(target.u, target.v, transpose);
  if (target.kind === 'node') {
    return [root];
  }
  const thirdOffset = target.quality === 'M' ? 4 : 3;
  return [root, normalizePc(root + thirdOffset), normalizePc(root + 7)];
}

export function getTargetRootPc(
  target: SelectionTarget,
  transpose: number = 0
): number {
  return pitchClassAt(target.u, target.v, transpose);
}

export function getTargetsPitchClasses(
  targets: readonly SelectionTarget[],
  transpose: number = 0
): number[] {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const target of targets) {
    for (const pc of getTargetPitchClasses(target, transpose)) {
      if (!seen.has(pc)) {
        seen.add(pc);
        ordered.push(pc);
      }
    }
  }
  return ordered;
}

export function getTargetsCentroid(
  targets: readonly SelectionTarget[],
  lattice: TonnetzLattice
): Point2D | null {
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (const target of targets) {
    if (target.kind === 'node') {
      const node = lattice.nodeById.get(nodeId(target.u, target.v));
      if (node) {
        sumX += node.x;
        sumY += node.y;
        count++;
      }
    } else {
      const tri = lattice.triangleById.get(triangleId(target.u, target.v, target.quality));
      if (tri) {
        sumX += tri.centroid.x;
        sumY += tri.centroid.y;
        count++;
      }
    }
  }

  if (count === 0) return null;
  return { x: sumX / count, y: sumY / count };
}

export function isValidTarget(target: SelectionTarget, lattice: TonnetzLattice): boolean {
  if (target.kind === 'node') {
    return lattice.nodeById.has(nodeId(target.u, target.v));
  }
  return lattice.triangleById.has(triangleId(target.u, target.v, target.quality));
}

export function voiceChord(
  pitchClasses: readonly number[],
  primaryRoot: number | null,
  octaveOffset: OctaveOffset = 0
): number[] {
  const unique = Array.from(new Set(pitchClasses.map(normalizePc)));
  if (unique.length === 0) return [];

  const rootPc =
    primaryRoot !== null && unique.includes(normalizePc(primaryRoot))
      ? normalizePc(primaryRoot)
      : Math.min(...unique);

  // Anchor root in [F3 (53) .. E4 (64)]
  const anchorBase = rootPc >= 5 ? 48 + rootPc : 60 + rootPc;
  const anchorMidi = anchorBase + octaveOffset * 12;

  const voiced = unique.map((pc) => {
    const interval = normalizePc(pc - rootPc);
    return anchorMidi + interval;
  });

  voiced.sort((a, b) => a - b);
  return voiced;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${PITCH_NAMES[normalizePc(midi)]}${octave}`;
}

/**
 * Returns the register-locked semitone shift matching `voiceChord`'s F3..E4 anchor
 * break at pitch class 5 so chord-to-melody intervals remain identical across all 12 keys.
 */
export function melodyTransposeShift(transpose: number = 0): number {
  const t = normalizeTranspose(transpose);
  return t >= 5 ? t - 12 : t;
}

/** Voices an untransposed base-C melody MIDI pitch into the active key and octave offset. */
export function voiceMelodyNote(
  baseMidi: number,
  transpose: number = 0,
  octaveOffset: number = 0
): number {
  if (typeof baseMidi !== 'number' || !isFinite(baseMidi)) {
    return 0;
  }
  const safeOctave =
    typeof octaveOffset === 'number' && isFinite(octaveOffset)
      ? Math.round(octaveOffset)
      : 0;
  return clampMidiPitch(baseMidi + melodyTransposeShift(transpose) + safeOctave * 12);
}
