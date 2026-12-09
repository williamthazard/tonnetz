import { describeTargets } from '../music/chords';
import { getTotalBeats } from '../music/noteEvents';
import { STARTER_PRESETS } from '../music/presets';
import {
  buildTonnetzLattice,
  getTargetsCentroid,
  nodeId,
  targetKey,
} from '../music/tonnetz';
import type { TonnetzLattice } from '../music/types';
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_M4L_LAYOUT,
  computeViewportTransform,
  latticeToScreen,
  sanitizeCanvasSize,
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
  regions: UiHitRegion[];
  visibleStartIndex: number;
  visibleEndIndex: number;
  maxVisibleSteps: number;
}

type RgbaTuple = readonly [number, number, number, number];

interface HeaderButtonLayout {
  region: UiHitRegion;
  displayText: string;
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
  beatsRegion: UiHitRegion;
  removeRegion: UiHitRegion;
  leftRegion: UiHitRegion;
  dupRegion: UiHitRegion;
  rightRegion: UiHitRegion;
}

interface ComputedLayout {
  width: number;
  height: number;
  transform: ViewportTransform;
  row1Buttons: HeaderButtonLayout[];
  row2Buttons: HeaderButtonLayout[];
  chordReadoutMaxX: number;
  statusReadoutMaxX: number;
  clearAllButton: HeaderButtonLayout;
  prevPageButton: HeaderButtonLayout | null;
  nextPageButton: HeaderButtonLayout | null;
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

const COLORS = {
  bg: [14 / 255, 17 / 255, 24 / 255, 1] as const,
  surface: [22 / 255, 27 / 255, 38 / 255, 1] as const,
  surfaceElevated: [30 / 255, 37 / 255, 54 / 255, 1] as const,
  plotBg: [16 / 255, 20 / 255, 31 / 255, 1] as const,
  border: [43 / 255, 53 / 255, 77 / 255, 1] as const,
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
  goldStroke: [253 / 255, 230 / 255, 138 / 255, 1] as const,
  accent: [56 / 255, 189 / 255, 248 / 255, 1] as const,
  accentBg: [30 / 255, 58 / 255, 95 / 255, 1] as const,
  accentText: [186 / 255, 230 / 255, 253 / 255, 1] as const,
  primaryBtn: [37 / 255, 99 / 255, 235 / 255, 1] as const,
  primaryStroke: [59 / 255, 130 / 255, 246 / 255, 1] as const,
  playBtn: [22 / 255, 101 / 255, 52 / 255, 1] as const,
  playStroke: [34 / 255, 197 / 255, 94 / 255, 1] as const,
  stopBtn: [185 / 255, 28 / 255, 28 / 255, 1] as const,
  dangerStroke: [239 / 255, 68 / 255, 68 / 255, 1] as const,
  dangerBtn: [69 / 255, 20 / 255, 27 / 255, 1] as const,
  dangerText: [254 / 255, 202 / 255, 202 / 255, 1] as const,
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

function layoutRightAlignedRow(
  specs: readonly ButtonSpec[],
  rowY: number,
  rowH: number,
  safeWidth: number,
  marginX: number,
  btnGap: number,
  regionsOut: UiHitRegion[]
): { buttons: HeaderButtonLayout[]; leftEdge: number } {
  const maxRowWidth = Math.max(40, safeWidth - marginX * 2);
  let totalWidths = 0;
  for (let i = 0; i < specs.length; i++) {
    totalWidths += specs[i].width;
  }
  const naturalTotal = totalWidths + Math.max(0, specs.length - 1) * btnGap;
  const effectiveGap = naturalTotal > maxRowWidth ? 3 : btnGap;
  const availableWidths = Math.max(
    specs.length * 16,
    maxRowWidth - Math.max(0, specs.length - 1) * effectiveGap
  );
  const scale = totalWidths > availableWidths ? availableWidths / totalWidths : 1;

  const buttons: HeaderButtonLayout[] = [];
  let cursorRight = safeWidth - marginX;
  for (let i = specs.length - 1; i >= 0; i--) {
    const spec = specs[i];
    const width =
      scale < 1 ? Math.max(16, Math.floor(spec.width * scale)) : spec.width;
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
    cursorRight = x - effectiveGap;
  }
  for (let i = 0; i < buttons.length; i++) {
    regionsOut.push(buttons[i].region);
  }
  return { buttons, leftEdge: cursorRight };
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
  const transform = computeViewportTransform(lattice, safeWidth, safeHeight, DEFAULT_M4L_LAYOUT);

  const marginX = STRIP_MARGIN_X;
  const btnGap = 6;
  const regions: UiHitRegion[] = [];

  // Header Row 1 buttons (right-aligned)
  const row1Specs: ButtonSpec[] = [
    {
      id: 'btn-add',
      label: 'Add',
      displayText: 'Add',
      width: 48,
      action: { kind: 'add_chord' },
      fill: viewState.selection.length > 0 ? COLORS.primaryBtn : COLORS.surfaceElevated,
      stroke: viewState.selection.length > 0 ? COLORS.primaryStroke : COLORS.border,
      textColor: viewState.selection.length > 0 ? COLORS.white : COLORS.textMuted,
    },
    {
      id: 'btn-audition',
      label: 'Audition',
      displayText: 'Audition',
      width: 74,
      action: { kind: 'audition' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-clear',
      label: 'Clear',
      displayText: 'Clear',
      width: 54,
      action: { kind: 'clear_selection' },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
    {
      id: 'btn-preset',
      label: 'Preset',
      displayText: 'Preset ▸',
      width: 74,
      action: { kind: 'cycle_preset', direction: 1 },
      fill: COLORS.surfaceElevated,
      stroke: COLORS.border,
      textColor: COLORS.text,
    },
  ];
  const row1Layout = layoutRightAlignedRow(row1Specs, 4, 22, safeWidth, marginX, btnGap, regions);
  const row1Buttons = row1Layout.buttons;
  const chordReadoutMaxX = row1Layout.leftEdge;

  // Header Row 2 buttons (right-aligned)
  const row2Specs: ButtonSpec[] = [
    {
      id: 'btn-play',
      label: 'Play',
      displayText: viewState.isPlaying ? 'Stop' : 'Play',
      width: 54,
      action: { kind: 'toggle_play' },
      fill: viewState.isPlaying ? COLORS.stopBtn : COLORS.playBtn,
      stroke: viewState.isPlaying ? COLORS.dangerStroke : COLORS.playStroke,
      textColor: COLORS.white,
    },
    {
      id: 'btn-loop',
      label: 'Loop',
      displayText: viewState.loop ? 'Loop ON' : 'Loop',
      width: 64,
      action: { kind: 'toggle_loop' },
      fill: viewState.loop ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.loop ? COLORS.accent : COLORS.border,
      textColor: viewState.loop ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-sync',
      label: 'Sync',
      displayText: viewState.transportSync ? 'Sync ON' : 'Sync',
      width: 64,
      action: { kind: 'toggle_sync' },
      fill: viewState.transportSync ? COLORS.accentBg : COLORS.surfaceElevated,
      stroke: viewState.transportSync ? COLORS.accent : COLORS.border,
      textColor: viewState.transportSync ? COLORS.accentText : COLORS.textMuted,
    },
    {
      id: 'btn-create-clip',
      label: 'Create Clip',
      displayText: 'Create Clip',
      width: 96,
      action: { kind: 'create_clip' },
      fill: COLORS.clipBtn,
      stroke: COLORS.accent,
      textColor: COLORS.white,
    },
    {
      id: 'btn-panic',
      label: 'Panic',
      displayText: 'Panic',
      width: 56,
      action: { kind: 'panic' },
      fill: COLORS.dangerBtn,
      stroke: COLORS.dangerStroke,
      textColor: COLORS.dangerText,
    },
  ];
  const row2Layout = layoutRightAlignedRow(row2Specs, 30, 22, safeWidth, marginX, btnGap, regions);
  const row2Buttons = row2Layout.buttons;
  const statusReadoutMaxX = row2Layout.leftEdge;

  // Bottom Progression Strip
  const stripY = safeHeight - transform.stripHeight;
  const clearAllW = 80;
  const clearAllX = safeWidth - marginX - clearAllW;
  const clearAllY = stripY + 6;
  const clearAllH = 22;
  const clearAllRegion: UiHitRegion = {
    id: 'btn-clear-all',
    x: clearAllX,
    y: clearAllY,
    width: clearAllW,
    height: clearAllH,
    action: { kind: 'clear_progression' },
    label: 'Clear All',
  };
  const clearAllButton: HeaderButtonLayout = {
    region: clearAllRegion,
    displayText: 'Clear All',
    fill: COLORS.dangerBtn,
    stroke: COLORS.dangerStroke,
    textColor: COLORS.dangerText,
  };
  regions.push(clearAllRegion);

  // Step cards & pagination
  const steps = viewState.progression.steps;
  const stepCards: StepCardLayout[] = [];
  const innerWidth = safeWidth - marginX * 2;
  const cardY = stripY + 34;
  const cardH = 90;
  const cardGap = STRIP_CARD_GAP;
  const maxCardW = STRIP_MAX_CARD_WIDTH;
  const maxVisibleSteps = getStepStripMaxVisible(safeWidth);

  let visibleStartIndex = 0;
  let visibleEndIndex = steps.length;
  let prevPageButton: HeaderButtonLayout | null = null;
  let nextPageButton: HeaderButtonLayout | null = null;
  let stripSummaryMaxX = clearAllX - 8;

  if (steps.length > 0) {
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

      const pageBtnW = 24;
      const pageBtnGap = 4;
      const nextBtnX = clearAllX - btnGap - pageBtnW;
      const prevBtnX = nextBtnX - pageBtnGap - pageBtnW;
      const canScrollPrev = viewState.playingStepIndex === null && visibleStartIndex > 0;
      const canScrollNext =
        viewState.playingStepIndex === null && visibleEndIndex < steps.length;

      const prevRegion: UiHitRegion = {
        id: 'btn-steps-prev',
        x: prevBtnX,
        y: clearAllY,
        width: pageBtnW,
        height: clearAllH,
        action: { kind: 'scroll_steps_prev' },
        label: '<',
      };
      const nextRegion: UiHitRegion = {
        id: 'btn-steps-next',
        x: nextBtnX,
        y: clearAllY,
        width: pageBtnW,
        height: clearAllH,
        action: { kind: 'scroll_steps_next' },
        label: '>',
      };
      prevPageButton = {
        region: prevRegion,
        displayText: '<',
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: canScrollPrev ? COLORS.text : COLORS.disabledText,
      };
      nextPageButton = {
        region: nextRegion,
        displayText: '>',
        fill: COLORS.surfaceElevated,
        stroke: COLORS.border,
        textColor: canScrollNext ? COLORS.text : COLORS.disabledText,
      };
      regions.push(prevRegion, nextRegion);
      stripSummaryMaxX = prevBtnX - 8;
    }

    const visibleCount = visibleEndIndex - visibleStartIndex;
    const cardW = Math.min(
      maxCardW,
      Math.floor((innerWidth - (visibleCount - 1) * cardGap) / visibleCount)
    );

    for (let idx = visibleStartIndex; idx < visibleEndIndex; idx++) {
      const slot = idx - visibleStartIndex;
      const cardX = marginX + slot * (cardW + cardGap);
      const step = steps[idx];
      const chordLabel = describeTargets(step.targets).label;
      const beatsText = step.beats + 'b';

      const beatsRegion: UiHitRegion = {
        id: 'step-' + idx + '-beats',
        x: cardX + 26,
        y: cardY + 5,
        width: 28,
        height: 20,
        action: { kind: 'cycle_step_beats', stepIndex: idx },
        label: beatsText,
      };
      const removeRegion: UiHitRegion = {
        id: 'step-' + idx + '-remove',
        x: cardX + cardW - 24,
        y: cardY + 5,
        width: 20,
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
        beatsRegion,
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
        beatsRegion,
        removeRegion,
        leftRegion,
        dupRegion,
        rightRegion,
      });
    }
  }

  return {
    width: safeWidth,
    height: safeHeight,
    transform,
    row1Buttons,
    row2Buttons,
    chordReadoutMaxX,
    statusReadoutMaxX,
    clearAllButton,
    prevPageButton,
    nextPageButton,
    stripSummaryMaxX,
    stepCards,
    visibleStartIndex,
    visibleEndIndex,
    maxVisibleSteps,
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

function drawButton(
  mg: MgraphicsLike,
  btn: HeaderButtonLayout,
  fontSize: number = 11
): void {
  const { region, displayText, fill, stroke, textColor } = btn;
  fillAndStrokeRect(mg, region.x, region.y, region.width, region.height, fill, stroke, 1);
  drawFittedCenteredText(
    mg,
    displayText,
    region.x + region.width / 2,
    region.y + region.height / 2,
    region.width - 8,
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

/**
 * Renders the full Tonnetz Studio Max for Live `mgraphics` canvas (header controls,
 * 52 triangles, harmonic path overlay, 37 pitch nodes, bass-anchor gold highlights,
 * and bottom progression strip) using `text_measure` exclusively.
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
  const { transform } = layout;

  if (regionsOut) {
    regionsOut.length = 0;
    for (let i = 0; i < layout.regions.length; i++) {
      regionsOut.push(layout.regions[i]);
    }
  }

  // 1. Canvas background
  fillAndStrokeRect(mg, 0, 0, layout.width, layout.height, COLORS.bg);

  // 2. Plot background
  const plotAreaY = transform.headerHeight;
  const plotAreaH = Math.max(1, layout.height - transform.headerHeight - transform.stripHeight);
  fillAndStrokeRect(
    mg,
    4,
    plotAreaY + 2,
    Math.max(1, layout.width - 8),
    Math.max(1, plotAreaH - 4),
    COLORS.plotBg,
    viewState.shiftHeld ? COLORS.accent : COLORS.border,
    viewState.shiftHeld ? 1.8 : 1
  );

  // 3. Selection & playback lookup tables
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

  // 4. Draw all 52 triangles
  const triFontSize = Math.max(9, Math.round(12 * transform.scale));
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

  // 5. Harmonic path overlay (polyline + numbered step badges)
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

  const badgeRadius = Math.max(8, Math.min(12, Math.round(11 * transform.scale * 10) / 10));
  const badgeFontSize = Math.max(8, Math.round(10 * transform.scale));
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

  // 6. Draw all 37 pitch nodes on top
  const nodeRadius = Math.max(9, Math.min(16, Math.round(16 * transform.scale * 10) / 10));
  const nodeFontSize = Math.max(8, Math.round(11 * transform.scale));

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

  // Shift staging pill inside plot header edge
  if (viewState.shiftHeld) {
    const pillText = 'Shift held — click silently, release to play';
    mg.select_font_face(FONT_FAMILY);
    mg.set_font_size(10);
    const pillDims = measureText(mg, pillText);
    const pillW = Math.min(layout.width - 28, pillDims[0] + 18);
    const pillX = (layout.width - pillW) / 2;
    const pillY = plotAreaY + 5;
    fillAndStrokeRect(mg, pillX, pillY, pillW, 18, COLORS.accentBg, COLORS.accent, 1);
    drawCenteredText(
      mg,
      fitTextToWidth(mg, pillText, pillW - 10),
      pillX + pillW / 2,
      pillY + 9,
      COLORS.accentText,
      10
    );
  }

  // 7. Top Header Bar
  fillAndStrokeRect(mg, 0, 0, layout.width, transform.headerHeight, COLORS.surface, COLORS.border, 1);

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

  const statusLine =
    viewState.progression.bpm + ' BPM  ·  ' + viewState.status;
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
    drawButton(mg, layout.row1Buttons[i], 10.5);
  }
  for (let i = 0; i < layout.row2Buttons.length; i++) {
    drawButton(mg, layout.row2Buttons[i], 10.5);
  }

  // 8. Bottom Progression Strip
  const stripY = layout.height - transform.stripHeight;
  fillAndStrokeRect(
    mg,
    0,
    stripY,
    layout.width,
    transform.stripHeight,
    COLORS.surface,
    COLORS.border,
    1
  );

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
  if (layout.prevPageButton) {
    drawButton(mg, layout.prevPageButton, 10.5);
  }
  if (layout.nextPageButton) {
    drawButton(mg, layout.nextPageButton, 10.5);
  }
  drawButton(mg, layout.clearAllButton, 10.5);

  if (layout.stepCards.length === 0) {
    drawCenteredText(
      mg,
      'No steps yet — double-click a chord on the lattice or click Add.',
      layout.width / 2,
      stripY + 78,
      COLORS.textMuted,
      11
    );
  } else {
    for (let i = 0; i < layout.stepCards.length; i++) {
      const card = layout.stepCards[i];
      fillAndStrokeRect(
        mg,
        card.x,
        card.y,
        card.width,
        card.height,
        card.isPlaying ? [48 / 255, 36 / 255, 16 / 255, 1] : COLORS.surfaceElevated,
        card.isPlaying ? COLORS.playingFill : COLORS.border,
        card.isPlaying ? 1.8 : 1
      );

      drawLeftText(
        mg,
        '#' + (card.stepIndex + 1),
        card.x + 6,
        card.y + 15,
        18,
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

      // Selectable chord name body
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

  return {
    width: layout.width,
    height: layout.height,
    transform,
    regions: layout.regions,
    visibleStartIndex: layout.visibleStartIndex,
    visibleEndIndex: layout.visibleEndIndex,
    maxVisibleSteps: layout.maxVisibleSteps,
  };
}
