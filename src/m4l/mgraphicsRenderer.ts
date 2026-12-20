import { describeTargets } from '../music/chords';
import { getChordContextAtBeat } from '../music/melody';
import { beatToTick16, buildStepBeatRanges, getTotalBeats } from '../music/noteEvents';
import { STARTER_PRESETS } from '../music/presets';
import {
  buildTonnetzLattice,
  getTargetsCentroid,
  midiToNoteName,
  nodeId,
  normalizePc,
  targetKey,
  voiceMelodyNote,
} from '../music/tonnetz';
import type { MelodyGridResolution, MelodyNote, MelodyStyle, TonnetzLattice } from '../music/types';
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_M4L_LAYOUT,
  DEFAULT_MELODY_ROLL_LOW_MIDI,
  DEFAULT_MELODY_ROLL_ROWS,
  computeM4lPaneLayout,
  computeViewportTransform,
  latticeToScreen,
  melodyNoteToRect,
  melodyRollRowPitch,
  sanitizeCanvasSize,
  type M4lPaneLayout,
  type MelodyRollGrid,
  type Rect2D,
  type UiHitRegion,
  type ViewportTransform,
} from './hitTest';
import type { M4lViewState } from './m4lController';

export interface MgraphicsLike {
  init?(): void;
  relative_coords?: number;
  autofill?: number;
  set_source_rgba(r: number, g: number, b: number, a: number): void;
  rectangle(x: number, y: number, width: number, height: number): void;
  arc(xc: number, yc: number, radius: number, angle1: number, angle2: number): void;
  new_path(): void;
  move_to(x: number, y: number): void;
  line_to(x: number, y: number): void;
  close_path(): void;
  fill(): void;
  fill_preserve(): void;
  stroke(): void;
  set_line_width(width: number): void;
  select_font_face(family: string, slant?: string, weight?: string): void;
  set_font_size(size: number): void;
  text_measure(text: string): [number, number];
  show_text(text: string): void;
}

export interface M4lRenderResult {
  width: number;
  height: number;
  transform: ViewportTransform;
  paneLayout: M4lPaneLayout;
  regions: UiHitRegion[];
  visibleStartIndex: number;
  visibleEndIndex: number;
  maxVisibleSteps: number;
}

type RgbaTuple = readonly [number, number, number, number];

interface ButtonLayout {
  region: UiHitRegion;
  displayText: string;
  fill: RgbaTuple;
  stroke: RgbaTuple;
  textColor: RgbaTuple;
}

interface ButtonSpec {
  id: string;
  label: string;
  displayText: string;
  width: number;
  action: UiHitRegion['action'];
  fill: RgbaTuple;
  stroke: RgbaTuple;
  textColor: RgbaTuple;
}

interface StepCardLayout {
  stepIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  beatsText: string;
  isPlaying: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  selectRegion: UiHitRegion;
  beatsDecRegion: UiHitRegion;
  beatsRegion: UiHitRegion;
  beatsIncRegion: UiHitRegion;
  removeRegion: UiHitRegion;
  leftRegion: UiHitRegion;
  dupRegion: UiHitRegion;
  rightRegion: UiHitRegion;
}

interface ComputedLayout {
  width: number;
  height: number;
  transform: ViewportTransform;
  paneLayout: M4lPaneLayout;
  row1Buttons: ButtonLayout[];
  row2Buttons: ButtonLayout[];
  chordReadoutMaxX: number;
  statusReadoutMaxX: number;
  melodyToolbarButtons: ButtonLayout[];
  melodyToolbarRightX: number;
  stripButtons: ButtonLayout[];
  stripSummaryMaxX: number;
  stepCards: StepCardLayout[];
  visibleStartIndex: number;
  visibleEndIndex: number;
  maxVisibleSteps: number;
  regions: UiHitRegion[];
}

const DEFAULT_LATTICE = buildTonnetzLattice();
const FONT_FAMILY = 'Arial';
const TWO_PI = Math.PI * 2;
const STRIP_MARGIN_X = 10;
const STRIP_CARD_GAP = 6;
const STRIP_MIN_CARD_WIDTH = 86;
const STRIP_MAX_CARD_WIDTH = 168;
const ACCIDENTAL_PCS = [1, 3, 6, 8, 10] as const;

const COLORS = {
  bg: [14 / 255, 17 / 255, 24 / 255, 1] as const,
  surface: [22 / 255, 27 / 255, 38 / 255, 1] as const,
  surfaceElevated: [30 / 255, 37 / 255, 54 / 255, 1] as const,
  plotBg: [16 / 255, 20 / 255, 31 / 255, 1] as const,
  border: [43 / 255, 53 / 255, 77 / 255, 1] as const,
  gridLine: [34 / 255, 43 / 255, 64 / 255, 0.9] as const,
  stepGridLine: [68 / 255, 84 / 255, 118 / 255, 0.95] as const,
  blackKeyRow: [12 / 255, 15 / 255, 24 / 255, 1] as const,
  whiteKeyRow: [19 / 255, 24 / 255, 36 / 255, 1] as const,
  chordToneCell: [26 / 255, 47 / 255, 76 / 255, 0.85] as const,
  chordRootCell: [35 / 255, 72 / 255, 108 / 255, 0.92] as const,
  text: [238 / 255, 242 / 255, 255 / 255, 1] as const,
  textMuted: [152 / 255, 164 / 255, 194 / 255, 1] as const,
  majorFill: [27 / 255, 40 / 255, 66 / 255, 1] as const,
  minorFill: [36 / 255, 29 / 255, 56 / 255, 1] as const,
  triStroke: [48 / 255, 61 / 255, 92 / 255, 1] as const,
  triLabel: [158 / 255, 176 / 255, 214 / 255, 1] as const,
  selectedFill: [37 / 255, 99 / 255, 235 / 255, 1] as const,
  selectedStroke: [143 / 255, 193 / 255, 255 / 255, 1] as const,
  playingFill: [245 / 255, 158 / 255, 11 / 255, 1] as const,
  playingStroke: [253 / 255, 230 / 255, 138 / 255, 1] as const,
  playingText: [17 / 255, 24 / 255, 39 / 255, 1] as const,
  playingTint: [48 / 255, 36 / 255, 16 / 255, 1] as const,
  goldStroke: [253 / 255, 230 / 255, 138 / 255, 1] as const,
  accent: [56 / 255, 189 / 255, 248 / 255, 1] as const,
  accentBg: [30 / 255, 58 / 255, 95 / 255, 1] as const,
  accentText: [186 / 255, 230 / 255, 253 / 255, 1] as const,
  noteBarFill: [56 / 255, 189 / 255, 248 / 255, 0.94] as const,
  noteBarText: [12 / 255, 19 / 255, 32 / 255, 1] as const,
  noteBarMutedFill: [71 / 255, 85 / 255, 105 / 255, 0.88] as const,
  primaryBtn: [37 / 255, 99 / 255, 235 / 255, 1] as const,
  primaryStroke: [59 / 255, 130 / 255, 246 / 255, 1] as const,
  playBtn: [22 / 255, 101 / 255, 52 / 255, 1] as const,
  playStroke: [34 / 255, 197 / 255, 94 / 255, 1] as const,
  stopBtn: [185 / 255, 28 / 255, 28 / 255, 1] as const,
  dangerStroke: [239 / 255, 68 / 255, 68 / 255, 1] as const,
  dangerBtn: [69 / 255, 20 / 255, 27 / 255, 1] as const,
  dangerText: [254 / 255, 202 / 255, 202 / 255, 1] as const,
  muteFill: [120 / 255, 53 / 255, 15 / 255, 1] as const,
  muteStroke: [245 / 255, 158 / 255, 11 / 255, 1] as const,
  muteText: [254 / 255, 243 / 255, 199 / 255, 1] as const,
  clipBtn: [3 / 255, 105 / 255, 161 / 255, 1] as const,
  nodeFill: [20 / 255, 25 / 255, 37 / 255, 1] as const,
  nodeStroke: [75 / 255, 92 / 255, 130 / 255, 1] as const,
  originStroke: [96 / 255, 165 / 255, 250 / 255, 1] as const,
  nodeSelectedFill: [3 / 255, 105 / 255, 161 / 255, 1] as const,
  nodeSelectedStroke: [125 / 255, 211 / 255, 252 / 255, 1] as const,
  nodeText: [226 / 255, 232 / 255, 240 / 255, 1] as const,
  pathLine: [245 / 255, 158 / 255, 11 / 255, 0.62] as const,
  badgeBg: [15 / 255, 23 / 255, 42 / 255, 0.92] as const,
  white: [1, 1, 1, 1] as const,
  disabledText: [100 / 255, 116 / 255, 139 / 255, 1] as const,
};

/** Computes how many progression step cards fit concurrently across `width`. */
export function getStepStripMaxVisible(width: number): number {
  const safe = sanitizeCanvasSize(width, DEFAULT_CANVAS_HEIGHT);
  const innerWidth = safe.width - STRIP_MARGIN_X * 2;
  return Math.max(
    1,
    Math.floor((innerWidth + STRIP_CARD_GAP) / (STRIP_MIN_CARD_WIDTH + STRIP_CARD_GAP))
  );
}

/** Clamps a progression strip scroll offset safely to `[0, Math.max(0, stepCount - maxVisible)]`. */
export function clampStepScrollOffset(
  scrollOffset: number | undefined,
  stepCount: number,
  maxVisible: number
): number {
  if (stepCount <= maxVisible || maxVisible <= 0) {
    return 0;
  }
  const maxOffset = Math.max(0, stepCount - maxVisible);
  const raw =
    typeof scrollOffset === 'number' && isFinite(scrollOffset)
      ? Math.floor(scrollOffset)
      : 0;
  return Math.max(0, Math.min(maxOffset, raw));
}

/** Adjusts `currentOffset` minimally so `targetStepIndex` is visible in `[offset, offset + maxVisible)`. */
export function revealStepInWindow(
  currentOffset: number,
  targetStepIndex: number,
  stepCount: number,
  maxVisible: number
): number {
  const clampedCurrent = clampStepScrollOffset(currentOffset, stepCount, maxVisible);
  if (stepCount <= maxVisible || maxVisible <= 0) {
    return 0;
  }
  const safeTarget = Math.max(0, Math.min(stepCount - 1, Math.floor(targetStepIndex)));
  let nextOffset = clampedCurrent;
  if (safeTarget < clampedCurrent) {
    nextOffset = safeTarget;
  } else if (safeTarget >= clampedCurrent + maxVisible) {
    nextOffset = safeTarget - maxVisible + 1;
  }
  return clampStepScrollOffset(nextOffset, stepCount, maxVisible);
}

function isAccidentalPc(pc: number): boolean {
  for (let i = 0; i < ACCIDENTAL_PCS.length; i++) {
    if (ACCIDENTAL_PCS[i] === pc) {
      return true;
    }
  }
  return false;
}

function containsNumber(list: readonly number[], value: number): boolean {
  for (let i = 0; i < list.length; i++) {
    if (list[i] === value) {
      return true;
    }
  }
  return false;
}

function formatGridLabel(grid: MelodyGridResolution): string {
  if (grid === 1) return '1/4';
  if (grid === 0.25) return '1/16';
  return '1/8';
}

function formatStyleLabel(style: MelodyStyle): string {
  if (style === 'arpeggio') return 'Arp';
  if (style === 'syncopated') return 'Syncop';
  if (style === 'counterline') return 'Counter';
  return 'Lyrical';
}

function findSelectedNote(melody: readonly MelodyNote[], selectedId: string | null): MelodyNote | null {
  if (!selectedId) return null;
  for (let i = 0; i < melody.length; i++) {
    if (melody[i].id === selectedId) {
      return melody[i];
    }
  }
  return null;
}

function setColor(mg: MgraphicsLike, rgba: RgbaTuple): void {
  mg.set_source_rgba(rgba[0], rgba[1], rgba[2], rgba[3]);
}

function fillAndStrokeRect(
  mg: MgraphicsLike,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: RgbaTuple,
  stroke?: RgbaTuple,
  lineWidth: number = 1
): void {
  mg.new_path();
  mg.rectangle(x, y, width, height);
  setColor(mg, fill);
  if (stroke) {
    mg.fill_preserve();
    setColor(mg, stroke);
    mg.set_line_width(lineWidth);
    mg.stroke();
  } else {
    mg.fill();
  }
}

function drawStrokeLine(
  mg: MgraphicsLike,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: RgbaTuple,
  lineWidth: number = 1
): void {
  mg.new_path();
  mg.move_to(x1, y1);
  mg.line_to(x2, y2);
  setColor(mg, stroke);
  mg.set_line_width(lineWidth);
  mg.stroke();
}

function measureText(mg: MgraphicsLike, text: string): [number, number] {
  const measured = mg.text_measure(text);
  if (
    Array.isArray(measured) &&
    typeof measured[0] === 'number' &&
    typeof measured[1] === 'number'
  ) {
    return [measured[0], measured[1]];
  }
  return [text.length * 7, 12];
}

function fitTextToWidth(mg: MgraphicsLike, text: string, maxWidth: number): string {
  if (maxWidth <= 4 || text.length === 0) {
    return '';
  }
  const initial = measureText(mg, text);
  if (initial[0] <= maxWidth) {
    return text;
  }

  let candidate = text;
  while (candidate.length > 1) {
    candidate = candidate.slice(0, candidate.length - 1);
    const withEllipsis = candidate + '…';
    if (measureText(mg, withEllipsis)[0] <= maxWidth) {
      return withEllipsis;
    }
  }
  return measureText(mg, text.slice(0, 1))[0] <= maxWidth ? text.slice(0, 1) : '';
}

function paintMeasuredCenteredText(
  mg: MgraphicsLike,
  text: string,
  centerX: number,
  centerY: number,
  color: RgbaTuple
): void {
  const dims = measureText(mg, text);
  const tx = centerX - dims[0] / 2;
  const ty = centerY + dims[1] * 0.35;
  setColor(mg, color);
  mg.move_to(tx, ty);
  mg.show_text(text);
}

function drawCenteredText(
  mg: MgraphicsLike,
  text: string,
  centerX: number,
  centerY: number,
  color: RgbaTuple,
  fontSize: number
): void {
  if (text.length === 0) {
    return;
  }
  mg.select_font_face(FONT_FAMILY);
  mg.set_font_size(fontSize);
  paintMeasuredCenteredText(mg, text, centerX, centerY, color);
}

function drawFittedCenteredText(
  mg: MgraphicsLike,
  text: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  color: RgbaTuple,
  fontSize: number
): void {
  if (text.length === 0 || maxWidth <= 4) {
    return;
  }
  mg.select_font_face(FONT_FAMILY);
  mg.set_font_size(fontSize);
  const fitted = fitTextToWidth(mg, text, maxWidth);
  if (fitted.length === 0) {
    return;
  }
  paintMeasuredCenteredText(mg, fitted, centerX, centerY, color);
}

function drawLeftText(
  mg: MgraphicsLike,
  text: string,
  x: number,
  centerY: number,
  maxWidth: number,
  color: RgbaTuple,
  fontSize: number
): void {
  if (text.length === 0 || maxWidth <= 4) {
    return;
  }
  mg.select_font_face(FONT_FAMILY);
  mg.set_font_size(fontSize);
  const fitted = fitTextToWidth(mg, text, maxWidth);
  if (fitted.length === 0) {
    return;
  }
  const dims = measureText(mg, fitted);
  const ty = centerY + dims[1] * 0.35;
  setColor(mg, color);
  mg.move_to(x, ty);
  mg.show_text(fitted);
}

function computeScaledRowMetrics(
  specs: readonly ButtonSpec[],
  maxRowWidth: number,
  btnGap: number
): { widths: number[]; gap: number } {
  let totalWidths = 0;
  for (let i = 0; i < specs.length; i++) {
    totalWidths += specs[i].width;
  }
  const gapCount = Math.max(0, specs.length - 1);
  const naturalTotal = totalWidths + gapCount * btnGap;
  const effectiveGap = naturalTotal > maxRowWidth ? (maxRowWidth < 320 ? 1 : 2) : btnGap;
  const availableWidths = Math.max(specs.length * 10, maxRowWidth - gapCount * effectiveGap);
  const scale = totalWidths > availableWidths ? availableWidths / totalWidths : 1;

  const widths: number[] = [];
  for (let i = 0; i < specs.length; i++) {
    widths.push(
      scale < 1 ? Math.max(10, Math.floor(specs[i].width * scale)) : specs[i].width
    );
  }
  return { widths, gap: effectiveGap };
}

function layoutRightAlignedRow(
  specs: readonly ButtonSpec[],
  rowY: number,
  rowH: number,
  safeWidth: number,
  marginX: number,
  btnGap: number,
  minLeftReserved: number,
  regionsOut: UiHitRegion[]
): { buttons: ButtonLayout[]; leftEdge: number } {
  const maxRowWidth = Math.max(40, safeWidth - marginX * 2 - minLeftReserved);
  const { widths, gap } = computeScaledRowMetrics(specs, maxRowWidth, btnGap);

  const buttons: ButtonLayout[] = [];
  let cursorRight = safeWidth - marginX;
  for (let i = specs.length - 1; i >= 0; i--) {
    const spec = specs[i];
    const width = widths[i];
    const x = cursorRight - width;
    const region: UiHitRegion = {
      id: spec.id,
      x,
      y: rowY,
      width,
      height: rowH,
      action: spec.action,
      label: spec.label,
    };
    buttons.unshift({
      region,
      displayText: spec.displayText,
      fill: spec.fill,
      stroke: spec.stroke,
      textColor: spec.textColor,
    });
    cursorRight = x - gap;
  }
  for (let i = 0; i < buttons.length; i++) {
    regionsOut.push(buttons[i].region);
  }
  return { buttons, leftEdge: cursorRight };
}

function layoutLeftAlignedRow(
  specs: readonly ButtonSpec[],
  startX: number,
  rowY: number,
  rowH: number,
  maxRowWidth: number,
  btnGap: number,
  regionsOut: UiHitRegion[]
): { buttons: ButtonLayout[]; rightEdge: number } {
  const { widths, gap } = computeScaledRowMetrics(specs, Math.max(40, maxRowWidth), btnGap);
  const buttons: ButtonLayout[] = [];
  let cursorX = startX;

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const width = widths[i];
    const region: UiHitRegion = {
      id: spec.id,
      x: cursorX,
      y: rowY,
      width,
      height: rowH,
      action: spec.action,
      label: spec.label,
    };
    buttons.push({
      region,
      displayText: spec.displayText,
      fill: spec.fill,
      stroke: spec.stroke,
      textColor: spec.textColor,
    });
    regionsOut.push(region);
    cursorX += width + gap;
  }

  return { buttons, rightEdge: cursorX };
}

function buildHeaderLayout(
  viewState: M4lViewState,
  safeWidth: number,
  marginX: number,
  regions: UiHitRegion[]
): {
  row1Buttons: ButtonLayout[];
  row2Buttons: ButtonLayout[];
  chordReadoutMaxX: number;
  statusReadoutMaxX: number;
} {
  const minLeftReserved = safeWidth >= 600 ? 80 : safeWidth >= 400 ? 44 : 24;
  const keyActive = viewState.transpose !== 0;

  const row1Specs: ButtonSpec[] = [
    {
      id: 'btn-key-prev',
      label: '<',
      displayText: '<',
      width: 18,
      action: { kind: 'cycle_transpose', direction: -1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-key-cycle',
      label: 'Key ' + viewState.keyName,
      displayText: 'Key ' + viewState.keyName,
      width: 48,
      action: { kind: 'cycle_transpose', direction: 1 },
      fill: keyActive ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: keyActive ? COLORS.accent : COLORS.border,
      textColor: keyActive ? COLORS.accentText : COLORS.text,
    },
    {
      id: 'btn-key-next',
      label: '>',
      displayText: '>',
      width: 18,
      action: { kind: 'cycle_transpose', direction: 1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-view-lattice',
      label: 'Lat',
      displayText: 'Lat',
      width: 28,
      action: { kind: 'set_view_mode', viewMode: 'lattice' },
      fill: viewState.viewMode === 'lattice' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.viewMode === 'lattice' ? COLORS.accent : COLORS.border,
      textColor: viewState.viewMode === 'lattice' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-view-split',
      label: 'Split',
      displayText: 'Split',
      width: 38,
      action: { kind: 'set_view_mode', viewMode: 'split' },
      fill: viewState.viewMode === 'split' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.viewMode === 'split' ? COLORS.accent : COLORS.border,
      textColor: viewState.viewMode === 'split' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-view-melody',
      label: 'Mel',
      displayText: 'Mel',
      width: 28,
      action: { kind: 'set_view_mode', viewMode: 'melody' },
      fill: viewState.viewMode === 'melody' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.viewMode === 'melody' ? COLORS.accent : COLORS.border,
      textColor: viewState.viewMode === 'melody' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-undo',
      label: 'Undo',
      displayText: 'Undo',
      width: 36,
      action: { kind: 'undo' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: viewState.canUndo ? COLORS.text : COLORS.disabledText,
    },
    {
      id: 'btn-redo',
      label: 'Redo',
      displayText: 'Redo',
      width: 36,
      action: { kind: 'redo' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: viewState.canRedo ? COLORS.text : COLORS.disabledText,
    },
    {
      id: 'btn-preset',
      label: 'Preset',
      displayText: 'Preset ▸',
      width: 62,
      action: { kind: 'cycle_preset', direction: 1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-clear',
      label: 'Clear',
      displayText: 'Clear',
      width: 42,
      action: { kind: 'clear_selection' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-audition',
      label: 'Audition',
      displayText: 'Audition',
      width: 58,
      action: { kind: 'audition' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-add',
      label: 'Add',
      displayText: 'Add',
      width: 36,
      action: { kind: 'add_chord' },
      fill: viewState.selection.length > 0 ? COLORS.primaryBtn : COLORS.surfaceElevated,
      stroke: viewState.selection.length > 0 ? COLORS.primaryStroke : COLORS.border,
      textColor: viewState.selection.length > 0 ? COLORS.white : COLORS.textMuted,
    },
  ];
  const row1Layout = layoutRightAlignedRow(
    row1Specs,
    4,
    22,
    safeWidth,
    marginX,
    3,
    minLeftReserved,
    regions
  );

  const hasSteps = viewState.progression.steps.length > 0;
  const row2Specs: ButtonSpec[] = [
    {
      id: 'btn-entry-chords',
      label: 'Chords',
      displayText: 'Chords',
      width: 46,
      action: { kind: 'set_entry_mode', entryMode: 'chords' },
      fill: viewState.entryMode === 'chords' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.entryMode === 'chords' ? COLORS.accent : COLORS.border,
      textColor: viewState.entryMode === 'chords' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-entry-melody',
      label: 'Mel',
      displayText: 'Mel',
      width: 30,
      action: { kind: 'set_entry_mode', entryMode: 'melody' },
      fill: viewState.entryMode === 'melody' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.entryMode === 'melody' ? COLORS.accent : COLORS.border,
      textColor: viewState.entryMode === 'melody' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-melody-rest',
      label: '+Rest',
      displayText: '+Rest',
      width: 42,
      action: { kind: 'insert_melody_rest' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: hasSteps ? COLORS.text : COLORS.disabledText,
    },
    {
      id: 'btn-mute-chords',
      label: 'M:Chd',
      displayText: 'M:Chd',
      width: 44,
      action: { kind: 'toggle_mute_chords' },
      fill: viewState.chordsMuted ? COLORS.muteFill : COLORS.surfaceElevated,
      stroke: viewState.chordsMuted ? COLORS.muteStroke : COLORS.border,
      textColor: viewState.chordsMuted ? COLORS.muteText : COLORS.textMuted,
    },
    {
      id: 'btn-mute-melody',
      label: 'M:Mel',
      displayText: 'M:Mel',
      width: 44,
      action: { kind: 'toggle_mute_melody' },
      fill: viewState.melodyMuted ? COLORS.muteFill : COLORS.surfaceElevated,
      stroke: viewState.melodyMuted ? COLORS.muteStroke : COLORS.border,
      textColor: viewState.melodyMuted ? COLORS.muteText : COLORS.textMuted,
    },
    {
      id: 'btn-play',
      label: 'Play',
      displayText: viewState.isPlaying ? 'Stop' : 'Play',
      width: 44,
      action: { kind: 'toggle_play' },
      fill: viewState.isPlaying ? COLORS.stopBtn : COLORS.playBtn,
      stroke: viewState.isPlaying ? COLORS.dangerStroke : COLORS.playStroke,
      textColor: COLORS.white,
    },
    {
      id: 'btn-loop',
      label: 'Loop',
      displayText: viewState.loop ? 'Loop ON' : 'Loop',
      width: 56,
      action: { kind: 'toggle_loop' },
      fill: viewState.loop ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.loop ? COLORS.accent : COLORS.border,
      textColor: viewState.loop ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-sync',
      label: 'Sync',
      displayText: viewState.transportSync ? 'Sync ON' : 'Sync',
      width: 56,
      action: { kind: 'toggle_sync' },
      fill: viewState.transportSync ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.transportSync ? COLORS.accent : COLORS.border,
      textColor: viewState.transportSync ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-create-clip',
      label: 'Create Clip',
      displayText: 'Create Clip',
      width: 82,
      action: { kind: 'create_clip' },
      fill: COLORS.clipBtn,
      stroke: COLORS.accent,
      textColor: COLORS.white,
    },
    {
      id: 'btn-panic',
      label: 'Panic',
      displayText: 'Panic',
      width: 44,
      action: { kind: 'panic' },
      fill: COLORS.dangerBtn,
      stroke: COLORS.dangerStroke,
      textColor: COLORS.dangerText,
    },
  ];
  const row2Layout = layoutRightAlignedRow(
    row2Specs,
    30,
    22,
    safeWidth,
    marginX,
    3,
    minLeftReserved,
    regions
  );

  return {
    row1Buttons: row1Layout.buttons,
    row2Buttons: row2Layout.buttons,
    chordReadoutMaxX: row1Layout.leftEdge,
    statusReadoutMaxX: row2Layout.leftEdge,
  };
}

function buildMelodyToolbarLayout(
  viewState: M4lViewState,
  toolbarRect: Rect2D | null,
  regions: UiHitRegion[]
): { buttons: ButtonLayout[]; rightEdge: number } {
  if (!toolbarRect) {
    return { buttons: [], rightEdge: 0 };
  }

  const hasSteps = viewState.progression.steps.length > 0;
  const hasMelody = viewState.melody.length > 0;
  const selectedNote = findSelectedNote(viewState.melody, viewState.selectedMelodyNoteId);
  const styleText = formatStyleLabel(viewState.melodyStyle);
  const gridText = formatGridLabel(viewState.melodyGrid);

  const specs: ButtonSpec[] = [
    {
      id: 'btn-melody-style',
      label: styleText,
      displayText: styleText,
      width: 56,
      action: { kind: 'cycle_melody_style', direction: 1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-melody-gen',
      label: 'Gen',
      displayText: 'Gen',
      width: 32,
      action: { kind: 'generate_melody' },
      fill: hasSteps ? COLORS.primaryBtn : COLORS.surfaceElevated,
      stroke: hasSteps ? COLORS.primaryStroke : COLORS.border,
      textColor: hasSteps ? COLORS.white : COLORS.disabledText,
    },
    {
      id: 'btn-melody-grid',
      label: gridText,
      displayText: gridText,
      width: 36,
      action: { kind: 'cycle_melody_grid' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.accentText,
    },
    {
      id: 'btn-melody-oct-down',
      label: 'Oct-',
      displayText: 'Oct-',
      width: 32,
      action: { kind: 'shift_melody_octave', delta: -1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: viewState.melodyOctave > -1 ? COLORS.text : COLORS.disabledText,
    },
    {
      id: 'btn-melody-oct-up',
      label: 'Oct+',
      displayText: 'Oct+',
      width: 32,
      action: { kind: 'shift_melody_octave', delta: 1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: viewState.melodyOctave < 1 ? COLORS.text : COLORS.disabledText,
    },
    {
      id: 'btn-melody-clear',
      label: 'Clr',
      displayText: 'Clr',
      width: 28,
      action: { kind: 'clear_melody' },
      fill: hasMelody ? COLORS.dangerBtn : COLORS.surfaceElevated,
      stroke: hasMelody ? COLORS.dangerStroke : COLORS.border,
      textColor: hasMelody ? COLORS.dangerText : COLORS.disabledText,
    },
  ];

  if (selectedNote) {
    specs.push(
      {
        id: 'btn-melody-dur-dec',
        label: '-',
        displayText: '-',
        width: 20,
        action: {
          kind: 'set_melody_duration',
          noteId: selectedNote.id,
          delta: -viewState.melodyGrid,
        },
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: COLORS.text,
      },
      {
        id: 'btn-melody-dur-inc',
        label: '+',
        displayText: '+',
        width: 20,
        action: {
          kind: 'set_melody_duration',
          noteId: selectedNote.id,
          delta: viewState.melodyGrid,
        },
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: COLORS.text,
      },
      {
        id: 'btn-melody-del',
        label: 'Del',
        displayText: 'Del',
        width: 28,
        action: { kind: 'remove_melody_note', noteId: selectedNote.id },
        fill: COLORS.dangerBtn,
        stroke: COLORS.dangerStroke,
        textColor: COLORS.dangerText,
      }
    );
  }

  const maxToolsW =
    toolbarRect.width >= 380 ? Math.max(120, toolbarRect.width - 76) : toolbarRect.width - 4;
  return layoutLeftAlignedRow(
    specs,
    toolbarRect.x + 2,
    toolbarRect.y,
    toolbarRect.height,
    maxToolsW,
    3,
    regions
  );
}

function buildStripLayout(
  viewState: M4lViewState,
  safeWidth: number,
  stripY: number,
  marginX: number,
  scrollOffset: number | undefined,
  regions: UiHitRegion[]
): {
  stripButtons: ButtonLayout[];
  stripSummaryMaxX: number;
  stepCards: StepCardLayout[];
  visibleStartIndex: number;
  visibleEndIndex: number;
  maxVisibleSteps: number;
} {
  const steps = viewState.progression.steps;
  const maxVisibleSteps = getStepStripMaxVisible(safeWidth);

  let visibleStartIndex = 0;
  let visibleEndIndex = steps.length;
  if (steps.length > maxVisibleSteps) {
    if (
      viewState.playingStepIndex !== null &&
      viewState.playingStepIndex >= 0 &&
      viewState.playingStepIndex < steps.length
    ) {
      visibleStartIndex = Math.max(
        0,
        Math.min(
          steps.length - maxVisibleSteps,
          viewState.playingStepIndex - Math.floor(maxVisibleSteps / 2)
        )
      );
    } else {
      visibleStartIndex = clampStepScrollOffset(scrollOffset, steps.length, maxVisibleSteps);
    }
    visibleEndIndex = Math.min(steps.length, visibleStartIndex + maxVisibleSteps);
  }

  const stripSpecs: ButtonSpec[] = [];
  if (steps.length > maxVisibleSteps) {
    const canScrollPrev = viewState.playingStepIndex === null && visibleStartIndex > 0;
    const canScrollNext = viewState.playingStepIndex === null && visibleEndIndex < steps.length;
    stripSpecs.push(
      {
        id: 'btn-steps-prev',
        label: '<',
        displayText: '<',
        width: 22,
        action: { kind: 'scroll_steps_prev' },
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: canScrollPrev ? COLORS.text : COLORS.disabledText,
      },
      {
        id: 'btn-steps-next',
        label: '>',
        displayText: '>',
        width: 22,
        action: { kind: 'scroll_steps_next' },
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: canScrollNext ? COLORS.text : COLORS.disabledText,
      }
    );
  }

  stripSpecs.push(
    {
      id: 'btn-clip-target-all',
      label: 'All',
      displayText: 'All',
      width: 28,
      action: { kind: 'set_clip_target', clipTarget: 'all' },
      fill: viewState.clipTarget === 'all' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.clipTarget === 'all' ? COLORS.accent : COLORS.border,
      textColor: viewState.clipTarget === 'all' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-clip-target-chords',
      label: 'Chd',
      displayText: 'Chd',
      width: 32,
      action: { kind: 'set_clip_target', clipTarget: 'chords' },
      fill: viewState.clipTarget === 'chords' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.clipTarget === 'chords' ? COLORS.accent : COLORS.border,
      textColor: viewState.clipTarget === 'chords' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-clip-target-melody',
      label: 'Mel',
      displayText: 'Mel',
      width: 32,
      action: { kind: 'set_clip_target', clipTarget: 'melody' },
      fill: viewState.clipTarget === 'melody' ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.clipTarget === 'melody' ? COLORS.accent : COLORS.border,
      textColor: viewState.clipTarget === 'melody' ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-clear-all',
      label: 'Clear All',
      displayText: 'Clear All',
      width: 72,
      action: { kind: 'clear_progression' },
      fill: COLORS.dangerBtn,
      stroke: COLORS.dangerStroke,
      textColor: COLORS.dangerText,
    }
  );

  const stripReserved = safeWidth >= 440 ? 64 : 36;
  const stripHeaderLayout = layoutRightAlignedRow(
    stripSpecs,
    stripY + 6,
    22,
    safeWidth,
    marginX,
    4,
    stripReserved,
    regions
  );

  const stepCards: StepCardLayout[] = [];
  if (steps.length > 0) {
    const innerWidth = safeWidth - marginX * 2;
    const cardY = stripY + 34;
    const cardH = 90;
    const cardGap = STRIP_CARD_GAP;
    const visibleCount = visibleEndIndex - visibleStartIndex;
    const cardW = Math.min(
      STRIP_MAX_CARD_WIDTH,
      Math.floor((innerWidth - (visibleCount - 1) * cardGap) / visibleCount)
    );

    for (let idx = visibleStartIndex; idx < visibleEndIndex; idx++) {
      const slot = idx - visibleStartIndex;
      const cardX = marginX + slot * (cardW + cardGap);
      const step = steps[idx];
      const chordLabel = describeTargets(step.targets, viewState.transpose).label;
      const beatsText = step.beats + 'b';

      const beatsDecRegion: UiHitRegion = {
        id: 'step-' + idx + '-beats-dec',
        x: cardX + 17,
        y: cardY + 5,
        width: 12,
        height: 20,
        action: { kind: 'adjust_step_beats', stepIndex: idx, delta: -0.25 },
        label: '-',
      };
      const beatsRegion: UiHitRegion = {
        id: 'step-' + idx + '-beats',
        x: cardX + 30,
        y: cardY + 5,
        width: Math.max(16, cardW - 63),
        height: 20,
        action: { kind: 'cycle_step_beats', stepIndex: idx, quick: true },
        label: beatsText,
      };
      const beatsIncRegion: UiHitRegion = {
        id: 'step-' + idx + '-beats-inc',
        x: cardX + cardW - 32,
        y: cardY + 5,
        width: 12,
        height: 20,
        action: { kind: 'adjust_step_beats', stepIndex: idx, delta: 0.25 },
        label: '+',
      };
      const removeRegion: UiHitRegion = {
        id: 'step-' + idx + '-remove',
        x: cardX + cardW - 19,
        y: cardY + 5,
        width: 16,
        height: 20,
        action: { kind: 'remove_step', stepIndex: idx },
        label: '×',
      };
      const selectRegion: UiHitRegion = {
        id: 'step-' + idx + '-select',
        x: cardX + 4,
        y: cardY + 29,
        width: Math.max(12, cardW - 8),
        height: 34,
        action: { kind: 'select_step', stepIndex: idx },
        label: chordLabel,
      };

      const subAreaW = cardW - 8;
      const subGap = 3;
      const subBtnW = Math.max(12, Math.floor((subAreaW - subGap * 2) / 3));
      const subY = cardY + 66;
      const subH = 20;

      const leftRegion: UiHitRegion = {
        id: 'step-' + idx + '-left',
        x: cardX + 4,
        y: subY,
        width: subBtnW,
        height: subH,
        action: { kind: 'move_step', stepIndex: idx, direction: -1 },
        label: '←',
      };
      const dupRegion: UiHitRegion = {
        id: 'step-' + idx + '-dup',
        x: cardX + 4 + subBtnW + subGap,
        y: subY,
        width: subBtnW,
        height: subH,
        action: { kind: 'duplicate_step', stepIndex: idx },
        label: '+1',
      };
      const rightRegion: UiHitRegion = {
        id: 'step-' + idx + '-right',
        x: cardX + 4 + (subBtnW + subGap) * 2,
        y: subY,
        width: subBtnW,
        height: subH,
        action: { kind: 'move_step', stepIndex: idx, direction: 1 },
        label: '→',
      };

      regions.push(
        beatsDecRegion,
        beatsRegion,
        beatsIncRegion,
        removeRegion,
        selectRegion,
        leftRegion,
        dupRegion,
        rightRegion
      );

      stepCards.push({
        stepIndex: idx,
        x: cardX,
        y: cardY,
        width: cardW,
        height: cardH,
        label: chordLabel,
        beatsText,
        isPlaying: viewState.playingStepIndex === idx,
        canMoveLeft: idx > 0,
        canMoveRight: idx < steps.length - 1,
        selectRegion,
        beatsDecRegion,
        beatsRegion,
        beatsIncRegion,
        removeRegion,
        leftRegion,
        dupRegion,
        rightRegion,
      });
    }
  }

  return {
    stripButtons: stripHeaderLayout.buttons,
    stripSummaryMaxX: stripHeaderLayout.leftEdge,
    stepCards,
    visibleStartIndex,
    visibleEndIndex,
    maxVisibleSteps,
  };
}

function buildLayout(
  viewState: M4lViewState,
  width: number,
  height: number,
  lattice: TonnetzLattice,
  scrollOffset?: number
): ComputedLayout {
  const safeSize = sanitizeCanvasSize(width, height);
  const safeWidth = safeSize.width;
  const safeHeight = safeSize.height;
  const totalBeats = getTotalBeats(viewState.progression.steps);
  const baseLowMidi = DEFAULT_MELODY_ROLL_LOW_MIDI + viewState.melodyOctave * 12;

  const paneLayout = computeM4lPaneLayout(
    lattice,
    safeWidth,
    safeHeight,
    viewState.viewMode,
    totalBeats > 0 ? totalBeats : 8,
    viewState.melodyGrid,
    baseLowMidi,
    DEFAULT_MELODY_ROLL_ROWS,
    DEFAULT_M4L_LAYOUT
  );
  const transform =
    paneLayout.latticeTransform ||
    computeViewportTransform(lattice, safeWidth, safeHeight, DEFAULT_M4L_LAYOUT);

  const marginX = STRIP_MARGIN_X;
  const regions: UiHitRegion[] = [];

  const header = buildHeaderLayout(viewState, safeWidth, marginX, regions);
  const melodyToolbar = buildMelodyToolbarLayout(viewState, paneLayout.melodyToolbarRect, regions);
  const strip = buildStripLayout(
    viewState,
    safeWidth,
    paneLayout.stripRect.y,
    marginX,
    scrollOffset,
    regions
  );

  return {
    width: safeWidth,
    height: safeHeight,
    transform,
    paneLayout,
    row1Buttons: header.row1Buttons,
    row2Buttons: header.row2Buttons,
    chordReadoutMaxX: header.chordReadoutMaxX,
    statusReadoutMaxX: header.statusReadoutMaxX,
    melodyToolbarButtons: melodyToolbar.buttons,
    melodyToolbarRightX: melodyToolbar.rightEdge,
    stripButtons: strip.stripButtons,
    stripSummaryMaxX: strip.stripSummaryMaxX,
    stepCards: strip.stepCards,
    visibleStartIndex: strip.visibleStartIndex,
    visibleEndIndex: strip.visibleEndIndex,
    maxVisibleSteps: strip.maxVisibleSteps,
    regions,
  };
}

/**
 * Computes interactive UI button hit regions for the given viewport dimensions
 * without requiring an active `mgraphics` context.
 */
export function computeM4lLayoutRegions(
  viewState: M4lViewState,
  width: number,
  height: number,
  lattice: TonnetzLattice = DEFAULT_LATTICE,
  scrollOffset?: number
): UiHitRegion[] {
  return buildLayout(viewState, width, height, lattice, scrollOffset).regions;
}

function drawButton(mg: MgraphicsLike, btn: ButtonLayout, fontSize: number = 11): void {
  const { region, displayText, fill, stroke, textColor } = btn;
  const isClearAll = region.id === 'btn-clear-all';
  fillAndStrokeRect(mg, region.x, region.y, region.width, region.height, fill, stroke, 1);
  drawFittedCenteredText(
    mg,
    displayText,
    region.x + region.width / 2,
    region.y + region.height / 2,
    region.width - (isClearAll ? 8 : 6),
    textColor,
    fontSize
  );
}

function drawSmallButton(
  mg: MgraphicsLike,
  region: UiHitRegion,
  text: string,
  fill: RgbaTuple,
  stroke: RgbaTuple,
  textColor: RgbaTuple,
  fontSize: number = 10
): void {
  fillAndStrokeRect(mg, region.x, region.y, region.width, region.height, fill, stroke, 1);
  drawFittedCenteredText(
    mg,
    text,
    region.x + region.width / 2,
    region.y + region.height / 2,
    region.width - 4,
    textColor,
    fontSize
  );
}

function renderLatticePane(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  lattice: TonnetzLattice,
  layout: ComputedLayout
): void {
  const latticeRect = layout.paneLayout.latticeRect;
  const transform = layout.paneLayout.latticeTransform;
  if (!latticeRect || !transform) {
    return;
  }

  fillAndStrokeRect(
    mg,
    4,
    latticeRect.y + 2,
    Math.max(1, layout.width - 8),
    Math.max(1, latticeRect.height - 4),
    COLORS.plotBg,
    viewState.shiftHeld ? COLORS.accent : COLORS.border,
    viewState.shiftHeld ? 1.8 : 1
  );

  const selectedKeys: Record<string, boolean> = {};
  for (let i = 0; i < viewState.selection.length; i++) {
    selectedKeys[targetKey(viewState.selection[i])] = true;
  }

  const bassAnchorKey =
    viewState.selection.length > 1 ? targetKey(viewState.selection[0]) : null;
  const bassRootNodeId =
    viewState.selection.length > 1
      ? nodeId(viewState.selection[0].u, viewState.selection[0].v)
      : null;

  const playingKeys: Record<string, boolean> = {};
  if (
    viewState.playingStepIndex !== null &&
    viewState.playingStepIndex >= 0 &&
    viewState.playingStepIndex < viewState.progression.steps.length
  ) {
    const activeTargets = viewState.progression.steps[viewState.playingStepIndex].targets;
    for (let i = 0; i < activeTargets.length; i++) {
      playingKeys[targetKey(activeTargets[i])] = true;
    }
  }

  const triFontSize = Math.max(8, Math.round(12 * transform.scale));
  for (let i = 0; i < lattice.triangles.length; i++) {
    const tri = lattice.triangles[i];
    const p0 = latticeToScreen(tri.vertices[0].x, tri.vertices[0].y, transform);
    const p1 = latticeToScreen(tri.vertices[1].x, tri.vertices[1].y, transform);
    const p2 = latticeToScreen(tri.vertices[2].x, tri.vertices[2].y, transform);

    const isPlaying = Boolean(playingKeys[tri.id]);
    const isSelected = Boolean(selectedKeys[tri.id]);
    const isBassAnchor = bassAnchorKey === tri.id;

    let fillColor: RgbaTuple = tri.quality === 'M' ? COLORS.majorFill : COLORS.minorFill;
    let strokeColor: RgbaTuple = COLORS.triStroke;
    let lineWidth = 1.4;
    let labelColor: RgbaTuple = COLORS.triLabel;

    if (isPlaying) {
      fillColor = COLORS.playingFill;
      strokeColor = COLORS.playingStroke;
      lineWidth = 2.6;
      labelColor = COLORS.playingText;
    } else if (isSelected) {
      fillColor = COLORS.selectedFill;
      strokeColor = isBassAnchor ? COLORS.goldStroke : COLORS.selectedStroke;
      lineWidth = isBassAnchor ? 3.0 : 2.2;
      labelColor = COLORS.white;
    }

    mg.new_path();
    mg.move_to(p0.x, p0.y);
    mg.line_to(p1.x, p1.y);
    mg.line_to(p2.x, p2.y);
    mg.close_path();
    setColor(mg, fillColor);
    mg.fill_preserve();
    setColor(mg, strokeColor);
    mg.set_line_width(lineWidth);
    mg.stroke();

    const centroidScreen = latticeToScreen(
      tri.centroid.x,
      tri.centroid.y + (tri.quality === 'M' ? 5 : -1),
      transform
    );
    drawCenteredText(mg, tri.label, centroidScreen.x, centroidScreen.y, labelColor, triFontSize);
  }

  const pathPoints: Array<{ index: number; x: number; y: number }> = [];
  for (let i = 0; i < viewState.progression.steps.length; i++) {
    const centroid = getTargetsCentroid(viewState.progression.steps[i].targets, lattice);
    if (centroid) {
      const screenPt = latticeToScreen(centroid.x, centroid.y, transform);
      pathPoints.push({ index: i, x: screenPt.x, y: screenPt.y });
    }
  }

  if (pathPoints.length > 1) {
    mg.new_path();
    mg.move_to(pathPoints[0].x, pathPoints[0].y);
    for (let i = 1; i < pathPoints.length; i++) {
      mg.line_to(pathPoints[i].x, pathPoints[i].y);
    }
    setColor(mg, COLORS.pathLine);
    mg.set_line_width(2.4);
    mg.stroke();
  }

  const badgeRadius = Math.max(6, Math.min(12, Math.round(11 * transform.scale * 10) / 10));
  const badgeFontSize = Math.max(7, Math.round(10 * transform.scale));
  for (let i = 0; i < pathPoints.length; i++) {
    const pt = pathPoints[i];
    const isStepPlaying = viewState.playingStepIndex === pt.index;
    mg.new_path();
    mg.arc(pt.x, pt.y, badgeRadius, 0, TWO_PI);
    setColor(mg, isStepPlaying ? COLORS.playingFill : COLORS.badgeBg);
    mg.fill_preserve();
    setColor(mg, isStepPlaying ? COLORS.white : COLORS.playingFill);
    mg.set_line_width(1.6);
    mg.stroke();

    drawCenteredText(
      mg,
      String(pt.index + 1),
      pt.x,
      pt.y,
      isStepPlaying ? COLORS.playingText : COLORS.goldStroke,
      badgeFontSize
    );
  }

  const nodeRadius = Math.max(7, Math.min(16, Math.round(16 * transform.scale * 10) / 10));
  const nodeFontSize = Math.max(7.5, Math.round(11 * transform.scale));

  for (let i = 0; i < lattice.nodes.length; i++) {
    const node = lattice.nodes[i];
    const pos = latticeToScreen(node.x, node.y, transform);
    const isPlaying = Boolean(playingKeys[node.id]);
    const isSelected = Boolean(selectedKeys[node.id]);
    const isBassAnchor = bassAnchorKey === node.id;
    const isBassRoot = bassRootNodeId === node.id;
    const isOrigin = node.u === 0 && node.v === 0;

    if (isBassRoot) {
      mg.new_path();
      mg.arc(pos.x, pos.y, nodeRadius + 4.5, 0, TWO_PI);
      setColor(mg, COLORS.goldStroke);
      mg.set_line_width(2.4);
      mg.stroke();
    }

    let fillColor: RgbaTuple = COLORS.nodeFill;
    let strokeColor: RgbaTuple = isOrigin ? COLORS.originStroke : COLORS.nodeStroke;
    let lineWidth = isOrigin ? 2.2 : 1.8;
    let textColor: RgbaTuple = COLORS.nodeText;

    if (isPlaying) {
      fillColor = COLORS.playingFill;
      strokeColor = COLORS.goldStroke;
      lineWidth = 2.6;
      textColor = COLORS.playingText;
    } else if (isSelected) {
      fillColor = COLORS.nodeSelectedFill;
      strokeColor = isBassAnchor ? COLORS.goldStroke : COLORS.nodeSelectedStroke;
      lineWidth = isBassAnchor ? 2.8 : 2.3;
      textColor = COLORS.white;
    }

    mg.new_path();
    mg.arc(pos.x, pos.y, nodeRadius, 0, TWO_PI);
    setColor(mg, fillColor);
    mg.fill_preserve();
    setColor(mg, strokeColor);
    mg.set_line_width(lineWidth);
    mg.stroke();

    drawCenteredText(mg, node.name, pos.x, pos.y, textColor, nodeFontSize);
  }

  if (viewState.shiftHeld) {
    const pillText = 'Shift held — click silently, release to play';
    mg.select_font_face(FONT_FAMILY);
    mg.set_font_size(10);
    const pillDims = measureText(mg, pillText);
    const pillW = Math.min(layout.width - 28, pillDims[0] + 18);
    const pillX = (layout.width - pillW) / 2;
    const pillY = latticeRect.y + 5;
    fillAndStrokeRect(mg, pillX, pillY, pillW, 18, COLORS.accentBg, COLORS.accent, 1);
    drawCenteredText(
      mg,
      fitTextToWidth(mg, pillText, pillW - 10),
      pillX + pillW / 2,
      pillY + 9,
      COLORS.accentText,
      10
    );
  } else if (viewState.entryMode === 'melody' && latticeRect.height >= 120) {
    const modeText = 'Melody entry · Cursor ' + viewState.melodyCursorBeat + 'b';
    mg.select_font_face(FONT_FAMILY);
    mg.set_font_size(9.5);
    const pillDims = measureText(mg, modeText);
    const pillW = Math.min(layout.width - 28, pillDims[0] + 14);
    const pillX = (layout.width - pillW) / 2;
    const pillY = latticeRect.y + 4;
    fillAndStrokeRect(mg, pillX, pillY, pillW, 16, COLORS.accentBg, COLORS.accent, 1);
    drawCenteredText(
      mg,
      fitTextToWidth(mg, modeText, pillW - 8),
      pillX + pillW / 2,
      pillY + 8,
      COLORS.accentText,
      9.5
    );
  }
}

function drawMelodyRollGrid(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  paneRect: Rect2D,
  grid: MelodyRollGrid
): { offscreenLow: number; offscreenHigh: number } {
  const steps = viewState.progression.steps;
  const totalBeats = getTotalBeats(steps);
  const totalTicks = beatToTick16(totalBeats);

  if (steps.length === 0 || totalTicks <= 0) {
    fillAndStrokeRect(mg, grid.gridX, grid.gridY, grid.gridWidth, grid.gridHeight, COLORS.plotBg, COLORS.border, 1);
    drawFittedCenteredText(
      mg,
      'Add at least one chord step to edit or generate melody.',
      grid.gridX + grid.gridWidth / 2,
      grid.gridY + grid.gridHeight / 2,
      grid.gridWidth - 16,
      COLORS.textMuted,
      10.5
    );
    return { offscreenLow: 0, offscreenHigh: 0 };
  }

  const rowH = grid.gridHeight / grid.rowCount;
  const stepRanges = buildStepBeatRanges(steps, viewState.transpose);

  // 1. Row backgrounds (black/white key contrast) + pitch labels
  const gutterX = paneRect.x + 3;
  const gutterW = Math.max(12, grid.gridX - paneRect.x - 5);
  const labelFontSize = rowH >= 10 ? Math.min(9.5, Math.max(7.5, Math.floor(rowH * 0.72))) : 8.5;

  for (let rowIndex = 0; rowIndex < grid.rowCount; rowIndex++) {
    const baseMidi = melodyRollRowPitch(rowIndex, grid.baseLowMidi, grid.rowCount);
    if (baseMidi === null) continue;
    const voicedMidi = voiceMelodyNote(
      baseMidi,
      viewState.transpose,
      viewState.progression.octave
    );
    const voicedPc = normalizePc(voicedMidi);
    const isBlackKey = isAccidentalPc(voicedPc);
    const rowY = grid.gridY + rowIndex * rowH;

    fillAndStrokeRect(
      mg,
      grid.gridX,
      rowY,
      grid.gridWidth,
      rowH,
      isBlackKey ? COLORS.blackKeyRow : COLORS.whiteKeyRow
    );

    const isBottom = rowIndex === grid.rowCount - 1;
    const isTop = rowIndex === 0;
    const isMidOctave = rowIndex === 11 && grid.gridHeight >= 40;
    const shouldDrawLabel = rowH >= 10 || isTop || isBottom || isMidOctave;

    if (shouldDrawLabel) {
      const labelY = isTop
        ? Math.max(grid.gridY + 5, rowY + rowH / 2)
        : isBottom
          ? Math.min(grid.gridY + grid.gridHeight - 5, rowY + rowH / 2)
          : rowY + rowH / 2;
      const isTonic = voicedPc === normalizePc(viewState.transpose);
      drawLeftText(
        mg,
        midiToNoteName(voicedMidi),
        gutterX,
        labelY,
        gutterW,
        isTonic ? COLORS.accentText : COLORS.textMuted,
        labelFontSize
      );
    }
  }

  // 2. Chord-tone and chord-root shading across each step span
  for (let sIdx = 0; sIdx < stepRanges.length; sIdx++) {
    const range = stepRanges[sIdx];
    const startTick = beatToTick16(range.startBeat);
    const endTick = beatToTick16(range.endBeat);
    if (endTick <= startTick) continue;

    const spanX = grid.gridX + (startTick / totalTicks) * grid.gridWidth;
    const spanW = ((endTick - startTick) / totalTicks) * grid.gridWidth;
    const context = getChordContextAtBeat(steps, range.startBeat, viewState.transpose);
    if (!context) continue;

    for (let rowIndex = 0; rowIndex < grid.rowCount; rowIndex++) {
      const baseMidi = melodyRollRowPitch(rowIndex, grid.baseLowMidi, grid.rowCount);
      if (baseMidi === null) continue;
      const basePc = normalizePc(baseMidi);
      const isRoot = context.baseRootPc === basePc;
      const isTone = containsNumber(context.basePitchClasses, basePc);
      if (!isRoot && !isTone) continue;

      const rowY = grid.gridY + rowIndex * rowH;
      fillAndStrokeRect(
        mg,
        spanX,
        rowY,
        spanW,
        rowH,
        isRoot ? COLORS.chordRootCell : COLORS.chordToneCell
      );
    }
  }

  // 3. Horizontal octave separators (when rows tall enough) & vertical grid lines
  if (rowH >= 5) {
    for (let rowIndex = 1; rowIndex < grid.rowCount; rowIndex++) {
      const baseMidi = melodyRollRowPitch(rowIndex, grid.baseLowMidi, grid.rowCount);
      if (baseMidi === null) continue;
      const voicedPc = normalizePc(
        voiceMelodyNote(baseMidi, viewState.transpose, viewState.progression.octave)
      );
      if (voicedPc === 0 || rowH >= 10) {
        const y = grid.gridY + rowIndex * rowH;
        drawStrokeLine(
          mg,
          grid.gridX,
          y,
          grid.gridX + grid.gridWidth,
          y,
          voicedPc === 0 ? COLORS.stepGridLine : COLORS.gridLine,
          voicedPc === 0 ? 1.1 : 0.6
        );
      }
    }
  }

  const stepGridTicks = Math.max(1, beatToTick16(grid.gridResolution));
  for (let tick = stepGridTicks; tick < totalTicks; tick += stepGridTicks) {
    const x = grid.gridX + (tick / totalTicks) * grid.gridWidth;
    drawStrokeLine(
      mg,
      x,
      grid.gridY,
      x,
      grid.gridY + grid.gridHeight,
      COLORS.gridLine,
      0.8
    );
  }

  for (let sIdx = 1; sIdx < stepRanges.length; sIdx++) {
    const boundaryTick = beatToTick16(stepRanges[sIdx].startBeat);
    const x = grid.gridX + (boundaryTick / totalTicks) * grid.gridWidth;
    drawStrokeLine(
      mg,
      x,
      grid.gridY,
      x,
      grid.gridY + grid.gridHeight,
      COLORS.stepGridLine,
      1.3
    );
  }

  // Outer grid border
  mg.new_path();
  mg.rectangle(grid.gridX, grid.gridY, grid.gridWidth, grid.gridHeight);
  setColor(mg, COLORS.border);
  mg.set_line_width(1);
  mg.stroke();

  // 4. Existing Melody Note Bars + offscreen counter
  let offscreenLow = 0;
  let offscreenHigh = 0;
  const maxVisibleMidi = grid.baseLowMidi + grid.rowCount - 1;

  for (let i = 0; i < viewState.melody.length; i++) {
    const note = viewState.melody[i];
    if (note.midi < grid.baseLowMidi) {
      offscreenLow += 1;
      continue;
    }
    if (note.midi > maxVisibleMidi) {
      offscreenHigh += 1;
      continue;
    }

    const rect = melodyNoteToRect(note.startBeat, note.durationBeats, note.midi, grid);
    if (!rect) continue;

    const isSelected = note.id === viewState.selectedMelodyNoteId;
    const padY = rect.height >= 6 ? 1 : 0;
    const barW = Math.max(3, rect.width - 1);
    const barH = Math.max(1.2, rect.height - padY * 2);
    const fill = isSelected
      ? COLORS.playingFill
      : viewState.melodyMuted
        ? COLORS.noteBarMutedFill
        : COLORS.noteBarFill;
    const stroke = isSelected ? COLORS.goldStroke : COLORS.selectedStroke;

    fillAndStrokeRect(mg, rect.x, rect.y + padY, barW, barH, fill, stroke, isSelected ? 1.6 : 0.9);

    if (barW >= 22 && barH >= 9) {
      const noteLabel = midiToNoteName(
        voiceMelodyNote(note.midi, viewState.transpose, viewState.progression.octave)
      );
      drawFittedCenteredText(
        mg,
        noteLabel,
        rect.x + barW / 2,
        rect.y + padY + barH / 2,
        barW - 4,
        viewState.melodyMuted && !isSelected ? COLORS.text : COLORS.noteBarText,
        8.5
      );
    }
  }

  // 5. Entry cursor line
  const cursorTicks = Math.max(0, Math.min(totalTicks, beatToTick16(viewState.melodyCursorBeat)));
  const cursorX = grid.gridX + (cursorTicks / totalTicks) * grid.gridWidth;
  drawStrokeLine(
    mg,
    cursorX,
    grid.gridY,
    cursorX,
    grid.gridY + grid.gridHeight,
    COLORS.accent,
    1.5
  );

  // 6. Live playback playhead line
  if (viewState.playheadBeat !== null && totalTicks > 0) {
    const playTicks = Math.max(0, Math.min(totalTicks, beatToTick16(viewState.playheadBeat)));
    const playX = grid.gridX + (playTicks / totalTicks) * grid.gridWidth;
    drawStrokeLine(
      mg,
      playX,
      grid.gridY,
      playX,
      grid.gridY + grid.gridHeight,
      COLORS.playingStroke,
      2.0
    );
  }

  return { offscreenLow, offscreenHigh };
}

function renderMelodyRollPane(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  layout: ComputedLayout
): void {
  const paneRect = layout.paneLayout.melodyPaneRect;
  const toolbarRect = layout.paneLayout.melodyToolbarRect;
  const grid = layout.paneLayout.melodyGrid;
  if (!paneRect || !toolbarRect || !grid) {
    return;
  }

  fillAndStrokeRect(
    mg,
    paneRect.x,
    paneRect.y,
    paneRect.width,
    paneRect.height,
    COLORS.plotBg,
    COLORS.border,
    1
  );

  for (let i = 0; i < layout.melodyToolbarButtons.length; i++) {
    drawButton(mg, layout.melodyToolbarButtons[i], 9.5);
  }

  // Chord-context header band above grid
  const steps = viewState.progression.steps;
  const totalBeats = getTotalBeats(steps);
  const totalTicks = beatToTick16(totalBeats);
  const bandY = toolbarRect.y + toolbarRect.height + 2;
  const bandH = Math.max(10, grid.gridY - bandY - 1);

  if (steps.length > 0 && totalTicks > 0) {
    const stepRanges = buildStepBeatRanges(steps, viewState.transpose);
    for (let i = 0; i < stepRanges.length; i++) {
      const range = stepRanges[i];
      const startTick = beatToTick16(range.startBeat);
      const endTick = beatToTick16(range.endBeat);
      if (endTick <= startTick) continue;

      const bandX = grid.gridX + (startTick / totalTicks) * grid.gridWidth;
      const bandW = ((endTick - startTick) / totalTicks) * grid.gridWidth;
      const isPlaying = viewState.playingStepIndex === range.stepIndex;

      fillAndStrokeRect(
        mg,
        bandX,
        bandY,
        bandW,
        bandH,
        isPlaying ? COLORS.playingTint : COLORS.surfaceElevated,
        isPlaying ? COLORS.playingFill : COLORS.border,
        1
      );

      const bandText = bandW >= 54 ? range.label + ' ' + range.beats + 'b' : range.label;
      drawFittedCenteredText(
        mg,
        bandText,
        bandX + bandW / 2,
        bandY + bandH / 2,
        bandW - 4,
        isPlaying ? COLORS.goldStroke : COLORS.text,
        bandH >= 16 ? 9.5 : 8.5
      );
    }
  }

  const { offscreenLow, offscreenHigh } = drawMelodyRollGrid(mg, viewState, paneRect, grid);

  // Toolbar right-side range / offscreen note indicator
  const infoX = layout.melodyToolbarRightX + 4;
  const infoMaxW = toolbarRect.x + toolbarRect.width - 4 - infoX;
  if (infoMaxW >= 24) {
    const totalOffscreen = offscreenLow + offscreenHigh;
    const lowName = midiToNoteName(
      voiceMelodyNote(grid.baseLowMidi, viewState.transpose, viewState.progression.octave)
    );
    const highName = midiToNoteName(
      voiceMelodyNote(
        grid.baseLowMidi + grid.rowCount - 1,
        viewState.transpose,
        viewState.progression.octave
      )
    );
    let infoText = lowName + '–' + highName;
    let infoColor: RgbaTuple = COLORS.textMuted;

    if (totalOffscreen > 0) {
      const parts: string[] = [];
      if (offscreenLow > 0) parts.push('▼' + offscreenLow);
      if (offscreenHigh > 0) parts.push('▲' + offscreenHigh);
      infoText = parts.join(' ') + ' off';
      infoColor = COLORS.goldStroke;
    }

    drawLeftText(
      mg,
      infoText,
      infoX,
      toolbarRect.y + toolbarRect.height / 2,
      infoMaxW,
      infoColor,
      9.5
    );
  }
}

function renderHeaderBar(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  layout: ComputedLayout
): void {
  fillAndStrokeRect(
    mg,
    0,
    0,
    layout.width,
    layout.paneLayout.headerRect.height,
    COLORS.surface,
    COLORS.border,
    1
  );

  const chordText =
    viewState.activeVoicedNotes.length > 0
      ? viewState.activeChord.label + '  ·  ' + viewState.activeVoicedNotes.join(' ')
      : viewState.activeChord.label;
  drawLeftText(
    mg,
    chordText,
    10,
    15,
    Math.max(0, layout.chordReadoutMaxX - 10),
    COLORS.text,
    13
  );

  const statusLine = viewState.progression.bpm + ' BPM  ·  ' + viewState.status;
  drawLeftText(
    mg,
    statusLine,
    10,
    41,
    Math.max(0, layout.statusReadoutMaxX - 10),
    COLORS.textMuted,
    10.5
  );

  for (let i = 0; i < layout.row1Buttons.length; i++) {
    drawButton(mg, layout.row1Buttons[i], 10);
  }
  for (let i = 0; i < layout.row2Buttons.length; i++) {
    drawButton(mg, layout.row2Buttons[i], 10);
  }
}

function renderProgressionStrip(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  layout: ComputedLayout
): void {
  const stripY = layout.paneLayout.stripRect.y;
  const stripHeight = layout.paneLayout.stripRect.height;
  fillAndStrokeRect(mg, 0, stripY, layout.width, stripHeight, COLORS.surface, COLORS.border, 1);

  const stepsCount = viewState.progression.steps.length;
  const totalBeats = getTotalBeats(viewState.progression.steps);
  const presetLabel =
    viewState.presetIndex >= 0 && viewState.presetIndex < STARTER_PRESETS.length
      ? STARTER_PRESETS[viewState.presetIndex].name
      : viewState.progression.name;
  const stripTitle =
    stepsCount > layout.maxVisibleSteps && layout.stepCards.length > 0
      ? 'Progression (' +
        stepsCount +
        ') · ' +
        (layout.visibleStartIndex + 1) +
        '–' +
        layout.visibleEndIndex +
        '/' +
        stepsCount +
        ' · ' +
        totalBeats +
        'b · ' +
        presetLabel
      : 'Progression (' +
        stepsCount +
        ' steps, ' +
        totalBeats +
        'b)  ·  ' +
        presetLabel;

  drawLeftText(
    mg,
    stripTitle,
    10,
    stripY + 17,
    Math.max(0, layout.stripSummaryMaxX - 10),
    COLORS.textMuted,
    11
  );

  for (let i = 0; i < layout.stripButtons.length; i++) {
    drawButton(mg, layout.stripButtons[i], 10.5);
  }

  if (layout.stepCards.length === 0) {
    drawCenteredText(
      mg,
      'No steps yet — double-click a chord on the lattice or click Add.',
      layout.width / 2,
      stripY + 78,
      COLORS.textMuted,
      11
    );
    return;
  }

  for (let i = 0; i < layout.stepCards.length; i++) {
    const card = layout.stepCards[i];
    fillAndStrokeRect(
      mg,
      card.x,
      card.y,
      card.width,
      card.height,
      card.isPlaying ? COLORS.playingTint : COLORS.surfaceElevated,
      card.isPlaying ? COLORS.playingFill : COLORS.border,
      card.isPlaying ? 1.8 : 1
    );

    drawLeftText(
      mg,
      '#' + (card.stepIndex + 1),
      card.x + 3,
      card.y + 15,
      14,
      COLORS.textMuted,
      8.5
    );

    drawSmallButton(
      mg,
      card.beatsDecRegion,
      '-',
      COLORS.surface,
      COLORS.border,
      COLORS.textMuted,
      9.5
    );
    drawSmallButton(
      mg,
      card.beatsRegion,
      card.beatsText,
      COLORS.surface,
      COLORS.border,
      COLORS.accentText,
      9
    );
    drawSmallButton(
      mg,
      card.beatsIncRegion,
      '+',
      COLORS.surface,
      COLORS.border,
      COLORS.textMuted,
      9.5
    );
    drawSmallButton(
      mg,
      card.removeRegion,
      '×',
      COLORS.dangerBtn,
      COLORS.dangerStroke,
      COLORS.dangerText,
      10.5
    );

    fillAndStrokeRect(
      mg,
      card.selectRegion.x,
      card.selectRegion.y,
      card.selectRegion.width,
      card.selectRegion.height,
      card.isPlaying ? COLORS.playingFill : COLORS.surface,
      card.isPlaying ? COLORS.goldStroke : COLORS.border,
      1
    );
    drawFittedCenteredText(
      mg,
      card.label,
      card.selectRegion.x + card.selectRegion.width / 2,
      card.selectRegion.y + card.selectRegion.height / 2,
      card.selectRegion.width - 8,
      card.isPlaying ? COLORS.playingText : COLORS.text,
      11.5
    );

    drawSmallButton(
      mg,
      card.leftRegion,
      '←',
      COLORS.surface,
      COLORS.border,
      card.canMoveLeft ? COLORS.text : COLORS.disabledText,
      10
    );
    drawSmallButton(
      mg,
      card.dupRegion,
      '+1',
      COLORS.surface,
      COLORS.border,
      COLORS.text,
      9.5
    );
    drawSmallButton(
      mg,
      card.rightRegion,
      '→',
      COLORS.surface,
      COLORS.border,
      card.canMoveRight ? COLORS.text : COLORS.disabledText,
      10
    );
  }
}

/**
 * Renders the full Tonnetz Studio Max for Live `mgraphics` canvas across `'lattice'`,
 * `'split'`, and `'melody'` views using `text_measure` exclusively.
 */
export function renderM4lLattice(
  mg: MgraphicsLike,
  viewState: M4lViewState,
  width: number,
  height: number,
  regionsOut?: UiHitRegion[],
  lattice: TonnetzLattice = DEFAULT_LATTICE,
  scrollOffset?: number
): M4lRenderResult {
  const layout = buildLayout(viewState, width, height, lattice, scrollOffset);

  if (regionsOut) {
    regionsOut.length = 0;
    for (let i = 0; i < layout.regions.length; i++) {
      regionsOut.push(layout.regions[i]);
    }
  }

  fillAndStrokeRect(mg, 0, 0, layout.width, layout.height, COLORS.bg);

  if (viewState.viewMode !== 'melody') {
    renderLatticePane(mg, viewState, lattice, layout);
  }
  if (viewState.viewMode === 'split' || viewState.viewMode === 'melody') {
    renderMelodyRollPane(mg, viewState, layout);
  }

  renderHeaderBar(mg, viewState, layout);
  renderProgressionStrip(mg, viewState, layout);

  return {
    width: layout.width,
    height: layout.height,
    transform: layout.transform,
    paneLayout: layout.paneLayout,
    regions: layout.regions,
    visibleStartIndex: layout.visibleStartIndex,
    visibleEndIndex: layout.visibleEndIndex,
    maxVisibleSteps: layout.maxVisibleSteps,
  };
}
