import { beatToTick16, tick16ToBeat } from '../music/noteEvents';
import { clampMidiPitch } from '../music/tonnetz';
import type {
  BeatCount,
  EntryMode,
  M4lClipTarget,
  M4lViewMode,
  MelodyGridResolution,
  MelodyStyle,
  Point2D,
  SelectionTarget,
  TonnetzLattice,
  TonnetzNode,
} from '../music/types';

export interface M4lLayoutMetrics {
  headerHeight: number;
  stripHeight: number;
  padding: number;
}

export const DEFAULT_M4L_LAYOUT: M4lLayoutMetrics = {
  headerHeight: 56,
  stripHeight: 132,
  padding: 14,
};

export const DEFAULT_NODE_HIT_RADIUS = 22;
export const DEFAULT_MELODY_ROLL_LOW_MIDI = 60;
export const DEFAULT_MELODY_ROLL_ROWS = 24;

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MelodyRollGrid {
  gridX: number;
  gridY: number;
  gridWidth: number;
  gridHeight: number;
  totalBeats: number;
  gridResolution: MelodyGridResolution;
  baseLowMidi: number;
  rowCount: number;
}

export interface MelodyCellHit {
  tick16: number;
  startBeat: number;
  rowIndex: number;
  midi: number;
}

export interface M4lPaneLayout {
  width: number;
  height: number;
  viewMode: M4lViewMode;
  headerRect: Rect2D;
  latticeRect: Rect2D | null;
  melodyPaneRect: Rect2D | null;
  melodyToolbarRect: Rect2D | null;
  melodyGrid: MelodyRollGrid | null;
  stripRect: Rect2D;
  latticeTransform: ViewportTransform | null;
}

export interface ViewportTransform {
  width: number;
  height: number;
  headerHeight: number;
  stripHeight: number;
  padding: number;
  plotX: number;
  plotY: number;
  plotWidth: number;
  plotHeight: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

export const DEFAULT_CANVAS_WIDTH = 860;
export const DEFAULT_CANVAS_HEIGHT = 640;
export const MIN_CANVAS_SIZE = 320;
export const MAX_CANVAS_SIZE = 4096;

export type UiActionHit =
  | { kind: 'add_chord' }
  | { kind: 'audition' }
  | { kind: 'clear_selection' }
  | { kind: 'toggle_sync' }
  | { kind: 'toggle_loop' }
  | { kind: 'toggle_play' }
  | { kind: 'create_clip' }
  | { kind: 'panic' }
  | { kind: 'cycle_preset'; direction: -1 | 1 }
  | { kind: 'clear_progression' }
  | { kind: 'scroll_steps_prev' }
  | { kind: 'scroll_steps_next' }
  | { kind: 'select_step'; stepIndex: number }
  | { kind: 'cycle_step_beats'; stepIndex: number; quick?: boolean }
  | { kind: 'adjust_step_beats'; stepIndex: number; delta: number }
  | { kind: 'set_step_beats'; stepIndex: number; beats: BeatCount }
  | { kind: 'move_step'; stepIndex: number; direction: -1 | 1 }
  | { kind: 'duplicate_step'; stepIndex: number }
  | { kind: 'remove_step'; stepIndex: number }
  | { kind: 'set_transpose'; transpose: number }
  | { kind: 'cycle_transpose'; direction?: -1 | 1 }
  | { kind: 'set_entry_mode'; entryMode: EntryMode }
  | { kind: 'set_view_mode'; viewMode: M4lViewMode }
  | { kind: 'cycle_melody_style'; direction?: -1 | 1 }
  | { kind: 'set_melody_grid'; grid: MelodyGridResolution }
  | { kind: 'cycle_melody_grid' }
  | { kind: 'shift_melody_octave'; delta: -1 | 1 }
  | { kind: 'generate_melody'; style?: MelodyStyle }
  | { kind: 'clear_melody' }
  | { kind: 'insert_melody_rest'; beats?: number }
  | { kind: 'toggle_melody_cell'; startBeat: number; midi: number }
  | { kind: 'set_melody_duration'; noteId?: string; durationBeats?: number; delta?: number }
  | { kind: 'remove_melody_note'; noteId?: string }
  | { kind: 'toggle_mute_chords' }
  | { kind: 'toggle_mute_melody' }
  | { kind: 'cycle_clip_target'; direction?: -1 | 1 }
  | { kind: 'set_clip_target'; clipTarget: M4lClipTarget }
  | { kind: 'undo' }
  | { kind: 'redo' };

export interface UiHitRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  action: UiActionHit;
  label?: string;
}

export type HitRegion = UiHitRegion;

const BARYCENTRIC_EPSILON = 1e-9;

function sanitizePositive(value: number, fallback: number): number {
  return typeof value === 'number' && isFinite(value) && value > 0 ? value : fallback;
}

function sanitizeNonNegative(value: number, fallback: number): number {
  return typeof value === 'number' && isFinite(value) && value >= 0 ? value : fallback;
}

function clampCanvasDimension(value: number, fallback: number): number {
  if (typeof value !== 'number' || !isFinite(value) || value <= 0) {
    return fallback;
  }
  if (value < MIN_CANVAS_SIZE) {
    return MIN_CANVAS_SIZE;
  }
  if (value > MAX_CANVAS_SIZE) {
    return MAX_CANVAS_SIZE;
  }
  return value;
}

/**
 * Clamps positive finite canvas dimensions to `[320, 4096]`, falling back to `860×640`
 * only when non-positive or non-finite so small windows preserve their real size.
 */
export function sanitizeCanvasSize(
  width: number,
  height: number
): { width: number; height: number } {
  return {
    width: clampCanvasDimension(width, DEFAULT_CANVAS_WIDTH),
    height: clampCanvasDimension(height, DEFAULT_CANVAS_HEIGHT),
  };
}

/**
 * Computes an aspect-preserving viewport transform projecting Tonnetz lattice coordinates
 * into the plot rectangle between the top header bar and bottom progression strip.
 */
export function computeViewportTransform(
  lattice: TonnetzLattice,
  width: number,
  height: number,
  layout: Partial<M4lLayoutMetrics> = {}
): ViewportTransform {
  const safeWidth = sanitizePositive(width, 860);
  const safeHeight = sanitizePositive(height, 640);
  const headerHeight = sanitizeNonNegative(
    layout.headerHeight !== undefined ? layout.headerHeight : DEFAULT_M4L_LAYOUT.headerHeight,
    DEFAULT_M4L_LAYOUT.headerHeight
  );
  const stripHeight = sanitizeNonNegative(
    layout.stripHeight !== undefined ? layout.stripHeight : DEFAULT_M4L_LAYOUT.stripHeight,
    DEFAULT_M4L_LAYOUT.stripHeight
  );
  const padding = sanitizeNonNegative(
    layout.padding !== undefined ? layout.padding : DEFAULT_M4L_LAYOUT.padding,
    DEFAULT_M4L_LAYOUT.padding
  );

  const plotX = padding;
  const plotY = headerHeight + padding;
  const plotWidth = Math.max(1, safeWidth - padding * 2);
  const plotHeight = Math.max(1, safeHeight - headerHeight - stripHeight - padding * 2);

  const vb = lattice.viewBox;
  const vbWidth = sanitizePositive(vb.width, 1);
  const vbHeight = sanitizePositive(vb.height, 1);
  const scale = Math.min(plotWidth / vbWidth, plotHeight / vbHeight);

  const offsetX = plotX + (plotWidth - vbWidth * scale) / 2 - vb.minX * scale;
  const offsetY = plotY + (plotHeight - vbHeight * scale) / 2 - vb.minY * scale;

  return {
    width: safeWidth,
    height: safeHeight,
    headerHeight,
    stripHeight,
    padding,
    plotX,
    plotY,
    plotWidth,
    plotHeight,
    scale,
    offsetX,
    offsetY,
  };
}

/** Projects Tonnetz lattice coordinates into canvas pixel coordinates. */
export function latticeToScreen(x: number, y: number, transform: ViewportTransform): Point2D {
  return {
    x: x * transform.scale + transform.offsetX,
    y: y * transform.scale + transform.offsetY,
  };
}

/** Projects canvas pixel coordinates back into Tonnetz lattice coordinates. */
export function screenToLattice(
  screenX: number,
  screenY: number,
  transform: ViewportTransform
): Point2D {
  const safeScale = transform.scale > 0 ? transform.scale : 1;
  return {
    x: (screenX - transform.offsetX) / safeScale,
    y: (screenY - transform.offsetY) / safeScale,
  };
}

function edgeCross2D(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/** Exact 2D barycentric edge-sign test for triangle containment (rejects degenerate triangles). */
export function pointInTriangle(
  point: Point2D,
  a: Point2D,
  b: Point2D,
  c: Point2D
): boolean {
  const area2 = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  if (Math.abs(area2) <= BARYCENTRIC_EPSILON) {
    return false;
  }

  const d1 = edgeCross2D(point, a, b);
  const d2 = edgeCross2D(point, b, c);
  const d3 = edgeCross2D(point, c, a);

  const hasNeg = d1 < -BARYCENTRIC_EPSILON || d2 < -BARYCENTRIC_EPSILON || d3 < -BARYCENTRIC_EPSILON;
  const hasPos = d1 > BARYCENTRIC_EPSILON || d2 > BARYCENTRIC_EPSILON || d3 > BARYCENTRIC_EPSILON;
  return !(hasNeg && hasPos);
}

/**
 * Hit-tests a canvas pixel point against the Tonnetz lattice inside the active plot rect.
 * Pitch node vertices within `nodeRadius` (lattice units) take strict priority over triangles.
 */
export function hitTestLattice(
  screenX: number,
  screenY: number,
  lattice: TonnetzLattice,
  transform: ViewportTransform,
  nodeRadius: number = DEFAULT_NODE_HIT_RADIUS
): SelectionTarget | null {
  if (
    typeof screenX !== 'number' ||
    typeof screenY !== 'number' ||
    !isFinite(screenX) ||
    !isFinite(screenY) ||
    transform.scale <= 0
  ) {
    return null;
  }

  if (
    screenX < transform.plotX ||
    screenX > transform.plotX + transform.plotWidth ||
    screenY < transform.headerHeight ||
    screenY >= transform.height - transform.stripHeight ||
    screenY < transform.plotY ||
    screenY > transform.plotY + transform.plotHeight
  ) {
    return null;
  }

  const pt = screenToLattice(screenX, screenY, transform);

  if (typeof nodeRadius === 'number' && isFinite(nodeRadius) && nodeRadius > 0) {
    const radiusSq = nodeRadius * nodeRadius;
    let closestNode: TonnetzNode | null = null;
    let closestDistSq = Infinity;

    for (let i = 0; i < lattice.nodes.length; i++) {
      const node = lattice.nodes[i];
      const dx = pt.x - node.x;
      const dy = pt.y - node.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= radiusSq && distSq < closestDistSq) {
        closestDistSq = distSq;
        closestNode = node;
      }
    }

    if (closestNode) {
      return { kind: 'node', u: closestNode.u, v: closestNode.v };
    }
  }

  for (let i = 0; i < lattice.triangles.length; i++) {
    const tri = lattice.triangles[i];
    if (pointInTriangle(pt, tri.vertices[0], tri.vertices[1], tri.vertices[2])) {
      return { kind: 'triangle', u: tri.u, v: tri.v, quality: tri.quality };
    }
  }

  return null;
}

/**
 * Finds the topmost (last-registered) interactive UI hit region containing `(x, y)`.
 */
export function findHitRegion(
  x: number,
  y: number,
  regions: readonly UiHitRegion[]
): UiHitRegion | null {
  if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
    return null;
  }

  for (let i = regions.length - 1; i >= 0; i--) {
    const region = regions[i];
    if (region.width <= 0 || region.height <= 0) {
      continue;
    }
    if (
      x >= region.x &&
      x < region.x + region.width &&
      y >= region.y &&
      y < region.y + region.height
    ) {
      return region;
    }
  }

  return null;
}

/**
 * Maps a Melody Roll row index (0 = top highest pitch) to an untransposed base-C MIDI pitch.
 * Returns `null` when `rowIndex` is out of `[0, rowCount)`.
 */
export function melodyRollRowPitch(
  rowIndex: number,
  baseLowMidi: number = DEFAULT_MELODY_ROLL_LOW_MIDI,
  rowCount: number = DEFAULT_MELODY_ROLL_ROWS
): number | null {
  if (
    typeof rowIndex !== 'number' ||
    !isFinite(rowIndex) ||
    typeof rowCount !== 'number' ||
    !isFinite(rowCount) ||
    rowCount <= 0
  ) {
    return null;
  }
  const safeRow = Math.floor(rowIndex);
  const safeCount = Math.floor(rowCount);
  if (safeRow < 0 || safeRow >= safeCount) {
    return null;
  }
  const safeLow =
    typeof baseLowMidi === 'number' && isFinite(baseLowMidi)
      ? Math.round(baseLowMidi)
      : DEFAULT_MELODY_ROLL_LOW_MIDI;
  return clampMidiPitch(safeLow + (safeCount - 1 - safeRow));
}

/**
 * Inverse projection mapping an untransposed base-C MIDI pitch back into a Melody Roll row index.
 * Returns `null` when the pitch lies outside `[baseLowMidi, baseLowMidi + rowCount)`.
 */
export function melodyPitchToRollRow(
  midi: number,
  baseLowMidi: number = DEFAULT_MELODY_ROLL_LOW_MIDI,
  rowCount: number = DEFAULT_MELODY_ROLL_ROWS
): number | null {
  if (
    typeof midi !== 'number' ||
    !isFinite(midi) ||
    typeof rowCount !== 'number' ||
    !isFinite(rowCount) ||
    rowCount <= 0
  ) {
    return null;
  }
  const safeCount = Math.floor(rowCount);
  const safeLow =
    typeof baseLowMidi === 'number' && isFinite(baseLowMidi)
      ? Math.round(baseLowMidi)
      : DEFAULT_MELODY_ROLL_LOW_MIDI;
  const roundedMidi = Math.round(midi);
  const offset = roundedMidi - safeLow;
  if (offset < 0 || offset >= safeCount) {
    return null;
  }
  return safeCount - 1 - offset;
}

function buildMelodyPaneGeometry(
  paneRect: Rect2D,
  safeWidth: number,
  totalBeats: number,
  gridResolution: MelodyGridResolution,
  baseLowMidi: number,
  rowCount: number
): { toolbarRect: Rect2D; grid: MelodyRollGrid } {
  const toolbarH = paneRect.height >= 96 ? 24 : 20;
  const chordHeaderH = paneRect.height >= 96 ? 18 : 14;
  const gutterW = safeWidth >= 560 ? 44 : 36;
  const padRight = 6;

  const toolbarRect: Rect2D = {
    x: paneRect.x + 4,
    y: paneRect.y + 2,
    width: Math.max(1, paneRect.width - 8),
    height: toolbarH,
  };

  const gridX = paneRect.x + gutterW;
  const gridY = toolbarRect.y + toolbarRect.height + 2 + chordHeaderH;
  const gridWidth = Math.max(1, paneRect.width - gutterW - padRight);
  const gridHeight = Math.max(1, paneRect.y + paneRect.height - 4 - gridY);

  const safeTotalBeats =
    typeof totalBeats === 'number' && isFinite(totalBeats) && totalBeats > 0 ? totalBeats : 8;
  const safeGrid: MelodyGridResolution =
    gridResolution === 0.25 || gridResolution === 0.5 || gridResolution === 1
      ? gridResolution
      : 0.5;
  const safeLow =
    typeof baseLowMidi === 'number' && isFinite(baseLowMidi)
      ? Math.round(baseLowMidi)
      : DEFAULT_MELODY_ROLL_LOW_MIDI;
  const safeRows =
    typeof rowCount === 'number' && isFinite(rowCount) && rowCount > 0
      ? Math.floor(rowCount)
      : DEFAULT_MELODY_ROLL_ROWS;

  return {
    toolbarRect,
    grid: {
      gridX,
      gridY,
      gridWidth,
      gridHeight,
      totalBeats: safeTotalBeats,
      gridResolution: safeGrid,
      baseLowMidi: safeLow,
      rowCount: safeRows,
    },
  };
}

/**
 * Computes responsive, pairwise non-overlapping layout rectangles for header, lattice plot,
 * optional Melody Roll pane, and bottom progression strip across `lattice | split | melody` views.
 */
export function computeM4lPaneLayout(
  lattice: TonnetzLattice,
  width: number,
  height: number,
  viewMode: M4lViewMode = 'lattice',
  totalBeats: number = 8,
  gridResolution: MelodyGridResolution = 0.5,
  baseLowMidi: number = DEFAULT_MELODY_ROLL_LOW_MIDI,
  rowCount: number = DEFAULT_MELODY_ROLL_ROWS,
  layout: Partial<M4lLayoutMetrics> = {}
): M4lPaneLayout {
  const safeSize = sanitizeCanvasSize(width, height);
  const safeWidth = safeSize.width;
  const safeHeight = safeSize.height;

  const headerHeight = sanitizeNonNegative(
    layout.headerHeight !== undefined ? layout.headerHeight : DEFAULT_M4L_LAYOUT.headerHeight,
    DEFAULT_M4L_LAYOUT.headerHeight
  );
  const stripHeight = sanitizeNonNegative(
    layout.stripHeight !== undefined ? layout.stripHeight : DEFAULT_M4L_LAYOUT.stripHeight,
    DEFAULT_M4L_LAYOUT.stripHeight
  );
  const padding = sanitizeNonNegative(
    layout.padding !== undefined ? layout.padding : DEFAULT_M4L_LAYOUT.padding,
    DEFAULT_M4L_LAYOUT.padding
  );

  const headerRect: Rect2D = { x: 0, y: 0, width: safeWidth, height: headerHeight };
  const stripRect: Rect2D = {
    x: 0,
    y: Math.max(headerHeight, safeHeight - stripHeight),
    width: safeWidth,
    height: stripHeight,
  };
  const middleY = headerHeight;
  const middleH = Math.max(2, stripRect.y - middleY);

  if (viewMode === 'melody') {
    const melodyPaneRect: Rect2D = {
      x: 4,
      y: middleY + 2,
      width: Math.max(1, safeWidth - 8),
      height: Math.max(1, middleH - 4),
    };
    const melGeom = buildMelodyPaneGeometry(
      melodyPaneRect,
      safeWidth,
      totalBeats,
      gridResolution,
      baseLowMidi,
      rowCount
    );
    return {
      width: safeWidth,
      height: safeHeight,
      viewMode,
      headerRect,
      latticeRect: null,
      melodyPaneRect,
      melodyToolbarRect: melGeom.toolbarRect,
      melodyGrid: melGeom.grid,
      stripRect,
      latticeTransform: null,
    };
  }

  if (viewMode === 'split') {
    const gap = 6;
    const usableH = Math.max(2, middleH - gap);
    const latticeH = Math.max(1, Math.floor(usableH * 0.52));
    const melodyH = Math.max(1, usableH - latticeH);
    const latticeRect: Rect2D = { x: 0, y: middleY, width: safeWidth, height: latticeH };
    const splitStripHeight = safeHeight - headerHeight - latticeH;
    const splitPadding = Math.min(padding, Math.max(4, Math.floor(latticeH * 0.08)));
    const latticeTransform = computeViewportTransform(lattice, safeWidth, safeHeight, {
      headerHeight,
      stripHeight: splitStripHeight,
      padding: splitPadding,
    });
    const melodyPaneRect: Rect2D = {
      x: 4,
      y: middleY + latticeH + gap,
      width: Math.max(1, safeWidth - 8),
      height: melodyH,
    };
    const melGeom = buildMelodyPaneGeometry(
      melodyPaneRect,
      safeWidth,
      totalBeats,
      gridResolution,
      baseLowMidi,
      rowCount
    );
    return {
      width: safeWidth,
      height: safeHeight,
      viewMode,
      headerRect,
      latticeRect,
      melodyPaneRect,
      melodyToolbarRect: melGeom.toolbarRect,
      melodyGrid: melGeom.grid,
      stripRect,
      latticeTransform,
    };
  }

  const latticeRect: Rect2D = { x: 0, y: middleY, width: safeWidth, height: middleH };
  const latticeTransform = computeViewportTransform(lattice, safeWidth, safeHeight, {
    headerHeight,
    stripHeight,
    padding,
  });

  return {
    width: safeWidth,
    height: safeHeight,
    viewMode: 'lattice',
    headerRect,
    latticeRect,
    melodyPaneRect: null,
    melodyToolbarRect: null,
    melodyGrid: null,
    stripRect,
    latticeTransform,
  };
}

/**
 * Hit-tests canvas pixel `(screenX, screenY)` inside `grid`, snapping horizontally to the
 * active `gridResolution` in integer `tick16` space and vertically to a base-C MIDI pitch.
 */
export function hitTestMelodyCell(
  screenX: number,
  screenY: number,
  grid: MelodyRollGrid | null | undefined
): MelodyCellHit | null {
  if (
    !grid ||
    typeof screenX !== 'number' ||
    typeof screenY !== 'number' ||
    !isFinite(screenX) ||
    !isFinite(screenY) ||
    grid.gridWidth <= 0 ||
    grid.gridHeight <= 0 ||
    grid.totalBeats <= 0 ||
    grid.rowCount <= 0
  ) {
    return null;
  }

  if (
    screenX < grid.gridX ||
    screenX >= grid.gridX + grid.gridWidth ||
    screenY < grid.gridY ||
    screenY >= grid.gridY + grid.gridHeight
  ) {
    return null;
  }

  const totalTicks = beatToTick16(grid.totalBeats);
  if (totalTicks <= 0) {
    return null;
  }

  const stepTicks = Math.max(1, beatToTick16(grid.gridResolution));
  const rx = (screenX - grid.gridX) / grid.gridWidth;
  const rawTick = rx * totalTicks;
  const colIndex = Math.floor(rawTick / stepTicks + 1e-9);
  const tick16 = Math.min(totalTicks - 1, Math.max(0, colIndex * stepTicks));

  const ry = (screenY - grid.gridY) / grid.gridHeight;
  const rowIndex = Math.min(
    grid.rowCount - 1,
    Math.max(0, Math.floor(ry * grid.rowCount + 1e-9))
  );
  const midi = melodyRollRowPitch(rowIndex, grid.baseLowMidi, grid.rowCount);
  if (midi === null) {
    return null;
  }

  return {
    tick16,
    startBeat: tick16ToBeat(tick16),
    rowIndex,
    midi,
  };
}

/** Projects a melody note `(startBeat, durationBeats, midi)` into canvas pixel bounds inside `grid`. */
export function melodyNoteToRect(
  startBeat: number,
  durationBeats: number,
  midi: number,
  grid: MelodyRollGrid | null | undefined
): Rect2D | null {
  if (
    !grid ||
    grid.gridWidth <= 0 ||
    grid.gridHeight <= 0 ||
    grid.totalBeats <= 0 ||
    grid.rowCount <= 0
  ) {
    return null;
  }
  const totalTicks = beatToTick16(grid.totalBeats);
  if (totalTicks <= 0) {
    return null;
  }

  const rowIndex = melodyPitchToRollRow(midi, grid.baseLowMidi, grid.rowCount);
  if (rowIndex === null) {
    return null;
  }

  const startTick = beatToTick16(startBeat);
  const durTick = beatToTick16(durationBeats);
  if (durTick <= 0 || startTick < 0 || startTick >= totalTicks) {
    return null;
  }

  const clampedEndTick = Math.min(totalTicks, startTick + durTick);
  if (clampedEndTick <= startTick) {
    return null;
  }

  const x = grid.gridX + (startTick / totalTicks) * grid.gridWidth;
  const width = ((clampedEndTick - startTick) / totalTicks) * grid.gridWidth;
  const rowH = grid.gridHeight / grid.rowCount;
  const y = grid.gridY + rowIndex * rowH;

  return {
    x,
    y,
    width,
    height: rowH,
  };
}
