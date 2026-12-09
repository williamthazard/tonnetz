import { describe, expect, it } from 'vitest';
import { buildTonnetzLattice } from '../music/tonnetz';
import {
  DEFAULT_M4L_LAYOUT,
  DEFAULT_NODE_HIT_RADIUS,
  computeViewportTransform,
  findHitRegion,
  hitTestLattice,
  latticeToScreen,
  pointInTriangle,
  screenToLattice,
  type UiHitRegion,
} from './hitTest';

describe('M4L hitTest', () => {
  const lattice = buildTonnetzLattice();

  it('exports default M4L layout metrics matching the floating lattice chrome', () => {
    expect(DEFAULT_M4L_LAYOUT).toEqual({
      headerHeight: 56,
      stripHeight: 132,
      padding: 14,
    });
    expect(DEFAULT_NODE_HIT_RADIUS).toBe(22);
  });

  it('computes viewport transform excluding header and strip bars and round-trips coordinates', () => {
    const transform = computeViewportTransform(lattice, 860, 640);

    expect(transform.headerHeight).toBe(56);
    expect(transform.stripHeight).toBe(132);
    expect(transform.padding).toBe(14);
    expect(transform.plotX).toBe(14);
    expect(transform.plotY).toBe(56 + 14);
    expect(transform.plotWidth).toBe(860 - 28);
    expect(transform.plotHeight).toBe(640 - 56 - 132 - 28);
    expect(transform.scale).toBeGreaterThan(0);

    const samplePoints = [
      { x: 0, y: 0 },
      { x: 96, y: -48 },
      { x: -144, y: 83.1384 },
    ];

    for (const pt of samplePoints) {
      const screen = latticeToScreen(pt.x, pt.y, transform);
      expect(screen.x).toBeGreaterThanOrEqual(transform.plotX);
      expect(screen.x).toBeLessThanOrEqual(transform.plotX + transform.plotWidth);
      expect(screen.y).toBeGreaterThanOrEqual(transform.plotY);
      expect(screen.y).toBeLessThanOrEqual(transform.plotY + transform.plotHeight);

      const roundTrip = screenToLattice(screen.x, screen.y, transform);
      expect(roundTrip.x).toBeCloseTo(pt.x, 9);
      expect(roundTrip.y).toBeCloseTo(pt.y, 9);
    }

    const narrow = computeViewportTransform(lattice, 640, 500);
    const narrowScreen = latticeToScreen(48, 24, narrow);
    const narrowBack = screenToLattice(narrowScreen.x, narrowScreen.y, narrow);
    expect(narrowBack.x).toBeCloseTo(48, 9);
    expect(narrowBack.y).toBeCloseTo(24, 9);
  });

  it('validates 2D point-in-triangle barycentric boundary and degenerate handling', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 0 };
    const c = { x: 0, y: 10 };

    expect(pointInTriangle({ x: 2, y: 2 }, a, b, c)).toBe(true);
    expect(pointInTriangle({ x: 5, y: 5 }, a, b, c)).toBe(true);
    expect(pointInTriangle({ x: 5, y: 5.0001 }, a, b, c)).toBe(false);
    expect(pointInTriangle({ x: -0.001, y: 1 }, a, b, c)).toBe(false);
    // Collinear / degenerate triangle must never match
    expect(pointInTriangle({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 })).toBe(false);
  });

  it('prioritizes node vertices within nodeRadius=22 over adjacent triangles', () => {
    const transform = computeViewportTransform(lattice, 860, 640);
    const cNode = lattice.nodeById.get('n:0,0')!;
    const cMajTri = lattice.triangleById.get('t:0,0:M')!;
    const cMinTri = lattice.triangleById.get('t:0,0:m')!;

    // Step 18 lattice units from (0,0) toward the interior of t:0,0:M (still inside r=22)
    const dirMajX = cMajTri.centroid.x - cNode.x;
    const dirMajY = cMajTri.centroid.y - cNode.y;
    const magMaj = Math.hypot(dirMajX, dirMajY);
    const insideMajNearVertex = latticeToScreen(
      cNode.x + (dirMajX / magMaj) * 18,
      cNode.y + (dirMajY / magMaj) * 18,
      transform
    );
    expect(hitTestLattice(insideMajNearVertex.x, insideMajNearVertex.y, lattice, transform)).toEqual({
      kind: 'node',
      u: 0,
      v: 0,
    });

    // Step 18 lattice units toward t:0,0:m (still inside r=22)
    const dirMinX = cMinTri.centroid.x - cNode.x;
    const dirMinY = cMinTri.centroid.y - cNode.y;
    const magMin = Math.hypot(dirMinX, dirMinY);
    const insideMinNearVertex = latticeToScreen(
      cNode.x + (dirMinX / magMin) * 18,
      cNode.y + (dirMinY / magMin) * 18,
      transform
    );
    expect(hitTestLattice(insideMinNearVertex.x, insideMinNearVertex.y, lattice, transform)).toEqual({
      kind: 'node',
      u: 0,
      v: 0,
    });

    // Step 26 lattice units toward t:0,0:M (just outside r=22) -> hits triangle t:0,0:M
    const outsideRadiusInMaj = latticeToScreen(
      cNode.x + (dirMajX / magMaj) * 26,
      cNode.y + (dirMajY / magMaj) * 26,
      transform
    );
    expect(hitTestLattice(outsideRadiusInMaj.x, outsideRadiusInMaj.y, lattice, transform)).toEqual({
      kind: 'triangle',
      u: 0,
      v: 0,
      quality: 'M',
    });

    // Step 26 lattice units toward t:0,0:m (just outside r=22) -> hits triangle t:0,0:m
    const outsideRadiusInMin = latticeToScreen(
      cNode.x + (dirMinX / magMin) * 26,
      cNode.y + (dirMinY / magMin) * 26,
      transform
    );
    expect(hitTestLattice(outsideRadiusInMin.x, outsideRadiusInMin.y, lattice, transform)).toEqual({
      kind: 'triangle',
      u: 0,
      v: 0,
      quality: 'm',
    });
  });

  it('hits every one of the 37 nodes and 52 triangle centroids accurately', () => {
    const transform = computeViewportTransform(lattice, 860, 640);
    expect(lattice.nodes).toHaveLength(37);
    expect(lattice.triangles).toHaveLength(52);

    for (const node of lattice.nodes) {
      const screen = latticeToScreen(node.x, node.y, transform);
      const hit = hitTestLattice(screen.x, screen.y, lattice, transform);
      expect(hit).toEqual({
        kind: 'node',
        u: node.u,
        v: node.v,
      });
    }

    for (const tri of lattice.triangles) {
      const screen = latticeToScreen(tri.centroid.x, tri.centroid.y, transform);
      const hit = hitTestLattice(screen.x, screen.y, lattice, transform);
      expect(hit).toEqual({
        kind: 'triangle',
        u: tri.u,
        v: tri.v,
        quality: tri.quality,
      });
    }
  });

  it('returns null for points inside header/strip bars, outside canvas, or outside the lattice hull', () => {
    const transform = computeViewportTransform(lattice, 860, 640);
    const originScreen = latticeToScreen(0, 0, transform);

    // Header bar (y < 56) and strip bar (y >= 640 - 132 = 508)
    expect(hitTestLattice(originScreen.x, 20, lattice, transform)).toBeNull();
    expect(hitTestLattice(originScreen.x, 55, lattice, transform)).toBeNull();
    expect(hitTestLattice(originScreen.x, 508, lattice, transform)).toBeNull();
    expect(hitTestLattice(originScreen.x, 600, lattice, transform)).toBeNull();

    // Outside canvas bounds
    expect(hitTestLattice(-10, originScreen.y, lattice, transform)).toBeNull();
    expect(hitTestLattice(870, originScreen.y, lattice, transform)).toBeNull();
    expect(hitTestLattice(Number.NaN, originScreen.y, lattice, transform)).toBeNull();

    // Inside plot area, outside the parallelogram lattice hull (top-left empty corner of viewBox)
    const outsideHull = latticeToScreen(lattice.viewBox.minX + 2, lattice.viewBox.minY + 2, transform);
    expect(hitTestLattice(outsideHull.x, outsideHull.y, lattice, transform)).toBeNull();
  });

  it('dispatches UI button hits cleanly via findHitRegion with topmost precedence', () => {
    const regions: UiHitRegion[] = [
      {
        id: 'step-0-card',
        x: 20,
        y: 520,
        width: 140,
        height: 90,
        action: { kind: 'select_step', stepIndex: 0 },
      },
      {
        id: 'step-0-remove',
        x: 136,
        y: 524,
        width: 20,
        height: 20,
        action: { kind: 'remove_step', stepIndex: 0 },
      },
      {
        id: 'header-play',
        x: 300,
        y: 12,
        width: 64,
        height: 30,
        action: { kind: 'toggle_play' },
      },
      {
        id: 'collapsed-region',
        x: 400,
        y: 12,
        width: 0,
        height: 30,
        action: { kind: 'panic' },
      },
    ];

    expect(findHitRegion(320, 25, regions)?.action).toEqual({ kind: 'toggle_play' });
    // Inside card body (not on remove button)
    expect(findHitRegion(50, 560, regions)?.action).toEqual({ kind: 'select_step', stepIndex: 0 });
    // Overlapping remove button inside card wins over card
    expect(findHitRegion(142, 530, regions)?.action).toEqual({ kind: 'remove_step', stepIndex: 0 });
    // Zero-width region does not match
    expect(findHitRegion(400, 20, regions)).toBeNull();
    // Outside all regions
    expect(findHitRegion(250, 250, regions)).toBeNull();
  });
});
