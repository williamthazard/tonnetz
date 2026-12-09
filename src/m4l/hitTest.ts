import type { Point2D, SelectionTarget, TonnetzLattice, TonnetzNode } from '../music/types';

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
  | { kind: 'cycle_step_beats'; stepIndex: number }
  | { kind: 'move_step'; stepIndex: number; direction: -1 | 1 }
  | { kind: 'duplicate_step'; stepIndex: number }
  | { kind: 'remove_step'; stepIndex: number };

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
