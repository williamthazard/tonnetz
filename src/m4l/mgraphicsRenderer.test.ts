import { describe, expect, it, vi } from 'vitest';
import { encodeM4lState } from '../midi/progressionCodec';
import { STARTER_PRESETS } from '../music/presets';
import { buildTonnetzLattice } from '../music/tonnetz';
import { installEs5Polyfills } from './es5Polyfills';
import {
  computeViewportTransform,
  findHitRegion,
  latticeToScreen,
  type UiActionHit,
  type UiHitRegion,
} from './hitTest';
import { createTonnetzLomBridge } from './lomEntry';
import { M4lController } from './m4lController';
import { renderM4lLattice, type MgraphicsLike } from './mgraphicsRenderer';
import { createTonnetzUiBridge, type TonnetzTaskHandle } from './uiEntry';

interface RecordedPolygon {
  vertices: Array<{ x: number; y: number }>;
  fillRgba: [number, number, number, number] | null;
  strokeRgba: [number, number, number, number] | null;
  lineWidth: number;
}

interface RecordedArc {
  xc: number;
  yc: number;
  radius: number;
  angle1: number;
  angle2: number;
  fillRgba: [number, number, number, number] | null;
  strokeRgba: [number, number, number, number] | null;
  lineWidth: number;
}

interface RecordedText {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  rgba: [number, number, number, number];
}

interface SpyMgraphicsRecord {
  initCalls: number;
  textExtentsCalls: number;
  textMeasureCalls: string[];
  polygons: RecordedPolygon[];
  arcs: RecordedArc[];
  rectangles: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fillRgba: [number, number, number, number] | null;
    strokeRgba: [number, number, number, number] | null;
  }>;
  polylines: Array<{
    points: Array<{ x: number; y: number }>;
    strokeRgba: [number, number, number, number] | null;
    lineWidth: number;
  }>;
  texts: RecordedText[];
}

function createStrictSpyMgraphics(): { mg: MgraphicsLike; record: SpyMgraphicsRecord } {
  const record: SpyMgraphicsRecord = {
    initCalls: 0,
    textExtentsCalls: 0,
    textMeasureCalls: [],
    polygons: [],
    arcs: [],
    rectangles: [],
    polylines: [],
    texts: [],
  };

  let currentRgba: [number, number, number, number] = [1, 1, 1, 1];
  let currentLineWidth = 1;
  let currentFontSize = 12;
  let cursorX = 0;
  let cursorY = 0;

  let activePoints: Array<{ x: number; y: number }> = [];
  let activeClosed = false;
  let activeArcs: Array<{ xc: number; yc: number; radius: number; angle1: number; angle2: number }> = [];
  let activeRect: { x: number; y: number; width: number; height: number } | null = null;
  let activeFillRgba: [number, number, number, number] | null = null;

  const commitDraw = (mode: 'fill' | 'fill_preserve' | 'stroke') => {
    if (mode === 'fill' || mode === 'fill_preserve') {
      activeFillRgba = [...currentRgba];
    }

    if (mode === 'stroke' || mode === 'fill') {
      const strokeRgba = mode === 'stroke' ? ([...currentRgba] as [number, number, number, number]) : null;
      const fillRgba = activeFillRgba;

      if (activeRect) {
        record.rectangles.push({
          ...activeRect,
          fillRgba,
          strokeRgba,
        });
      }

      for (const arc of activeArcs) {
        record.arcs.push({
          ...arc,
          fillRgba,
          strokeRgba,
          lineWidth: currentLineWidth,
        });
      }

      if (activePoints.length === 3 && activeClosed) {
        record.polygons.push({
          vertices: activePoints.map((pt) => ({ ...pt })),
          fillRgba,
          strokeRgba,
          lineWidth: currentLineWidth,
        });
      } else if (activePoints.length >= 2 && mode === 'stroke') {
        record.polylines.push({
          points: activePoints.map((pt) => ({ ...pt })),
          strokeRgba,
          lineWidth: currentLineWidth,
        });
      }

      if (mode === 'fill') {
        activePoints = [];
        activeClosed = false;
        activeArcs = [];
        activeRect = null;
        activeFillRgba = null;
      } else {
        // stroke finishes the preserved path
        activePoints = [];
        activeClosed = false;
        activeArcs = [];
        activeRect = null;
        activeFillRgba = null;
      }
    }
  };

  const rawImpl = {
    init(): void {
      record.initCalls += 1;
    },
    set_source_rgba(r: number, g: number, b: number, a: number): void {
      currentRgba = [r, g, b, a];
    },
    rectangle(x: number, y: number, width: number, height: number): void {
      activeRect = { x, y, width, height };
      activeFillRgba = null;
    },
    arc(xc: number, yc: number, radius: number, angle1: number, angle2: number): void {
      activeArcs.push({ xc, yc, radius, angle1, angle2 });
    },
    new_path(): void {
      activePoints = [];
      activeClosed = false;
      activeArcs = [];
      activeRect = null;
      activeFillRgba = null;
    },
    move_to(x: number, y: number): void {
      cursorX = x;
      cursorY = y;
      activePoints.push({ x, y });
    },
    line_to(x: number, y: number): void {
      cursorX = x;
      cursorY = y;
      activePoints.push({ x, y });
    },
    close_path(): void {
      activeClosed = true;
    },
    fill(): void {
      commitDraw('fill');
    },
    fill_preserve(): void {
      commitDraw('fill_preserve');
    },
    stroke(): void {
      commitDraw('stroke');
    },
    set_line_width(width: number): void {
      currentLineWidth = width;
    },
    select_font_face(_family: string, _slant?: string, _weight?: string): void {},
    set_font_size(size: number): void {
      currentFontSize = size;
    },
    text_measure(text: string): [number, number] {
      record.textMeasureCalls.push(text);
      return [text.length * 7, 12];
    },
    show_text(text: string): void {
      record.texts.push({
        text,
        x: cursorX,
        y: cursorY,
        fontSize: currentFontSize,
        rgba: [...currentRgba],
      });
    },
    text_extents(): never {
      record.textExtentsCalls += 1;
      throw new Error('FORBIDDEN: mgraphics.text_extents does not exist in Max!');
    },
  };

  const mg = new Proxy(rawImpl, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && !(prop in target)) {
        throw new Error(`Unmodeled mgraphics method or property accessed: ${prop}`);
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as MgraphicsLike;

  return { mg, record };
}

function regionsOverlap(a: UiHitRegion, b: UiHitRegion): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function isGoldColor(rgba: [number, number, number, number] | null): boolean {
  if (!rgba) return false;
  const [r, g, b, a] = rgba;
  return a > 0.7 && r > 0.9 && g > 0.8 && b < 0.7;
}

function matchesPolygonVertices(
  polyVertices: ReadonlyArray<{ x: number; y: number }>,
  expectedVertices: ReadonlyArray<{ x: number; y: number }>
): boolean {
  if (polyVertices.length !== 3 || expectedVertices.length !== 3) return false;
  return expectedVertices.every((ev) =>
    polyVertices.some((pv) => Math.hypot(pv.x - ev.x, pv.y - ev.y) < 1.0)
  );
}

describe('es5Polyfills', () => {
  it('installs idempotent ES5 shims onto an ES5-like global object supporting Map/Set and Array.from', () => {
    const fakeGlobal: Record<string, unknown> = {
      Object: { keys: Object.keys },
      Array: { isArray: Array.isArray, prototype: {} },
      String: { prototype: {} },
      Number: {},
    };

    installEs5Polyfills(fakeGlobal);

    const Obj = fakeGlobal.Object as {
      assign: (target: Record<string, unknown>, ...sources: unknown[]) => Record<string, unknown>;
    };
    const Arr = fakeGlobal.Array as {
      from: <T, U = T>(
        items: unknown,
        mapFn?: (val: T, idx: number) => U,
        thisArg?: unknown
      ) => U[];
      prototype: {
        find: <T>(
          this: T[],
          pred: (val: T, idx: number, arr: T[]) => boolean,
          thisArg?: unknown
        ) => T | undefined;
        findIndex: <T>(
          this: T[],
          pred: (val: T, idx: number, arr: T[]) => boolean,
          thisArg?: unknown
        ) => number;
        includes: (this: unknown[], search: unknown, fromIndex?: number) => boolean;
      };
    };
    const Str = fakeGlobal.String as {
      prototype: {
        startsWith: (this: string, search: string, position?: number) => boolean;
      };
    };
    const Num = fakeGlobal.Number as {
      isFinite: (value: unknown) => boolean;
      isInteger: (value: unknown) => boolean;
    };
    interface FakeMapInstance<K, V> {
      _keys: K[];
      _vals: V[];
      size: number;
      get(key: K): V | undefined;
      set(key: K, val: V): FakeMapInstance<K, V>;
      has(key: K): boolean;
      delete(key: K): boolean;
      clear(): void;
      forEach(cb: (val: V, key: K) => void): void;
      keys(): K[];
      values(): V[];
    }
    const FakeMap = fakeGlobal.Map as new <K, V>(entries?: Array<[K, V]>) => FakeMapInstance<K, V>;
    interface FakeSetInstance<T> {
      _keys: T[];
      _vals: T[];
      size: number;
      add(val: T): FakeSetInstance<T>;
      has(val: T): boolean;
      delete(val: T): boolean;
      clear(): void;
      forEach(cb: (val: T, key: T) => void): void;
      keys(): T[];
      values(): T[];
    }
    const FakeSet = fakeGlobal.Set as new <T>(items?: T[]) => FakeSetInstance<T>;

    expect(Obj.assign({ a: 1 }, null, { b: 2 }, { a: 3 })).toEqual({ a: 3, b: 2 });
    expect(Num.isFinite(42)).toBe(true);
    expect(Num.isFinite('42')).toBe(false);
    expect(Num.isFinite(Infinity)).toBe(false);
    expect(Num.isInteger(7.0)).toBe(true);
    expect(Num.isInteger(7.25)).toBe(false);
    expect(Num.isInteger('7')).toBe(false);

    expect(
      Arr.prototype.find.call([10, 20, 30], (v: unknown) => typeof v === 'number' && v > 15)
    ).toBe(20);
    expect(
      Arr.prototype.findIndex.call([10, 20, 30], (v: unknown) => v === 30)
    ).toBe(2);
    expect(Arr.prototype.includes.call([1, Number.NaN, 3], Number.NaN)).toBe(true);
    expect(Arr.prototype.includes.call([1, 2, 3], 1, 1)).toBe(false);
    expect(Str.prototype.startsWith.call('tonnetz', 'net', 3)).toBe(true);
    expect(Str.prototype.startsWith.call('tonnetz', 'net', 2)).toBe(false);

    // Insertion-ordered Set + Array.from support
    const s = new FakeSet<string>(['E', 'C', 'E', 'G']);
    expect(s.size).toBe(3);
    expect(s.has('E')).toBe(true);
    expect(s._keys).toEqual(['E', 'C', 'G']);
    expect(Arr.from(s)).toEqual(['E', 'C', 'G']);
    expect(s.delete('C')).toBe(true);
    expect(s.size).toBe(2);
    expect(Arr.from(s.values())).toEqual(['E', 'G']);
    expect(Arr.from(s, (item: string, idx: number) => `${idx}:${item}`)).toEqual(['0:E', '1:G']);
    const visitedSet: string[] = [];
    s.forEach((v: string) => visitedSet.push(v));
    expect(visitedSet).toEqual(['E', 'G']);
    s.clear();
    expect(s.size).toBe(0);

    // Insertion-ordered Map + Array.from support
    const m = new FakeMap<string, number>();
    m.set('first', 1).set('second', 2).set('first', 10);
    expect(m.size).toBe(2);
    expect(m.get('first')).toBe(10);
    expect(m.has('second')).toBe(true);
    expect(m._keys).toEqual(['first', 'second']);
    expect(m._vals).toEqual([10, 2]);
    expect(Arr.from(m)).toEqual([
      ['first', 10],
      ['second', 2],
    ]);
    expect(Arr.from(m.keys())).toEqual(['first', 'second']);
    expect(Arr.from(m.values())).toEqual([10, 2]);
    const visitedMap: Array<[string, number]> = [];
    m.forEach((v: number, k: string) => visitedMap.push([k, v]));
    expect(visitedMap).toEqual([
      ['first', 10],
      ['second', 2],
    ]);
    expect(m.delete('first')).toBe(true);
    expect(m.size).toBe(1);
    m.clear();
    expect(m.size).toBe(0);

    // SameValueZero NaN key equality
    const nanMap = new FakeMap<number, string>();
    nanMap.set(Number.NaN, 'nan-val');
    expect(nanMap.has(Number.NaN)).toBe(true);
    expect(nanMap.get(Number.NaN)).toBe('nan-val');

    // Idempotent second install keeps existing references intact
    const installedAssign = Obj.assign;
    const installedMap = fakeGlobal.Map;
    installEs5Polyfills(fakeGlobal);
    expect(Obj.assign).toBe(installedAssign);
    expect(fakeGlobal.Map).toBe(installedMap);
  });
});

describe('mgraphicsRenderer', () => {
  const lattice = buildTonnetzLattice();

  it.each([
    { width: 860, height: 640 },
    { width: 640, height: 500 },
  ])(
    'renders all 52 triangles, 37 nodes, path badges, and non-overlapping UI hit regions at $width×$height without text_extents',
    ({ width, height }) => {
      const controller = new M4lController(lattice);
      const state = controller.getState();
      const { mg, record } = createStrictSpyMgraphics();
      const regionsOut: UiHitRegion[] = [];

      const result = renderM4lLattice(mg, state, width, height, regionsOut);

      expect(record.textExtentsCalls).toBe(0);
      expect(record.textMeasureCalls.length).toBeGreaterThan(80);
      expect(result.regions).toEqual(regionsOut);
      expect(result.regions.length).toBeGreaterThan(25);

      // All 52 triangles drawn
      const transform = computeViewportTransform(lattice, width, height);
      for (const tri of lattice.triangles) {
        const expectedVerts = tri.vertices.map((v) => latticeToScreen(v.x, v.y, transform));
        const drawn = record.polygons.some((p) =>
          matchesPolygonVertices(p.vertices, expectedVerts)
        );
        expect(drawn, `Missing triangle ${tri.id}`).toBe(true);
      }

      // All 37 pitch nodes drawn as full circles via arc
      const fullCircles = record.arcs.filter(
        (a) => Math.abs(a.angle2 - a.angle1) >= Math.PI * 1.9
      );
      for (const node of lattice.nodes) {
        const pos = latticeToScreen(node.x, node.y, transform);
        const drawn = fullCircles.some(
          (c) => Math.hypot(c.xc - pos.x, c.yc - pos.y) < 1.0 && c.radius >= 8
        );
        expect(drawn, `Missing pitch node ${node.id}`).toBe(true);
      }

      // Verify C node label centering uses text_measure([width, height])
      const originNode = lattice.nodeById.get('n:0,0')!;
      const originPos = latticeToScreen(originNode.x, originNode.y, transform);
      const cText = record.texts.find(
        (t) =>
          t.text === 'C' &&
          Math.abs(t.y - originPos.y) < 12 &&
          Math.abs(t.x - (originPos.x - 3.5)) < 1.5
      );
      expect(cText).toBeDefined();

      // Harmonic path lines & numbered step badges drawn when progression has steps
      expect(record.polylines.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < state.progression.steps.length; i++) {
        const stepLabel = String(i + 1);
        expect(record.texts.some((t) => t.text === stepLabel)).toBe(true);
      }

      // Regions: no area collapse, inside bounds, pairwise non-overlapping, round-trip via findHitRegion
      for (const region of result.regions) {
        expect(region.width).toBeGreaterThan(0);
        expect(region.height).toBeGreaterThan(0);
        expect(region.x).toBeGreaterThanOrEqual(0);
        expect(region.y).toBeGreaterThanOrEqual(0);
        expect(region.x + region.width).toBeLessThanOrEqual(width);
        expect(region.y + region.height).toBeLessThanOrEqual(height);

        const hit = findHitRegion(
          region.x + region.width / 2,
          region.y + region.height / 2,
          result.regions
        );
        expect(hit?.id).toBe(region.id);
      }

      for (let i = 0; i < result.regions.length; i++) {
        for (let j = i + 1; j < result.regions.length; j++) {
          expect(
            regionsOverlap(result.regions[i], result.regions[j]),
            `Regions ${result.regions[i].id} and ${result.regions[j].id} overlap`
          ).toBe(false);
        }
      }

      // Required top header controls
      const expectedTopActions: UiActionHit['kind'][] = [
        'add_chord',
        'audition',
        'clear_selection',
        'toggle_play',
        'toggle_loop',
        'toggle_sync',
        'create_clip',
        'panic',
        'cycle_preset',
      ];
      for (const kind of expectedTopActions) {
        expect(
          result.regions.some((r) => r.action.kind === kind),
          `Missing top control ${kind}`
        ).toBe(true);
      }

      // Required bottom strip controls: Clear All + per-step select/beats/left/right/dup/remove
      expect(
        result.regions.some((r) => r.action.kind === 'clear_progression')
      ).toBe(true);
      for (let idx = 0; idx < state.progression.steps.length; idx++) {
        expect(
          result.regions.some(
            (r) => r.action.kind === 'select_step' && r.action.stepIndex === idx
          )
        ).toBe(true);
        expect(
          result.regions.some(
            (r) => r.action.kind === 'cycle_step_beats' && r.action.stepIndex === idx
          )
        ).toBe(true);
        expect(
          result.regions.some(
            (r) =>
              r.action.kind === 'move_step' &&
              r.action.stepIndex === idx &&
              r.action.direction === -1
          )
        ).toBe(true);
        expect(
          result.regions.some(
            (r) =>
              r.action.kind === 'move_step' &&
              r.action.stepIndex === idx &&
              r.action.direction === 1
          )
        ).toBe(true);
        expect(
          result.regions.some(
            (r) => r.action.kind === 'duplicate_step' && r.action.stepIndex === idx
          )
        ).toBe(true);
        expect(
          result.regions.some(
            (r) => r.action.kind === 'remove_step' && r.action.stepIndex === idx
          )
        ).toBe(true);
      }
    }
  );

  it('highlights gold bass-anchor triangle stroke and root vertex halo for multi-target Cmaj7/E', () => {
    const controller = new M4lController(lattice);
    controller.setShiftHeld(true);
    controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' }); // Em (bass E)
    controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // C -> Cmaj7/E
    controller.setShiftHeld(false);

    const state = controller.getState();
    expect(state.activeChord.label).toBe('Cmaj7/E');

    const { mg, record } = createStrictSpyMgraphics();
    const width = 860;
    const height = 640;
    renderM4lLattice(mg, state, width, height);

    const transform = computeViewportTransform(lattice, width, height);
    const emTri = lattice.triangleById.get('t:0,1:m')!;
    const emVerts = emTri.vertices.map((v) => latticeToScreen(v.x, v.y, transform));
    const emGoldStroke = record.polygons.find(
      (p) => matchesPolygonVertices(p.vertices, emVerts) && isGoldColor(p.strokeRgba)
    );
    expect(emGoldStroke).toBeDefined();

    const cTri = lattice.triangleById.get('t:0,0:M')!;
    const cVerts = cTri.vertices.map((v) => latticeToScreen(v.x, v.y, transform));
    const cPoly = record.polygons.find((p) => matchesPolygonVertices(p.vertices, cVerts));
    expect(cPoly).toBeDefined();
    expect(isGoldColor(cPoly?.strokeRgba ?? null)).toBe(false);

    // Bass root vertex n:0,1 gets an outer gold halo ring
    const eRoot = lattice.nodeById.get('n:0,1')!;
    const eScreen = latticeToScreen(eRoot.x, eRoot.y, transform);
    const matchingCircles = record.arcs.filter(
      (a) =>
        Math.hypot(a.xc - eScreen.x, a.yc - eScreen.y) < 1.0 &&
        Math.abs(a.angle2 - a.angle1) >= Math.PI * 1.9
    );
    const goldHalo = matchingCircles.find(
      (a) => isGoldColor(a.strokeRgba) && a.radius > 16
    );
    expect(goldHalo).toBeDefined();
  });

  it('renders Shift staging pill, active playing highlights, and empty progression safely without text_extents', () => {
    const controller = new M4lController(lattice);
    controller.setShiftHeld(true);
    controller.onLivePlaying(true);
    controller.onLiveBeat(0);

    const activeState = controller.getState();
    expect(activeState.shiftHeld).toBe(true);
    expect(activeState.playingStepIndex).toBe(0);

    const { mg, record } = createStrictSpyMgraphics();
    const res = renderM4lLattice(mg, activeState, 640, 500);
    expect(record.textExtentsCalls).toBe(0);
    expect(
      record.texts.some((t) => t.text.toLowerCase().includes('shift held'))
    ).toBe(true);
    expect(res.regions.length).toBeGreaterThan(25);

    // Every labeled header button fits within its button width under text_measure [len*7, 12]
    for (const region of res.regions) {
      if (region.label && region.y < 56) {
        expect(region.width).toBeGreaterThanOrEqual(region.label.length * 7);
      }
    }

    // Empty progression renders cleanly without step cards or path lines
    controller.clearProgression();
    const emptySpy = createStrictSpyMgraphics();
    const emptyRes = renderM4lLattice(emptySpy.mg, controller.getState(), 640, 500);
    expect(emptySpy.record.textExtentsCalls).toBe(0);
    expect(emptySpy.record.polylines).toHaveLength(0);
    expect(emptyRes.regions.some((r) => r.action.kind === 'clear_progression')).toBe(true);
    expect(emptyRes.regions.some((r) => r.action.kind === 'select_step')).toBe(false);
  });
});

describe('uiEntry and lomEntry', () => {
  it('exposes __TonnetzM4lUi bridge, emits exact Max route messages, and handles audition release tasks', () => {
    const { mg } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    const scheduledTasks: Array<{ fn: () => void; delayMs: number; cancelled: boolean }> = [];
    let redrawCount = 0;

    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      getSize: () => [860, 640],
      scheduleTask: (fn, delayMs): TonnetzTaskHandle => {
        const entry = { fn, delayMs, cancelled: false };
        scheduledTasks.push(entry);
        return {
          cancel() {
            entry.cancelled = true;
          },
        };
      },
      cancelTask: (handle) => {
        handle.cancel?.();
      },
      redraw: () => {
        redrawCount += 1;
      },
    });

    const g = globalThis as Record<string, unknown>;
    expect(g.__TonnetzM4lUi).toBeDefined();

    bridge.paint();
    expect(bridge.getRegions().length).toBeGreaterThan(25);

    // Click C major triangle on lattice
    outletMessages.length = 0;
    const lattice = bridge.getController().getLattice();
    const transform = computeViewportTransform(lattice, 860, 640);
    const cTri = lattice.triangleById.get('t:0,0:M')!;
    const cPos = latticeToScreen(cTri.centroid.x, cTri.centroid.y, transform);
    bridge.onclick(cPos.x, cPos.y);

    expect(outletMessages).toContainEqual([0, ['note', 60, 96]]);
    expect(outletMessages).toContainEqual([0, ['note', 64, 96]]);
    expect(outletMessages).toContainEqual([0, ['note', 67, 96]]);
    expect(outletMessages).toContainEqual([0, ['chord_out', 'set', 'C']]);
    expect(scheduledTasks).toHaveLength(1);
    expect(scheduledTasks[0].delayMs).toBe(900);

    // Firing scheduled task releases audition notes
    outletMessages.length = 0;
    scheduledTasks[0].fn();
    expect(outletMessages).toContainEqual([0, ['note', 60, 0]]);
    expect(outletMessages).toContainEqual([0, ['note', 64, 0]]);
    expect(outletMessages).toContainEqual([0, ['note', 67, 0]]);

    // Octave tab index (0..2) <-> octave (-1..+1), velocity, loop, sync, standalone play, bpm
    outletMessages.length = 0;
    bridge.cmd_octave(0); // -1
    expect(outletMessages).toContainEqual([0, ['oct_out', 'set', 0]]);
    expect(outletMessages.some(([o, m]) => o === 0 && Array.isArray(m) && m[0] === 'state_out')).toBe(true);

    outletMessages.length = 0;
    bridge.cmd_velocity(112);
    expect(outletMessages).toContainEqual([0, ['vel_out', 'set', 112]]);

    outletMessages.length = 0;
    bridge.cmd_loop(0);
    expect(outletMessages).toContainEqual([0, ['loop_out', 'set', 0]]);

    outletMessages.length = 0;
    bridge.cmd_sync(0);
    expect(outletMessages).toContainEqual([0, ['sync_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['metro_out', 0]]);

    outletMessages.length = 0;
    bridge.live_tempo(120);
    bridge.cmd_play(1);
    expect(outletMessages).toContainEqual([0, ['bpm_out', 120]]);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 1]]);
    expect(outletMessages).toContainEqual([0, ['metro_ms', 500]]);
    expect(outletMessages).toContainEqual([0, ['metro_out', 1]]);

    // Create clip emits serialized clip_create payload
    outletMessages.length = 0;
    bridge.cmd_create_clip();
    const clipMsg = outletMessages.find(
      ([, msg]) => Array.isArray(msg) && msg[0] === 'clip_create'
    );
    expect(clipMsg).toBeDefined();
    if (clipMsg && Array.isArray(clipMsg[1])) {
      const parsed = JSON.parse(String(clipMsg[1][1])) as {
        clipName: string;
        totalBeats: number;
        notes: unknown[];
      };
      expect(parsed.clipName).toBe(STARTER_PRESETS[0].name);
      expect(parsed.totalBeats).toBe(8);
      expect(parsed.notes.length).toBeGreaterThan(0);
    }

    // Panic cancels pending audition task and emits panic flush
    bridge.onclick(cPos.x, cPos.y);
    const activeTask = scheduledTasks[scheduledTasks.length - 1];
    outletMessages.length = 0;
    bridge.cmd_panic();
    expect(activeTask.cancelled).toBe(true);
    expect(outletMessages).toContainEqual([0, ['panic', 1]]);
    expect(redrawCount).toBeGreaterThan(0);

    // Restore serialized state
    const saved = encodeM4lState({
      version: 1,
      progression: {
        id: 'saved-1',
        name: 'Saved Set',
        bpm: 105,
        octave: 1,
        steps: [
          {
            id: 's0',
            beats: 2,
            targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
          },
        ],
      },
      velocity: 88,
      loop: true,
      transportSync: true,
    });
    outletMessages.length = 0;
    bridge.restore_state(saved);
    expect(outletMessages).toContainEqual([0, ['oct_out', 'set', 2]]);
    expect(outletMessages).toContainEqual([0, ['vel_out', 'set', 88]]);
    expect(outletMessages).toContainEqual([0, ['sync_out', 'set', 1]]);

    // Shift staging via Max bridge + ondblclick quick-add + cancel_audition_release token guard
    outletMessages.length = 0;
    const emTri = lattice.triangleById.get('t:0,1:m')!;
    const emPos = latticeToScreen(emTri.centroid.x, emTri.centroid.y, transform);
    bridge.shift(1);
    bridge.onclick(emPos.x, emPos.y);
    bridge.onclick(cPos.x, cPos.y);
    expect(outletMessages.some(([, m]) => Array.isArray(m) && m[0] === 'note')).toBe(false);
    bridge.shift(0);
    expect(outletMessages).toContainEqual([0, ['chord_out', 'set', 'Cmaj7/E']]);
    expect(outletMessages).toContainEqual([0, ['note', 76, 88]]);

    const cancelledTask = scheduledTasks[scheduledTasks.length - 1];
    bridge.cancel_audition_release();
    expect(cancelledTask.cancelled).toBe(true);
    outletMessages.length = 0;
    cancelledTask.fn(); // stale callback must be ignored
    expect(outletMessages).toEqual([]);

    // Double-click quick-add & synced Live playback (at octave +1)
    bridge.ondblclick(cPos.x, cPos.y);
    expect(bridge.getState().progression.steps).toHaveLength(2);
    outletMessages.length = 0;
    bridge.live_playing(1);
    bridge.live_beat(0);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 1]]);
    expect(outletMessages).toContainEqual([0, ['note', 72, 88]]);
    bridge.live_playing(0);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 0]]);

    // Standalone beat_tick when Sync is OFF
    bridge.cmd_sync(0);
    bridge.cmd_play(1);
    outletMessages.length = 0;
    bridge.beat_tick();
    expect(outletMessages).toContainEqual([0, ['note', 72, 88]]);

    // Degrades gracefully when scheduleTask / mgraphics are omitted
    const headlessCalls: Array<[number, unknown]> = [];
    const headlessBridge = createTonnetzUiBridge({
      outlet: (idx, msg) => headlessCalls.push([idx, msg]),
    });
    headlessBridge.onresize(640, 500);
    headlessBridge.cmd_add();
    expect(headlessCalls.some(([, m]) => Array.isArray(m) && m[0] === 'state_out')).toBe(true);
  });

  it('exposes __TonnetzM4lLom bridge creating Live MIDI clips and emitting status messages', () => {
    const outletMessages: Array<[number, unknown]> = [];
    const createClipSpy = vi.fn();
    const addNewNotesSpy = vi.fn();
    const setNameSpy = vi.fn();

    const lom = createTonnetzLomBridge({
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      createLiveApi: (path: string) => {
        if (path === 'this_device canonical_parent') {
          return {
            id: 10,
            path,
            unquotedpath: path,
            get: (prop: string) => (prop === 'has_midi_input' ? [1] : [0]),
            getcount: (prop: string) => (prop === 'clip_slots' ? 2 : 0),
            set: () => {},
            call: () => {},
          };
        }
        if (path === 'this_device canonical_parent clip_slots 0') {
          return {
            id: 20,
            path,
            unquotedpath: path,
            get: () => [0],
            getcount: () => 0,
            set: () => {},
            call: (method: string, arg: unknown) => {
              if (method === 'create_clip') createClipSpy(arg);
            },
          };
        }
        if (path === 'this_device canonical_parent clip_slots 0 clip') {
          return {
            id: 30,
            path,
            unquotedpath: path,
            get: () => [0],
            getcount: () => 0,
            set: setNameSpy,
            call: (method: string, arg: unknown) => {
              if (method === 'add_new_notes') addNewNotesSpy(arg);
            },
          };
        }
        return {
          id: 0,
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: () => {},
        };
      },
    });

    const g = globalThis as Record<string, unknown>;
    expect(g.__TonnetzM4lLom).toBeDefined();

    const result = lom.create_clip_json(
      JSON.stringify({
        clipName: 'LOM Test',
        totalBeats: 2,
        notes: [
          { pitch: 60, startBeat: 0, durationBeats: 2, velocity: 96 },
          { pitch: 64, startBeat: 0, durationBeats: 2, velocity: 96 },
        ],
      })
    );

    expect(result.ok).toBe(true);
    expect(createClipSpy).toHaveBeenCalledWith(2);
    expect(setNameSpy).toHaveBeenCalledWith('name', 'LOM Test');
    expect(addNewNotesSpy).toHaveBeenCalledTimes(1);
    expect(outletMessages).toEqual([[0, ['status', result.message]]]);

    // Malformed JSON handles failure cleanly without throwing
    outletMessages.length = 0;
    const badResult = lom.create_clip_json('{not-valid-json');
    expect(badResult.ok).toBe(false);
    expect(outletMessages).toEqual([[0, ['status', badResult.message]]]);
  });
});
