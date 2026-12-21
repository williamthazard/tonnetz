import { describe, expect, it, vi } from 'vitest';
import { encodeM4lState } from '../midi/progressionCodec';
import { STARTER_PRESETS } from '../music/presets';
import { buildTonnetzLattice, voiceMelodyNote } from '../music/tonnetz';
import { installEs5Polyfills } from './es5Polyfills';
import {
  computeM4lPaneLayout,
  computeViewportTransform,
  findHitRegion,
  latticeToScreen,
  melodyNoteToRect,
  type UiActionHit,
  type UiHitRegion,
} from './hitTest';
import { createTonnetzLomBridge } from './lomEntry';
import { M4lController } from './m4lController';
import {
  computeM4lLayoutRegions,
  renderM4lLattice,
  type MgraphicsLike,
} from './mgraphicsRenderer';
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

interface RecordedTextMeasure {
  text: string;
  fontSize: number;
  fontFace: string | null;
}

interface SpyMgraphicsRecord {
  initCalls: number;
  textExtentsCalls: number;
  textMeasureCalls: string[];
  textMeasureEvents: RecordedTextMeasure[];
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
    textMeasureEvents: [],
    polygons: [],
    arcs: [],
    rectangles: [],
    polylines: [],
    texts: [],
  };

  let currentRgba: [number, number, number, number] = [1, 1, 1, 1];
  let currentLineWidth = 1;
  let currentFontSize = 12;
  let currentFontFace: string | null = null;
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
    select_font_face(family: string, _slant?: string, _weight?: string): void {
      currentFontFace = family;
    },
    set_font_size(size: number): void {
      currentFontSize = size;
    },
    text_measure(text: string): [number, number] {
      record.textMeasureCalls.push(text);
      record.textMeasureEvents.push({
        text,
        fontSize: currentFontSize,
        fontFace: currentFontFace,
      });
      return [text.length * currentFontSize * 0.6, Math.max(10, currentFontSize * 1.1)];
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

    // SameValueZero NaN key equality, -0 === +0 equality, and '1' !== 1 strict typing
    const nanMap = new FakeMap<unknown, string>();
    nanMap.set(Number.NaN, 'nan-val');
    expect(nanMap.has(Number.NaN)).toBe(true);
    expect(nanMap.get(Number.NaN)).toBe('nan-val');

    nanMap.set(-0, 'neg-zero');
    expect(nanMap.has(0)).toBe(true);
    expect(nanMap.get(0)).toBe('neg-zero');
    nanMap.set(0, 'pos-zero');
    expect(nanMap.has(-0)).toBe(true);
    expect(nanMap.get(-0)).toBe('pos-zero');
    nanMap.set('1', 'str-one').set(1, 'num-one');
    expect(nanMap.get('1')).toBe('str-one');
    expect(nanMap.get(1)).toBe('num-one');

    const sameValueSet = new FakeSet<unknown>([-0, '1', 1]);
    expect(sameValueSet.size).toBe(3);
    expect(sameValueSet.has(0)).toBe(true);
    expect(sameValueSet.has(-0)).toBe(true);
    sameValueSet.add(0);
    expect(sameValueSet.size).toBe(3);
    expect(sameValueSet.has('1')).toBe(true);
    expect(sameValueSet.has(1)).toBe(true);

    // Non-enumerability of polyfilled Array.prototype.* and String.prototype.startsWith in for..in
    const fakeArrayInstance = Object.create(Arr.prototype) as Record<string, unknown>;
    fakeArrayInstance[0] = 'C';
    fakeArrayInstance[1] = 'G';
    const arrayForInKeys: string[] = [];
    for (const key in fakeArrayInstance) {
      arrayForInKeys.push(key);
    }
    expect(arrayForInKeys).toEqual(['0', '1']);

    const fakeStringInstance = Object.create(Str.prototype) as Record<string, unknown>;
    fakeStringInstance.tag = 'ok';
    const stringForInKeys: string[] = [];
    for (const key in fakeStringInstance) {
      stringForInKeys.push(key);
    }
    expect(stringForInKeys).toEqual(['tag']);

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

      // Verify C node label centering uses dynamic text_measure([width, height])
      const originNode = lattice.nodeById.get('n:0,0')!;
      const originPos = latticeToScreen(originNode.x, originNode.y, transform);
      const cText = record.texts.find(
        (t) =>
          t.text === 'C' &&
          Math.abs(t.y - originPos.y) < 12 &&
          Math.abs(t.x - (originPos.x - (t.fontSize * 0.6) / 2)) < 0.05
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

  it('sets font face and exact font size before fitTextToWidth text_measure for buttons and step card labels', () => {
    const controller = new M4lController(lattice);
    controller.clearProgression();
    for (let i = 0; i < 5; i++) {
      controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    }
    // 6th step: Em + C -> Cmaj7/E; clear active selection so header does not render Cmaj7/E
    controller.setShiftHeld(true);
    controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
    controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    controller.setShiftHeld(false);
    controller.addActiveChord();
    controller.clearSelection();

    const state = controller.getState();
    const { mg, record } = createStrictSpyMgraphics();
    renderM4lLattice(mg, state, 640, 500);

    // Every text_measure call must have a fontFace selected
    expect(record.textMeasureEvents.every((ev) => ev.fontFace === 'Arial')).toBe(true);

    // Clear All button renders at fontSize 10.5 after 11pt stripTitle — first text_measure must already be 10.5
    const clearAllMeasures = record.textMeasureEvents.filter((ev) => ev.text === 'Clear All');
    expect(clearAllMeasures.length).toBeGreaterThan(0);
    expect(clearAllMeasures.every((ev) => ev.fontSize === 10.5)).toBe(true);

    // Step card buttons must measure at their exact font sizes
    const removeMeasures = record.textMeasureEvents.filter((ev) => ev.text === '×');
    expect(removeMeasures.length).toBeGreaterThan(0);
    expect(removeMeasures.every((ev) => ev.fontSize === 10.5)).toBe(true);

    const dupMeasures = record.textMeasureEvents.filter((ev) => ev.text === '+1');
    expect(dupMeasures.length).toBeGreaterThan(0);
    expect(dupMeasures.every((ev) => ev.fontSize === 9.5)).toBe(true);

    const arrowMeasures = record.textMeasureEvents.filter(
      (ev) => ev.text === '←' || ev.text === '→'
    );
    expect(arrowMeasures.length).toBeGreaterThan(0);
    expect(arrowMeasures.every((ev) => ev.fontSize === 10)).toBe(true);

    // Step card chord label (Cmaj7/E) must measure at 11.5 (not stale 10.5 from removeRegion)
    const chordCardMeasures = record.textMeasureEvents.filter((ev) => ev.text === 'Cmaj7/E');
    expect(chordCardMeasures.length).toBeGreaterThan(0);
    expect(chordCardMeasures.every((ev) => ev.fontSize === 11.5)).toBe(true);
  });

  it('paginates > 6 step progressions cleanly while stopped, clamps scrollOffset, and avoids region overlaps', () => {
    const controller = new M4lController(lattice);
    // Starter preset has 4 steps; add 4 more -> 8 steps total
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // #5 C
    controller.quickAddTarget({ kind: 'triangle', u: -1, v: 0, quality: 'M' }); // #6 F
    controller.quickAddTarget({ kind: 'triangle', u: 1, v: 0, quality: 'M' }); // #7 G
    controller.quickAddTarget({ kind: 'triangle', u: -1, v: 1, quality: 'm' }); // #8 Am
    const state8 = controller.getState();
    expect(state8.progression.steps).toHaveLength(8);
    expect(state8.playingStepIndex).toBeNull();

    // At 640×500 (maxVisible = 6): scrollOffset=0 shows steps 0..5 + '<' / '>' controls + range indicator
    const page0Spy = createStrictSpyMgraphics();
    const page0 = renderM4lLattice(page0Spy.mg, state8, 640, 500, undefined, lattice, 0);
    expect(page0.regions.some((r) => r.action.kind === 'scroll_steps_prev')).toBe(true);
    expect(page0.regions.some((r) => r.action.kind === 'scroll_steps_next')).toBe(true);
    expect(page0Spy.record.texts.some((t) => t.text.includes('1–6/8'))).toBe(true);

    const visibleStepIndices0 = page0.regions
      .filter((r): r is UiHitRegion & { action: { kind: 'select_step'; stepIndex: number } } =>
        r.action.kind === 'select_step'
      )
      .map((r) => r.action.stepIndex);
    expect(visibleStepIndices0).toEqual([0, 1, 2, 3, 4, 5]);

    for (let i = 0; i < page0.regions.length; i++) {
      expect(page0.regions[i].x + page0.regions[i].width).toBeLessThanOrEqual(640);
      expect(page0.regions[i].y + page0.regions[i].height).toBeLessThanOrEqual(500);
      for (let j = i + 1; j < page0.regions.length; j++) {
        expect(
          regionsOverlap(page0.regions[i], page0.regions[j]),
          `Regions ${page0.regions[i].id} and ${page0.regions[j].id} overlap at 640×500`
        ).toBe(false);
      }
    }

    // Explicit scrollOffset=2 (and out-of-range scrollOffset=99 clamped to 2) reveals steps 2..7 while stopped
    const pageEndSpy = createStrictSpyMgraphics();
    const pageEnd = renderM4lLattice(pageEndSpy.mg, state8, 640, 500, undefined, lattice, 99);
    const visibleStepIndicesEnd = pageEnd.regions
      .filter((r): r is UiHitRegion & { action: { kind: 'select_step'; stepIndex: number } } =>
        r.action.kind === 'select_step'
      )
      .map((r) => r.action.stepIndex);
    expect(visibleStepIndicesEnd).toEqual([2, 3, 4, 5, 6, 7]);
    expect(pageEndSpy.record.texts.some((t) => t.text.includes('3–8/8'))).toBe(true);

    // computeM4lLayoutRegions also honors explicit scrollOffset directly
    const computedRegionsEnd = computeM4lLayoutRegions(state8, 640, 500, lattice, 2);
    expect(
      computedRegionsEnd
        .filter((r): r is UiHitRegion & { action: { kind: 'select_step'; stepIndex: number } } =>
          r.action.kind === 'select_step'
        )
        .map((r) => r.action.stepIndex)
    ).toEqual([2, 3, 4, 5, 6, 7]);

    // Negative scrollOffset clamps to 0
    const negSpy = createStrictSpyMgraphics();
    const negPage = renderM4lLattice(negSpy.mg, state8, 640, 500, undefined, lattice, -4);
    const negIndices = negPage.regions
      .filter((r): r is UiHitRegion & { action: { kind: 'select_step'; stepIndex: number } } =>
        r.action.kind === 'select_step'
      )
      .map((r) => r.action.stepIndex);
    expect(negIndices).toEqual([0, 1, 2, 3, 4, 5]);

    // While playing step 7 (index 7), renderer centers/keeps step 7 visible regardless of scrollOffset=0
    controller.setTransportSync(false);
    controller.toggleStandalonePlay();
    // 14 beats brings us to step 7 (each of 8 steps is 2b -> beats 14..15 is step index 7)
    for (let b = 0; b < 15; b++) {
      controller.onLocalBeatTick(1);
    }
    const playingState = controller.getState();
    expect(playingState.playingStepIndex).toBe(7);
    const playingSpy = createStrictSpyMgraphics();
    const playingRes = renderM4lLattice(playingSpy.mg, playingState, 640, 500, undefined, lattice, 0);
    expect(
      playingRes.regions.some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 7)
    ).toBe(true);

    // At 860×640 (maxVisible = 9), add 3 more steps (11 total) -> non-overlapping paging controls + range
    controller.toggleStandalonePlay();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'm' });
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
    controller.quickAddTarget({ kind: 'triangle', u: 1, v: 0, quality: 'm' });
    const state11 = controller.getState();
    expect(state11.progression.steps).toHaveLength(11);
    const wideSpy = createStrictSpyMgraphics();
    const widePage = renderM4lLattice(wideSpy.mg, state11, 860, 640, undefined, lattice, 2);
    expect(widePage.regions.some((r) => r.action.kind === 'scroll_steps_prev')).toBe(true);
    expect(widePage.regions.some((r) => r.action.kind === 'scroll_steps_next')).toBe(true);
    expect(wideSpy.record.texts.some((t) => t.text.includes('3–11/11'))).toBe(true);
    for (let i = 0; i < widePage.regions.length; i++) {
      for (let j = i + 1; j < widePage.regions.length; j++) {
        expect(
          regionsOverlap(widePage.regions[i], widePage.regions[j]),
          `Regions ${widePage.regions[i].id} and ${widePage.regions[j].id} overlap at 860×640`
        ).toBe(false);
      }
    }
  });

  it('preserves small 440×340 dimensions and clamps [320, 4096] instead of snapping back to 860×640', () => {
    const controller = new M4lController(lattice);
    const state = controller.getState();

    const smallSpy = createStrictSpyMgraphics();
    const smallRes = renderM4lLattice(smallSpy.mg, state, 440, 340);
    expect(smallRes.width).toBe(440);
    expect(smallRes.height).toBe(340);
    expect(smallRes.transform.width).toBe(440);
    expect(smallRes.transform.height).toBe(340);
    expect(smallRes.transform.plotHeight).toBeGreaterThan(0);

    for (let i = 0; i < smallRes.regions.length; i++) {
      const r = smallRes.regions[i];
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(440);
      expect(r.y + r.height).toBeLessThanOrEqual(340);
      for (let j = i + 1; j < smallRes.regions.length; j++) {
        expect(regionsOverlap(r, smallRes.regions[j])).toBe(false);
      }
    }

    // Clamps positive dimensions to [320, 4096], defaults only non-positive/non-finite
    const minSpy = createStrictSpyMgraphics();
    const minRes = renderM4lLattice(minSpy.mg, state, 200, 180);
    expect(minRes.width).toBe(320);
    expect(minRes.height).toBe(320);
    for (let i = 0; i < minRes.regions.length; i++) {
      const r = minRes.regions[i];
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(320);
      expect(r.y + r.height).toBeLessThanOrEqual(320);
    }

    const maxSpy = createStrictSpyMgraphics();
    const maxRes = renderM4lLattice(maxSpy.mg, state, 6000, 5000);
    expect(maxRes.width).toBe(4096);
    expect(maxRes.height).toBe(4096);

    const invalidSpy = createStrictSpyMgraphics();
    const invalidRes = renderM4lLattice(invalidSpy.mg, state, 0, Number.NaN);
    expect(invalidRes.width).toBe(860);
    expect(invalidRes.height).toBe(640);
  });

  it.each([
    { viewMode: 'lattice' as const, width: 860, height: 640 },
    { viewMode: 'lattice' as const, width: 640, height: 500 },
    { viewMode: 'lattice' as const, width: 440, height: 340 },
    { viewMode: 'split' as const, width: 860, height: 640 },
    { viewMode: 'split' as const, width: 640, height: 500 },
    { viewMode: 'split' as const, width: 440, height: 340 },
    { viewMode: 'melody' as const, width: 860, height: 640 },
    { viewMode: 'melody' as const, width: 640, height: 500 },
    { viewMode: 'melody' as const, width: 440, height: 340 },
  ])(
    'renders $viewMode view at $width×$height with v2 controls, fractional steppers, and disjoint visual-matched hit regions without text_extents',
    ({ viewMode, width, height }) => {
      const controller = new M4lController(lattice);
      controller.setStepBeats(0, 1.5);
      controller.generateMelody('lyrical', 7);
      const firstNote = controller.getState().melody[0];
      expect(firstNote).toBeDefined();
      controller.selectMelodyNote(firstNote.id);
      controller.setViewMode(viewMode);
      controller.onLivePlaying(true);
      controller.onLiveTick16(3);

      const state = controller.getState();
      const { mg, record } = createStrictSpyMgraphics();
      const regionsOut: UiHitRegion[] = [];

      const res = renderM4lLattice(mg, state, width, height, regionsOut, controller.getLattice(), 0);

      expect(record.textExtentsCalls).toBe(0);
      expect(res.regions).toEqual(regionsOut);

      // Lattice presence vs omission per view mode
      if (viewMode === 'melody') {
        expect(record.polygons).toHaveLength(0);
        expect(record.arcs).toHaveLength(0);
      } else {
        expect(record.polygons.length).toBeGreaterThanOrEqual(52);
        expect(record.arcs.length).toBeGreaterThanOrEqual(37);
      }

      // All hit regions stay inside canvas, have positive size, never overlap, round-trip, and match drawn rectangles
      for (let i = 0; i < res.regions.length; i++) {
        const r = res.regions[i];
        expect(r.width).toBeGreaterThan(0);
        expect(r.height).toBeGreaterThan(0);
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(width);
        expect(r.y + r.height).toBeLessThanOrEqual(height);

        const hit = findHitRegion(r.x + r.width / 2, r.y + r.height / 2, res.regions);
        expect(hit?.id).toBe(r.id);

        if (width >= 640 && r.label && r.y < 56) {
          expect(r.width).toBeGreaterThanOrEqual(r.label.length * 7);
        }

        const matchedRect = record.rectangles.some(
          (drawn) =>
            Math.abs(drawn.x - r.x) < 0.6 &&
            Math.abs(drawn.y - r.y) < 0.6 &&
            Math.abs(drawn.width - r.width) < 0.6 &&
            Math.abs(drawn.height - r.height) < 0.6
        );
        expect(matchedRect, `HitRegion ${r.id} missing matching visual rect`).toBe(true);

        for (let j = i + 1; j < res.regions.length; j++) {
          expect(
            regionsOverlap(r, res.regions[j]),
            `Regions ${r.id} and ${res.regions[j].id} overlap in ${viewMode} @ ${width}x${height}`
          ).toBe(false);
        }
      }

      // Required v2 global controls present in all 3 views
      expect(
        res.regions.some((r) => r.action.kind === 'cycle_transpose' && r.action.direction === -1)
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'cycle_transpose' && r.action.direction === 1)
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_view_mode' && r.action.viewMode === 'lattice')
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_view_mode' && r.action.viewMode === 'split')
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_view_mode' && r.action.viewMode === 'melody')
      ).toBe(true);
      expect(res.regions.some((r) => r.action.kind === 'undo')).toBe(true);
      expect(res.regions.some((r) => r.action.kind === 'redo')).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_entry_mode' && r.action.entryMode === 'chords')
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_entry_mode' && r.action.entryMode === 'melody')
      ).toBe(true);
      expect(res.regions.some((r) => r.action.kind === 'insert_melody_rest')).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_clip_target' && r.action.clipTarget === 'all')
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_clip_target' && r.action.clipTarget === 'chords')
      ).toBe(true);
      expect(
        res.regions.some((r) => r.action.kind === 'set_clip_target' && r.action.clipTarget === 'melody')
      ).toBe(true);
      expect(res.regions.some((r) => r.action.kind === 'toggle_mute_chords')).toBe(true);
      expect(res.regions.some((r) => r.action.kind === 'toggle_mute_melody')).toBe(true);
      expect(
        res.regions.some(
          (r) =>
            r.action.kind === 'adjust_step_beats' &&
            r.action.stepIndex === 0 &&
            r.action.delta === -0.25
        )
      ).toBe(true);
      expect(
        res.regions.some(
          (r) =>
            r.action.kind === 'adjust_step_beats' &&
            r.action.stepIndex === 0 &&
            r.action.delta === 0.25
        )
      ).toBe(true);

      // Melody Roll toolbar regions only in split and melody views
      const hasMelodyGen = res.regions.some((r) => r.action.kind === 'generate_melody');
      if (viewMode === 'lattice') {
        expect(hasMelodyGen).toBe(false);
      } else {
        expect(hasMelodyGen).toBe(true);
        expect(res.regions.some((r) => r.action.kind === 'cycle_melody_style')).toBe(true);
        expect(res.regions.some((r) => r.action.kind === 'cycle_melody_grid')).toBe(true);
        expect(
          res.regions.some(
            (r) => r.action.kind === 'shift_melody_octave' && r.action.delta === -1
          )
        ).toBe(true);
        expect(
          res.regions.some(
            (r) => r.action.kind === 'shift_melody_octave' && r.action.delta === 1
          )
        ).toBe(true);
        expect(res.regions.some((r) => r.action.kind === 'clear_melody')).toBe(true);
        expect(
          res.regions.some((r) => r.action.kind === 'set_melody_duration' && (r.action.delta ?? 0) < 0)
        ).toBe(true);
        expect(
          res.regions.some((r) => r.action.kind === 'set_melody_duration' && (r.action.delta ?? 0) > 0)
        ).toBe(true);
        expect(res.regions.some((r) => r.action.kind === 'remove_melody_note')).toBe(true);
      }
    }
  );

  it.each(['split', 'melody'] as const)(
    'renders transposed G3..F#5 pitch labels, chord-context bands, chord-tone cells, note bars, cursors, and offscreen note indicator in %s view',
    (viewMode) => {
      const controller = new M4lController();
      controller.clearProgression();
      controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // C -> G when transposed
      controller.quickAddTarget({ kind: 'triangle', u: 1, v: 0, quality: 'M' }); // G -> D when transposed
      controller.setStepBeats(0, 0.75);
      controller.setStepBeats(1, 1.25);
      controller.setTranspose(7); // Key G
      controller.toggleMelodyCell(0, 48, 0.5); // Offscreen below C4..B5
      controller.toggleMelodyCell(0.5, 72, 0.75); // C5 -> G4 inside visible window
      controller.setMelodyCursorBeat(1.0);
      controller.onLivePlaying(true);
      controller.onLiveTick16(3); // playheadBeat = 0.75
      controller.setViewMode(viewMode);

      const state = controller.getState();
      const { mg, record } = createStrictSpyMgraphics();
      const gLattice = controller.getLattice();
      const width = 640;
      const height = 500;
      renderM4lLattice(mg, state, width, height, undefined, gLattice);

      expect(record.textExtentsCalls).toBe(0);

      // Transposed step cards & fractional beat badges
      expect(record.texts.some((t) => t.text === 'G')).toBe(true);
      expect(record.texts.some((t) => t.text === 'D')).toBe(true);
      expect(record.texts.some((t) => t.text === '0.75b')).toBe(true);
      expect(record.texts.some((t) => t.text === '1.25b')).toBe(true);

      // Transposed Melody Roll pitch labels G3..F#5
      expect(record.texts.some((t) => t.text === 'G3')).toBe(true);
      expect(record.texts.some((t) => t.text === 'F#5')).toBe(true);

      const paneLayout = computeM4lPaneLayout(gLattice, width, height, viewMode, 2.0, 0.5, 60, 24);
      const grid = paneLayout.melodyGrid!;
      const toolbar = paneLayout.melodyToolbarRect!;

      // Chord-context header band above gridY renders transposed chords
      const bandTexts = record.texts.filter(
        (t) => t.y > toolbar.y + toolbar.height && t.y < grid.gridY && t.x >= grid.gridX - 2
      );
      expect(bandTexts.some((t) => t.text.includes('G'))).toBe(true);
      expect(bandTexts.some((t) => t.text.includes('D'))).toBe(true);

      // Visible note bar aligned with melodyNoteToRect(0.5, 0.75, 72, grid)
      const expectedNoteRect = melodyNoteToRect(0.5, 0.75, 72, grid)!;
      const renderedNoteBar = record.rectangles.find(
        (r) =>
          Math.abs(r.x - expectedNoteRect.x) <= 2 &&
          Math.abs(r.width - expectedNoteRect.width) <= 3 &&
          r.y >= expectedNoteRect.y - 1 &&
          r.y <= expectedNoteRect.y + expectedNoteRect.height
      );
      expect(renderedNoteBar).toBeDefined();

      // Chord-tone/root shaded rectangles inside grid
      const shadedCells = record.rectangles.filter(
        (r) =>
          r.x >= grid.gridX - 0.5 &&
          r.x + r.width <= grid.gridX + grid.gridWidth + 0.5 &&
          r.y >= grid.gridY - 0.5 &&
          r.y + r.height <= grid.gridY + grid.gridHeight + 0.5 &&
          r.width > 10
      );
      expect(shadedCells.length).toBeGreaterThanOrEqual(4);

      // Playhead cursor line (0.75 / 2.0 = 0.375) and entry cursor line (1.0 / 2.0 = 0.5)
      const playX = grid.gridX + (0.75 / 2.0) * grid.gridWidth;
      const cursorX = grid.gridX + (1.0 / 2.0) * grid.gridWidth;
      const hasVerticalLineAt = (targetX: number) =>
        record.polylines.some(
          (line) =>
            line.points.length >= 2 &&
            Math.abs(line.points[0].x - targetX) < 1.0 &&
            Math.abs(line.points[line.points.length - 1].x - targetX) < 1.0 &&
            Math.abs(line.points[0].y - grid.gridY) < 1.0 &&
            Math.abs(line.points[line.points.length - 1].y - (grid.gridY + grid.gridHeight)) < 1.0
        );
      expect(hasVerticalLineAt(playX)).toBe(true);
      expect(hasVerticalLineAt(cursorX)).toBe(true);

      // Offscreen note indicator shown in toolbar
      expect(
        record.texts.some(
          (t) =>
            t.y >= toolbar.y &&
            t.y <= toolbar.y + toolbar.height + 4 &&
            (t.text.includes('off') || t.text.includes('▼1'))
        )
      ).toBe(true);
    }
  );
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
    expect(Object.prototype.hasOwnProperty.call(g, '__TonnetzM4lUi')).toBe(false);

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
    expect(outletMessages).toContainEqual([0, ['metro_ms', 125]]);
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
    expect(Object.prototype.hasOwnProperty.call(g, '__TonnetzM4lLom')).toBe(false);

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

  it('isolates queued payloads across independent createTonnetzLomBridge instances and flushes to explicit live.path track id', () => {
    const leadOutlets: Array<[number, unknown]> = [];
    const bassOutlets: Array<[number, unknown]> = [];
    const leadCreatedClips: number[] = [];
    const bassCreatedClips: number[] = [];
    const leadAddedNotes: unknown[] = [];

    const makeTrackApiFactory = (
      expectedTrackId: number,
      onCreate: (len: number) => void,
      onNotes: (dict: unknown) => void
    ) => {
      let slotCreated = false;
      return (apiPath: string) => {
        if (apiPath === `id ${expectedTrackId}`) {
          return {
            id: expectedTrackId,
            unquotedpath: `live_set tracks ${expectedTrackId}`,
            get: (prop: string) => (prop === 'has_midi_input' ? [1] : [0]),
            getcount: (prop: string) => (prop === 'clip_slots' ? 1 : 0),
            set: () => {},
            call: () => {},
          };
        }
        if (apiPath === `live_set tracks ${expectedTrackId} clip_slots 0`) {
          return {
            id: expectedTrackId * 10 + 1,
            unquotedpath: apiPath,
            get: () => [slotCreated ? 1 : 0],
            getcount: () => 0,
            set: () => {},
            call: (m: string, arg: unknown) => {
              if (m === 'create_clip') {
                slotCreated = true;
                onCreate(Number(arg));
              }
            },
          };
        }
        if (apiPath === `live_set tracks ${expectedTrackId} clip_slots 0 clip`) {
          return {
            id: expectedTrackId * 10 + 2,
            unquotedpath: apiPath,
            get: () => [0],
            getcount: () => 0,
            set: () => {},
            call: (m: string, arg: unknown) => {
              if (m === 'add_new_notes') onNotes(arg);
            },
          };
        }
        return { id: 0, get: () => [0], getcount: () => 0, set: () => {}, call: () => {} };
      };
    };

    const leadBridge = createTonnetzLomBridge({
      outlet: (idx, msg) => leadOutlets.push([idx, msg]),
      createLiveApi: makeTrackApiFactory(
        101,
        (len) => leadCreatedClips.push(len),
        (dict) => leadAddedNotes.push(dict)
      ),
    });
    const bassBridge = createTonnetzLomBridge({
      outlet: (idx, msg) => bassOutlets.push([idx, msg]),
      createLiveApi: makeTrackApiFactory(
        202,
        (len) => bassCreatedClips.push(len),
        () => {}
      ),
    });

    leadBridge.queue_clip_json(
      JSON.stringify({
        clipName: 'Lead Melody Clip',
        totalBeats: 3.5,
        clipTarget: 'melody',
        notes: [{ pitch: 76, startBeat: 0.5, durationBeats: 1.5, velocity: 100 }],
      })
    );

    // Flushing Bass (empty queue) must be a no-op and must not consume Lead's queue
    expect(bassBridge.flush_clip_for_track('id', 202)).toBeNull();
    expect(bassCreatedClips).toEqual([]);
    expect(bassOutlets).toEqual([]);

    const flushRes = leadBridge.flush_clip_for_track('id', 101);
    expect(flushRes?.ok).toBe(true);
    expect(leadCreatedClips).toEqual([3.5]);
    expect(leadAddedNotes).toHaveLength(1);
    expect(leadOutlets).toEqual([[0, ['status', flushRes!.message]]]);
    expect(bassCreatedClips).toEqual([]);
    expect(bassOutlets).toEqual([]);

    // Queue is consumed after flush
    expect(leadBridge.flush_clip_for_track('id', 101)).toBeNull();
  });

  it('tracks step strip pagination in uiEntry, auto-scrolls on add/duplicate, and re-clamps on remove/clear/restore', () => {
    const { mg, record } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      initialWidth: 640,
      initialHeight: 500,
    });

    // Build an 8-step progression at 640×500 (maxVisible = 6)
    const lattice = bridge.getController().getLattice();
    const transform = computeViewportTransform(lattice, 640, 500);
    const cPos = latticeToScreen(
      lattice.triangleById.get('t:0,0:M')!.centroid.x,
      lattice.triangleById.get('t:0,0:M')!.centroid.y,
      transform
    );
    bridge.ondblclick(cPos.x, cPos.y); // 5
    bridge.ondblclick(cPos.x, cPos.y); // 6
    bridge.ondblclick(cPos.x, cPos.y); // 7 (auto-scrolled to reveal index 6!)
    bridge.ondblclick(cPos.x, cPos.y); // 8 (auto-scrolled to reveal index 7!)

    expect(bridge.getState().progression.steps).toHaveLength(8);
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 7)
    ).toBe(true);

    // Click '<' (scroll_steps_prev) to return to page 0 (steps 0..5)
    const prevBtn = bridge.getRegions().find((r) => r.action.kind === 'scroll_steps_prev');
    expect(prevBtn).toBeDefined();
    bridge.onclick(prevBtn!.x + prevBtn!.width / 2, prevBtn!.y + prevBtn!.height / 2);
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 0)
    ).toBe(true);
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 7)
    ).toBe(false);

    // Paint should display page 0 range 1–6/8
    record.texts.length = 0;
    bridge.paint();
    expect(record.texts.some((t) => t.text.includes('1–6/8'))).toBe(true);

    // Click '>' (scroll_steps_next) to reveal steps 6 & 7 and make step 8 clickable
    const nextBtn = bridge.getRegions().find((r) => r.action.kind === 'scroll_steps_next');
    expect(nextBtn).toBeDefined();
    bridge.onclick(nextBtn!.x + nextBtn!.width / 2, nextBtn!.y + nextBtn!.height / 2);
    const step8Select = bridge
      .getRegions()
      .find((r) => r.action.kind === 'select_step' && r.action.stepIndex === 7);
    expect(step8Select).toBeDefined();

    // Clicking step 8 selects it cleanly
    outletMessages.length = 0;
    bridge.onclick(step8Select!.x + step8Select!.width / 2, step8Select!.y + step8Select!.height / 2);
    expect(outletMessages).toContainEqual([0, ['chord_out', 'set', 'C']]);

    // Auto-scroll on cmd_add when currently scrolled back to start
    bridge.onclick(prevBtn!.x + prevBtn!.width / 2, prevBtn!.y + prevBtn!.height / 2);
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 8)
    ).toBe(false);
    bridge.cmd_add(); // 9th step (index 8)
    expect(bridge.getState().progression.steps).toHaveLength(9);
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 8)
    ).toBe(true);

    // Auto-scroll on duplicate_step when duplicating the rightmost visible card
    bridge.onclick(prevBtn!.x + prevBtn!.width / 2, prevBtn!.y + prevBtn!.height / 2);
    bridge.onclick(prevBtn!.x + prevBtn!.width / 2, prevBtn!.y + prevBtn!.height / 2);
    const rightmostDup = bridge
      .getRegions()
      .find((r) => r.action.kind === 'duplicate_step' && r.action.stepIndex === 5);
    expect(rightmostDup).toBeDefined();
    bridge.onclick(rightmostDup!.x + rightmostDup!.width / 2, rightmostDup!.y + rightmostDup!.height / 2);
    expect(bridge.getState().progression.steps).toHaveLength(10);
    // Duplicated step at index 6 must now be visible!
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 6)
    ).toBe(true);

    // Re-clamp when removing steps down to <= 6
    while (bridge.getState().progression.steps.length > 6) {
      const removeLast = bridge
        .getRegions()
        .filter((r) => r.action.kind === 'remove_step')
        .pop();
      expect(removeLast).toBeDefined();
      bridge.onclick(removeLast!.x + removeLast!.width / 2, removeLast!.y + removeLast!.height / 2);
    }
    expect(bridge.getState().progression.steps).toHaveLength(6);
    expect(bridge.getRegions().some((r) => r.action.kind === 'scroll_steps_next')).toBe(false);

    // Clear and restore re-clamp cleanly
    bridge.cmd_clear_progression();
    expect(bridge.getState().progression.steps).toHaveLength(0);
    expect(bridge.getRegions().some((r) => r.action.kind === 'select_step')).toBe(false);

    const encodedEight = encodeM4lState({
      version: 1,
      progression: {
        id: 'restored-8',
        name: 'Restored Eight',
        bpm: 100,
        octave: 0,
        steps: Array.from({ length: 8 }, (_, idx) => ({
          id: 'r-' + idx,
          beats: 2,
          targets: [{ kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const }],
        })),
      },
      velocity: 96,
      loop: true,
      transportSync: true,
    });
    bridge.restore_state(encodedEight);
    const restoredNext = bridge.getRegions().find((r) => r.action.kind === 'scroll_steps_next');
    expect(restoredNext).toBeDefined();
    bridge.onclick(
      restoredNext!.x + restoredNext!.width / 2,
      restoredNext!.y + restoredNext!.height / 2
    );
    expect(
      bridge.getRegions().some((r) => r.action.kind === 'select_step' && r.action.stepIndex === 7)
    ).toBe(true);

    const encodedTwo = encodeM4lState({
      version: 1,
      progression: {
        id: 'restored-2',
        name: 'Restored Two',
        bpm: 100,
        octave: 0,
        steps: Array.from({ length: 2 }, (_, idx) => ({
          id: 't-' + idx,
          beats: 2,
          targets: [{ kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const }],
        })),
      },
      velocity: 96,
      loop: true,
      transportSync: true,
    });
    bridge.restore_state(encodedTwo);
    expect(bridge.getRegions().some((r) => r.action.kind === 'scroll_steps_next')).toBe(false);
    expect(
      bridge
        .getRegions()
        .filter((r) => r.action.kind === 'select_step')
        .map((r) => (r.action.kind === 'select_step' ? r.action.stepIndex : -1))
    ).toEqual([0, 1]);
  });

  it('snaps play_out back to 0 on empty standalone cmd_play and safely coerces invalid boolean inputs', () => {
    const { mg } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
    });

    bridge.cmd_sync(0);
    bridge.cmd_clear_progression();

    // cmd_play(1) on empty standalone progression must emit ['play_out', 'set', 0]
    outletMessages.length = 0;
    bridge.cmd_play(1);
    expect(bridge.getState().isPlaying).toBe(false);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 0]]);

    // cmd_play() (undefined) on empty standalone progression must also emit ['play_out', 'set', 0]
    outletMessages.length = 0;
    bridge.cmd_play();
    expect(bridge.getState().isPlaying).toBe(false);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 0]]);

    // Strict numeric boolean coercion: non-numeric strings evaluate to false (not true!)
    bridge.cmd_preset(1); // non-empty progression
    outletMessages.length = 0;
    bridge.cmd_play('invalid' as unknown as number);
    expect(bridge.getState().isPlaying).toBe(false);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 0]]);

    bridge.cmd_loop('abc' as unknown as number);
    expect(bridge.getState().loop).toBe(false);

    bridge.cmd_sync('NaN' as unknown as number);
    expect(bridge.getState().transportSync).toBe(false);

    bridge.shift('nope' as unknown as number);
    expect(bridge.getState().shiftHeld).toBe(false);

    bridge.cmd_sync(1);
    bridge.live_playing('bad' as unknown as number);
    expect(bridge.getState().livePlaying).toBe(false);
  });

  it('keeps drawing and hit-testing aligned on 440×340 resize even before paint()', () => {
    const { mg } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    let currentWidth = 860;
    let currentHeight = 640;

    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      getSize: () => [currentWidth, currentHeight],
    });

    bridge.paint();
    expect(bridge.getRegions().some((r) => r.x + r.width > 440)).toBe(true);

    // Resize via dynamic getSize WITHOUT calling paint() or onresize()
    currentWidth = 440;
    currentHeight = 340;
    const lattice = bridge.getController().getLattice();
    const smallTransform = computeViewportTransform(lattice, 440, 340);
    const fTri = lattice.triangleById.get('t:-1,0:M')!; // F major
    const fPos = latticeToScreen(fTri.centroid.x, fTri.centroid.y, smallTransform);

    outletMessages.length = 0;
    bridge.onclick(fPos.x, fPos.y);
    expect(outletMessages).toContainEqual([0, ['chord_out', 'set', 'F']]);

    // Also test explicit onresize(440, 340) without getSize and without paint()
    const resizeMessages: Array<[number, unknown]> = [];
    const resizeBridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => resizeMessages.push([idx, msg]),
      initialWidth: 860,
      initialHeight: 640,
    });
    resizeBridge.paint();
    resizeBridge.onresize(440, 340);

    // Click 'Add' button at its 440×340 region before paint()
    const addBtn = resizeBridge.getRegions().find((r) => r.action.kind === 'add_chord');
    expect(addBtn).toBeDefined();
    expect(addBtn!.x + addBtn!.width).toBeLessThanOrEqual(440);
    const prevCount = resizeBridge.getState().progression.steps.length;
    resizeBridge.onclick(addBtn!.x + addBtn!.width / 2, addBtn!.y + addBtn!.height / 2);
    expect(resizeBridge.getState().progression.steps).toHaveLength(prevCount + 1);
  });

  it('ignores startup cmd_play(0) while synced, ignores uninitialized pattr restore_state, skips redundant mgraphics.init, updates metro_ms smoothly, and syncs window size', () => {
    const { mg, record } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    const box = { rect: [0, 0, 860, 640] };
    const patcher = { wind: { size: [860, 640] } };
    let redrawCount = 0;

    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      box,
      patcher,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      redraw: () => {
        redrawCount += 1;
      },
    });

    // Redundant mgraphics.init() must not be called inside createTonnetzUiBridge
    expect(record.initCalls).toBe(0);

    // 1. Startup cmd_play(0) while transportSync=true must NOT clobber initial status
    const initialStatus = bridge.getState().status;
    expect(initialStatus).toBe('Loaded "Jazz ii–V–I (7ths)"');
    outletMessages.length = 0;
    bridge.cmd_play(0);
    expect(bridge.getState().status).toBe(initialStatus);
    expect(outletMessages).toEqual([[0, ['play_out', 'set', 0]]]);

    // cmd_play(1) or cmd_play() while transportSync=true still surfaces the Sync hint
    outletMessages.length = 0;
    bridge.cmd_play(1);
    expect(bridge.getState().status).toBe(
      'Ableton Sync is ON — press Play in Live or turn Sync OFF.'
    );
    expect(outletMessages).toContainEqual([
      0,
      ['status', 'Ableton Sync is ON — press Play in Live or turn Sync OFF.'],
    ]);
    expect(outletMessages).toContainEqual([0, ['play_out', 'set', 0]]);

    bridge.cmd_preset(0); // resets status to 'Loaded ...'
    const presetStatus = bridge.getState().status;
    outletMessages.length = 0;
    bridge.cmd_play();
    expect(bridge.getState().status).toBe(
      'Ableton Sync is ON — press Play in Live or turn Sync OFF.'
    );

    // 2. Uninitialized pattr restore_state('', '0', 'bang', non-string) must be ignored cleanly
    bridge.set_status(presetStatus);
    for (const emptyPattr of ['', '   ', '0', 'bang', 0, undefined]) {
      outletMessages.length = 0;
      bridge.restore_state(emptyPattr as string);
      expect(bridge.getState().status).toBe(presetStatus);
      expect(outletMessages).toEqual([]);
    }

    // Corrupt non-empty blob still surfaces restore error notice
    outletMessages.length = 0;
    bridge.restore_state('%%%corrupted%%%');
    expect(bridge.getState().status.toLowerCase()).toContain('could not restore saved state');
    expect(outletMessages.some(([, m]) => Array.isArray(m) && m[0] === 'status')).toBe(true);

    // 3. onLiveTempo during active standalone playback updates metro_ms WITHOUT re-emitting metro_out
    bridge.cmd_sync(0);
    bridge.cmd_play(1);
    expect(bridge.getState().standalonePlaying).toBe(true);
    outletMessages.length = 0;
    bridge.live_tempo(150);
    expect(outletMessages).toContainEqual([0, ['bpm_out', 150]]);
    expect(outletMessages).toContainEqual([0, ['metro_ms', 100]]);
    expect(
      outletMessages.some(([, m]) => Array.isArray(m) && m[0] === 'metro_out')
    ).toBe(false);

    // 4. sync_window reads patcher.wind.size, clamps via sanitizeCanvasSize, updates box.rect + triggers resize when changed
    const redrawsBeforeIdleSync = redrawCount;
    bridge.sync_window();
    expect(redrawCount).toBe(redrawsBeforeIdleSync);
    expect(box.rect).toEqual([0, 0, 860, 640]);

    patcher.wind.size = [1040, 720];
    bridge.sync_window();
    expect(box.rect).toEqual([0, 0, 1040, 720]);
    expect(redrawCount).toBe(redrawsBeforeIdleSync + 1);
    expect(bridge.getRegions().some((r) => r.x + r.width > 900)).toBe(true);

    // Calling sync_window again at same dimensions is a no-op
    bridge.sync_window();
    expect(redrawCount).toBe(redrawsBeforeIdleSync + 1);

    // Clamps below minimum 320
    patcher.wind.size = [200, 180];
    bridge.sync_window();
    expect(box.rect).toEqual([0, 0, 320, 320]);
    expect(redrawCount).toBe(redrawsBeforeIdleSync + 2);

    // Guards frozen/read-only box.rect without throwing
    const frozenBox = Object.freeze({ rect: Object.freeze([0, 0, 860, 640]) as number[] });
    const frozenPatcher = { wind: { size: [700, 520] } };
    const frozenBridge = createTonnetzUiBridge({
      mgraphics: mg,
      box: frozenBox,
      patcher: frozenPatcher,
    });
    expect(() => frozenBridge.sync_window()).not.toThrow();
    expect(frozenBridge.getRegions().every((r) => r.x + r.width <= 700)).toBe(true);
  });

  it('supports Host Bridge v2 selectors (live_tick16, tick16_step, local_tick16, msg_int/float, transpose, view/entry/clip_target, mutes, melody, undo/redo) and split-view hit routing', () => {
    const { mg } = createStrictSpyMgraphics();
    const outletMessages: Array<[number, unknown]> = [];
    const bridge = createTonnetzUiBridge({
      mgraphics: mg,
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      initialWidth: 860,
      initialHeight: 640,
    });

    // loadbang emits v2 parameter sync 'set' values + 16th-note metro_ms (96 BPM -> 156ms)
    outletMessages.length = 0;
    bridge.loadbang();
    expect(outletMessages).toContainEqual([0, ['transpose_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['clip_target_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['mute_chords_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['mute_melody_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['metro_ms', 156]]);

    // cmd_transpose(7) -> Key G, updates lattice & emits transpose_out set 7 + state_out
    outletMessages.length = 0;
    bridge.cmd_transpose(7);
    expect(bridge.getState().transpose).toBe(7);
    expect(bridge.getState().keyName).toBe('G');
    expect(bridge.getController().getLattice().nodeById.get('n:0,0')?.name).toBe('G');
    expect(outletMessages).toContainEqual([0, ['transpose_out', 'set', 7]]);
    expect(outletMessages).toContainEqual([0, ['chord_out', 'set', 'Am7']]);
    expect(outletMessages.some(([, m]) => Array.isArray(m) && m[0] === 'state_out')).toBe(true);

    // cmd_view_mode('split'), cmd_entry_mode('melody'), split-view lattice vertex click & Melody Roll cell click
    bridge.cmd_view_mode('split');
    bridge.cmd_entry_mode('melody');
    expect(bridge.getState().viewMode).toBe('split');
    expect(bridge.getState().entryMode).toBe('melody');
    bridge.paint();

    const gLattice = bridge.getController().getLattice();
    const splitLayout = computeM4lPaneLayout(gLattice, 860, 640, 'split', 8, 0.5, 60, 24);
    const originNode = gLattice.nodeById.get('n:0,0')!;
    const splitNodePos = latticeToScreen(originNode.x, originNode.y, splitLayout.latticeTransform!);

    outletMessages.length = 0;
    bridge.onclick(splitNodePos.x, splitNodePos.y);
    expect(bridge.getState().melody).toHaveLength(1);
    expect(bridge.getState().melody[0].midi).toBe(72);
    expect(bridge.getState().melodyCursorBeat).toBe(0.5);
    expect(outletMessages).toContainEqual([0, ['note', voiceMelodyNote(72, 7, 0), 96]]);

    // +Rest advances cursor
    bridge.cmd_insert_melody_rest();
    expect(bridge.getState().melodyCursorBeat).toBe(1.0);

    // Click inside Melody Roll grid toggles cell at (1.5b, 74)
    const cellRect = melodyNoteToRect(1.5, 0.5, 74, splitLayout.melodyGrid!)!;
    bridge.onclick(cellRect.x + 2, cellRect.y + cellRect.height / 2);
    expect(bridge.getState().melody.some((n) => n.startBeat === 1.5 && n.midi === 74)).toBe(true);

    // Style, Grid, Octave, Generate, Clear, Undo, Redo
    bridge.cmd_melody_style('arpeggio');
    bridge.cmd_melody_grid(0.25);
    bridge.cmd_melody_octave(1);
    expect(bridge.getState().melodyStyle).toBe('arpeggio');
    expect(bridge.getState().melodyGrid).toBe(0.25);
    expect(bridge.getState().melodyOctave).toBe(1);

    bridge.cmd_generate_melody();
    const generatedLen = bridge.getState().melody.length;
    expect(generatedLen).toBeGreaterThan(0);

    bridge.cmd_clear_melody();
    expect(bridge.getState().melody).toEqual([]);
    bridge.cmd_undo();
    expect(bridge.getState().melody).toHaveLength(generatedLen);
    bridge.cmd_redo();
    expect(bridge.getState().melody).toEqual([]);
    bridge.cmd_undo();
    expect(bridge.getState().melody).toHaveLength(generatedLen);

    // Clip Target (string & Live tab index 0|1|2) + Mute toggles
    outletMessages.length = 0;
    bridge.cmd_clip_target('melody');
    expect(bridge.getState().clipTarget).toBe('melody');
    expect(outletMessages).toContainEqual([0, ['clip_target_out', 'set', 2]]);
    bridge.cmd_clip_target(0);
    expect(bridge.getState().clipTarget).toBe('all');
    expect(outletMessages).toContainEqual([0, ['clip_target_out', 'set', 0]]);

    outletMessages.length = 0;
    bridge.cmd_mute_chords(1);
    expect(bridge.getState().chordsMuted).toBe(true);
    expect(outletMessages).toContainEqual([0, ['mute_chords_out', 'set', 1]]);

    outletMessages.length = 0;
    bridge.cmd_mute_melody(1);
    expect(bridge.getState().melodyMuted).toBe(true);
    expect(outletMessages).toContainEqual([0, ['mute_melody_out', 'set', 1]]);

    bridge.cmd_mute_chords(0);
    bridge.cmd_mute_melody(0);

    // Fractional step timing via canvas stepper region + live_tick16 + tick16_step + local_tick16 + msg_int/float
    bridge.cmd_clear_progression();
    bridge.cmd_transpose(0);
    bridge.getController().quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // step 0: C
    bridge.getController().quickAddTarget({ kind: 'triangle', u: -1, v: 0, quality: 'M' }); // step 1: F
    bridge.getController().setStepBeats(0, 0.75);
    bridge.getController().setStepBeats(1, 1.25);
    bridge.getController().releaseAudition();
    bridge.paint();

    // Verify clicking step-0 '-' stepper decreases 0.75b -> 0.5b and '+' restores 0.75b
    const decBtn = bridge
      .getRegions()
      .find(
        (r) =>
          r.action.kind === 'adjust_step_beats' &&
          r.action.stepIndex === 0 &&
          r.action.delta === -0.25
      )!;
    const incBtn = bridge
      .getRegions()
      .find(
        (r) =>
          r.action.kind === 'adjust_step_beats' &&
          r.action.stepIndex === 0 &&
          r.action.delta === 0.25
      )!;
    bridge.onclick(decBtn.x + decBtn.width / 2, decBtn.y + decBtn.height / 2);
    expect(bridge.getState().progression.steps[0].beats).toBe(0.5);
    bridge.onclick(incBtn.x + incBtn.width / 2, incBtn.y + incBtn.height / 2);
    expect(bridge.getState().progression.steps[0].beats).toBe(0.75);

    // Synced live_tick16 + msg_float/msg_int beat compat over fractional 0.75b + 1.25b
    bridge.cmd_sync(1);
    bridge.live_playing(1);
    outletMessages.length = 0;
    bridge.live_tick16(0);
    expect(bridge.getState().playingStepIndex).toBe(0);
    expect(outletMessages).toContainEqual([0, ['note', 60, 96]]);
    outletMessages.length = 0;
    bridge.live_tick16(3); // 0.75b -> step 1 (F: 53, 57, 60)
    expect(bridge.getState().playingStepIndex).toBe(1);
    expect(outletMessages).toContainEqual([0, ['note', 53, 96]]);

    outletMessages.length = 0;
    bridge.msg_float(0); // beat 0 -> step 0
    expect(bridge.getState().playingStepIndex).toBe(0);
    bridge.msg_int(1); // beat 1 = tick 4 -> step 1
    expect(bridge.getState().playingStepIndex).toBe(1);
    bridge.live_playing(0);

    // Standalone tick16_step & local_tick16 advance 16th-note by 16th-note
    bridge.cmd_sync(0);
    bridge.live_tempo(120);
    bridge.cmd_play(1);
    expect(outletMessages).toContainEqual([0, ['metro_ms', 125]]);
    bridge.tick16_step(); // tick 0 -> step 0
    bridge.tick16_step(); // tick 1 -> step 0
    bridge.local_tick16(); // tick 2 -> step 0
    expect(bridge.getState().playingStepIndex).toBe(0);
    bridge.tick16_step(); // tick 3 -> step 1!
    expect(bridge.getState().playingStepIndex).toBe(1);
    bridge.cmd_play(0);

    // Restore v2 state syncs transpose_out, clip_target_out, mute_chords_out, mute_melody_out without state_out feedback
    const v2Blob = encodeM4lState({
      version: 2,
      progression: {
        id: 'v2-bridge',
        name: 'V2 Bridge',
        bpm: 120,
        octave: 0,
        transpose: 5,
        steps: [{ id: 's0', beats: 1.5, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }],
        melody: [{ id: 'm0', startBeat: 0.25, durationBeats: 0.75, midi: 72 }],
      },
      velocity: 92,
      loop: true,
      transportSync: true,
      clipTarget: 'melody',
      chordsMuted: true,
      melodyMuted: false,
    });
    outletMessages.length = 0;
    bridge.restore_state(v2Blob);
    expect(outletMessages.some(([, m]) => Array.isArray(m) && m[0] === 'state_out')).toBe(false);
    expect(outletMessages).toContainEqual([0, ['transpose_out', 'set', 5]]);
    expect(outletMessages).toContainEqual([0, ['clip_target_out', 'set', 2]]);
    expect(outletMessages).toContainEqual([0, ['mute_chords_out', 'set', 1]]);
    expect(outletMessages).toContainEqual([0, ['mute_melody_out', 'set', 0]]);
    expect(outletMessages).toContainEqual([0, ['metro_ms', 125]]);
  });

  it('creates fractional-length MIDI clips with melody notes via lomEntry.create_clip_json', () => {
    const outletMessages: Array<[number, unknown]> = [];
    const createClipCalls: unknown[] = [];
    const addNotesCalls: unknown[] = [];

    const lom = createTonnetzLomBridge({
      outlet: (idx, msg) => outletMessages.push([idx, msg]),
      createLiveApi: (path: string) => {
        if (path === 'this_device canonical_parent') {
          return {
            id: 1,
            unquotedpath: 'live_set tracks 0',
            get: (prop: string) => (prop === 'has_midi_input' ? [1] : [0]),
            getcount: (prop: string) => (prop === 'clip_slots' ? 1 : 0),
            set: () => {},
            call: () => {},
          };
        }
        if (path === 'live_set tracks 0 clip_slots 0') {
          return {
            id: 2,
            unquotedpath: path,
            get: () => [0],
            getcount: () => 0,
            set: () => {},
            call: (method: string, arg: unknown) => {
              if (method === 'create_clip') createClipCalls.push(arg);
            },
          };
        }
        return {
          id: 3,
          get: () => [0],
          getcount: () => 0,
          set: () => {},
          call: (method: string, arg: unknown) => {
            if (method === 'add_new_notes') addNotesCalls.push(arg);
          },
        };
      },
    });

    const result = lom.create_clip_json(
      JSON.stringify({
        clipName: 'G Mix (Melody)',
        totalBeats: 3.5,
        clipTarget: 'melody',
        notes: [
          { pitch: 67, startBeat: 0.5, durationBeats: 0.75, velocity: 100 },
          { pitch: 71, startBeat: 2.0, durationBeats: 1.5, velocity: 96 },
        ],
      })
    );
    expect(result.ok).toBe(true);
    expect(result.totalBeats).toBe(3.5);
    expect(createClipCalls).toEqual([3.5]);
    expect(addNotesCalls).toEqual([
      {
        notes: [
          { pitch: 67, start_time: 0.5, duration: 0.75, velocity: 100, mute: 0 },
          { pitch: 71, start_time: 2, duration: 1.5, velocity: 96, mute: 0 },
        ],
      },
    ]);
    expect(outletMessages).toEqual([[0, ['status', result.message]]]);
  });
});
