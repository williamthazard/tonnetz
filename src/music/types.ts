export type TriadQuality = 'M' | 'm';

export type OctaveOffset = -1 | 0 | 1;

export type BeatCount = number;

export const QUICK_STEP_BEATS = [0.5, 1, 1.5, 2, 3, 4, 6, 8] as const;

export interface MelodyNote {
  id: string;
  startBeat: number;
  durationBeats: number;
  midi: number;
  velocity?: number;
}

export type MelodyStyle = 'lyrical' | 'arpeggio' | 'syncopated' | 'counterline';

export type MelodyGridResolution = 0.25 | 0.5 | 1;

export type EntryMode = 'chords' | 'melody';

export type M4lViewMode = 'lattice' | 'split' | 'melody';

export type M4lClipTarget = 'all' | 'chords' | 'melody';

export interface Point2D {
  x: number;
  y: number;
}

export interface TonnetzNode {
  id: string;
  u: number;
  v: number;
  pc: number;
  name: string;
  x: number;
  y: number;
}

export interface TonnetzTriangle {
  id: string;
  u: number;
  v: number;
  quality: TriadQuality;
  rootPc: number;
  pitchClasses: [number, number, number];
  label: string;
  vertices: [Point2D, Point2D, Point2D];
  centroid: Point2D;
}

export interface TonnetzLattice {
  nodes: TonnetzNode[];
  triangles: TonnetzTriangle[];
  nodeById: ReadonlyMap<string, TonnetzNode>;
  triangleById: ReadonlyMap<string, TonnetzTriangle>;
  viewBox: {
    minX: number;
    minY: number;
    width: number;
    height: number;
  };
}

export type SelectionTarget =
  | { kind: 'triangle'; u: number; v: number; quality: TriadQuality }
  | { kind: 'node'; u: number; v: number };

export interface ChordIdentity {
  label: string;
  root: number | null;
  bass: number | null;
  pitchClasses: number[];
  noteNames: string[];
}

export interface ProgressionStep {
  id: string;
  targets: SelectionTarget[];
  beats: BeatCount;
}

export interface Progression {
  id: string;
  name: string;
  bpm: number;
  octave: OctaveOffset;
  steps: ProgressionStep[];
  isPreset?: boolean;
  transpose?: number;
  melody?: MelodyNote[];
}
