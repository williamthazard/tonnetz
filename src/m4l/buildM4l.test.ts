import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  buildAmxdBuffer,
  buildTonnetzPatcherJson,
  parseAmxdBuffer,
  validatePatcherIntegrity,
  type MaxBoxAttributes,
  type MaxPatcherBody,
} from '../../scripts/amxdBuilder.mjs';
import { buildM4lArtifacts } from '../../scripts/build-m4l.mjs';
import { encodeM4lState } from '../midi/progressionCodec';
import { buildTonnetzLattice } from '../music/tonnetz';
import { computeViewportTransform, latticeToScreen } from './hitTest';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..', '..');
const M4L_DIR = path.join(REPO_ROOT, 'm4l', 'Tonnetz Studio');
const AMXD_PATH = path.join(M4L_DIR, 'Tonnetz Studio.amxd');
const UI_JS_PATH = path.join(M4L_DIR, 'tonnetz-ui.js');
const LOM_JS_PATH = path.join(M4L_DIR, 'tonnetz-lom.js');
const README_PATH = path.join(M4L_DIR, 'README.md');

function collectBoxesByPredicate(
  body: MaxPatcherBody,
  predicate: (box: MaxBoxAttributes) => boolean
): MaxBoxAttributes[] {
  const matches: MaxBoxAttributes[] = [];
  for (let i = 0; i < body.boxes.length; i++) {
    const b = body.boxes[i].box;
    if (predicate(b)) {
      matches.push(b);
    }
  }
  return matches;
}

function hasEdge(
  body: MaxPatcherBody,
  sourceId: string,
  sourceOutlet: number | null,
  destId: string,
  destInlet: number | null
): boolean {
  for (let i = 0; i < body.lines.length; i++) {
    const line = body.lines[i].patchline;
    if (
      line.source[0] === sourceId &&
      (sourceOutlet === null || line.source[1] === sourceOutlet) &&
      line.destination[0] === destId &&
      (destInlet === null || line.destination[1] === destInlet)
    ) {
      return true;
    }
  }
  return false;
}

function findEs6Violations(code: string, filename: string): string[] {
  const sourceFile = ts.createSourceFile(
    filename,
    code,
    ts.ScriptTarget.ES5,
    true,
    ts.ScriptKind.JS
  );
  const violations: string[] = [];

  const parseDiags = (sourceFile as unknown as { parseDiagnostics?: ts.Diagnostic[] })
    .parseDiagnostics;
  if (Array.isArray(parseDiags)) {
    for (let i = 0; i < parseDiags.length; i++) {
      violations.push(
        `parseDiagnostic: ${ts.flattenDiagnosticMessageText(parseDiags[i].messageText, ' ')}`
      );
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isVariableDeclarationList(node)) {
      if ((node.flags & ts.NodeFlags.Let) !== 0) {
        violations.push(`ES6 let declaration at pos ${node.pos}`);
      }
      if ((node.flags & ts.NodeFlags.Const) !== 0) {
        violations.push(`ES6 const declaration at pos ${node.pos}`);
      }
    } else if (ts.isArrowFunction(node)) {
      violations.push(`ES6 arrow function at pos ${node.pos}`);
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      violations.push(`ES6 class at pos ${node.pos}`);
    } else if (ts.isForOfStatement(node)) {
      violations.push(`ES6 for..of at pos ${node.pos}`);
    } else if (
      ts.isTemplateExpression(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTaggedTemplateExpression(node)
    ) {
      violations.push(`ES6 template literal at pos ${node.pos}`);
    } else if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) {
      violations.push(`ES6 spread syntax at pos ${node.pos}`);
    } else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      violations.push(`ES6 destructuring pattern at pos ${node.pos}`);
    } else if (ts.isComputedPropertyName(node)) {
      violations.push(`ES6 computed property name at pos ${node.pos}`);
    } else if (ts.isMethodDeclaration(node) || ts.isShorthandPropertyAssignment(node)) {
      violations.push(`ES6 shorthand object method/property at pos ${node.pos}`);
    } else if (ts.isYieldExpression(node) || ts.isAwaitExpression(node)) {
      violations.push(`ES6+ generator/async syntax at pos ${node.pos}`);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

describe('M4L reproducible build, .amxd binary integrity, and ES5 sandbox', () => {
  it('writes all required M4L deliverables on disk and reproduces identical bytes deterministically', async () => {
    expect(fs.existsSync(AMXD_PATH)).toBe(true);
    expect(fs.existsSync(UI_JS_PATH)).toBe(true);
    expect(fs.existsSync(LOM_JS_PATH)).toBe(true);
    expect(fs.existsSync(README_PATH)).toBe(true);

    expect(fs.statSync(AMXD_PATH).size).toBeGreaterThan(256);
    expect(fs.statSync(UI_JS_PATH).size).toBeGreaterThan(1024);
    expect(fs.statSync(LOM_JS_PATH).size).toBeGreaterThan(512);
    expect(fs.statSync(README_PATH).size).toBeGreaterThan(128);

    const diskAmxd = fs.readFileSync(AMXD_PATH);
    const diskUi = fs.readFileSync(UI_JS_PATH, 'utf8');
    const diskLom = fs.readFileSync(LOM_JS_PATH, 'utf8');
    const diskReadme = fs.readFileSync(README_PATH, 'utf8');

    const runA = await buildM4lArtifacts({ write: false });
    const runB = await buildM4lArtifacts({ write: false });

    expect(Buffer.compare(runA.amxdBuffer, runB.amxdBuffer)).toBe(0);
    expect(runA.uiCode).toBe(runB.uiCode);
    expect(runA.lomCode).toBe(runB.lomCode);
    expect(runA.readme).toBe(runB.readme);

    expect(Buffer.compare(diskAmxd, runA.amxdBuffer)).toBe(0);
    expect(diskUi).toBe(runA.uiCode);
    expect(diskLom).toBe(runA.lomCode);
    expect(diskReadme).toBe(runA.readme);
  });

  it('encodes Tonnetz Studio.amxd with strict RIFF headers (ampf/mmmm, meta=7, ptch=jsonLen) and rejects corrupt buffers', () => {
    const raw = fs.readFileSync(AMXD_PATH);
    expect(raw.length).toBeGreaterThan(32);

    expect(raw.subarray(0, 4).toString('ascii')).toBe('ampf');
    expect(raw.readUInt32LE(4)).toBe(4);
    expect(raw.subarray(8, 12).toString('ascii')).toBe('mmmm');

    expect(raw.subarray(12, 16).toString('ascii')).toBe('meta');
    expect(raw.readUInt32LE(16)).toBe(4);
    expect(raw.readUInt32LE(20)).toBe(7);

    expect(raw.subarray(24, 28).toString('ascii')).toBe('ptch');
    const declaredJsonLen = raw.readUInt32LE(28);
    expect(declaredJsonLen).toBe(raw.length - 32);

    const jsonText = raw.subarray(32).toString('utf8');
    const decodedJson = JSON.parse(jsonText) as { patcher?: { boxes?: unknown[]; lines?: unknown[] } };
    expect(decodedJson.patcher).toBeDefined();
    expect(Array.isArray(decodedJson.patcher?.boxes)).toBe(true);
    expect(Array.isArray(decodedJson.patcher?.lines)).toBe(true);

    const parsed = parseAmxdBuffer(raw);
    expect(parsed.deviceType).toBe('mmmm');
    expect(parsed.metaVersion).toBe(7);
    expect(parsed.ptchLength).toBe(declaredJsonLen);

    // Negative cases: corrupt header, wrong size, truncated buffer
    const badMagic = Buffer.from(raw);
    badMagic.write('XXXX', 0, 'ascii');
    expect(() => parseAmxdBuffer(badMagic)).toThrow();

    const badLength = Buffer.from(raw);
    badLength.writeUInt32LE(declaredJsonLen + 10, 28);
    expect(() => parseAmxdBuffer(badLength)).toThrow();

    expect(() => parseAmxdBuffer(raw.subarray(0, 16))).toThrow();
  });

  it('validates patcher integrity, rejects broken patch cords and overflows, and verifies Live 12 wiring', () => {
    const raw = fs.readFileSync(AMXD_PATH);
    const { patcherJson } = parseAmxdBuffer(raw);

    const integrity = validatePatcherIntegrity(patcherJson);
    expect(integrity).toEqual({ ok: true, errors: [] });

    // Negative test 1: dangling destination box ID
    const danglingPatcher = buildTonnetzPatcherJson();
    danglingPatcher.patcher.lines.push({
      patchline: {
        source: [danglingPatcher.patcher.boxes[0].box.id, 0],
        destination: ['obj-nonexistent-999', 0],
      },
    });
    const danglingRes = validatePatcherIntegrity(danglingPatcher);
    expect(danglingRes.ok).toBe(false);
    expect(danglingRes.errors.length).toBeGreaterThan(0);

    // Negative test 2: out-of-range outlet index
    const badOutletPatcher = buildTonnetzPatcherJson();
    const firstBox = badOutletPatcher.patcher.boxes[0].box;
    const secondBox = badOutletPatcher.patcher.boxes[1].box;
    badOutletPatcher.patcher.lines.push({
      patchline: {
        source: [firstBox.id, firstBox.numoutlets + 5],
        destination: [secondBox.id, 0],
      },
    });
    const badOutletRes = validatePatcherIntegrity(badOutletPatcher);
    expect(badOutletRes.ok).toBe(false);
    expect(badOutletRes.errors.length).toBeGreaterThan(0);

    // Negative test 3: presentation control exceeding 169px height
    const overflowPatcher = buildTonnetzPatcherJson();
    overflowPatcher.patcher.boxes.push({
      box: {
        id: 'obj-overflow-test',
        maxclass: 'live.comment',
        text: 'Too tall',
        numinlets: 1,
        numoutlets: 0,
        patching_rect: [0, 0, 100, 20],
        presentation: 1,
        presentation_rect: [10, 155, 80, 24],
      },
    });
    const overflowRes = validatePatcherIntegrity(overflowPatcher);
    expect(overflowRes.ok).toBe(false);
    expect(overflowRes.errors.length).toBeGreaterThan(0);

    // Independent structural wiring verification on the actual .amxd patcher
    const root = patcherJson.patcher;
    expect(root.openinpresentation).toBe(1);
    expect(root.devicewidth).toBe(420);

    const presentationBoxes = collectBoxesByPredicate(root, (b) => b.presentation === 1);
    expect(presentationBoxes.length).toBeGreaterThanOrEqual(10);
    for (let i = 0; i < presentationBoxes.length; i++) {
      const rect = presentationBoxes[i].presentation_rect;
      expect(Array.isArray(rect)).toBe(true);
      expect(rect!.length).toBe(4);
      expect(rect![0]).toBeGreaterThanOrEqual(0);
      expect(rect![1]).toBeGreaterThanOrEqual(0);
      expect(rect![0] + rect![2]).toBeLessThanOrEqual(420);
      expect(rect![1] + rect![3]).toBeLessThanOrEqual(169);
    }

    const findObj = (textNeedle: string, maxclass?: string): MaxBoxAttributes => {
      const found = collectBoxesByPredicate(
        root,
        (b) =>
          (maxclass === undefined || b.maxclass === maxclass) &&
          typeof b.text === 'string' &&
          b.text.includes(textNeedle)
      );
      expect(found.length, `Expected object matching "${textNeedle}"`).toBeGreaterThan(0);
      return found[0];
    };

    const midiin = findObj('midiin', 'newobj');
    const midiout = findObj('midiout', 'newobj');
    const flushObj = findObj('flush', 'newobj');
    const packObj = findObj('pack 0 0', 'newobj');
    const midiformat = findObj('midiformat', 'newobj');
    const pattrObj = findObj('pattr tonnetz_state', 'newobj');
    const gateObj = findObj('gate 1', 'newobj');
    const tbsbObj = findObj('t b s b', 'newobj');
    const restorePrepend = findObj('prepend restore_state', 'newobj');
    const obsTempo = findObj('live.observer tempo', 'newobj');
    const obsPlay = findObj('live.observer is_playing', 'newobj');
    const plugsync = findObj('plugsync~', 'newobj');
    const modifiersObj = findObj('modifiers', 'newobj');
    const qmetroObj = findObj('qmetro 40', 'newobj');
    const lomJs = findObj('js @filename tonnetz-lom.js', 'newobj');
    const lomRoute = findObj('route status', 'newobj');
    const statusPrepend = findObj('prepend set_status', 'newobj');
    const subpatcherBox = findObj('p TonnetzLattice', 'newobj');
    const pcontrolObj = findObj('pcontrol', 'newobj');

    // Lossless MIDI Thru & [flush] -> [pack 0 0] -> [midiformat] -> [midiout]
    expect(hasEdge(root, midiin.id, 0, midiout.id, 0)).toBe(true);
    expect(hasEdge(root, flushObj.id, 0, packObj.id, 0)).toBe(true);
    expect(hasEdge(root, flushObj.id, 1, packObj.id, 1)).toBe(true);
    expect(hasEdge(root, packObj.id, 0, midiformat.id, 0)).toBe(true);
    expect(hasEdge(root, midiformat.id, 0, midiout.id, 0)).toBe(true);

    // [pattr tonnetz_state] blob config & echo-gated restore path
    expect(pattrObj.parameter_enable).toBe(1);
    const pattrValueOf = pattrObj.saved_attribute_attributes?.valueof;
    expect(pattrValueOf?.parameter_type).toBe(3);
    expect(pattrValueOf?.parameter_visibility).toBeUndefined();
    expect(pattrValueOf?.parameter_invisible).toBe(1);
    expect(hasEdge(root, tbsbObj.id, 1, pattrObj.id, 0)).toBe(true);
    expect(hasEdge(root, pattrObj.id, 0, gateObj.id, 1)).toBe(true);
    expect(hasEdge(root, gateObj.id, 0, restorePrepend.id, 0)).toBe(true);
    expect(hasEdge(root, restorePrepend.id, 0, subpatcherBox.id, 1)).toBe(true);

    // Live parameter storage visibility: pattr is sole .als store; UI controls hidden with initial_enable=0
    const findById = (id: string): MaxBoxAttributes => {
      const found = collectBoxesByPredicate(root, (b) => b.id === id);
      expect(found.length, `Expected box id "${id}"`).toBe(1);
      return found[0];
    };
    for (const uiId of [
      'obj-ui-play',
      'obj-ui-loop',
      'obj-ui-sync',
      'obj-ui-octave',
      'obj-ui-velocity',
    ]) {
      const valueof = findById(uiId).saved_attribute_attributes?.valueof;
      expect(valueof?.parameter_invisible, `${uiId} parameter_invisible`).toBe(2);
      expect(valueof?.parameter_initial_enable, `${uiId} parameter_initial_enable`).toBe(0);
      expect(valueof?.parameter_visibility, `${uiId} parameter_visibility`).toBeUndefined();
    }
    expect(findById('obj-ui-bpm').saved_attribute_attributes?.valueof?.parameter_invisible).toBe(2);

    // [live.thisdevice] has 3 outlets matching real Max for Live object
    const thisDeviceObj = findObj('live.thisdevice', 'newobj');
    expect(thisDeviceObj.numoutlets).toBe(3);

    // Live observer tempo, is_playing, plugsync~, modifiers, standalone metro, LOM clip creator, pcontrol
    const obsTempoPrepend = findObj('prepend live_tempo', 'newobj');
    const obsPlayChange = findObj('change', 'newobj');
    const obsPlayTbi = findObj('t b i', 'newobj');
    const obsPlayPrepend = findObj('prepend live_playing', 'newobj');
    const beatIntObj = findObj('int', 'newobj');
    const beatChangeObj = findObj('change -1', 'newobj');
    const beatPrependObj = findObj('prepend live_beat', 'newobj');
    const shiftChangeObj = findObj('change 0', 'newobj');
    const shiftPrependObj = findObj('prepend shift', 'newobj');
    const metroObj = findObj('metro 600', 'newobj');
    const beatTickMsg = findObj('beat_tick', 'message');
    const openBtn = collectBoxesByPredicate(
      root,
      (b) => b.maxclass === 'live.text' && b.text === 'Open Lattice'
    )[0];
    const openTbb = findObj('t b b', 'newobj');
    const openMsg = collectBoxesByPredicate(
      root,
      (b) => b.maxclass === 'message' && b.text === 'open'
    )[0];
    const openLatticeMsg = collectBoxesByPredicate(
      root,
      (b) => b.maxclass === 'message' && b.text === 'open_lattice'
    )[0];
    const clipPrepend = findObj('prepend create_clip_json', 'newobj');

    expect(obsTempo.numinlets).toBe(2);
    expect(obsPlay.numinlets).toBe(2);
    expect(hasEdge(root, obsTempo.id, 0, obsTempoPrepend.id, 0)).toBe(true);
    expect(hasEdge(root, obsTempoPrepend.id, 0, subpatcherBox.id, 1)).toBe(true);
    expect(hasEdge(root, obsPlay.id, 0, obsPlayChange.id, 0)).toBe(true);
    expect(hasEdge(root, obsPlayChange.id, 0, obsPlayTbi.id, 0)).toBe(true);
    expect(hasEdge(root, obsPlayTbi.id, 1, obsPlayPrepend.id, 0)).toBe(true);
    expect(hasEdge(root, obsPlayPrepend.id, 0, subpatcherBox.id, 1)).toBe(true);

    expect(hasEdge(root, plugsync.id, 6, beatIntObj.id, 0)).toBe(true);
    expect(hasEdge(root, beatIntObj.id, 0, beatChangeObj.id, 0)).toBe(true);
    expect(hasEdge(root, beatChangeObj.id, 0, beatPrependObj.id, 0)).toBe(true);
    expect(hasEdge(root, beatPrependObj.id, 0, subpatcherBox.id, 1)).toBe(true);

    expect(hasEdge(root, qmetroObj.id, 0, modifiersObj.id, 0)).toBe(true);
    expect(hasEdge(root, modifiersObj.id, 0, shiftChangeObj.id, 0)).toBe(true);
    expect(hasEdge(root, shiftChangeObj.id, 0, shiftPrependObj.id, 0)).toBe(true);
    expect(hasEdge(root, shiftPrependObj.id, 0, subpatcherBox.id, 1)).toBe(true);

    expect(hasEdge(root, metroObj.id, 0, beatTickMsg.id, 0)).toBe(true);
    expect(hasEdge(root, beatTickMsg.id, 0, subpatcherBox.id, 1)).toBe(true);

    expect(hasEdge(root, clipPrepend.id, 0, lomJs.id, 0)).toBe(true);
    expect(hasEdge(root, lomJs.id, 0, lomRoute.id, 0)).toBe(true);
    expect(hasEdge(root, lomRoute.id, 0, statusPrepend.id, 0)).toBe(true);
    expect(hasEdge(root, statusPrepend.id, 0, subpatcherBox.id, 1)).toBe(true);

    expect(openBtn).toBeDefined();
    expect(openMsg).toBeDefined();
    expect(openLatticeMsg).toBeDefined();
    expect(hasEdge(root, openBtn.id, 0, openTbb.id, 0)).toBe(true);
    expect(hasEdge(root, openTbb.id, 1, openMsg.id, 0)).toBe(true);
    expect(hasEdge(root, openMsg.id, 0, pcontrolObj.id, 0)).toBe(true);
    expect(hasEdge(root, pcontrolObj.id, 0, subpatcherBox.id, 0)).toBe(true);
    expect(hasEdge(root, openTbb.id, 0, openLatticeMsg.id, 0)).toBe(true);
    expect(hasEdge(root, openLatticeMsg.id, 0, subpatcherBox.id, 1)).toBe(true);

    // Subpatcher [p TonnetzLattice] internals: 860x640 patching window, no auto-opening loadbang, open_lattice route, dynamic sync_window
    expect(subpatcherBox.numinlets).toBe(2);
    expect(subpatcherBox.numoutlets).toBe(1);
    expect(subpatcherBox.patcher).toBeDefined();
    const sub = subpatcherBox.patcher!;
    expect(sub.rect).toEqual([120, 100, 860, 640]);
    expect(sub.openinpresentation).toBe(0);

    const subLoadbangs = collectBoxesByPredicate(
      sub,
      (b) => typeof b.text === 'string' && b.text.includes('loadbang')
    );
    expect(subLoadbangs).toHaveLength(0);

    const thispatchers = collectBoxesByPredicate(
      sub,
      (b) => typeof b.text === 'string' && b.text.includes('thispatcher')
    );
    expect(thispatchers.length).toBe(1);
    const jsuis = collectBoxesByPredicate(
      sub,
      (b) => b.maxclass === 'jsui' && b.filename === 'tonnetz-ui.js'
    );
    expect(jsuis.length).toBe(1);
    expect(jsuis[0].varname).toBe('tonnetz_jsui');
    expect(jsuis[0].patching_rect).toEqual([0, 0, 860, 640]);

    const subInlets = collectBoxesByPredicate(sub, (b) => b.maxclass === 'inlet');
    const subOutlets = collectBoxesByPredicate(sub, (b) => b.maxclass === 'outlet');
    expect(subInlets.length).toBe(2);
    expect(subOutlets.length).toBe(1);

    const subCtrlInlet = subInlets.find((b) => b.index === 1);
    const subMsgInlet = subInlets.find((b) => b.index === 2);
    expect(subCtrlInlet).toBeDefined();
    expect(subMsgInlet).toBeDefined();

    const routeOpenLattice = collectBoxesByPredicate(
      sub,
      (b) => b.maxclass === 'newobj' && b.text === 'route open_lattice'
    )[0];
    expect(routeOpenLattice).toBeDefined();
    expect(routeOpenLattice.numoutlets).toBe(2);

    const frontMsg = collectBoxesByPredicate(
      sub,
      (b) =>
        b.maxclass === 'message' &&
        b.text === 'window flags float, window exec, window front'
    )[0];
    expect(frontMsg).toBeDefined();
    const subDeferlow = collectBoxesByPredicate(
      sub,
      (b) => b.maxclass === 'newobj' && b.text === 'deferlow'
    )[0];
    expect(subDeferlow).toBeDefined();

    expect(hasEdge(sub, subMsgInlet!.id, 0, routeOpenLattice.id, 0)).toBe(true);
    expect(hasEdge(sub, routeOpenLattice.id, 0, frontMsg.id, 0)).toBe(true);
    expect(hasEdge(sub, frontMsg.id, 0, subDeferlow.id, 0)).toBe(true);
    expect(hasEdge(sub, subDeferlow.id, 0, thispatchers[0].id, 0)).toBe(true);
    expect(hasEdge(sub, routeOpenLattice.id, 1, jsuis[0].id, 0)).toBe(true);

    // Dynamic window resize polling: [loadmess 1] -> [qmetro 120] -> sync_window -> [jsui]
    const subLoadmess = collectBoxesByPredicate(
      sub,
      (b) => b.maxclass === 'newobj' && b.text === 'loadmess 1'
    )[0];
    const subQmetro = collectBoxesByPredicate(
      sub,
      (b) => b.maxclass === 'newobj' && b.text === 'qmetro 120'
    )[0];
    const subSyncTrigger = collectBoxesByPredicate(
      sub,
      (b) => typeof b.text === 'string' && b.text.includes('sync_window')
    )[0];
    expect(subLoadmess).toBeDefined();
    expect(subQmetro).toBeDefined();
    expect(subSyncTrigger).toBeDefined();
    expect(hasEdge(sub, subLoadmess.id, 0, subQmetro.id, 0)).toBe(true);
    expect(hasEdge(sub, subQmetro.id, 0, subSyncTrigger.id, 0)).toBe(true);
    expect(hasEdge(sub, subSyncTrigger.id, 0, jsuis[0].id, 0)).toBe(true);

    // Zero dead/unreferenced objects inside [p TonnetzLattice]
    const connectedSubIds = new Set<string>();
    for (let i = 0; i < sub.lines.length; i++) {
      connectedSubIds.add(sub.lines[i].patchline.source[0]);
      connectedSubIds.add(sub.lines[i].patchline.destination[0]);
    }
    for (let i = 0; i < sub.boxes.length; i++) {
      const boxId = sub.boxes[i].box.id;
      if (boxId !== subCtrlInlet!.id) {
        expect(connectedSubIds.has(boxId), `Dead/unwired box in subpatcher: ${boxId}`).toBe(true);
      }
    }

    // Also verify buildAmxdBuffer(buildTonnetzPatcherJson()) directly matches these Live 12 invariants
    const freshAmxd = parseAmxdBuffer(buildAmxdBuffer(buildTonnetzPatcherJson()));
    const freshSub = collectBoxesByPredicate(
      freshAmxd.patcherJson.patcher,
      (b) => b.text === 'p TonnetzLattice'
    )[0].patcher!;
    expect(freshSub.rect).toEqual([120, 100, 860, 640]);
    expect(freshSub.openinpresentation).toBe(0);
    expect(
      collectBoxesByPredicate(freshAmxd.patcherJson.patcher, (b) => b.id === 'obj-thisdevice')[0]
        .numoutlets
    ).toBe(3);

    // Check deterministic buildAmxdBuffer matches file
    expect(Buffer.compare(buildAmxdBuffer(patcherJson), raw)).toBe(0);
  });

  it('compiles tonnetz-ui.js and tonnetz-lom.js to strict ES5 AST with zero ES6+ constructs', () => {
    const uiCode = fs.readFileSync(UI_JS_PATH, 'utf8');
    const lomCode = fs.readFileSync(LOM_JS_PATH, 'utf8');

    expect(findEs6Violations(uiCode, 'tonnetz-ui.js')).toEqual([]);
    expect(findEs6Violations(lomCode, 'tonnetz-lom.js')).toEqual([]);
  });

  it('executes tonnetz-ui.js and tonnetz-lom.js inside a stripped ES5 node:vm sandbox without modern JS builtins', () => {
    const uiCode = fs.readFileSync(UI_JS_PATH, 'utf8');
    const lomCode = fs.readFileSync(LOM_JS_PATH, 'utf8');

    // --- 1. Stripped ES5 VM for tonnetz-ui.js ---
    const uiOutlets: Array<[number, unknown]> = [];
    const uiPosts: string[] = [];
    const scheduledTasks: Array<{ fn: () => void; delayMs: number; cancelled: boolean }> = [];
    let redrawCount = 0;
    let showTextCount = 0;
    let textMeasureCount = 0;

    function MockMaxTask(
      this: { fn: () => void; cancelled: boolean; schedule: (ms: number) => void; cancel: () => void },
      fn: () => void
    ) {
      const taskRecord = { fn, delayMs: 0, cancelled: false };
      scheduledTasks.push(taskRecord);
      this.fn = fn;
      this.cancelled = false;
      this.schedule = function schedule(ms: number) {
        taskRecord.delayMs = ms;
      };
      this.cancel = function cancel() {
        taskRecord.cancelled = true;
        this.cancelled = true;
      };
    }

    const uiContext = vm.createContext({
      Math,
      JSON,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      Error,
      TypeError,
      RangeError,
      SyntaxError,
      Date,
      RegExp,
      Map: undefined,
      Set: undefined,
      TextEncoder: undefined,
      TextDecoder: undefined,
      btoa: undefined,
      atob: undefined,
      box: { rect: [0, 0, 860, 640] },
      patcher: { wind: { size: [860, 640] } },
      Task: MockMaxTask,
      outlet: function mockOutlet(index: number, args: unknown) {
        uiOutlets.push([index, args]);
      },
      post: function mockPost() {
        const parts: string[] = [];
        for (let i = 0; i < arguments.length; i++) {
          parts.push(String(arguments[i]));
        }
        uiPosts.push(parts.join(' '));
      },
      mgraphics: {
        relative_coords: -1,
        autofill: -1,
        size: [860, 640],
        init: function init() {},
        redraw: function redraw() {
          redrawCount += 1;
        },
        set_source_rgba: function () {},
        rectangle: function () {},
        arc: function () {},
        new_path: function () {},
        move_to: function () {},
        line_to: function () {},
        close_path: function () {},
        fill: function () {},
        fill_preserve: function () {},
        stroke: function () {},
        set_line_width: function () {},
        select_font_face: function () {},
        set_font_size: function () {},
        text_measure: function (text: string) {
          textMeasureCount += 1;
          return [String(text).length * 7, 12];
        },
        text_extents: function () {
          throw new Error('text_extents must never be called in Max mgraphics');
        },
        show_text: function () {
          showTextCount += 1;
        },
      },
    });

    // Explicitly strip ES6+ globals and prototype helpers inside the VM realm
    vm.runInContext(
      `
      delete globalThis.Map;
      delete globalThis.Set;
      delete globalThis.Symbol;
      delete globalThis.TextEncoder;
      delete globalThis.TextDecoder;
      delete globalThis.btoa;
      delete globalThis.atob;
      delete Array.from;
      delete Array.prototype.find;
      delete Array.prototype.findIndex;
      delete Array.prototype.includes;
      delete Object.assign;
      delete Number.isFinite;
      delete Number.isInteger;
      delete String.prototype.startsWith;
      delete globalThis.globalThis;
      if (typeof Map !== 'undefined' || typeof Symbol !== 'undefined' || typeof globalThis !== 'undefined' || typeof Array.from !== 'undefined') {
        throw new Error('ES6 builtins were not stripped cleanly from sandbox');
      }
      `,
      uiContext
    );

    vm.runInContext(uiCode, uiContext, { filename: 'tonnetz-ui.js' });

    expect(uiContext.autowatch).toBe(1);
    expect(uiContext.inlets).toBe(1);
    expect(uiContext.outlets).toBe(1);
    expect((uiContext.mgraphics as { relative_coords: number }).relative_coords).toBe(0);
    expect((uiContext.mgraphics as { autofill: number }).autofill).toBe(0);

    const callUi = (name: string, ...args: unknown[]): unknown => {
      const fn = uiContext[name] as (...a: unknown[]) => unknown;
      expect(typeof fn, `Expected global ES5 function ${name}()`).toBe('function');
      return fn.apply(uiContext, args);
    };

    expect(callUi('hittest', 10, 10)).toBe(1);

    // Loadbang syncs controls + redraws
    uiOutlets.length = 0;
    callUi('loadbang');
    expect(uiOutlets).toContainEqual([0, ['bpm_out', 96]]);
    expect(uiOutlets).toContainEqual([0, ['sync_out', 'set', 1]]);
    expect(redrawCount).toBeGreaterThan(0);

    // Startup cmd_play(0) while synced and empty/uninitialized pattr restore_state do not clobber status
    uiOutlets.length = 0;
    callUi('cmd_play', 0);
    expect(uiOutlets).toEqual([[0, ['play_out', 'set', 0]]]);

    for (const emptyPattr of ['', '0', 'bang']) {
      uiOutlets.length = 0;
      callUi('restore_state', emptyPattr);
      expect(uiOutlets).toEqual([]);
    }

    // Dynamic sync_window updates box.rect & triggers onresize + redraw in stripped VM sandbox
    const redrawBeforeSync = redrawCount;
    callUi('sync_window');
    expect(redrawCount).toBe(redrawBeforeSync);
    (uiContext.patcher as { wind: { size: number[] } }).wind.size = [1024, 720];
    callUi('sync_window');
    expect((uiContext.box as { rect: number[] }).rect).toEqual([0, 0, 1024, 720]);
    expect(redrawCount).toBe(redrawBeforeSync + 1);
    callUi('paint');
    const resizedRegions = (
      callUi('__getTonnetzUiBridge') as {
        getRegions: () => Array<{ x: number; width: number }>;
      }
    ).getRegions();
    expect(resizedRegions.some((r) => r.x + r.width > 900)).toBe(true);

    (uiContext.patcher as { wind: { size: number[] } }).wind.size = [200, 180];
    callUi('sync_window');
    expect((uiContext.box as { rect: number[] }).rect).toEqual([0, 0, 320, 320]);
    expect(redrawCount).toBe(redrawBeforeSync + 2);

    // Guard read-only box.rect setter without throwing in strict ES5 VM sandbox
    const originalBox = uiContext.box;
    uiContext.box = Object.freeze({ rect: Object.freeze([0, 0, 320, 320]) });
    (uiContext.patcher as { wind: { size: number[] } }).wind.size = [860, 640];
    expect(() => callUi('sync_window')).not.toThrow();
    uiContext.box = originalBox;
    (uiContext.box as { rect: number[] }).rect = [0, 0, 860, 640];

    // Paint executes mgraphics with text_measure (never text_extents)
    callUi('paint');
    expect(textMeasureCount).toBeGreaterThan(0);
    expect(showTextCount).toBeGreaterThan(0);

    // Shift-staging Em (t:0,1:m) then C (t:0,0:M) -> Cmaj7/E with bass E4 (64)
    const lattice = buildTonnetzLattice();
    const transform = computeViewportTransform(lattice, 860, 640);
    const emCenter = latticeToScreen(
      lattice.triangleById.get('t:0,1:m')!.centroid.x,
      lattice.triangleById.get('t:0,1:m')!.centroid.y,
      transform
    );
    const cCenter = latticeToScreen(
      lattice.triangleById.get('t:0,0:M')!.centroid.x,
      lattice.triangleById.get('t:0,0:M')!.centroid.y,
      transform
    );

    uiOutlets.length = 0;
    callUi('shift', 1);
    callUi('onclick', emCenter.x, emCenter.y, 1, 0, 1);
    callUi('onclick', cCenter.x, cCenter.y, 1, 0, 1);
    expect(
      uiOutlets.some(([, msg]) => Array.isArray(msg) && msg[0] === 'note')
    ).toBe(false);

    callUi('shift', 0);
    expect(uiOutlets).toContainEqual([0, ['chord_out', 'set', 'Cmaj7/E']]);
    expect(uiOutlets).toContainEqual([0, ['note', 64, 96]]);
    expect(uiOutlets).toContainEqual([0, ['note', 67, 96]]);
    expect(uiOutlets).toContainEqual([0, ['note', 71, 96]]);
    expect(uiOutlets).toContainEqual([0, ['note', 72, 96]]);

    // Scheduled Task release fires cleanly
    expect(scheduledTasks.length).toBeGreaterThan(0);
    const latestTask = scheduledTasks[scheduledTasks.length - 1];
    expect(latestTask.delayMs).toBe(900);
    uiOutlets.length = 0;
    latestTask.fn();
    expect(uiOutlets).toContainEqual([0, ['note', 64, 0]]);

    // Transport, tempo, standalone beat, panic, restore_state, and create_clip emission
    callUi('live_tempo', 124);
    expect(uiOutlets).toContainEqual([0, ['bpm_out', 124]]);

    callUi('live_playing', 1);
    uiOutlets.length = 0;
    callUi('live_beat', 0);
    expect(uiOutlets.some(([, m]) => Array.isArray(m) && m[0] === 'note' && Number(m[2]) > 0)).toBe(
      true
    );
    callUi('live_playing', 0);

    uiOutlets.length = 0;
    callUi('cmd_sync', 0);
    callUi('cmd_play', 1);
    uiOutlets.length = 0;
    callUi('live_tempo', 150);
    expect(uiOutlets).toContainEqual([0, ['metro_ms', 400]]);
    expect(uiOutlets.some(([, m]) => Array.isArray(m) && m[0] === 'metro_out')).toBe(false);

    uiOutlets.length = 0;
    callUi('beat_tick', 1);
    expect(uiOutlets.some(([, m]) => Array.isArray(m) && m[0] === 'note' && Number(m[2]) > 0)).toBe(
      true
    );

    uiOutlets.length = 0;
    callUi('cmd_panic');
    expect(uiOutlets).toContainEqual([0, ['panic', 1]]);

    const encodedBlob = encodeM4lState({
      version: 1,
      progression: {
        id: 'vm-restored',
        name: 'VM Restored',
        bpm: 110,
        octave: 0,
        steps: [
          {
            id: 'vm-s0',
            beats: 2,
            targets: [
              { kind: 'triangle', u: 0, v: 1, quality: 'm' },
              { kind: 'triangle', u: 0, v: 0, quality: 'M' },
            ],
          },
        ],
      },
      velocity: 102,
      loop: false,
      transportSync: true,
    });
    uiOutlets.length = 0;
    callUi('restore_state', encodedBlob);
    expect(uiOutlets).toContainEqual([0, ['vel_out', 'set', 102]]);
    expect(uiOutlets).toContainEqual([0, ['loop_out', 'set', 0]]);
    expect(uiOutlets).toContainEqual([0, ['chord_out', 'set', 'Cmaj7/E']]);

    uiOutlets.length = 0;
    callUi('cmd_create_clip');
    const clipMsg = uiOutlets.find(
      ([, m]) => Array.isArray(m) && m[0] === 'clip_create'
    );
    expect(clipMsg).toBeDefined();
    const rawClipJson = String((clipMsg![1] as unknown[])[1]);

    // --- 2. Stripped ES5 VM for tonnetz-lom.js ---
    const lomOutlets: Array<[number, unknown]> = [];
    const createClipCalls: number[] = [];
    const setNameCalls: Array<[string, unknown]> = [];
    const addNotesPayloads: Array<{ notes: Array<Record<string, unknown>> }> = [];

    function MockLiveAPI(
      this: {
        id: number;
        path: string;
        unquotedpath: string;
        get: (prop: string) => unknown[];
        getcount: (prop: string) => number;
        set: (prop: string, val: unknown) => void;
        call: (method: string, arg: unknown) => void;
      },
      apiPath: string
    ) {
      this.path = apiPath;
      this.unquotedpath = apiPath;
      if (apiPath === 'this_device canonical_parent') {
        this.id = 11;
        this.get = function (prop: string) {
          return prop === 'has_midi_input' ? [1] : [0];
        };
        this.getcount = function (prop: string) {
          return prop === 'clip_slots' ? 2 : 0;
        };
        this.set = function () {};
        this.call = function () {};
      } else if (apiPath === 'this_device canonical_parent clip_slots 0') {
        this.id = 21;
        this.get = function () {
          return [1]; // slot 0 occupied
        };
        this.getcount = function () {
          return 0;
        };
        this.set = function () {};
        this.call = function () {};
      } else if (apiPath === 'this_device canonical_parent clip_slots 1') {
        this.id = 22;
        this.get = function () {
          return [0]; // slot 1 empty
        };
        this.getcount = function () {
          return 0;
        };
        this.set = function () {};
        this.call = function (method: string, arg: unknown) {
          if (method === 'create_clip') {
            createClipCalls.push(Number(arg));
          }
        };
      } else if (apiPath === 'this_device canonical_parent clip_slots 1 clip') {
        this.id = 31;
        this.get = function () {
          return [0];
        };
        this.getcount = function () {
          return 0;
        };
        this.set = function (prop: string, val: unknown) {
          setNameCalls.push([prop, val]);
        };
        this.call = function (method: string, arg: unknown) {
          if (method === 'add_new_notes') {
            addNotesPayloads.push(arg as { notes: Array<Record<string, unknown>> });
          }
        };
      } else {
        this.id = 0;
        this.get = function () {
          return [0];
        };
        this.getcount = function () {
          return 0;
        };
        this.set = function () {};
        this.call = function () {};
      }
    }

    const lomContext = vm.createContext({
      Math,
      JSON,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      Error,
      TypeError,
      RangeError,
      SyntaxError,
      LiveAPI: MockLiveAPI,
      outlet: function mockLomOutlet(index: number, args: unknown) {
        lomOutlets.push([index, args]);
      },
    });

    vm.runInContext(
      `
      delete globalThis.Map;
      delete globalThis.Set;
      delete globalThis.Symbol;
      delete globalThis.TextEncoder;
      delete globalThis.TextDecoder;
      delete globalThis.btoa;
      delete globalThis.atob;
      delete Array.from;
      delete Array.prototype.find;
      delete Array.prototype.findIndex;
      delete Array.prototype.includes;
      delete Object.assign;
      delete Number.isFinite;
      delete Number.isInteger;
      delete String.prototype.startsWith;
      delete globalThis.globalThis;
      if (typeof Map !== 'undefined' || typeof Symbol !== 'undefined' || typeof globalThis !== 'undefined' || typeof Array.from !== 'undefined') {
        throw new Error('ES6 builtins were not stripped cleanly from LOM sandbox');
      }
      `,
      lomContext
    );

    vm.runInContext(lomCode, lomContext, { filename: 'tonnetz-lom.js' });
    expect(lomContext.autowatch).toBe(1);
    expect(lomContext.inlets).toBe(1);
    expect(lomContext.outlets).toBe(1);

    const createClipJsonFn = lomContext.create_clip_json as (raw: unknown) => {
      ok: boolean;
      slotIndex: number | null;
      noteCount: number;
      message: string;
    };
    expect(typeof createClipJsonFn).toBe('function');

    const lomResult = createClipJsonFn(rawClipJson);
    expect(lomResult.ok).toBe(true);
    expect(lomResult.slotIndex).toBe(1);
    expect(createClipCalls).toEqual([2]);
    expect(setNameCalls).toEqual([['name', 'VM Restored']]);
    expect(addNotesPayloads).toHaveLength(1);
    expect(addNotesPayloads[0].notes.length).toBe(4);
    expect(addNotesPayloads[0].notes[0].pitch).toBe(64);
    for (let i = 0; i < addNotesPayloads[0].notes.length; i++) {
      expect('note_id' in addNotesPayloads[0].notes[i]).toBe(false);
    }
    expect(lomOutlets).toEqual([[0, ['status', lomResult.message]]]);

    // Check set_status handler round-trip back on uiContext
    uiOutlets.length = 0;
    callUi('set_status', lomResult.message);
    expect(uiOutlets).toContainEqual([0, ['status', lomResult.message]]);
    expect(uiPosts).toEqual([]);
  });
});
