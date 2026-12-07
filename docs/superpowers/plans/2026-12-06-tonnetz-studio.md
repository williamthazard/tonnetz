# Tonnetz Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Tonnetz Studio, a static Vite + React + TypeScript chord progression builder and WebAudio sine-synth player with an interactive SVG Tonnetz lattice supporting desktop Shift+click layering, touchscreen multitouch latching, localStorage persistence, URL-hash sharing, and GitHub Pages deployment.

**Architecture:** Pure framework-free modules handle music theory (`src/music/`), WebAudio synthesis & lookahead scheduling (`src/audio/`), and persistence/URL-hash codecs (`src/storage/`). A central pure reducer (`src/state/useStudioState.ts`) drives focused React UI components (`src/components/`), with an interactive SVG Tonnetz lattice at the center that maps mouse Shift+click and multitouch pointer events onto multi-target chord selection.

**Tech Stack:** Vite 6, React 19, TypeScript 5 (strict), WebAudio API (pure sine oscillators), pure CSS with custom properties, Vitest 3 + React Testing Library + jsdom, GitHub Actions Pages deployment.

## Global Constraints

- **Stack:** Vite, React 19, TypeScript (`strict: true`), pure CSS with CSS custom properties (no heavy UI/audio/canvas frameworks).
- **Audio:** Native WebAudio API pure sine oscillators (`OscillatorNode` with `type = 'sine'`).
- **Zero Backend:** All persistence uses `localStorage`; sharing uses URL hash encoding (`#p=...`).
- **Deployment:** Static build configured with `base: './'` in `vite.config.ts` and a GitHub Actions workflow (`.github/workflows/deploy.yml`) for GitHub Pages.
- **Testing:** Vitest + React Testing Library + jsdom.
- **Accessibility:** Semantic landmarks (`<header>`, `<main>`, `<footer>`), single `<h1>`, explicit `<label htmlFor>`, keyboard-operable Tonnetz targets (`role="button"`, `tabIndex={0}`, `aria-pressed`, `aria-label`, `:focus-visible`), `aria-live="polite"` status announcements, `prefers-reduced-motion` support, and `>= 24×24px` interactive targets.

---

## File Structure

- `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `.gitignore`, `.github/workflows/deploy.yml` — project config, test setup, static GitHub Pages build & workflow.
- `src/test/setup.ts` — Vitest DOM matchers (`@testing-library/jest-dom/vitest`).
- `src/music/types.ts` — shared TypeScript types for Tonnetz nodes, triangles, selection targets, chord identity, and progressions.
- `src/music/tonnetz.ts` / `src/music/tonnetz.test.ts` — axial `(u, v)` lattice builder (37 nodes, 52 triangles: 26 Major + 26 Minor), pitch-class math, centroids, MIDI voicing.
- `src/music/chords.ts` / `src/music/chords.test.ts` — chord recognition engine (`identifyChord`, `describeTargets`) supporting single notes, dyads, triads, 6th/7th/9th/sus/dim/aug chords, root disambiguation, and fallback note lists.
- `src/music/presets.ts` / `src/music/presets.test.ts` — 4 built-in starter progressions showcasing triads and paired-triangle 7th chords.
- `src/audio/synth.ts` / `src/audio/synth.test.ts` — WebAudio sine synthesizer with soft ADSR envelope, `1/√n` polyphony scaling, master gain, compressor safety limiter, audition cross-fade, and scheduled chord handles.
- `src/audio/scheduler.ts` / `src/audio/scheduler.test.ts` — `AudioContext.currentTime` lookahead scheduler with synced visual step callbacks, looping, live config updates, and clean Stop cancellation.
- `src/storage/progressions.ts` / `src/storage/progressions.test.ts` — versioned `localStorage` CRUD and compact base64url `#p=...` URL-hash codec with strict validation.
- `src/state/useStudioState.ts` / `src/state/useStudioState.test.ts` — pure `studioReducer` and React state hook managing selection, progression edits, persistence, transport state, and notices.
- `src/components/TonnetzGrid.tsx` / `src/components/TonnetzGrid.test.tsx` — interactive SVG lattice with Shift+click layering, multitouch pointer latching, double-click quick add, harmonic path polyline, and keyboard accessibility.
- `src/components/ActiveChordBar.tsx` — active chord readout, constituent note chips, `+ Add Chord`, `Clear`, and Shift-held cue.
- `src/components/ProgressionStrip.tsx` — ordered horizontal chord cards with beat duration cycler, click-to-audition, reorder, duplicate, delete, and Clear All.
- `src/components/TransportBar.tsx` — Play/Stop, Loop toggle, BPM control, Volume slider, Octave `-1/0/+1` control.
- `src/components/HeaderBar.tsx` — app `<h1>`, preset/saved `<select>`, title editor, Save/New/Delete, Copy Link button.
- `src/App.tsx`, `src/App.test.tsx`, `src/main.tsx`, `src/styles/app.css` — root composition, global keyboard shortcuts, WebAudio wiring, responsive dark studio theme, end-to-end tests.

---

### Task 1: Project Scaffolding, Vitest Setup & GitHub Pages Workflow

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `index.html`
- Create: `.gitignore`
- Create: `src/test/setup.ts`
- Create: `.github/workflows/deploy.yml`
- Create: `src/main.tsx`
- Create: `src/App.tsx`

**Interfaces:**
- Consumes: none.
- Produces: runnable Vite dev/build pipeline (`npm run build`), TypeScript check (`npx tsc --noEmit`), and Vitest test runner (`npm test`).

- [ ] **Step 1: Create `.gitignore`, `package.json`, `tsconfig.json`, and `vite.config.ts`**

Create `.gitignore`:
```gitignore
node_modules/
dist/
coverage/
.DS_Store
*.local
```

Create `package.json`:
```json
{
  "name": "tonnetz-studio",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.6.3",
    "@testing-library/react": "^16.2.0",
    "@testing-library/user-event": "^14.6.1",
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "@vitejs/plugin-react": "^4.3.4",
    "jsdom": "^26.0.0",
    "typescript": "^5.7.3",
    "vite": "^6.2.0",
    "vitest": "^3.0.7"
  }
}
```

Create `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "types": ["vitest/globals", "@testing-library/jest-dom"]
  },
  "include": ["src", "vite.config.ts"]
}
```

Create `vite.config.ts`:
```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    css: true,
  },
});
```

- [ ] **Step 2: Create `index.html`, `src/test/setup.ts`, minimal entry files, and GitHub Pages workflow**

Create `index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Tonnetz Studio — Chord Progression Builder</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `src/test/setup.ts`:
```ts
import '@testing-library/jest-dom/vitest';
```

Create `src/App.tsx`:
```tsx
export function App() {
  return (
    <main>
      <h1>Tonnetz Studio</h1>
    </main>
  );
}

export default App;
```

Create `src/main.tsx`:
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

Create `.github/workflows/deploy.yml`:
```yaml
name: Deploy Tonnetz Studio to GitHub Pages

on:
  push:
    branches: ['main']
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build-and-deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test

      - name: Build static site
        run: npm run build

      - name: Setup Pages
        uses: actions/configure-pages@v5

      - name: Upload artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: ./dist

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

- [ ] **Step 3: Install dependencies and verify build & empty test runner**

Run:
```bash
npm install && npm run build
```
Expected: `npm install` completes without errors; `tsc --noEmit && vite build` succeeds and produces `dist/index.html` with relative `./assets/...` paths.

- [ ] **Step 4: Commit scaffolding**

```bash
git add .gitignore package.json package-lock.json tsconfig.json vite.config.ts index.html src/test/setup.ts src/App.tsx src/main.tsx .github/workflows/deploy.yml
git commit -m "chore: scaffold Vite React TypeScript project with Vitest and GitHub Pages workflow"
```

---

### Task 2: Tonnetz Lattice Geometry, Pitch Math & MIDI Voicing

**Files:**
- Create: `src/music/types.ts`
- Create: `src/music/tonnetz.ts`
- Test: `src/music/tonnetz.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - Types in `src/music/types.ts`: `TriadQuality`, `OctaveOffset`, `BeatCount`, `Point2D`, `TonnetzNode`, `TonnetzTriangle`, `TonnetzLattice`, `SelectionTarget`, `ChordIdentity`, `ProgressionStep`, `Progression`.
  - Functions & constants in `src/music/tonnetz.ts`:
    - `PITCH_NAMES: readonly string[]`
    - `LATTICE_SPACING: number`
    - `normalizePc(pc: number): number`
    - `pitchClassAt(u: number, v: number): number`
    - `nodeId(u: number, v: number): string`
    - `triangleId(u: number, v: number, quality: TriadQuality): string`
    - `targetKey(target: SelectionTarget): string`
    - `buildTonnetzLattice(): TonnetzLattice`
    - `getTargetPitchClasses(target: SelectionTarget): number[]`
    - `getTargetRootPc(target: SelectionTarget): number`
    - `getTargetsPitchClasses(targets: readonly SelectionTarget[]): number[]`
    - `getTargetsCentroid(targets: readonly SelectionTarget[], lattice: TonnetzLattice): Point2D | null`
    - `voiceChord(pitchClasses: readonly number[], primaryRoot: number | null, octaveOffset?: OctaveOffset): number[]`
    - `midiToFreq(midi: number): number`
    - `isValidTarget(target: SelectionTarget, lattice: TonnetzLattice): boolean`

- [ ] **Step 1: Create `src/music/types.ts`**

```ts
export type TriadQuality = 'M' | 'm';

export type OctaveOffset = -1 | 0 | 1;

export type BeatCount = 1 | 2 | 4;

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
}
```

- [ ] **Step 2: Write failing tests in `src/music/tonnetz.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  PITCH_NAMES,
  buildTonnetzLattice,
  getTargetPitchClasses,
  getTargetsCentroid,
  getTargetsPitchClasses,
  isValidTarget,
  midiToFreq,
  nodeId,
  pitchClassAt,
  targetKey,
  triangleId,
  voiceChord,
} from './tonnetz';

describe('tonnetz geometry and voicing', () => {
  it('computes axial pitch classes mod 12 with C at origin', () => {
    expect(pitchClassAt(0, 0)).toBe(0); // C
    expect(pitchClassAt(1, 0)).toBe(7); // G (+P5)
    expect(pitchClassAt(0, 1)).toBe(4); // E (+M3)
    expect(pitchClassAt(1, -1)).toBe(3); // Eb (+m3)
    expect(pitchClassAt(-1, 0)).toBe(5); // F
    expect(pitchClassAt(-1, 1)).toBe(9); // A
    expect(PITCH_NAMES[pitchClassAt(-2, 1)]).toBe('D');
  });

  it('builds a symmetric 37-node, 52-triangle lattice covering all 12 pitch classes and 24 triads', () => {
    const lattice = buildTonnetzLattice();
    expect(lattice.nodes).toHaveLength(37);
    expect(lattice.triangles).toHaveLength(52);

    const majors = lattice.triangles.filter((t) => t.quality === 'M');
    const minors = lattice.triangles.filter((t) => t.quality === 'm');
    expect(majors).toHaveLength(26);
    expect(minors).toHaveLength(26);

    const uniqueNodePcs = new Set(lattice.nodes.map((n) => n.pc));
    expect(uniqueNodePcs.size).toBe(12);

    const uniqueMajorRoots = new Set(majors.map((t) => t.rootPc));
    const uniqueMinorRoots = new Set(minors.map((t) => t.rootPc));
    expect(uniqueMajorRoots.size).toBe(12);
    expect(uniqueMinorRoots.size).toBe(12);

    const cMajor = lattice.triangleById.get(triangleId(0, 0, 'M'));
    expect(cMajor).toBeDefined();
    expect(cMajor?.label).toBe('C');
    expect(cMajor?.pitchClasses).toEqual([0, 4, 7]);

    const cMinor = lattice.triangleById.get(triangleId(0, 0, 'm'));
    expect(cMinor).toBeDefined();
    expect(cMinor?.label).toBe('Cm');
    expect(cMinor?.pitchClasses).toEqual([0, 3, 7]);

    const eMinor = lattice.triangleById.get(triangleId(0, 1, 'm'));
    expect(eMinor?.label).toBe('Em');
    expect(eMinor?.pitchClasses).toEqual([4, 7, 11]);
  });

  it('deduplicates pitch classes across combined triangles and nodes', () => {
    const pcs = getTargetsPitchClasses([
      { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C, E, G
      { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // E, G, B
    ]);
    expect(pcs).toEqual([0, 4, 7, 11]);

    expect(getTargetPitchClasses({ kind: 'node', u: 0, v: 0 })).toEqual([0]);
    expect(targetKey({ kind: 'node', u: -1, v: 0 })).toBe(nodeId(-1, 0));
  });

  it('computes averaged centroid and validates targets against the lattice', () => {
    const lattice = buildTonnetzLattice();
    const cMaj = { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const };
    const eMin = { kind: 'triangle' as const, u: 0, v: 1, quality: 'm' as const };
    const c1 = lattice.triangleById.get(triangleId(0, 0, 'M'))!.centroid;
    const c2 = lattice.triangleById.get(triangleId(0, 1, 'm'))!.centroid;

    const avg = getTargetsCentroid([cMaj, eMin], lattice);
    expect(avg).not.toBeNull();
    expect(avg!.x).toBeCloseTo((c1.x + c2.x) / 2, 6);
    expect(avg!.y).toBeCloseTo((c1.y + c2.y) / 2, 6);

    expect(isValidTarget(cMaj, lattice)).toBe(true);
    expect(isValidTarget({ kind: 'node', u: 99, v: 99 }, lattice)).toBe(false);
    expect(getTargetsCentroid([], lattice)).toBeNull();
  });

  it('voices chords compactly in [F3..E4] anchor band with octave offset and accurate frequency', () => {
    // C major 7: C4(60), E4(64), G4(67), B4(71)
    expect(voiceChord([0, 4, 7, 11], 0, 0)).toEqual([60, 64, 67, 71]);
    // A minor 7: A3(57), C4(60), E4(64), G4(67)
    expect(voiceChord([9, 0, 4, 7], 9, 0)).toEqual([57, 60, 64, 67]);
    // Octave shift +1 and -1
    expect(voiceChord([0, 4, 7], 0, 1)).toEqual([72, 76, 79]);
    expect(voiceChord([0, 4, 7], 0, -1)).toEqual([48, 52, 55]);
    // Deduplication and empty input
    expect(voiceChord([0, 0, 4, 7, 4], 0, 0)).toEqual([60, 64, 67]);
    expect(voiceChord([], null, 0)).toEqual([]);

    // A4 = 440 Hz, C4 ≈ 261.6256 Hz
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(60)).toBeCloseTo(261.625565, 4);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/music/tonnetz.test.ts`
Expected: FAIL with module `./tonnetz` not found.

- [ ] **Step 4: Implement `src/music/tonnetz.ts`**

```ts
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
  return ((pc % 12) + 12) % 12;
}

export function pitchClassAt(u: number, v: number): number {
  return normalizePc(7 * u + 4 * v);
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

export function buildTonnetzLattice(): TonnetzLattice {
  const nodes: TonnetzNode[] = [];
  const nodeById = new Map<string, TonnetzNode>();

  for (let v = V_MAX; v >= V_MIN; v--) {
    const uMin = Math.ceil(X_UNIT_MIN - 0.5 * v);
    const uMax = Math.floor(X_UNIT_MAX - 0.5 * v);
    for (let u = uMin; u <= uMax; u++) {
      const pc = pitchClassAt(u, v);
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

export function getTargetPitchClasses(target: SelectionTarget): number[] {
  const root = pitchClassAt(target.u, target.v);
  if (target.kind === 'node') {
    return [root];
  }
  const thirdOffset = target.quality === 'M' ? 4 : 3;
  return [root, normalizePc(root + thirdOffset), normalizePc(root + 7)];
}

export function getTargetRootPc(target: SelectionTarget): number {
  return pitchClassAt(target.u, target.v);
}

export function getTargetsPitchClasses(targets: readonly SelectionTarget[]): number[] {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const target of targets) {
    for (const pc of getTargetPitchClasses(target)) {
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
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run src/music/tonnetz.test.ts`
Expected: PASS (5 tests passing).

- [ ] **Step 6: Commit Task 2**

```bash
git add src/music/types.ts src/music/tonnetz.ts src/music/tonnetz.test.ts
git commit -m "feat(music): add Tonnetz axial lattice geometry and MIDI voicing"
```

---

### Task 3: Chord Recognition Engine & Starter Presets

**Files:**
- Create: `src/music/chords.ts`
- Create: `src/music/presets.ts`
- Test: `src/music/chords.test.ts`
- Test: `src/music/presets.test.ts`

**Interfaces:**
- Consumes: `PITCH_NAMES`, `getTargetRootPc`, `getTargetsPitchClasses`, `normalizePc`, `isValidTarget`, `buildTonnetzLattice` from `src/music/tonnetz.ts`; types from `src/music/types.ts`.
- Produces:
  - `identifyChord(pitchClasses: readonly number[], preferredRoot?: number | null): ChordIdentity`
  - `describeTargets(targets: readonly SelectionTarget[]): ChordIdentity`
  - `STARTER_PRESETS: readonly Progression[]`
  - `cloneProgression(progression: Progression, newId?: string): Progression`

- [ ] **Step 1: Write failing tests in `src/music/chords.test.ts` and `src/music/presets.test.ts`**

Create `src/music/chords.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { describeTargets, identifyChord } from './chords';

describe('chord recognition', () => {
  it('identifies single notes and dyads', () => {
    expect(identifyChord([0]).label).toBe('C');
    expect(identifyChord([0, 7], 0).label).toBe('C5');
    expect(identifyChord([0, 4], 0).label).toBe('C + E');
    expect(identifyChord([]).label).toBe('—');
  });

  it('identifies standard triads', () => {
    expect(identifyChord([0, 4, 7]).label).toBe('C');
    expect(identifyChord([0, 3, 7]).label).toBe('Cm');
    expect(identifyChord([0, 3, 6]).label).toBe('Cdim');
    expect(identifyChord([0, 4, 8], 0).label).toBe('Caug');
    expect(identifyChord([0, 2, 7], 0).label).toBe('Csus2');
    expect(identifyChord([0, 5, 7], 0).label).toBe('Csus4');
  });

  it('identifies paired-triangle 7th, 6th, and 9th chords with root preference', () => {
    // C major + E minor = Cmaj7
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        { kind: 'triangle', u: 0, v: 1, quality: 'm' },
      ]).label
    ).toBe('Cmaj7');

    // C minor + Eb major = Cm7
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'm' },
        { kind: 'triangle', u: 1, v: -1, quality: 'M' },
      ]).label
    ).toBe('Cm7');

    // G major + F node = G7
    expect(
      describeTargets([
        { kind: 'triangle', u: 1, v: 0, quality: 'M' },
        { kind: 'node', u: 3, v: -1 },
      ]).label
    ).toBe('G7');

    // Ambiguous {A, C, E, G}: Am first -> Am7, C first -> C6, no preference -> Am7
    expect(identifyChord([0, 4, 7, 9], 9).label).toBe('Am7');
    expect(identifyChord([0, 4, 7, 9], 0).label).toBe('C6');
    expect(identifyChord([0, 4, 7, 9], null).label).toBe('Am7');

    // C major + G major = Cmaj9
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        { kind: 'triangle', u: 1, v: 0, quality: 'M' },
      ]).label
    ).toBe('Cmaj9');

    // Other 4-note qualities
    expect(identifyChord([0, 3, 7, 11], 0).label).toBe('Cm(maj7)');
    expect(identifyChord([11, 2, 5, 9], 11).label).toBe('Bm7b5');
    expect(identifyChord([0, 3, 6, 9], 0).label).toBe('Cdim7');
    expect(identifyChord([0, 2, 4, 7], 0).label).toBe('Cadd9');
  });

  it('falls back to dot-separated note names for custom clusters', () => {
    const result = identifyChord([0, 1, 6, 7], 0);
    expect(result.label).toBe('C · C# · F# · G');
    expect(result.root).toBe(0);
    expect(result.noteNames).toEqual(['C', 'C#', 'F#', 'G']);
  });
});
```

Create `src/music/presets.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { describeTargets } from './chords';
import { STARTER_PRESETS, cloneProgression } from './presets';
import { buildTonnetzLattice, isValidTarget } from './tonnetz';

describe('starter presets', () => {
  it('contains 4 valid presets whose targets all exist on the Tonnetz lattice', () => {
    const lattice = buildTonnetzLattice();
    expect(STARTER_PRESETS).toHaveLength(4);

    for (const preset of STARTER_PRESETS) {
      expect(preset.steps.length).toBeGreaterThanOrEqual(4);
      for (const step of preset.steps) {
        expect(step.targets.length).toBeGreaterThanOrEqual(1);
        for (const target of step.targets) {
          expect(isValidTarget(target, lattice)).toBe(true);
        }
      }
    }
  });

  it('produces expected chord labels for Jazz ii-V-I and Dreamy Maj7 presets', () => {
    const jazz = STARTER_PRESETS[0];
    expect(jazz.steps.map((s) => describeTargets(s.targets).label)).toEqual([
      'Dm7',
      'G7',
      'Cmaj7',
      'Am7',
    ]);

    const dreamy = STARTER_PRESETS[2];
    expect(dreamy.steps.map((s) => describeTargets(s.targets).label)).toEqual([
      'Cmaj7',
      'Fmaj7',
      'Em7',
      'Am7',
    ]);
  });

  it('clones progressions deeply without mutating the source', () => {
    const cloned = cloneProgression(STARTER_PRESETS[0], 'custom-1');
    cloned.steps[0].beats = 4;
    expect(STARTER_PRESETS[0].steps[0].beats).not.toBe(4);
    expect(cloned.id).toBe('custom-1');
    expect(cloned.isPreset).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/music/chords.test.ts src/music/presets.test.ts`
Expected: FAIL because `./chords` and `./presets` do not exist.

- [ ] **Step 3: Implement `src/music/chords.ts` and `src/music/presets.ts`**

Create `src/music/chords.ts`:
```ts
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
    return { label: '—', root: null, pitchClasses: [], noteNames: [] };
  }

  const normalizedPref = preferredRoot !== null ? normalizePc(preferredRoot) : null;

  if (unique.length === 1) {
    const pc = unique[0];
    return {
      label: PITCH_NAMES[pc],
      root: pc,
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
        pitchClasses: ordered,
        noteNames: ordered.map((pc) => PITCH_NAMES[pc]),
      };
    }
    return {
      label: `${PITCH_NAMES[root]} + ${PITCH_NAMES[other]}`,
      root,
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
    const ordered = orderFromRoot(unique, bestMatch.root);
    return {
      label: `${PITCH_NAMES[bestMatch.root]}${bestMatch.suffix}`,
      root: bestMatch.root,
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
    pitchClasses: ordered,
    noteNames,
  };
}

export function describeTargets(targets: readonly SelectionTarget[]): ChordIdentity {
  if (targets.length === 0) {
    return { label: '—', root: null, pitchClasses: [], noteNames: [] };
  }
  const pcs = getTargetsPitchClasses(targets);
  const preferredRoot = getTargetRootPc(targets[0]);
  return identifyChord(pcs, preferredRoot);
}
```

Create `src/music/presets.ts`:
```ts
import type { Progression } from './types';

export const STARTER_PRESETS: readonly Progression[] = [
  {
    id: 'preset-jazz-ii-v-i',
    name: 'Jazz ii–V–I (7ths)',
    bpm: 96,
    octave: 0,
    isPreset: true,
    steps: [
      {
        id: 'jazz-1',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -2, v: 1, quality: 'm' }, // Dm
          { kind: 'triangle', u: -1, v: 0, quality: 'M' }, // F  -> Dm7
        ],
      },
      {
        id: 'jazz-2',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 1, v: 0, quality: 'M' }, // G
          { kind: 'node', u: 3, v: -1 }, // F -> G7
        ],
      },
      {
        id: 'jazz-3',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C
          { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em -> Cmaj7
        ],
      },
      {
        id: 'jazz-4',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -1, v: 1, quality: 'm' }, // Am
          { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C -> Am7
        ],
      },
    ],
  },
  {
    id: 'preset-pop-axis',
    name: 'Pop I–V–vi–IV',
    bpm: 112,
    octave: 0,
    isPreset: true,
    steps: [
      { id: 'pop-1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
      { id: 'pop-2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // G
      { id: 'pop-3', beats: 2, targets: [{ kind: 'triangle', u: -1, v: 1, quality: 'm' }] }, // Am
      { id: 'pop-4', beats: 2, targets: [{ kind: 'triangle', u: -1, v: 0, quality: 'M' }] }, // F
    ],
  },
  {
    id: 'preset-dreamy-maj7',
    name: 'Dreamy Maj7 Drift',
    bpm: 84,
    octave: 0,
    isPreset: true,
    steps: [
      {
        id: 'dream-1',
        beats: 4,
        targets: [
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
        ],
      },
      {
        id: 'dream-2',
        beats: 4,
        targets: [
          { kind: 'triangle', u: -1, v: 0, quality: 'M' },
          { kind: 'triangle', u: -1, v: 1, quality: 'm' },
        ],
      },
      {
        id: 'dream-3',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
          { kind: 'triangle', u: 1, v: 0, quality: 'M' },
        ],
      },
      {
        id: 'dream-4',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -1, v: 1, quality: 'm' },
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        ],
      },
    ],
  },
  {
    id: 'preset-hexatonic',
    name: 'Neo-Riemannian Hexatonic',
    bpm: 92,
    octave: 0,
    isPreset: true,
    steps: [
      { id: 'hex-1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
      { id: 'hex-2', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'm' }] }, // Cm
      { id: 'hex-3', beats: 2, targets: [{ kind: 'triangle', u: 0, v: -1, quality: 'M' }] }, // Ab
      { id: 'hex-4', beats: 2, targets: [{ kind: 'triangle', u: 0, v: -1, quality: 'm' }] }, // Abm
      { id: 'hex-5', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'M' }] }, // E
      { id: 'hex-6', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'm' }] }, // Em
    ],
  },
];

export function cloneProgression(progression: Progression, newId?: string): Progression {
  return {
    id: newId ?? progression.id,
    name: progression.name,
    bpm: progression.bpm,
    octave: progression.octave,
    isPreset: false,
    steps: progression.steps.map((step, index) => ({
      id: `${newId ?? progression.id}-s${index}-${Math.random().toString(36).slice(2, 6)}`,
      beats: step.beats,
      targets: step.targets.map((t) => ({ ...t })),
    })),
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/music/chords.test.ts src/music/presets.test.ts`
Expected: PASS (all tests passing).

- [ ] **Step 5: Commit Task 3**

```bash
git add src/music/chords.ts src/music/presets.ts src/music/chords.test.ts src/music/presets.test.ts
git commit -m "feat(music): add chord recognition engine and starter presets"
```

---

### Task 4: WebAudio Sine Synthesizer

**Files:**
- Create: `src/audio/synth.ts`
- Test: `src/audio/synth.test.ts`

**Interfaces:**
- Consumes: `midiToFreq` from `src/music/tonnetz.ts`.
- Produces:
  - `export interface ScheduledHandle { cancel: () => void }`
  - `export interface SynthEngine { ensureReady(): Promise<boolean>; isAvailable(): boolean; getCurrentTime(): number; setVolume(volume: number): void; playAudition(midiNotes: readonly number[], durationSec?: number): void; scheduleChord(midiNotes: readonly number[], startTime: number, durationSec: number): ScheduledHandle; stopAll(): void }`
  - `export class SineSynth implements SynthEngine`

- [ ] **Step 1: Write failing tests in `src/audio/synth.test.ts`**

```ts
import { describe, expect, it, vi } from 'vitest';
import { SineSynth } from './synth';

function createMockAudioContext() {
  const oscillators: Array<{
    type: OscillatorType;
    frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const gains: Array<{
    gain: {
      value: number;
      setValueAtTime: ReturnType<typeof vi.fn>;
      linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      cancelScheduledValues: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const compressor = {
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 0 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };

  const ctx = {
    currentTime: 1.0,
    state: 'suspended' as AudioContextState,
    destination: {},
    resume: vi.fn().mockImplementation(async () => {
      ctx.state = 'running';
    }),
    createOscillator: vi.fn(() => {
      const osc = {
        type: 'sine' as OscillatorType,
        frequency: { setValueAtTime: vi.fn() },
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
      };
      oscillators.push(osc);
      return osc;
    }),
    createGain: vi.fn(() => {
      const gain = {
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          cancelScheduledValues: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gains.push(gain);
      return gain;
    }),
    createDynamicsCompressor: vi.fn(() => compressor),
  };

  return { ctx, oscillators, gains, compressor };
}

describe('SineSynth', () => {
  it('initializes lazily, resumes suspended context, and creates pure sine oscillators with polyphony scaling', async () => {
    const mock = createMockAudioContext();
    const synth = new SineSynth(() => mock.ctx as unknown as AudioContext);

    expect(await synth.ensureReady()).toBe(true);
    expect(mock.ctx.resume).toHaveBeenCalledTimes(1);

    synth.playAudition([60, 64, 67, 71], 0.9);
    expect(mock.oscillators).toHaveLength(4);
    for (const osc of mock.oscillators) {
      expect(osc.type).toBe('sine');
      expect(osc.start).toHaveBeenCalledTimes(1);
    }

    // Master gain is gains[0]; voice gains are gains[1..4]
    const expectedVoiceGain = 0.45 / Math.sqrt(4);
    expect(mock.gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      expectedVoiceGain,
      expect.any(Number)
    );
  });

  it('fades out previous audition chord when a new audition plays and supports cancelling scheduled chords', async () => {
    const mock = createMockAudioContext();
    const synth = new SineSynth(() => mock.ctx as unknown as AudioContext);
    await synth.ensureReady();

    synth.playAudition([60, 64, 67]);
    const firstOsc = mock.oscillators[0];

    synth.playAudition([62, 65, 69]);
    expect(firstOsc.stop).toHaveBeenCalled();

    const handle = synth.scheduleChord([60, 64], 2.0, 1.0);
    handle.cancel();
    expect(mock.oscillators[mock.oscillators.length - 1].stop).toHaveBeenCalled();
  });

  it('degrades gracefully when AudioContext is unavailable', async () => {
    const synth = new SineSynth(() => {
      throw new Error('AudioContext unsupported');
    });
    expect(await synth.ensureReady()).toBe(false);
    expect(synth.isAvailable()).toBe(false);
    expect(() => synth.playAudition([60])).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/audio/synth.test.ts`
Expected: FAIL with `./synth` not found.

- [ ] **Step 3: Implement `src/audio/synth.ts`**

```ts
import { midiToFreq } from '../music/tonnetz';

export interface ScheduledHandle {
  cancel: () => void;
}

export interface SynthEngine {
  ensureReady(): Promise<boolean>;
  isAvailable(): boolean;
  getCurrentTime(): number;
  setVolume(volume: number): void;
  playAudition(midiNotes: readonly number[], durationSec?: number): void;
  scheduleChord(midiNotes: readonly number[], startTime: number, durationSec: number): ScheduledHandle;
  stopAll(): void;
}

interface ActiveVoice {
  osc: OscillatorNode;
  gain: GainNode;
  stop: (fadeSec?: number) => void;
}

const ATTACK_SEC = 0.015;
const RELEASE_SEC = 0.18;
const AUDITION_FADE_SEC = 0.04;
const BASE_VOICE_GAIN = 0.45;
const MIN_GAIN = 0.0001;

function defaultAudioContextFactory(): AudioContext {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    throw new Error('WebAudio API is not available in this browser');
  }
  return new Ctor();
}

export class SineSynth implements SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private volume = 0.75;
  private unavailable = false;
  private readonly createContext: () => AudioContext;
  private readonly activeVoices = new Set<ActiveVoice>();
  private auditionHandles: ScheduledHandle[] = [];

  constructor(createContext: () => AudioContext = defaultAudioContextFactory) {
    this.createContext = createContext;
  }

  isAvailable(): boolean {
    return !this.unavailable;
  }

  private initContext(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) return this.ctx;

    try {
      const ctx = this.createContext();
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.volume;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      return ctx;
    } catch {
      this.unavailable = true;
      return null;
    }
  }

  async ensureReady(): Promise<boolean> {
    const ctx = this.initContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return true;
  }

  getCurrentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.volume = clamped;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setValueAtTime(clamped, this.ctx.currentTime);
    }
  }

  playAudition(midiNotes: readonly number[], durationSec = 0.9): void {
    for (const handle of this.auditionHandles) {
      handle.cancel();
    }
    this.auditionHandles = [];

    if (midiNotes.length === 0) return;
    const ctx = this.initContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const handle = this.scheduleChord(midiNotes, ctx.currentTime, durationSec);
    this.auditionHandles.push(handle);
  }

  scheduleChord(
    midiNotes: readonly number[],
    startTime: number,
    durationSec: number
  ): ScheduledHandle {
    const ctx = this.initContext();
    if (!ctx || !this.masterGain || midiNotes.length === 0) {
      return { cancel: () => {} };
    }

    const safeStart = Math.max(startTime, ctx.currentTime);
    const safeDuration = Math.max(0.05, durationSec);
    const voicePeak = BASE_VOICE_GAIN / Math.sqrt(Math.max(1, midiNotes.length));
    const attackEnd = safeStart + Math.min(ATTACK_SEC, safeDuration * 0.25);
    const releaseStart = Math.max(attackEnd, safeStart + safeDuration - Math.min(RELEASE_SEC, safeDuration * 0.5));
    const releaseEnd = releaseStart + RELEASE_SEC;

    const createdVoices: ActiveVoice[] = [];

    for (const midi of midiNotes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(midiToFreq(midi), safeStart);

      gain.gain.setValueAtTime(MIN_GAIN, safeStart);
      gain.gain.linearRampToValueAtTime(voicePeak, attackEnd);
      gain.gain.setValueAtTime(voicePeak, releaseStart);
      gain.gain.linearRampToValueAtTime(MIN_GAIN, releaseEnd);

      osc.connect(gain);
      gain.connect(this.masterGain);

      let stopped = false;
      const cleanup = () => {
        this.activeVoices.delete(voice);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      };

      const voice: ActiveVoice = {
        osc,
        gain,
        stop: (fadeSec = AUDITION_FADE_SEC) => {
          if (stopped) return;
          stopped = true;
          const now = ctx.currentTime;
          try {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(Math.max(MIN_GAIN, gain.gain.value), now);
            gain.gain.linearRampToValueAtTime(MIN_GAIN, now + fadeSec);
            osc.stop(now + fadeSec + 0.01);
          } catch {
            // Oscillator may have already ended
          }
          cleanup();
        },
      };

      osc.onended = cleanup;
      this.activeVoices.add(voice);
      createdVoices.push(voice);

      osc.start(safeStart);
      osc.stop(releaseEnd + 0.02);
    }

    return {
      cancel: () => {
        for (const v of createdVoices) {
          v.stop(AUDITION_FADE_SEC);
        }
      },
    };
  }

  stopAll(): void {
    this.auditionHandles = [];
    for (const voice of Array.from(this.activeVoices)) {
      voice.stop(AUDITION_FADE_SEC);
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/audio/synth.test.ts`
Expected: PASS (3 tests passing).

- [ ] **Step 5: Commit Task 4**

```bash
git add src/audio/synth.ts src/audio/synth.test.ts
git commit -m "feat(audio): implement WebAudio polyphonic sine synthesizer"
```

---

### Task 5: Lookahead Progression Scheduler

**Files:**
- Create: `src/audio/scheduler.ts`
- Test: `src/audio/scheduler.test.ts`

**Interfaces:**
- Consumes: `SynthEngine`, `ScheduledHandle` from `src/audio/synth.ts`; `getTargetRootPc`, `getTargetsPitchClasses`, `voiceChord` from `src/music/tonnetz.ts`; `OctaveOffset`, `ProgressionStep` from `src/music/types.ts`.
- Produces:
  - `export interface SchedulerConfig { bpm: number; loop: boolean; octave: OctaveOffset }`
  - `export interface SchedulerCallbacks { onStepChange: (index: number | null) => void; onStop: () => void }`
  - `export class ProgressionScheduler` with `start(steps, config, callbacks)`, `updateConfig(config)`, `stop()`, `isRunning()`.

- [ ] **Step 1: Write failing tests in `src/audio/scheduler.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressionScheduler } from './scheduler';
import type { SynthEngine } from './synth';
import type { ProgressionStep } from '../music/types';

function createFakeSynth() {
  let now = 0;
  const scheduled: Array<{ midiNotes: number[]; startTime: number; durationSec: number; cancelled: boolean }> = [];

  const synth: SynthEngine = {
    ensureReady: vi.fn().mockResolvedValue(true),
    isAvailable: () => true,
    getCurrentTime: () => now,
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn((midiNotes, startTime, durationSec) => {
      const entry = { midiNotes: [...midiNotes], startTime, durationSec, cancelled: false };
      scheduled.push(entry);
      return {
        cancel: () => {
          entry.cancelled = true;
        },
      };
    }),
    stopAll: vi.fn(),
  };

  return {
    synth,
    scheduled,
    setTime: (t: number) => {
      now = t;
    },
  };
}

const TWO_STEPS: ProgressionStep[] = [
  { id: 's1', beats: 1, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
  { id: 's2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // G
];

describe('ProgressionScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules steps at exact AudioContext timestamps and stops at end when loop is false', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const stepChanges: Array<number | null> = [];
    const onStop = vi.fn();

    // 120 BPM => 1 beat = 0.5s, 2 beats = 1.0s
    scheduler.start(
      TWO_STEPS,
      { bpm: 120, loop: false, octave: 0 },
      { onStepChange: (i) => stepChanges.push(i), onStop }
    );

    expect(fake.scheduled).toHaveLength(1);
    expect(fake.scheduled[0].startTime).toBeCloseTo(0.02, 4);
    expect(fake.scheduled[0].durationSec).toBeCloseTo(0.5, 4);
    expect(stepChanges).toContain(0);

    // Advance audio clock past 0.45s so lookahead schedules step 2 at 0.52s
    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    expect(fake.scheduled).toHaveLength(2);
    expect(fake.scheduled[1].startTime).toBeCloseTo(0.52, 4);
    expect(fake.scheduled[1].durationSec).toBeCloseTo(1.0, 4);

    // Advance past step 2 onset
    fake.setTime(0.55);
    vi.advanceTimersByTime(30);
    expect(stepChanges).toContain(1);

    // Advance past end of progression (0.52 + 1.0 = 1.52s)
    fake.setTime(1.55);
    vi.advanceTimersByTime(30);
    expect(scheduler.isRunning()).toBe(false);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(stepChanges[stepChanges.length - 1]).toBeNull();
  });

  it('wraps around cleanly when loop is true and cancels active handles on stop()', () => {
    const fake = createFakeSynth();
    const scheduler = new ProgressionScheduler(fake.synth);
    const onStepChange = vi.fn();
    const onStop = vi.fn();

    scheduler.start(TWO_STEPS, { bpm: 120, loop: true, octave: 0 }, { onStepChange, onStop });

    fake.setTime(0.45);
    vi.advanceTimersByTime(30);
    fake.setTime(1.48);
    vi.advanceTimersByTime(30);

    // 3rd scheduled chord is looped step 0 at 1.52s
    expect(fake.scheduled).toHaveLength(3);
    expect(fake.scheduled[2].startTime).toBeCloseTo(1.52, 4);

    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);
    expect(fake.scheduled.every((e) => e.cancelled)).toBe(true);
    expect(fake.synth.stopAll).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/audio/scheduler.test.ts`
Expected: FAIL with `./scheduler` not found.

- [ ] **Step 3: Implement `src/audio/scheduler.ts`**

```ts
import { getTargetRootPc, getTargetsPitchClasses, voiceChord } from '../music/tonnetz';
import type { OctaveOffset, ProgressionStep } from '../music/types';
import type { ScheduledHandle, SynthEngine } from './synth';

export interface SchedulerConfig {
  bpm: number;
  loop: boolean;
  octave: OctaveOffset;
}

export interface SchedulerCallbacks {
  onStepChange: (index: number | null) => void;
  onStop: () => void;
}

interface VisualCue {
  index: number;
  time: number;
}

const TICK_MS = 25;
const LOOKAHEAD_SEC = 0.1;
const START_LEAD_SEC = 0.02;

export class ProgressionScheduler {
  private readonly synth: SynthEngine;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private steps: ProgressionStep[] = [];
  private config: SchedulerConfig = { bpm: 100, loop: true, octave: 0 };
  private callbacks: SchedulerCallbacks | null = null;
  private nextStepIndex = 0;
  private nextNoteTime = 0;
  private sequenceEndTime: number | null = null;
  private activeVisualIndex: number | null = null;
  private visualQueue: VisualCue[] = [];
  private scheduledHandles: ScheduledHandle[] = [];

  constructor(synth: SynthEngine) {
    this.synth = synth;
  }

  isRunning(): boolean {
    return this.running;
  }

  updateConfig(config: SchedulerConfig): void {
    this.config = { ...config };
  }

  start(
    steps: readonly ProgressionStep[],
    config: SchedulerConfig,
    callbacks: SchedulerCallbacks
  ): void {
    this.stop(false);
    if (steps.length === 0) return;

    this.steps = [...steps];
    this.config = { ...config };
    this.callbacks = callbacks;
    this.running = true;
    this.nextStepIndex = 0;
    this.sequenceEndTime = null;
    this.activeVisualIndex = null;
    this.visualQueue = [];
    this.scheduledHandles = [];
    this.nextNoteTime = this.synth.getCurrentTime() + START_LEAD_SEC;

    this.tick();
    this.timerId = setInterval(() => this.tick(), TICK_MS);
  }

  stop(notify = true): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    const wasRunning = this.running;
    this.running = false;
    this.visualQueue = [];
    this.sequenceEndTime = null;

    for (const handle of this.scheduledHandles) {
      handle.cancel();
    }
    this.scheduledHandles = [];
    if (wasRunning) {
      this.synth.stopAll();
    }

    if (notify && wasRunning && this.callbacks) {
      this.activeVisualIndex = null;
      this.callbacks.onStepChange(null);
      this.callbacks.onStop();
    }
  }

  private tick(): void {
    if (!this.running || !this.callbacks) return;

    const now = this.synth.getCurrentTime();

    while (
      this.sequenceEndTime === null &&
      this.nextNoteTime <= now + LOOKAHEAD_SEC
    ) {
      const stepIndex = this.nextStepIndex;
      const step = this.steps[stepIndex];
      const durationSec = (step.beats * 60) / Math.max(40, this.config.bpm);

      if (step.targets.length > 0) {
        const pcs = getTargetsPitchClasses(step.targets);
        const root = getTargetRootPc(step.targets[0]);
        const midiNotes = voiceChord(pcs, root, this.config.octave);
        const handle = this.synth.scheduleChord(midiNotes, this.nextNoteTime, durationSec);
        this.scheduledHandles.push(handle);
      }

      this.visualQueue.push({ index: stepIndex, time: this.nextNoteTime });
      this.nextNoteTime += durationSec;

      if (this.nextStepIndex + 1 < this.steps.length) {
        this.nextStepIndex += 1;
      } else if (this.config.loop) {
        this.nextStepIndex = 0;
      } else {
        this.sequenceEndTime = this.nextNoteTime;
      }
    }

    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now + START_LEAD_SEC) {
      const cue = this.visualQueue.shift()!;
      if (cue.index !== this.activeVisualIndex) {
        this.activeVisualIndex = cue.index;
        this.callbacks.onStepChange(cue.index);
      }
    }

    if (this.sequenceEndTime !== null && now >= this.sequenceEndTime) {
      this.stop(true);
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/audio/scheduler.test.ts`
Expected: PASS (2 tests passing).

- [ ] **Step 5: Commit Task 5**

```bash
git add src/audio/scheduler.ts src/audio/scheduler.test.ts
git commit -m "feat(audio): add lookahead progression scheduler"
```

---

### Task 6: `localStorage` Persistence & URL Hash Sharing Codec

**Files:**
- Create: `src/storage/progressions.ts`
- Test: `src/storage/progressions.test.ts`

**Interfaces:**
- Consumes: `buildTonnetzLattice`, `isValidTarget` from `src/music/tonnetz.ts`; types from `src/music/types.ts`.
- Produces:
  - `STORAGE_KEY: string`
  - `loadSavedProgressions(lattice?: TonnetzLattice): { progressions: Progression[]; error: string | null }`
  - `saveProgression(progression: Progression, lattice?: TonnetzLattice): { progressions: Progression[]; saved: Progression; error: string | null }`
  - `deleteSavedProgression(id: string, lattice?: TonnetzLattice): { progressions: Progression[]; error: string | null }`
  - `encodeProgressionHash(progression: Progression): string`
  - `decodeProgressionHash(hash: string, lattice?: TonnetzLattice): { progression: Progression | null; error: string | null }`

- [ ] **Step 1: Write failing tests in `src/storage/progressions.test.ts`**

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
import {
  STORAGE_KEY,
  decodeProgressionHash,
  deleteSavedProgression,
  encodeProgressionHash,
  loadSavedProgressions,
  saveProgression,
} from './progressions';

describe('progressions storage and URL hash codec', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('round-trips a progression through compact base64url hash including unicode names', () => {
    const preset = STARTER_PRESETS[0]; // "Jazz ii–V–I (7ths)"
    const hash = encodeProgressionHash(preset);
    expect(hash.startsWith('#p=')).toBe(true);

    const decoded = decodeProgressionHash(hash);
    expect(decoded.error).toBeNull();
    expect(decoded.progression).not.toBeNull();
    expect(decoded.progression?.name).toBe(preset.name);
    expect(decoded.progression?.bpm).toBe(preset.bpm);
    expect(decoded.progression?.octave).toBe(preset.octave);
    expect(decoded.progression?.steps.map((s) => s.targets)).toEqual(
      preset.steps.map((s) => s.targets)
    );
    expect(decoded.progression?.steps.map((s) => s.beats)).toEqual(
      preset.steps.map((s) => s.beats)
    );
  });

  it('rejects malformed or out-of-range URL hashes safely without throwing', () => {
    expect(decodeProgressionHash('')).toEqual({ progression: null, error: null });
    expect(decodeProgressionHash('#other=123')).toEqual({ progression: null, error: null });

    const badBase64 = decodeProgressionHash('#p=%%%not-valid%%%');
    expect(badBase64.progression).toBeNull();
    expect(badBase64.error).toMatch(/invalid/i);

    const badPayload = btoa(JSON.stringify({ v: 1, n: 'Bad', b: 999, o: 0, s: [[[99, 99, 'M']], [], 2] }));
    const outOfRange = decodeProgressionHash(`#p=${badPayload}`);
    expect(outOfRange.progression).toBeNull();
    expect(outOfRange.error).not.toBeNull();
  });

  it('saves, updates, loads, and deletes progressions in localStorage', () => {
    const first = saveProgression({
      ...STARTER_PRESETS[0],
      id: 'user-1',
      name: 'My Jazz Loop',
      isPreset: false,
    });
    expect(first.error).toBeNull();
    expect(first.progressions).toHaveLength(1);

    const loaded = loadSavedProgressions();
    expect(loaded.error).toBeNull();
    expect(loaded.progressions).toHaveLength(1);
    expect(loaded.progressions[0].name).toBe('My Jazz Loop');

    const updated = saveProgression({
      ...first.saved,
      name: 'Renamed Jazz Loop',
    });
    expect(updated.progressions).toHaveLength(1);
    expect(updated.progressions[0].name).toBe('Renamed Jazz Loop');

    const afterDelete = deleteSavedProgression('user-1');
    expect(afterDelete.progressions).toHaveLength(0);
  });

  it('handles corrupted localStorage JSON safely', () => {
    window.localStorage.setItem(STORAGE_KEY, '{corrupt json');
    const result = loadSavedProgressions();
    expect(result.progressions).toEqual([]);
    expect(result.error).toMatch(/corrupted/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/storage/progressions.test.ts`
Expected: FAIL with `./progressions` not found.

- [ ] **Step 3: Implement `src/storage/progressions.ts`**

```ts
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
        id: `shared-${Date.now()}`,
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
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { progressions: [], error: null };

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
  const { progressions: existing } = loadSavedProgressions(lattice);
  const id = progression.isPreset || !progression.id ? `saved-${Date.now()}` : progression.id;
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
  return { progressions: next, saved, error };
}

export function deleteSavedProgression(
  id: string,
  lattice: TonnetzLattice = DEFAULT_LATTICE
): { progressions: Progression[]; error: string | null } {
  const { progressions: existing } = loadSavedProgressions(lattice);
  const next = existing.filter((p) => p.id !== id);
  const error = writeSavedProgressions(next);
  return { progressions: next, error };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/storage/progressions.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit Task 6**

```bash
git add src/storage/progressions.ts src/storage/progressions.test.ts
git commit -m "feat(storage): add localStorage persistence and URL hash codec"
```

---

### Task 7: Studio State Reducer & Hook

**Files:**
- Create: `src/state/useStudioState.ts`
- Test: `src/state/useStudioState.test.ts`

**Interfaces:**
- Consumes: `targetKey` from `src/music/tonnetz.ts`; `STARTER_PRESETS`, `cloneProgression` from `src/music/presets.ts`; `loadSavedProgressions`, `saveProgression`, `deleteSavedProgression`, `decodeProgressionHash` from `src/storage/progressions.ts`; types from `src/music/types.ts`.
- Produces:
  - `export interface StudioState`
  - `export type StudioAction`
  - `export function createInitialState(initialHash?: string): StudioState`
  - `export function studioReducer(state: StudioState, action: StudioAction): StudioState`
  - `export function useStudioState()`

- [ ] **Step 1: Write failing tests in `src/state/useStudioState.test.ts`**

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { createInitialState, studioReducer } from './useStudioState';
import { encodeProgressionHash } from '../storage/progressions';
import { STARTER_PRESETS } from '../music/presets';

describe('studioReducer', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('loads default starter preset or valid URL hash on initialization', () => {
    const defaultState = createInitialState('');
    expect(defaultState.progression.name).toBe(STARTER_PRESETS[0].name);
    expect(defaultState.notice).toBeNull();

    const hash = encodeProgressionHash(STARTER_PRESETS[1]);
    const fromHash = createInitialState(hash);
    expect(fromHash.progression.name).toBe(STARTER_PRESETS[1].name);
  });

  it('supports plain replace, Shift toggle layering, multitouch add, and step manipulation', () => {
    let state = createInitialState('');
    const cMaj = { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const };
    const eMin = { kind: 'triangle' as const, u: 0, v: 1, quality: 'm' as const };

    state = studioReducer(state, { type: 'REPLACE_SELECTION', target: cMaj });
    expect(state.selection).toEqual([cMaj]);

    // Shift-click layers Em onto C -> [C, Em]
    state = studioReducer(state, { type: 'TOGGLE_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj, eMin]);

    // Multitouch ADD_SELECTION is idempotent (doesn't toggle off)
    state = studioReducer(state, { type: 'ADD_SELECTION', target: eMin });
    expect(state.selection).toEqual([cMaj, eMin]);

    // Append active chord to progression
    const initialLen = state.progression.steps.length;
    state = studioReducer(state, { type: 'ADD_ACTIVE_CHORD' });
    expect(state.progression.steps).toHaveLength(initialLen + 1);
    expect(state.progression.steps[initialLen].targets).toEqual([cMaj, eMin]);

    // Cycle beat count 2 -> 4 -> 1 -> 2
    const addedId = state.progression.steps[initialLen].id;
    state = studioReducer(state, { type: 'CYCLE_STEP_BEATS', stepId: addedId });
    expect(state.progression.steps[initialLen].beats).toBe(4);
    state = studioReducer(state, { type: 'CYCLE_STEP_BEATS', stepId: addedId });
    expect(state.progression.steps[initialLen].beats).toBe(1);

    // Move left & remove
    state = studioReducer(state, { type: 'MOVE_STEP', index: initialLen, direction: -1 });
    expect(state.progression.steps[initialLen - 1].id).toBe(addedId);
    state = studioReducer(state, { type: 'REMOVE_STEP', stepId: addedId });
    expect(state.progression.steps).toHaveLength(initialLen);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/state/useStudioState.test.ts`
Expected: FAIL with `./useStudioState` not found.

- [ ] **Step 3: Implement `src/state/useStudioState.ts`**

```ts
import { useCallback, useReducer } from 'react';
import { STARTER_PRESETS, cloneProgression } from '../music/presets';
import { targetKey } from '../music/tonnetz';
import type {
  BeatCount,
  OctaveOffset,
  Progression,
  ProgressionStep,
  SelectionTarget,
} from '../music/types';
import {
  decodeProgressionHash,
  deleteSavedProgression,
  loadSavedProgressions,
  saveProgression,
} from '../storage/progressions';

export interface StudioState {
  selection: SelectionTarget[];
  progression: Progression;
  savedProgressions: Progression[];
  loop: boolean;
  volume: number;
  isPlaying: boolean;
  playingStepIndex: number | null;
  shiftHeld: boolean;
  notice: string | null;
}

export type StudioAction =
  | { type: 'REPLACE_SELECTION'; target: SelectionTarget }
  | { type: 'TOGGLE_SELECTION'; target: SelectionTarget }
  | { type: 'ADD_SELECTION'; target: SelectionTarget }
  | { type: 'SET_SELECTION'; targets: SelectionTarget[] }
  | { type: 'CLEAR_SELECTION' }
  | { type: 'ADD_ACTIVE_CHORD' }
  | { type: 'QUICK_ADD_TARGET'; target: SelectionTarget }
  | { type: 'REMOVE_STEP'; stepId: string }
  | { type: 'DUPLICATE_STEP'; stepId: string }
  | { type: 'MOVE_STEP'; index: number; direction: -1 | 1 }
  | { type: 'CYCLE_STEP_BEATS'; stepId: string }
  | { type: 'CLEAR_PROGRESSION' }
  | { type: 'SET_PROGRESSION_NAME'; name: string }
  | { type: 'SET_BPM'; bpm: number }
  | { type: 'SET_OCTAVE'; octave: OctaveOffset }
  | { type: 'SET_VOLUME'; volume: number }
  | { type: 'TOGGLE_LOOP' }
  | { type: 'SET_PLAYING'; isPlaying: boolean; stepIndex?: number | null }
  | { type: 'SET_PLAYING_STEP'; stepIndex: number | null }
  | { type: 'SET_SHIFT_HELD'; shiftHeld: boolean }
  | { type: 'SELECT_PROGRESSION'; progression: Progression }
  | { type: 'NEW_PROGRESSION' }
  | { type: 'SAVE_CURRENT' }
  | { type: 'DELETE_SAVED'; id: string }
  | { type: 'SET_NOTICE'; notice: string | null };

function nextStepId(): string {
  return `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function nextBeatCount(beats: BeatCount): BeatCount {
  if (beats === 1) return 2;
  if (beats === 2) return 4;
  return 1;
}

export function createInitialState(initialHash?: string): StudioState {
  const hash = initialHash !== undefined ? initialHash : window.location.hash;
  const savedResult = loadSavedProgressions();
  const hashResult = decodeProgressionHash(hash);

  const initialProgression = hashResult.progression ?? cloneProgression(STARTER_PRESETS[0]);
  if (!hashResult.progression) {
    initialProgression.isPreset = true;
    initialProgression.id = STARTER_PRESETS[0].id;
  }

  return {
    selection: initialProgression.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
    progression: initialProgression,
    savedProgressions: savedResult.progressions,
    loop: true,
    volume: 0.75,
    isPlaying: false,
    playingStepIndex: null,
    shiftHeld: false,
    notice: hashResult.error ?? savedResult.error,
  };
}

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'REPLACE_SELECTION':
      return { ...state, selection: [action.target] };

    case 'TOGGLE_SELECTION': {
      const key = targetKey(action.target);
      const exists = state.selection.some((t) => targetKey(t) === key);
      const nextSelection = exists
        ? state.selection.filter((t) => targetKey(t) !== key)
        : [...state.selection, action.target];
      return { ...state, selection: nextSelection };
    }

    case 'ADD_SELECTION': {
      const key = targetKey(action.target);
      if (state.selection.some((t) => targetKey(t) === key)) {
        return state;
      }
      return { ...state, selection: [...state.selection, action.target] };
    }

    case 'SET_SELECTION':
      return { ...state, selection: action.targets.map((t) => ({ ...t })) };

    case 'CLEAR_SELECTION':
      return { ...state, selection: [] };

    case 'ADD_ACTIVE_CHORD': {
      if (state.selection.length === 0) return state;
      const newStep: ProgressionStep = {
        id: nextStepId(),
        beats: 2,
        targets: state.selection.map((t) => ({ ...t })),
      };
      return {
        ...state,
        progression: {
          ...state.progression,
          steps: [...state.progression.steps, newStep],
        },
      };
    }

    case 'QUICK_ADD_TARGET': {
      const newStep: ProgressionStep = {
        id: nextStepId(),
        beats: 2,
        targets: [{ ...action.target }],
      };
      return {
        ...state,
        selection: [{ ...action.target }],
        progression: {
          ...state.progression,
          steps: [...state.progression.steps, newStep],
        },
      };
    }

    case 'REMOVE_STEP': {
      const steps = state.progression.steps.filter((s) => s.id !== action.stepId);
      return {
        ...state,
        progression: { ...state.progression, steps },
      };
    }

    case 'DUPLICATE_STEP': {
      const idx = state.progression.steps.findIndex((s) => s.id === action.stepId);
      if (idx < 0) return state;
      const source = state.progression.steps[idx];
      const copy: ProgressionStep = {
        id: nextStepId(),
        beats: source.beats,
        targets: source.targets.map((t) => ({ ...t })),
      };
      const steps = [
        ...state.progression.steps.slice(0, idx + 1),
        copy,
        ...state.progression.steps.slice(idx + 1),
      ];
      return { ...state, progression: { ...state.progression, steps } };
    }

    case 'MOVE_STEP': {
      const targetIndex = action.index + action.direction;
      const steps = [...state.progression.steps];
      if (
        action.index < 0 ||
        action.index >= steps.length ||
        targetIndex < 0 ||
        targetIndex >= steps.length
      ) {
        return state;
      }
      const [moved] = steps.splice(action.index, 1);
      steps.splice(targetIndex, 0, moved);
      return { ...state, progression: { ...state.progression, steps } };
    }

    case 'CYCLE_STEP_BEATS': {
      const steps = state.progression.steps.map((s) =>
        s.id === action.stepId ? { ...s, beats: nextBeatCount(s.beats) } : s
      );
      return { ...state, progression: { ...state.progression, steps } };
    }

    case 'CLEAR_PROGRESSION':
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        progression: { ...state.progression, steps: [] },
      };

    case 'SET_PROGRESSION_NAME':
      return {
        ...state,
        progression: { ...state.progression, name: action.name },
      };

    case 'SET_BPM': {
      const bpm = Math.max(40, Math.min(200, Math.round(action.bpm)));
      return { ...state, progression: { ...state.progression, bpm } };
    }

    case 'SET_OCTAVE':
      return { ...state, progression: { ...state.progression, octave: action.octave } };

    case 'SET_VOLUME':
      return { ...state, volume: Math.max(0, Math.min(1, action.volume)) };

    case 'TOGGLE_LOOP':
      return { ...state, loop: !state.loop };

    case 'SET_PLAYING':
      return {
        ...state,
        isPlaying: action.isPlaying,
        playingStepIndex: action.isPlaying ? (action.stepIndex ?? 0) : null,
      };

    case 'SET_PLAYING_STEP':
      return { ...state, playingStepIndex: action.stepIndex };

    case 'SET_SHIFT_HELD':
      return state.shiftHeld === action.shiftHeld ? state : { ...state, shiftHeld: action.shiftHeld };

    case 'SELECT_PROGRESSION': {
      const nextProg = action.progression.isPreset
        ? { ...cloneProgression(action.progression), id: action.progression.id, isPreset: true }
        : cloneProgression(action.progression);
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        progression: nextProg,
        selection: nextProg.steps[0]?.targets.map((t) => ({ ...t })) ?? [],
        notice: null,
      };
    }

    case 'NEW_PROGRESSION':
      return {
        ...state,
        isPlaying: false,
        playingStepIndex: null,
        selection: [],
        progression: {
          id: `draft-${Date.now()}`,
          name: 'Untitled Progression',
          bpm: 100,
          octave: 0,
          steps: [],
          isPreset: false,
        },
        notice: null,
      };

    case 'SAVE_CURRENT': {
      const result = saveProgression(state.progression);
      return {
        ...state,
        progression: result.saved,
        savedProgressions: result.progressions,
        notice: result.error ?? `Saved "${result.saved.name}".`,
      };
    }

    case 'DELETE_SAVED': {
      const result = deleteSavedProgression(action.id);
      const deletingCurrent = state.progression.id === action.id;
      const fallback = cloneProgression(STARTER_PRESETS[0]);
      fallback.id = STARTER_PRESETS[0].id;
      fallback.isPreset = true;
      return {
        ...state,
        savedProgressions: result.progressions,
        progression: deletingCurrent ? fallback : state.progression,
        isPlaying: deletingCurrent ? false : state.isPlaying,
        playingStepIndex: deletingCurrent ? null : state.playingStepIndex,
        notice: result.error ?? 'Deleted saved progression.',
      };
    }

    case 'SET_NOTICE':
      return { ...state, notice: action.notice };

    default:
      return state;
  }
}

export function useStudioState() {
  const [state, dispatch] = useReducer(studioReducer, undefined, () => createInitialState());
  const clearNotice = useCallback(() => dispatch({ type: 'SET_NOTICE', notice: null }), []);
  return { state, dispatch, clearNotice };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/state/useStudioState.test.ts`
Expected: PASS (2 tests passing).

- [ ] **Step 5: Commit Task 7**

```bash
git add src/state/useStudioState.ts src/state/useStudioState.test.ts
git commit -m "feat(state): add studio reducer and state management hook"
```

---

### Task 8: Interactive SVG Tonnetz Grid Component

**Files:**
- Create: `src/components/TonnetzGrid.tsx`
- Test: `src/components/TonnetzGrid.test.tsx`

**Interfaces:**
- Consumes: `getTargetsCentroid`, `targetKey` from `src/music/tonnetz.ts`; types from `src/music/types.ts`.
- Produces:
  - `export interface TonnetzGridProps`
  - `export function TonnetzGrid(props: TonnetzGridProps)`

- [ ] **Step 1: Write failing tests in `src/components/TonnetzGrid.test.tsx`**

```tsx
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildTonnetzLattice } from '../music/tonnetz';
import { TonnetzGrid } from './TonnetzGrid';

describe('TonnetzGrid', () => {
  const lattice = buildTonnetzLattice();

  it('calls onReplaceTarget on plain mouse click and onToggleTarget on Shift+click', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onAddTarget = vi.fn();
    const onQuickAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={onAddTarget}
        onQuickAddTarget={onQuickAddTarget}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');

    fireEvent.pointerDown(cMajor, { pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    fireEvent.pointerDown(eMinor, { pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: true });
    expect(onToggleTarget).toHaveBeenCalledWith({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
  });

  it('supports multitouch layering and latches selection across staggered pointer lifts', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onAddTarget = vi.fn();
    const onQuickAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={onAddTarget}
        onQuickAddTarget={onQuickAddTarget}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');
    const fMajor = screen.getByTestId('t:-1,0:M');

    // Finger 1 touches C major -> fresh selection
    fireEvent.pointerDown(cMajor, { pointerId: 10, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    // Finger 2 touches E minor while finger 1 is down -> layers onto chord
    fireEvent.pointerDown(eMinor, { pointerId: 11, pointerType: 'touch' });
    expect(onAddTarget).toHaveBeenCalledTimes(1);
    expect(onAddTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 1, quality: 'm' });

    // Staggered lifts: lifting finger 1 then finger 2 must NOT replace/shrink selection
    fireEvent.pointerUp(window, { pointerId: 10, pointerType: 'touch' });
    fireEvent.pointerUp(window, { pointerId: 11, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onToggleTarget).not.toHaveBeenCalled();

    // Next fresh single touch replaces latched chord
    fireEvent.pointerDown(fMajor, { pointerId: 12, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: -1, v: 0, quality: 'M' });
  });

  it('exposes accessible labels and pressed states for triangles and nodes', () => {
    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[{ kind: 'triangle', u: 0, v: 0, quality: 'M' }]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    expect(cMajor).toHaveAttribute('role', 'button');
    expect(cMajor).toHaveAttribute('aria-pressed', 'true');
    expect(cMajor).toHaveAttribute('aria-label', expect.stringMatching(/C major triad/i));

    const cNode = screen.getByTestId('n:0,0');
    expect(cNode).toHaveAttribute('role', 'button');
    expect(cNode).toHaveAttribute('aria-label', 'Note C');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/TonnetzGrid.test.tsx`
Expected: FAIL with `./TonnetzGrid` not found.

- [ ] **Step 3: Implement `src/components/TonnetzGrid.tsx`**

```tsx
import { useEffect, useMemo, useRef } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { PITCH_NAMES, getTargetsCentroid, targetKey } from '../music/tonnetz';
import type { ProgressionStep, SelectionTarget, TonnetzLattice } from '../music/types';

export interface TonnetzGridProps {
  lattice: TonnetzLattice;
  selection: readonly SelectionTarget[];
  steps: readonly ProgressionStep[];
  playingStepIndex: number | null;
  shiftHeld: boolean;
  onReplaceTarget: (target: SelectionTarget) => void;
  onToggleTarget: (target: SelectionTarget) => void;
  onAddTarget: (target: SelectionTarget) => void;
  onQuickAddTarget: (target: SelectionTarget) => void;
}

export function TonnetzGrid({
  lattice,
  selection,
  steps,
  playingStepIndex,
  shiftHeld,
  onReplaceTarget,
  onToggleTarget,
  onAddTarget,
  onQuickAddTarget,
}: TonnetzGridProps) {
  const activeTouchPointers = useRef<Set<number>>(new Set());

  useEffect(() => {
    const clearPointer = (event: globalThis.PointerEvent) => {
      activeTouchPointers.current.delete(event.pointerId);
    };
    const clearAllPointers = () => {
      activeTouchPointers.current.clear();
    };

    window.addEventListener('pointerup', clearPointer);
    window.addEventListener('pointercancel', clearPointer);
    window.addEventListener('blur', clearAllPointers);
    return () => {
      window.removeEventListener('pointerup', clearPointer);
      window.removeEventListener('pointercancel', clearPointer);
      window.removeEventListener('blur', clearAllPointers);
    };
  }, []);

  const selectedKeys = useMemo(() => new Set(selection.map(targetKey)), [selection]);

  const playingKeys = useMemo(() => {
    if (playingStepIndex === null || !steps[playingStepIndex]) {
      return new Set<string>();
    }
    return new Set(steps[playingStepIndex].targets.map(targetKey));
  }, [playingStepIndex, steps]);

  const pathPoints = useMemo(() => {
    return steps
      .map((step, index) => {
        const centroid = getTargetsCentroid(step.targets, lattice);
        return centroid ? { index, stepId: step.id, ...centroid } : null;
      })
      .filter((pt): pt is { index: number; stepId: string; x: number; y: number } => pt !== null);
  }, [steps, lattice]);

  const handlePointerDown = (event: PointerEvent<SVGElement>, target: SelectionTarget) => {
    if (event.pointerType === 'mouse') {
      if (event.button !== 0) return;
      if (event.shiftKey) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
      return;
    }

    // Touch or pen: multitouch gesture layering with latch on release
    event.preventDefault();
    if (activeTouchPointers.current.size === 0) {
      activeTouchPointers.current.add(event.pointerId);
      onReplaceTarget(target);
    } else {
      activeTouchPointers.current.add(event.pointerId);
      onAddTarget(target);
    }
  };

  const handleDoubleClick = (event: MouseEvent<SVGElement>, target: SelectionTarget) => {
    if (event.shiftKey) return;
    onQuickAddTarget(target);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGElement>, target: SelectionTarget) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
    } else if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const handleKeyUp = (event: KeyboardEvent<SVGElement>, target: SelectionTarget) => {
    if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
    }
  };

  const { minX, minY, width, height } = lattice.viewBox;

  return (
    <div className={`tonnetz-stage ${shiftHeld ? 'is-shift-held' : ''}`}>
      <svg
        className="tonnetz-svg"
        viewBox={`${minX} ${minY} ${width} ${height}`}
        role="group"
        aria-label="Interactive Tonnetz harmonic lattice"
      >
        <title>Interactive Tonnetz harmonic lattice</title>

        {/* Triangles layer */}
        <g className="tonnetz-triangles">
          {lattice.triangles.map((tri) => {
            const target: SelectionTarget = {
              kind: 'triangle',
              u: tri.u,
              v: tri.v,
              quality: tri.quality,
            };
            const isSelected = selectedKeys.has(tri.id);
            const isPlaying = playingKeys.has(tri.id);
            const points = tri.vertices.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
            const noteList = tri.pitchClasses.map((pc) => PITCH_NAMES[pc]).join(', ');
            const qualityName = tri.quality === 'M' ? 'major' : 'minor';

            return (
              <g
                key={tri.id}
                data-testid={tri.id}
                className={[
                  'tonnetz-triangle',
                  tri.quality === 'M' ? 'is-major' : 'is-minor',
                  isSelected ? 'is-selected' : '',
                  isPlaying ? 'is-playing' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${PITCH_NAMES[tri.rootPc]} ${qualityName} triad (${noteList})`}
                onPointerDown={(e) => handlePointerDown(e, target)}
                onDoubleClick={(e) => handleDoubleClick(e, target)}
                onKeyDown={(e) => handleKeyDown(e, target)}
                onKeyUp={(e) => handleKeyUp(e, target)}
              >
                <polygon points={points} />
                <text
                  x={tri.centroid.x}
                  y={tri.centroid.y + (tri.quality === 'M' ? 5 : -1)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="triangle-label"
                  aria-hidden="true"
                >
                  {tri.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Harmonic path overlay */}
        {pathPoints.length > 0 && (
          <g className="tonnetz-path" aria-hidden="true">
            {pathPoints.length > 1 && (
              <polyline
                className="harmonic-path-line"
                points={pathPoints.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')}
              />
            )}
            {pathPoints.map((pt) => {
              const isActiveStep = playingStepIndex === pt.index;
              return (
                <g
                  key={pt.stepId}
                  transform={`translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                  className={`path-badge ${isActiveStep ? 'is-playing' : ''}`}
                >
                  <circle r={11} />
                  <text textAnchor="middle" dominantBaseline="central">
                    {pt.index + 1}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Nodes layer (rendered on top for crisp vertex targeting) */}
        <g className="tonnetz-nodes">
          {lattice.nodes.map((node) => {
            const target: SelectionTarget = { kind: 'node', u: node.u, v: node.v };
            const isSelected = selectedKeys.has(node.id);
            const isPlaying = playingKeys.has(node.id);
            const isOrigin = node.u === 0 && node.v === 0;

            return (
              <g
                key={node.id}
                data-testid={node.id}
                transform={`translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})`}
                className={[
                  'tonnetz-node',
                  isOrigin ? 'is-origin' : '',
                  isSelected ? 'is-selected' : '',
                  isPlaying ? 'is-playing' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`Note ${node.name}`}
                onPointerDown={(e) => handlePointerDown(e, target)}
                onDoubleClick={(e) => handleDoubleClick(e, target)}
                onKeyDown={(e) => handleKeyDown(e, target)}
                onKeyUp={(e) => handleKeyUp(e, target)}
              >
                <circle r={16} />
                <text textAnchor="middle" dominantBaseline="central" aria-hidden="true">
                  {node.name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/TonnetzGrid.test.tsx`
Expected: PASS (3 tests passing).

- [ ] **Step 5: Commit Task 8**

```bash
git add src/components/TonnetzGrid.tsx src/components/TonnetzGrid.test.tsx
git commit -m "feat(ui): implement interactive SVG Tonnetz lattice with Shift-click and multitouch latch"
```

---

### Task 9: Studio UI Controls, Root App, Styling & End-to-End Tests

**Files:**
- Create: `src/components/HeaderBar.tsx`
- Create: `src/components/ActiveChordBar.tsx`
- Create: `src/components/TransportBar.tsx`
- Create: `src/components/ProgressionStrip.tsx`
- Create: `src/styles/app.css`
- Modify: `src/App.tsx`
- Modify: `src/main.tsx`
- Test: `src/App.test.tsx`

**Interfaces:**
- Consumes: `buildTonnetzLattice`, `getTargetRootPc`, `getTargetsPitchClasses`, `voiceChord` from `src/music/tonnetz.ts`; `describeTargets` from `src/music/chords.ts`; `STARTER_PRESETS` from `src/music/presets.ts`; `SineSynth` from `src/audio/synth.ts`; `ProgressionScheduler` from `src/audio/scheduler.ts`; `encodeProgressionHash` from `src/storage/progressions.ts`; `useStudioState` from `src/state/useStudioState.ts`; `TonnetzGrid` from `src/components/TonnetzGrid.tsx`.
- Produces: complete working application in `src/App.tsx` and verified production bundle in `dist/`.

- [ ] **Step 1: Create `src/components/HeaderBar.tsx`, `src/components/ActiveChordBar.tsx`, `src/components/TransportBar.tsx`, and `src/components/ProgressionStrip.tsx`**

Create `src/components/HeaderBar.tsx`:
```tsx
import type { Progression } from '../music/types';

export interface HeaderBarProps {
  progression: Progression;
  presets: readonly Progression[];
  savedProgressions: readonly Progression[];
  onSelectProgression: (progression: Progression) => void;
  onRename: (name: string) => void;
  onSave: () => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onCopyLink: () => void;
}

export function HeaderBar({
  progression,
  presets,
  savedProgressions,
  onSelectProgression,
  onRename,
  onSave,
  onNew,
  onDelete,
  onCopyLink,
}: HeaderBarProps) {
  const isSavedByUser = savedProgressions.some((p) => p.id === progression.id);

  const handleSelectChange = (id: string) => {
    const found =
      presets.find((p) => p.id === id) ?? savedProgressions.find((p) => p.id === id);
    if (found) onSelectProgression(found);
  };

  return (
    <header className="header-bar">
      <div className="header-brand">
        <h1>Tonnetz Studio</h1>
        <span className="header-subtitle">Harmonic Lattice Progression Builder</span>
      </div>

      <div className="header-controls">
        <div className="field-group">
          <label htmlFor="progression-select" className="visually-hidden">
            Load preset or saved progression
          </label>
          <select
            id="progression-select"
            className="control-select"
            value={
              presets.some((p) => p.id === progression.id) || isSavedByUser
                ? progression.id
                : ''
            }
            onChange={(e) => handleSelectChange(e.target.value)}
          >
            <option value="" disabled>
              Load progression…
            </option>
            <optgroup label="Starter Presets">
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {savedProgressions.length > 0 && (
              <optgroup label="Saved in Browser">
                {savedProgressions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="progression-name" className="visually-hidden">
            Progression name
          </label>
          <input
            id="progression-name"
            type="text"
            className="control-input"
            value={progression.name}
            maxLength={80}
            onChange={(e) => onRename(e.target.value)}
            placeholder="Progression name"
          />
        </div>

        <div className="button-group">
          <button type="button" className="btn btn-primary" onClick={onSave}>
            Save
          </button>
          <button type="button" className="btn" onClick={onNew}>
            New
          </button>
          {isSavedByUser && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onDelete(progression.id)}
            >
              Delete
            </button>
          )}
          <button type="button" className="btn" onClick={onCopyLink}>
            Copy Link
          </button>
        </div>
      </div>
    </header>
  );
}
```

Create `src/components/ActiveChordBar.tsx`:
```tsx
import type { ChordIdentity } from '../music/types';

export interface ActiveChordBarProps {
  chord: ChordIdentity;
  targetCount: number;
  shiftHeld: boolean;
  onAddChord: () => void;
  onAudition: () => void;
  onClearSelection: () => void;
}

export function ActiveChordBar({
  chord,
  targetCount,
  shiftHeld,
  onAddChord,
  onAudition,
  onClearSelection,
}: ActiveChordBarProps) {
  const hasSelection = targetCount > 0;

  return (
    <div className="active-chord-bar" role="region" aria-label="Active chord selection">
      <div className="chord-readout">
        <button
          type="button"
          className="chord-name-btn"
          onClick={onAudition}
          disabled={!hasSelection}
          aria-label={hasSelection ? `Audition ${chord.label}` : 'No chord selected'}
        >
          <span className="chord-label">{chord.label}</span>
        </button>

        <div className="note-chips" aria-label="Selected notes">
          {chord.noteNames.length > 0 ? (
            chord.noteNames.map((note) => (
              <span key={note} className="note-chip">
                {note}
              </span>
            ))
          ) : (
            <span className="chord-hint">
              Click a triangle or note — hold <kbd>Shift</kbd> (or use multitouch) to layer 7th &amp; 9th chords
            </span>
          )}
        </div>
      </div>

      <div className="active-chord-actions">
        <span className={`shift-indicator ${shiftHeld ? 'is-active' : ''}`}>
          {shiftHeld ? 'Shift held — click to layer' : 'Hold Shift to layer'}
        </span>

        <button
          type="button"
          className="btn btn-accent"
          onClick={onAddChord}
          disabled={!hasSelection}
        >
          + Add Chord
        </button>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onClearSelection}
          disabled={!hasSelection}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
```

Create `src/components/TransportBar.tsx`:
```tsx
import type { OctaveOffset } from '../music/types';

export interface TransportBarProps {
  isPlaying: boolean;
  canPlay: boolean;
  loop: boolean;
  bpm: number;
  volume: number;
  octave: OctaveOffset;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onBpmChange: (bpm: number) => void;
  onVolumeChange: (volume: number) => void;
  onOctaveChange: (octave: OctaveOffset) => void;
}

const OCTAVE_OPTIONS: readonly OctaveOffset[] = [-1, 0, 1];

export function TransportBar({
  isPlaying,
  canPlay,
  loop,
  bpm,
  volume,
  octave,
  onTogglePlay,
  onToggleLoop,
  onBpmChange,
  onVolumeChange,
  onOctaveChange,
}: TransportBarProps) {
  return (
    <div className="transport-bar">
      <div className="transport-primary">
        <button
          type="button"
          className={`btn ${isPlaying ? 'btn-stop' : 'btn-play'}`}
          onClick={onTogglePlay}
          disabled={!canPlay && !isPlaying}
        >
          {isPlaying ? '■ Stop' : '▶ Play'}
        </button>

        <button
          type="button"
          className={`btn ${loop ? 'btn-toggle-on' : ''}`}
          aria-pressed={loop}
          onClick={onToggleLoop}
        >
          Loop
        </button>
      </div>

      <div className="transport-sliders">
        <div className="slider-control">
          <label htmlFor="bpm-range">BPM</label>
          <input
            id="bpm-range"
            type="range"
            min={40}
            max={200}
            step={1}
            value={bpm}
            onChange={(e) => onBpmChange(Number(e.target.value))}
          />
          <span className="slider-value">{bpm}</span>
        </div>

        <div className="slider-control">
          <label htmlFor="volume-range">Vol</label>
          <input
            id="volume-range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(volume * 100)}
            onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
          />
          <span className="slider-value">{Math.round(volume * 100)}%</span>
        </div>

        <div className="octave-control" role="group" aria-label="Octave offset">
          <span className="octave-label">Oct</span>
          {OCTAVE_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              className={`btn btn-oct ${octave === opt ? 'is-active' : ''}`}
              aria-pressed={octave === opt}
              onClick={() => onOctaveChange(opt)}
            >
              {opt > 0 ? `+${opt}` : String(opt)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
```

Create `src/components/ProgressionStrip.tsx`:
```tsx
import { describeTargets } from '../music/chords';
import type { ProgressionStep } from '../music/types';

export interface ProgressionStripProps {
  steps: readonly ProgressionStep[];
  playingStepIndex: number | null;
  onSelectStep: (step: ProgressionStep) => void;
  onCycleBeats: (stepId: string) => void;
  onMoveStep: (index: number, direction: -1 | 1) => void;
  onDuplicateStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onClearAll: () => void;
}

export function ProgressionStrip({
  steps,
  playingStepIndex,
  onSelectStep,
  onCycleBeats,
  onMoveStep,
  onDuplicateStep,
  onRemoveStep,
  onClearAll,
}: ProgressionStripProps) {
  return (
    <div className="progression-strip">
      <div className="progression-header">
        <h2>Progression ({steps.length})</h2>
        {steps.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClearAll}>
            Clear All
          </button>
        )}
      </div>

      {steps.length === 0 ? (
        <p className="progression-empty">
          No chords yet. Click a triangle (or Shift+click multiple triangles) and press{' '}
          <kbd>Enter</kbd> or click <strong>+ Add Chord</strong>.
        </p>
      ) : (
        <ol className="progression-list" role="list">
          {steps.map((step, index) => {
            const chord = describeTargets(step.targets);
            const isPlaying = playingStepIndex === index;
            return (
              <li
                key={step.id}
                className={`step-card ${isPlaying ? 'is-playing' : ''}`}
                data-testid={`step-card-${index}`}
              >
                <div className="step-top">
                  <span className="step-index">{index + 1}</span>
                  <button
                    type="button"
                    className="step-beats-btn"
                    onClick={() => onCycleBeats(step.id)}
                    aria-label={`Change duration of step ${index + 1} (${chord.label}), currently ${step.beats} beats`}
                  >
                    {step.beats}b
                  </button>
                  <button
                    type="button"
                    className="step-remove-btn"
                    onClick={() => onRemoveStep(step.id)}
                    aria-label={`Remove step ${index + 1} (${chord.label})`}
                  >
                    ×
                  </button>
                </div>

                <button
                  type="button"
                  className="step-main-btn"
                  onClick={() => onSelectStep(step)}
                  aria-label={`Audition step ${index + 1}: ${chord.label}`}
                >
                  <span className="step-chord-name">{chord.label}</span>
                  <span className="step-chord-notes">{chord.noteNames.join(' ')}</span>
                </button>

                <div className="step-actions">
                  <button
                    type="button"
                    className="step-mini-btn"
                    disabled={index === 0}
                    onClick={() => onMoveStep(index, -1)}
                    aria-label={`Move step ${index + 1} left`}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="step-mini-btn"
                    onClick={() => onDuplicateStep(step.id)}
                    aria-label={`Duplicate step ${index + 1}`}
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    className="step-mini-btn"
                    disabled={index === steps.length - 1}
                    onClick={() => onMoveStep(index, 1)}
                    aria-label={`Move step ${index + 1} right`}
                  >
                    →
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Write `src/App.tsx`, update `src/main.tsx`, and create `src/styles/app.css`**

Replace `src/App.tsx`:
```tsx
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ProgressionScheduler } from './audio/scheduler';
import { SineSynth } from './audio/synth';
import type { SynthEngine } from './audio/synth';
import { ActiveChordBar } from './components/ActiveChordBar';
import { HeaderBar } from './components/HeaderBar';
import { ProgressionStrip } from './components/ProgressionStrip';
import { TonnetzGrid } from './components/TonnetzGrid';
import { TransportBar } from './components/TransportBar';
import { describeTargets } from './music/chords';
import { STARTER_PRESETS } from './music/presets';
import {
  buildTonnetzLattice,
  getTargetRootPc,
  getTargetsPitchClasses,
  targetKey,
  voiceChord,
} from './music/tonnetz';
import type { ProgressionStep, SelectionTarget } from './music/types';
import { useStudioState } from './state/useStudioState';
import { encodeProgressionHash } from './storage/progressions';

export interface AppProps {
  synth?: SynthEngine;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function App({ synth: injectedSynth }: AppProps) {
  const lattice = useMemo(() => buildTonnetzLattice(), []);
  const { state, dispatch, clearNotice } = useStudioState();

  const synthRef = useRef<SynthEngine | null>(null);
  if (!synthRef.current) {
    synthRef.current = injectedSynth ?? new SineSynth();
  }
  const schedulerRef = useRef<ProgressionScheduler | null>(null);
  if (!schedulerRef.current) {
    schedulerRef.current = new ProgressionScheduler(synthRef.current);
  }

  const activeChord = useMemo(() => describeTargets(state.selection), [state.selection]);

  const auditionTargets = useCallback(
    (targets: readonly SelectionTarget[]) => {
      if (targets.length === 0) return;
      const synth = synthRef.current!;
      const pcs = getTargetsPitchClasses(targets);
      const root = getTargetRootPc(targets[0]);
      const midiNotes = voiceChord(pcs, root, state.progression.octave);
      void synth.ensureReady().then((ok) => {
        if (!ok && !synth.isAvailable()) {
          dispatch({
            type: 'SET_NOTICE',
            notice: 'WebAudio is unavailable in this browser. Visual editing still works.',
          });
          return;
        }
        synth.playAudition(midiNotes);
      });
    },
    [state.progression.octave, dispatch]
  );

  // Sync volume & live playback config
  useEffect(() => {
    synthRef.current?.setVolume(state.volume);
  }, [state.volume]);

  useEffect(() => {
    schedulerRef.current?.updateConfig({
      bpm: state.progression.bpm,
      loop: state.loop,
      octave: state.progression.octave,
    });
  }, [state.progression.bpm, state.loop, state.progression.octave]);

  // Stop scheduler on unmount
  useEffect(() => {
    return () => {
      schedulerRef.current?.stop(false);
    };
  }, []);

  const stopPlayback = useCallback(() => {
    schedulerRef.current?.stop(false);
    dispatch({ type: 'SET_PLAYING', isPlaying: false });
  }, [dispatch]);

  const startPlayback = useCallback(async () => {
    if (state.progression.steps.length === 0) return;
    const synth = synthRef.current!;
    const ready = await synth.ensureReady();
    if (!ready && !synth.isAvailable()) {
      dispatch({
        type: 'SET_NOTICE',
        notice: 'WebAudio could not start in this browser.',
      });
      return;
    }

    dispatch({ type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    schedulerRef.current!.start(
      state.progression.steps,
      {
        bpm: state.progression.bpm,
        loop: state.loop,
        octave: state.progression.octave,
      },
      {
        onStepChange: (index) => dispatch({ type: 'SET_PLAYING_STEP', stepIndex: index }),
        onStop: () => dispatch({ type: 'SET_PLAYING', isPlaying: false }),
      }
    );
  }, [state.progression.steps, state.progression.bpm, state.progression.octave, state.loop, dispatch]);

  const togglePlay = useCallback(() => {
    if (state.isPlaying) {
      stopPlayback();
    } else {
      void startPlayback();
    }
  }, [state.isPlaying, stopPlayback, startPlayback]);

  // Stop playback if progression steps change while playing
  const prevStepsRef = useRef(state.progression.steps);
  useEffect(() => {
    if (prevStepsRef.current !== state.progression.steps && state.isPlaying) {
      stopPlayback();
    }
    prevStepsRef.current = state.progression.steps;
  }, [state.progression.steps, state.isPlaying, stopPlayback]);

  // Global keyboard shortcuts and Shift indicator
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: true });
        return;
      }
      if (isEditableElement(event.target)) return;

      if (event.key === 'Enter' && state.selection.length > 0) {
        event.preventDefault();
        dispatch({ type: 'ADD_ACTIVE_CHORD' });
      } else if (event.key === 'Escape') {
        if (state.isPlaying) stopPlayback();
        dispatch({ type: 'CLEAR_SELECTION' });
      } else if (event.key === ' ') {
        event.preventDefault();
        togglePlay();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: false });
      }
    };

    const onBlur = () => {
      dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: false });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [state.selection.length, state.isPlaying, stopPlayback, togglePlay, dispatch]);

  const handleReplaceTarget = useCallback(
    (target: SelectionTarget) => {
      dispatch({ type: 'REPLACE_SELECTION', target });
      auditionTargets([target]);
    },
    [dispatch, auditionTargets]
  );

  const handleToggleTarget = useCallback(
    (target: SelectionTarget) => {
      const key = targetKey(target);
      const exists = state.selection.some((t) => targetKey(t) === key);
      const next = exists
        ? state.selection.filter((t) => targetKey(t) !== key)
        : [...state.selection, target];
      dispatch({ type: 'TOGGLE_SELECTION', target });
      if (next.length > 0) {
        auditionTargets(next);
      }
    },
    [state.selection, dispatch, auditionTargets]
  );

  const handleAddTarget = useCallback(
    (target: SelectionTarget) => {
      const key = targetKey(target);
      const alreadyPresent = state.selection.some((t) => targetKey(t) === key);
      const next = alreadyPresent ? state.selection : [...state.selection, target];
      dispatch({ type: 'ADD_SELECTION', target });
      auditionTargets(next);
    },
    [state.selection, dispatch, auditionTargets]
  );

  const handleQuickAddTarget = useCallback(
    (target: SelectionTarget) => {
      dispatch({ type: 'QUICK_ADD_TARGET', target });
      auditionTargets([target]);
    },
    [dispatch, auditionTargets]
  );

  const handleSelectStep = useCallback(
    (step: ProgressionStep) => {
      dispatch({ type: 'SET_SELECTION', targets: step.targets });
      auditionTargets(step.targets);
    },
    [dispatch, auditionTargets]
  );

  const handleCopyLink = useCallback(async () => {
    const hash = encodeProgressionHash(state.progression);
    window.history.replaceState(null, '', hash);
    const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      dispatch({ type: 'SET_NOTICE', notice: 'Shareable link copied to clipboard.' });
    } catch {
      dispatch({ type: 'SET_NOTICE', notice: 'URL updated — copy it from your address bar.' });
    }
  }, [state.progression, dispatch]);

  return (
    <div className="studio-shell">
      <HeaderBar
        progression={state.progression}
        presets={STARTER_PRESETS}
        savedProgressions={state.savedProgressions}
        onSelectProgression={(prog) => {
          stopPlayback();
          dispatch({ type: 'SELECT_PROGRESSION', progression: prog });
        }}
        onRename={(name) => dispatch({ type: 'SET_PROGRESSION_NAME', name })}
        onSave={() => dispatch({ type: 'SAVE_CURRENT' })}
        onNew={() => {
          stopPlayback();
          dispatch({ type: 'NEW_PROGRESSION' });
        }}
        onDelete={(id) => {
          stopPlayback();
          dispatch({ type: 'DELETE_SAVED', id });
        }}
        onCopyLink={() => void handleCopyLink()}
      />

      <div className="notice-region" aria-live="polite" aria-atomic="true">
        {state.notice && (
          <div className="notice-banner">
            <span>{state.notice}</span>
            <button
              type="button"
              className="notice-dismiss"
              onClick={clearNotice}
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}
      </div>

      <main className="studio-main">
        <TonnetzGrid
          lattice={lattice}
          selection={state.selection}
          steps={state.progression.steps}
          playingStepIndex={state.playingStepIndex}
          shiftHeld={state.shiftHeld}
          onReplaceTarget={handleReplaceTarget}
          onToggleTarget={handleToggleTarget}
          onAddTarget={handleAddTarget}
          onQuickAddTarget={handleQuickAddTarget}
        />

        <ActiveChordBar
          chord={activeChord}
          targetCount={state.selection.length}
          shiftHeld={state.shiftHeld}
          onAddChord={() => dispatch({ type: 'ADD_ACTIVE_CHORD' })}
          onAudition={() => auditionTargets(state.selection)}
          onClearSelection={() => dispatch({ type: 'CLEAR_SELECTION' })}
        />
      </main>

      <footer className="studio-dock">
        <TransportBar
          isPlaying={state.isPlaying}
          canPlay={state.progression.steps.length > 0}
          loop={state.loop}
          bpm={state.progression.bpm}
          volume={state.volume}
          octave={state.progression.octave}
          onTogglePlay={togglePlay}
          onToggleLoop={() => dispatch({ type: 'TOGGLE_LOOP' })}
          onBpmChange={(bpm) => dispatch({ type: 'SET_BPM', bpm })}
          onVolumeChange={(volume) => dispatch({ type: 'SET_VOLUME', volume })}
          onOctaveChange={(octave) => dispatch({ type: 'SET_OCTAVE', octave })}
        />

        <ProgressionStrip
          steps={state.progression.steps}
          playingStepIndex={state.playingStepIndex}
          onSelectStep={handleSelectStep}
          onCycleBeats={(stepId) => dispatch({ type: 'CYCLE_STEP_BEATS', stepId })}
          onMoveStep={(index, direction) => dispatch({ type: 'MOVE_STEP', index, direction })}
          onDuplicateStep={(stepId) => dispatch({ type: 'DUPLICATE_STEP', stepId })}
          onRemoveStep={(stepId) => dispatch({ type: 'REMOVE_STEP', stepId })}
          onClearAll={() => {
            stopPlayback();
            dispatch({ type: 'CLEAR_PROGRESSION' });
          }}
        />
      </footer>
    </div>
  );
}

export default App;
```

Update `src/main.tsx` to import `./styles/app.css`:
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

Create `src/styles/app.css`:
```css
:root {
  --bg: #0e1118;
  --surface: #161b26;
  --surface-elevated: #1e2536;
  --border: #2b354d;
  --text: #eef2ff;
  --text-muted: #98a4c2;
  --major-fill: #1b2842;
  --major-hover: #24385e;
  --minor-fill: #241d38;
  --minor-hover: #322652;
  --selected-fill: #2f7df6;
  --selected-stroke: #8fc1ff;
  --playing-fill: #f59e0b;
  --playing-stroke: #fde68a;
  --accent: #38bdf8;
  --danger: #ef4444;
  --focus-ring: #38bdf8;
  --radius: 10px;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body,
#root {
  height: 100%;
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}

.visually-hidden:where(:not(:focus-within, :active)) {
  position: absolute !important;
  clip-path: inset(50%) !important;
  overflow: hidden !important;
  width: 1px !important;
  height: 1px !important;
  margin: -1px !important;
  padding: 0 !important;
  border: 0 !important;
  white-space: nowrap !important;
}

:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.studio-shell {
  display: grid;
  grid-template-rows: auto auto 1fr auto;
  min-height: 100dvh;
  max-width: 1280px;
  margin: 0 auto;
  padding: 12px 16px 16px;
  gap: 10px;
}

/* Header */
.header-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.header-brand {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.header-brand h1 {
  margin: 0;
  font-size: 1.2rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.header-subtitle {
  font-size: 0.82rem;
  color: var(--text-muted);
}

.header-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.control-select,
.control-input {
  min-height: 34px;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 0.875rem;
}

.control-input {
  width: 185px;
}

.button-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn {
  min-height: 34px;
  min-width: 34px;
  padding: 6px 12px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
}

.btn:hover:not(:disabled) {
  background: #28324a;
  border-color: #44557a;
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-primary {
  background: #2563eb;
  border-color: #3b82f6;
}

.btn-primary:hover:not(:disabled) {
  background: #1d4ed8;
}

.btn-accent {
  background: #0284c7;
  border-color: #38bdf8;
}

.btn-accent:hover:not(:disabled) {
  background: #0369a1;
}

.btn-play {
  background: #16a34a;
  border-color: #22c55e;
  min-width: 88px;
}

.btn-play:hover:not(:disabled) {
  background: #15803d;
}

.btn-stop {
  background: #dc2626;
  border-color: #ef4444;
  min-width: 88px;
}

.btn-toggle-on {
  background: #1e3a5f;
  border-color: var(--accent);
  color: #bae6fd;
}

.btn-danger {
  border-color: #7f1d1d;
  color: #fecaca;
}

.btn-danger:hover:not(:disabled) {
  background: #7f1d1d;
}

.btn-ghost {
  background: transparent;
}

.btn-sm {
  min-height: 28px;
  padding: 4px 10px;
  font-size: 0.78rem;
}

/* Notice banner */
.notice-region {
  min-height: 0;
}

.notice-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-radius: 8px;
  background: #172554;
  border: 1px solid #3b82f6;
  color: #dbeafe;
  font-size: 0.86rem;
}

.notice-dismiss {
  min-width: 28px;
  min-height: 28px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 1.1rem;
  cursor: pointer;
}

/* Main Tonnetz stage */
.studio-main {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.tonnetz-stage {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  background: radial-gradient(circle at 50% 45%, #171e2f 0%, #10141f 75%);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  user-select: none;
}

.tonnetz-stage.is-shift-held {
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.35);
}

.tonnetz-stage.is-shift-held .tonnetz-triangle,
.tonnetz-stage.is-shift-held .tonnetz-node {
  cursor: copy;
}

.tonnetz-svg {
  width: 100%;
  height: 100%;
  max-height: 56vh;
  touch-action: none;
  display: block;
}

.tonnetz-triangle {
  cursor: pointer;
}

.tonnetz-triangle polygon {
  stroke: #303d5c;
  stroke-width: 1.4;
  transition: fill 110ms ease, stroke 110ms ease;
}

.tonnetz-triangle.is-major polygon {
  fill: var(--major-fill);
}

.tonnetz-triangle.is-minor polygon {
  fill: var(--minor-fill);
}

.tonnetz-triangle.is-major:hover polygon {
  fill: var(--major-hover);
  stroke: #60a5fa;
}

.tonnetz-triangle.is-minor:hover polygon {
  fill: var(--minor-hover);
  stroke: #a78bfa;
}

.tonnetz-triangle.is-selected polygon {
  fill: var(--selected-fill);
  stroke: var(--selected-stroke);
  stroke-width: 2.2;
}

.tonnetz-triangle.is-playing polygon {
  fill: var(--playing-fill);
  stroke: var(--playing-stroke);
  stroke-width: 2.6;
}

.triangle-label {
  fill: #9eb0d6;
  font-size: 13px;
  font-weight: 600;
  pointer-events: none;
}

.tonnetz-triangle.is-selected .triangle-label {
  fill: #ffffff;
}

.tonnetz-triangle.is-playing .triangle-label {
  fill: #111827;
}

.tonnetz-node {
  cursor: pointer;
}

.tonnetz-node circle {
  fill: #141925;
  stroke: #4b5c82;
  stroke-width: 1.8;
  transition: fill 110ms ease, stroke 110ms ease;
}

.tonnetz-node.is-origin circle {
  stroke: #60a5fa;
  stroke-width: 2.2;
}

.tonnetz-node:hover circle {
  fill: #24314f;
  stroke: #93c5fd;
}

.tonnetz-node.is-selected circle {
  fill: #0ea5e9;
  stroke: #e0f2fe;
  stroke-width: 2.4;
}

.tonnetz-node.is-playing circle {
  fill: #f59e0b;
  stroke: #fef3c7;
  stroke-width: 2.6;
}

.tonnetz-node text {
  fill: #e2e8f0;
  font-size: 11px;
  font-weight: 700;
  pointer-events: none;
}

.tonnetz-node.is-playing text {
  fill: #111827;
}

.harmonic-path-line {
  fill: none;
  stroke: rgba(245, 158, 11, 0.55);
  stroke-width: 2.5;
  stroke-dasharray: 5 4;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.path-badge {
  pointer-events: none;
}

.path-badge circle {
  fill: rgba(15, 23, 42, 0.88);
  stroke: #f59e0b;
  stroke-width: 1.6;
}

.path-badge.is-playing circle {
  fill: #f59e0b;
  stroke: #ffffff;
}

.path-badge text {
  fill: #fde68a;
  font-size: 10px;
  font-weight: 700;
}

.path-badge.is-playing text {
  fill: #111827;
}

/* Active Chord Bar */
.active-chord-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.chord-readout {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.chord-name-btn {
  min-width: 82px;
  min-height: 36px;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 1.05rem;
  font-weight: 700;
  cursor: pointer;
}

.chord-name-btn:disabled {
  cursor: default;
  opacity: 0.6;
}

.note-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.note-chip {
  padding: 3px 8px;
  border-radius: 999px;
  background: #1e293b;
  border: 1px solid #334155;
  font-size: 0.8rem;
  font-weight: 600;
  color: #cbd5e1;
}

.chord-hint {
  font-size: 0.84rem;
  color: var(--text-muted);
}

kbd {
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  font-size: 0.78rem;
}

.active-chord-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.shift-indicator {
  font-size: 0.78rem;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--text-muted);
}

.shift-indicator.is-active {
  border-color: var(--accent);
  background: rgba(56, 189, 248, 0.16);
  color: #bae6fd;
  font-weight: 600;
}

/* Footer dock: Transport + Progression */
.studio-dock {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.transport-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.transport-primary,
.transport-sliders {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.slider-control {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.slider-control input[type='range'] {
  width: 100px;
  accent-color: var(--accent);
}

.slider-value {
  min-width: 34px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.octave-control {
  display: flex;
  align-items: center;
  gap: 4px;
}

.octave-label {
  font-size: 0.82rem;
  color: var(--text-muted);
  margin-right: 4px;
}

.btn-oct {
  min-height: 28px;
  min-width: 32px;
  padding: 2px 8px;
  font-size: 0.78rem;
}

.btn-oct.is-active {
  background: #1e3a5f;
  border-color: var(--accent);
  color: #bae6fd;
}

.progression-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.progression-header h2 {
  margin: 0;
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-muted);
}

.progression-empty {
  margin: 4px 0;
  font-size: 0.86rem;
  color: var(--text-muted);
}

.progression-list {
  list-style: none;
  margin: 0;
  padding: 2px 0 6px;
  display: flex;
  gap: 8px;
  overflow-x: auto;
}

.step-card {
  flex: 0 0 128px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  transition: border-color 120ms ease, background 120ms ease;
}

.step-card.is-playing {
  border-color: var(--playing-fill);
  background: #2c2416;
  box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.4);
}

.step-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.step-index {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--text-muted);
}

.step-beats-btn,
.step-remove-btn,
.step-mini-btn {
  min-width: 24px;
  min-height: 24px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 0.74rem;
  cursor: pointer;
}

.step-remove-btn:hover {
  border-color: var(--danger);
  color: #fca5a5;
}

.step-main-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: rgba(15, 23, 42, 0.55);
  color: var(--text);
  cursor: pointer;
  text-align: left;
}

.step-main-btn:hover {
  border-color: var(--accent);
}

.step-chord-name {
  font-size: 0.96rem;
  font-weight: 700;
}

.step-chord-notes {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.step-actions {
  display: flex;
  justify-content: space-between;
  gap: 4px;
}

.step-mini-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

@media (pointer: coarse) {
  .btn {
    min-height: 40px;
  }
  .step-beats-btn,
  .step-remove-btn,
  .step-mini-btn {
    min-width: 32px;
    min-height: 32px;
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition: none !important;
    animation: none !important;
  }
}
```

- [ ] **Step 3: Write end-to-end component tests in `src/App.test.tsx`**

```tsx
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { SynthEngine } from './audio/synth';

function createStubSynth(): SynthEngine {
  return {
    ensureReady: vi.fn().mockResolvedValue(true),
    isAvailable: () => true,
    getCurrentTime: () => 0,
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
    stopAll: vi.fn(),
  };
}

describe('App end-to-end studio flow', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('layers two triangles with Shift+click into Cmaj7, appends to progression, and saves to localStorage', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    render(<App synth={synth} />);

    // Clear starter preset progression first
    await user.click(screen.getByRole('button', { name: /clear all/i }));
    expect(screen.getByText(/no chords yet/i)).toBeInTheDocument();

    // Plain click C major triangle
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();

    // Shift+click E minor triangle -> Cmaj7
    fireEvent.pointerDown(screen.getByTestId('t:0,1:m'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    expect(screen.getByRole('button', { name: 'Audition Cmaj7' })).toBeInTheDocument();

    // Add to progression
    await user.click(screen.getByRole('button', { name: /\+ add chord/i }));
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('Cmaj7');

    // Rename & save
    const nameInput = screen.getByLabelText(/progression name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'My Four-Note Sketch');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(screen.getByText(/saved "my four-note sketch"/i)).toBeInTheDocument();
    expect(window.localStorage.getItem('tonnetz-studio:v1:saved')).toContain('My Four-Note Sketch');
  });

  it('resets Shift indicator on window blur', () => {
    render(<App synth={createStubSynth()} />);
    fireEvent.keyDown(window, { key: 'Shift' });
    expect(screen.getByText(/shift held — click to layer/i)).toBeInTheDocument();

    fireEvent.blur(window);
    expect(screen.getByText(/hold shift to layer/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 4: Run full test suite and production build**

Run:
```bash
npm test && npm run build
```
Expected:
- All Vitest suites (`tonnetz.test.ts`, `chords.test.ts`, `presets.test.ts`, `synth.test.ts`, `scheduler.test.ts`, `progressions.test.ts`, `useStudioState.test.ts`, `TonnetzGrid.test.tsx`, `App.test.tsx`) PASS with 0 failures.
- `tsc --noEmit && vite build` succeeds cleanly and outputs `dist/index.html` and bundled assets under `dist/assets/`.

- [ ] **Step 5: Commit Task 9**

```bash
git add src/components/HeaderBar.tsx src/components/ActiveChordBar.tsx src/components/TransportBar.tsx src/components/ProgressionStrip.tsx src/styles/app.css src/App.tsx src/main.tsx src/App.test.tsx
git commit -m "feat(app): assemble Tonnetz Studio UI controls, styling, and end-to-end tests"
```
