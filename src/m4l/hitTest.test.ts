import { describe, expect, it } from 'vitest';
import { buildTonnetzLattice } from '../music/tonnetz';
import {
  DEFAULT_M4L_LAYOUT,
  DEFAULT_NODE_HIT_RADIUS,
  computeM4lPaneLayout,
  computeViewportTransform,
  findHitRegion,
  hitTestLattice,
  hitTestMelodyCell,
  latticeToScreen,
  melodyNoteToRect,
  melodyPitchToRollRow,
  melodyRollRowPitch,
  pointInTriangle,
  screenToLattice,
  type UiActionHit,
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

  it('dispatches expanded v2 UiActionHit kinds cleanly via findHitRegion', () => {
    const actions: UiActionHit[] = [
      { kind: 'set_transpose', transpose: 7 },
      { kind: 'cycle_transpose', direction: 1 },
      { kind: 'adjust_step_beats', stepIndex: 0, delta: -0.25 },
      { kind: 'set_step_beats', stepIndex: 1, beats: 1.5 },
      { kind: 'set_entry_mode', entryMode: 'melody' },
      { kind: 'set_view_mode', viewMode: 'split' },
      { kind: 'cycle_melody_style', direction: 1 },
      { kind: 'set_melody_grid', grid: 0.25 },
      { kind: 'cycle_melody_grid' },
      { kind: 'shift_melody_octave', delta: 1 },
      { kind: 'generate_melody' },
      { kind: 'clear_melody' },
      { kind: 'insert_melody_rest' },
      { kind: 'toggle_melody_cell', startBeat: 0.75, midi: 72 },
      { kind: 'set_melody_duration', delta: 0.25 },
      { kind: 'remove_melody_note' },
      { kind: 'toggle_mute_chords' },
      { kind: 'toggle_mute_melody' },
      { kind: 'cycle_clip_target' },
      { kind: 'set_clip_target', clipTarget: 'melody' },
      { kind: 'undo' },
      { kind: 'redo' },
    ];

    const regions: UiHitRegion[] = actions.map((action, idx) => ({
      id: `v2-btn-${idx}`,
      x: idx * 24,
      y: 10,
      width: 20,
      height: 20,
      action,
    }));

    for (let idx = 0; idx < actions.length; idx++) {
      const hit = findHitRegion(idx * 24 + 10, 20, regions);
      expect(hit?.action).toEqual(actions[idx]);
    }
  });

  it('projects Melody Roll pitch rows and inverse mapping accurately with bounds checks', () => {
    expect(melodyRollRowPitch(0, 60, 24)).toBe(83);
    expect(melodyRollRowPitch(23, 60, 24)).toBe(60);
    expect(melodyRollRowPitch(11, 60, 24)).toBe(72);
    expect(melodyRollRowPitch(-1, 60, 24)).toBeNull();
    expect(melodyRollRowPitch(24, 60, 24)).toBeNull();
    expect(melodyRollRowPitch(Number.NaN, 60, 24)).toBeNull();

    expect(melodyPitchToRollRow(83, 60, 24)).toBe(0);
    expect(melodyPitchToRollRow(60, 60, 24)).toBe(23);
    expect(melodyPitchToRollRow(59, 60, 24)).toBeNull();
    expect(melodyPitchToRollRow(84, 60, 24)).toBeNull();

    // Lower octave window (C3..B4 = 48..71)
    expect(melodyRollRowPitch(0, 48, 24)).toBe(71);
    expect(melodyRollRowPitch(23, 48, 24)).toBe(48);
  });

  it('computes non-overlapping responsive pane layouts across lattice, split, and melody modes at 860x640, 640x500, and 440x340', () => {
    const sizes = [
      { width: 860, height: 640 },
      { width: 640, height: 500 },
      { width: 440, height: 340 },
    ];

    for (const { width, height } of sizes) {
      const latLayout = computeM4lPaneLayout(lattice, width, height, 'lattice', 8, 0.5, 60, 24);
      expect(latLayout.latticeTransform).not.toBeNull();
      expect(latLayout.melodyPaneRect).toBeNull();
      expect(latLayout.melodyGrid).toBeNull();

      const splitLayout = computeM4lPaneLayout(lattice, width, height, 'split', 8, 0.5, 60, 24);
      expect(splitLayout.latticeTransform).not.toBeNull();
      expect(splitLayout.latticeRect).not.toBeNull();
      expect(splitLayout.melodyPaneRect).not.toBeNull();
      expect(splitLayout.melodyToolbarRect).not.toBeNull();
      expect(splitLayout.melodyGrid).not.toBeNull();

      const latBottom = splitLayout.latticeRect!.y + splitLayout.latticeRect!.height;
      const melTop = splitLayout.melodyPaneRect!.y;
      const melBottom = melTop + splitLayout.melodyPaneRect!.height;
      expect(splitLayout.latticeRect!.y).toBeGreaterThanOrEqual(splitLayout.headerRect.height);
      expect(latBottom).toBeLessThanOrEqual(melTop);
      expect(melBottom).toBeLessThanOrEqual(splitLayout.stripRect.y);
      expect(splitLayout.melodyGrid!.gridHeight).toBeGreaterThan(0);
      expect(splitLayout.melodyGrid!.gridWidth).toBeGreaterThan(0);
      expect(splitLayout.melodyGrid!.gridY).toBeGreaterThanOrEqual(
        splitLayout.melodyToolbarRect!.y + splitLayout.melodyToolbarRect!.height
      );
      expect(splitLayout.melodyGrid!.gridY + splitLayout.melodyGrid!.gridHeight).toBeLessThanOrEqual(
        melBottom
      );

      const melLayout = computeM4lPaneLayout(lattice, width, height, 'melody', 8, 0.5, 60, 24);
      expect(melLayout.latticeTransform).toBeNull();
      expect(melLayout.latticeRect).toBeNull();
      expect(melLayout.melodyPaneRect).not.toBeNull();
      expect(melLayout.melodyGrid).not.toBeNull();
      expect(melLayout.melodyPaneRect!.y).toBeGreaterThanOrEqual(melLayout.headerRect.height);
      expect(melLayout.melodyPaneRect!.y + melLayout.melodyPaneRect!.height).toBeLessThanOrEqual(
        melLayout.stripRect.y
      );
    }
  });

  it('hit-tests Melody Roll cells and round-trips melodyNoteToRect accurately for fractional durations', () => {
    const split = computeM4lPaneLayout(lattice, 860, 640, 'split', 3.5, 0.25, 60, 24);
    const grid = split.melodyGrid!;

    // Outside grid bounds -> null
    expect(hitTestMelodyCell(grid.gridX - 1, grid.gridY + 5, grid)).toBeNull();
    expect(hitTestMelodyCell(grid.gridX + grid.gridWidth, grid.gridY + 5, grid)).toBeNull();
    expect(hitTestMelodyCell(grid.gridX + 5, grid.gridY - 1, grid)).toBeNull();
    expect(hitTestMelodyCell(grid.gridX + 5, grid.gridY + grid.gridHeight, grid)).toBeNull();
    expect(hitTestMelodyCell(Number.NaN, grid.gridY + 5, grid)).toBeNull();

    // Note at fractional 0.75b (tick16 = 3), pitch 72 (C5) -> rect center hits exact (0.75, 72)
    const rect = melodyNoteToRect(0.75, 1.5, 72, grid);
    expect(rect).not.toBeNull();
    expect(rect!.width).toBeGreaterThan(0);
    expect(rect!.height).toBeGreaterThan(0);

    const hit = hitTestMelodyCell(rect!.x + 2, rect!.y + rect!.height / 2, grid);
    expect(hit).toEqual({
      tick16: 3,
      startBeat: 0.75,
      rowIndex: 11,
      midi: 72,
    });
  });

  it('handles exact floating-point boundary clicks on melodyNoteToRect top-left coordinates', () => {
    const grid = {
      gridX: 44,
      gridY: 100,
      gridWidth: 700,
      gridHeight: 140,
      totalBeats: 3,
      gridResolution: 0.5 as const,
      baseLowMidi: 60,
      rowCount: 24,
    };
    const targetMidi = melodyRollRowPitch(7, 60, 24)!;
    const rect = melodyNoteToRect(1, 0.5, targetMidi, grid)!;
    expect(rect).not.toBeNull();

    const hit = hitTestMelodyCell(rect.x, rect.y, grid);
    expect(hit).toEqual({
      tick16: 4,
      startBeat: 1,
      rowIndex: 7,
      midi: targetMidi,
    });
  });
});
