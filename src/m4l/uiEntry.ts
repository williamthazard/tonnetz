import './es5Polyfills';
import { getTotalBeats } from '../music/noteEvents';
import type {
  EntryMode,
  M4lClipTarget,
  M4lViewMode,
  MelodyGridResolution,
  MelodyStyle,
} from '../music/types';
import {
  DEFAULT_M4L_LAYOUT,
  DEFAULT_MELODY_ROLL_LOW_MIDI,
  DEFAULT_MELODY_ROLL_ROWS,
  computeM4lPaneLayout,
  computeViewportTransform,
  findHitRegion,
  hitTestLattice,
  sanitizeCanvasSize,
  type UiHitRegion,
} from './hitTest';
import { M4lController, type M4lEffect, type M4lViewState } from './m4lController';
import {
  clampStepScrollOffset,
  computeM4lLayoutRegions,
  getStepStripMaxVisible,
  renderM4lLattice,
  revealStepInWindow,
  type MgraphicsLike,
} from './mgraphicsRenderer';

export interface TonnetzTaskHandle {
  cancel?: () => void;
}

export interface TonnetzUiHost {
  mgraphics?: MgraphicsLike;
  outlet?: (outletIndex: number, ...args: unknown[]) => void;
  box?: { rect?: number[] };
  patcher?: { wind?: { size?: number[] } };
  getSize?: () => [number, number];
  scheduleTask?: (fn: () => void, delayMs: number) => TonnetzTaskHandle | void;
  cancelTask?: (handle: TonnetzTaskHandle) => void;
  redraw?: () => void;
  post?: (message: string) => void;
  initialWidth?: number;
  initialHeight?: number;
}

export interface TonnetzUiBridge {
  paint(): void;
  onclick(
    x: number,
    y: number,
    button?: number,
    mod1?: number,
    shiftArg?: number | boolean
  ): void;
  ondblclick(
    x: number,
    y: number,
    button?: number,
    mod1?: number,
    shiftArg?: number | boolean
  ): void;
  onidle(x: number, y: number): void;
  onidleout(): void;
  onresize(width: number, height: number): void;
  shift(held: number | boolean): void;
  live_tempo(bpm: number): void;
  live_playing(playing: number | boolean): void;
  live_beat(beat: number): void;
  live_tick16(tick16: number): void;
  beat_tick(beatsPerTick?: number): void;
  tick16_step(ticks?: number): void;
  local_tick16(ticks?: number): void;
  msg_int(value: number): void;
  msg_float(value: number): void;
  cmd_play(value?: number | boolean): void;
  cmd_loop(value?: number | boolean): void;
  cmd_sync(value?: number | boolean): void;
  cmd_octave(tabIndex: number): void;
  cmd_velocity(velocity: number): void;
  cmd_transpose(transpose: number): void;
  cmd_view_mode(viewMode: M4lViewMode | number): void;
  cmd_entry_mode(entryMode: EntryMode | number): void;
  cmd_clip_target(target: M4lClipTarget | number): void;
  cmd_mute_chords(muted?: number | boolean): void;
  cmd_mute_melody(muted?: number | boolean): void;
  cmd_melody_style(style: MelodyStyle | number): void;
  cmd_melody_grid(grid: MelodyGridResolution | number): void;
  cmd_melody_octave(octave: number): void;
  cmd_generate_melody(style?: MelodyStyle): void;
  cmd_clear_melody(): void;
  cmd_insert_melody_rest(beats?: number): void;
  cmd_undo(): void;
  cmd_redo(): void;
  cmd_create_clip(): void;
  cmd_panic(): void;
  cmd_add(): void;
  cmd_audition(): void;
  cmd_clear(): void;
  cmd_preset(direction?: number): void;
  cmd_clear_progression(): void;
  restore_state(encoded?: unknown): void;
  set_status(message: string): void;
  sync_window(): void;
  schedule_audition_release(delayMs?: number): void;
  cancel_audition_release(): void;
  syncOutputs(): void;
  loadbang(): void;
  getState(): M4lViewState;
  getRegions(): UiHitRegion[];
  getController(): M4lController;
}

const VIEW_MODES: readonly M4lViewMode[] = ['lattice', 'split', 'melody'];
const ENTRY_MODES: readonly EntryMode[] = ['chords', 'melody'];
const CLIP_TARGETS: readonly M4lClipTarget[] = ['all', 'chords', 'melody'];
const MELODY_STYLES: readonly MelodyStyle[] = ['lyrical', 'arpeggio', 'syncopated', 'counterline'];

function getGlobalScope(): Record<string, unknown> {
  if (typeof globalThis !== 'undefined') {
    return globalThis as unknown as Record<string, unknown>;
  }
  // eslint-disable-next-line no-new-func
  return Function('return this')() as Record<string, unknown>;
}

function computeMetroMs(bpm: number): number {
  const safeBpm =
    typeof bpm === 'number' && isFinite(bpm)
      ? Math.max(40, Math.min(200, bpm))
      : 100;
  return Math.round(60000 / safeBpm / 4);
}

function coerceMaxBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  const n = Number(value);
  return isFinite(n) && n !== 0;
}

function coerceViewMode(value: unknown): M4lViewMode | null {
  if (value === 'lattice' || value === 'split' || value === 'melody') {
    return value;
  }
  if (typeof value === 'number' && isFinite(value)) {
    const idx = Math.round(value);
    if (idx >= 0 && idx < VIEW_MODES.length) {
      return VIEW_MODES[idx];
    }
  }
  return null;
}

function coerceEntryMode(value: unknown): EntryMode | null {
  if (value === 'chords' || value === 'melody') {
    return value;
  }
  if (typeof value === 'number' && isFinite(value)) {
    const idx = Math.round(value);
    if (idx >= 0 && idx < ENTRY_MODES.length) {
      return ENTRY_MODES[idx];
    }
  }
  return null;
}

function coerceClipTarget(value: unknown): M4lClipTarget | null {
  if (value === 'all' || value === 'chords' || value === 'melody') {
    return value;
  }
  if (typeof value === 'number' && isFinite(value)) {
    const idx = Math.round(value);
    if (idx >= 0 && idx < CLIP_TARGETS.length) {
      return CLIP_TARGETS[idx];
    }
  }
  return null;
}

function coerceMelodyStyle(value: unknown): MelodyStyle | null {
  if (
    value === 'lyrical' ||
    value === 'arpeggio' ||
    value === 'syncopated' ||
    value === 'counterline'
  ) {
    return value;
  }
  if (typeof value === 'number' && isFinite(value)) {
    const idx = Math.round(value);
    if (idx >= 0 && idx < MELODY_STYLES.length) {
      return MELODY_STYLES[idx];
    }
  }
  return null;
}

function clipTargetToTabIndex(clipTarget: M4lClipTarget): number {
  for (let i = 0; i < CLIP_TARGETS.length; i++) {
    if (CLIP_TARGETS[i] === clipTarget) {
      return i;
    }
  }
  return 0;
}

function hasEffectType(effects: readonly M4lEffect[], targetType: M4lEffect['type']): boolean {
  for (let i = 0; i < effects.length; i++) {
    if (effects[i].type === targetType) {
      return true;
    }
  }
  return false;
}

/**
 * Creates a Max for Live `jsui` bridge wrapping `M4lController`, lattice + Melody Roll
 * hit-testing, `mgraphics` rendering, audition release task scheduling, and Max route v2 outputs.
 */
export function createTonnetzUiBridge(host: TonnetzUiHost = {}): TonnetzUiBridge {
  const controller = new M4lController();
  const initialSize = sanitizeCanvasSize(
    host.initialWidth as number,
    host.initialHeight as number
  );
  let canvasWidth = initialSize.width;
  let canvasHeight = initialSize.height;

  let latestRegions: UiHitRegion[] = [];
  let latestRegionsWidth = -1;
  let latestRegionsHeight = -1;
  let stepScrollOffset = 0;
  let pendingAuditionTask: TonnetzTaskHandle | null = null;
  let auditionScheduleToken = 0;

  function emit(message: unknown[]): void {
    if (typeof host.outlet === 'function') {
      host.outlet(0, message);
    }
  }

  function resolveSize(): [number, number] {
    if (typeof host.getSize === 'function') {
      const size = host.getSize();
      if (
        Array.isArray(size) &&
        size.length >= 2 &&
        typeof size[0] === 'number' &&
        typeof size[1] === 'number' &&
        isFinite(size[0]) &&
        isFinite(size[1]) &&
        size[0] > 0 &&
        size[1] > 0
      ) {
        const safe = sanitizeCanvasSize(size[0], size[1]);
        canvasWidth = safe.width;
        canvasHeight = safe.height;
        return [canvasWidth, canvasHeight];
      }
    }

    if (host.box && Array.isArray(host.box.rect) && host.box.rect.length >= 4) {
      const rect = host.box.rect;
      const w = Number(rect[2]) - Number(rect[0]);
      const h = Number(rect[3]) - Number(rect[1]);
      if (isFinite(w) && isFinite(h) && w > 0 && h > 0) {
        const safe = sanitizeCanvasSize(w, h);
        canvasWidth = safe.width;
        canvasHeight = safe.height;
        return [canvasWidth, canvasHeight];
      }
    }

    const safe = sanitizeCanvasSize(canvasWidth, canvasHeight);
    canvasWidth = safe.width;
    canvasHeight = safe.height;
    return [canvasWidth, canvasHeight];
  }

  function syncScrollOffsetAndRegions(width: number, height: number): UiHitRegion[] {
    const state = controller.getState();
    const maxVisible = getStepStripMaxVisible(width);
    stepScrollOffset = clampStepScrollOffset(
      stepScrollOffset,
      state.progression.steps.length,
      maxVisible
    );
    latestRegions = computeM4lLayoutRegions(
      state,
      width,
      height,
      controller.getLattice(),
      stepScrollOffset
    );
    latestRegionsWidth = width;
    latestRegionsHeight = height;
    return latestRegions;
  }

  function ensureRegions(): UiHitRegion[] {
    const [w, h] = resolveSize();
    if (
      latestRegions.length === 0 ||
      latestRegionsWidth !== w ||
      latestRegionsHeight !== h
    ) {
      return syncScrollOffsetAndRegions(w, h);
    }
    return latestRegions;
  }

  function cancelAuditionRelease(): void {
    auditionScheduleToken += 1;
    if (pendingAuditionTask) {
      const handle = pendingAuditionTask;
      pendingAuditionTask = null;
      if (typeof host.cancelTask === 'function') {
        host.cancelTask(handle);
      } else if (typeof handle.cancel === 'function') {
        handle.cancel();
      }
    }
  }

  function scheduleAuditionRelease(delayMs: number = 900): void {
    cancelAuditionRelease();
    if (typeof host.scheduleTask !== 'function') {
      return;
    }

    const safeDelay =
      typeof delayMs === 'number' && isFinite(delayMs) && delayMs > 0 ? delayMs : 900;
    const token = auditionScheduleToken;
    const handle = host.scheduleTask(function onAuditionTimeout(): void {
      if (token !== auditionScheduleToken) {
        return;
      }
      pendingAuditionTask = null;
      applyEffects(controller.releaseAudition());
    }, safeDelay);

    if (handle && typeof handle === 'object') {
      pendingAuditionTask = handle;
    }
  }

  function emitSyncedControls(
    state: M4lViewState,
    includeStatus: boolean,
    includeMetroMs: boolean = true,
    includeMetroOut: boolean = true
  ): void {
    if (includeStatus) {
      emit(['status', state.status]);
    }
    emit(['bpm_out', state.progression.bpm]);
    emit(['loop_out', 'set', state.loop ? 1 : 0]);
    emit(['sync_out', 'set', state.transportSync ? 1 : 0]);
    emit(['play_out', 'set', state.isPlaying ? 1 : 0]);
    emit(['oct_out', 'set', state.progression.octave + 1]);
    emit(['vel_out', 'set', state.velocity]);
    emit(['chord_out', 'set', state.activeChord.label]);
    emit(['transpose_out', 'set', state.transpose]);
    emit(['clip_target_out', 'set', clipTargetToTabIndex(state.clipTarget)]);
    emit(['mute_chords_out', 'set', state.chordsMuted ? 1 : 0]);
    emit(['mute_melody_out', 'set', state.melodyMuted ? 1 : 0]);
    if (includeMetroMs) {
      emit(['metro_ms', computeMetroMs(state.progression.bpm)]);
    }
    if (includeMetroOut) {
      emit(['metro_out', state.isPlaying && !state.transportSync ? 1 : 0]);
    }
  }

  function applyEffects(effects: readonly M4lEffect[]): void {
    let statusAlreadyEmitted = false;
    let shouldRedraw = false;
    let syncedState: M4lViewState | null = null;
    let sawStandaloneTransport = false;
    let sawMetroInterval = false;

    for (let i = 0; i < effects.length; i++) {
      const effect = effects[i];
      switch (effect.type) {
        case 'note':
          emit(['note', effect.pitch, effect.velocity]);
          break;
        case 'schedule_audition_release':
          scheduleAuditionRelease(effect.delayMs);
          break;
        case 'panic_flush':
          cancelAuditionRelease();
          emit(['panic', 1]);
          break;
        case 'state_out':
          emit(['state_out', effect.encoded]);
          break;
        case 'status':
          emit(['status', effect.message]);
          statusAlreadyEmitted = true;
          break;
        case 'create_clip_payload':
          emit(['clip_create', JSON.stringify(effect.payload)]);
          break;
        case 'standalone_transport':
          sawStandaloneTransport = true;
          emit(['metro_ms', computeMetroMs(effect.bpm)]);
          emit(['metro_out', effect.active ? 1 : 0]);
          break;
        case 'metro_interval':
          sawMetroInterval = true;
          emit(['metro_ms', computeMetroMs(effect.bpm)]);
          break;
        case 'sync_state': {
          syncedState = effect.state;
          const isStandaloneRunning =
            effect.state.isPlaying && !effect.state.transportSync;
          emitSyncedControls(
            effect.state,
            !statusAlreadyEmitted,
            !sawStandaloneTransport && !sawMetroInterval,
            !sawStandaloneTransport && !sawMetroInterval && !isStandaloneRunning
          );
          statusAlreadyEmitted = true;
          break;
        }
        case 'redraw':
          shouldRedraw = true;
          break;
      }
    }

    if (sawStandaloneTransport && !syncedState) {
      const state = controller.getState();
      emit(['bpm_out', state.progression.bpm]);
      emit(['play_out', 'set', state.isPlaying ? 1 : 0]);
    }

    if (shouldRedraw) {
      const [w, h] = resolveSize();
      syncScrollOffsetAndRegions(w, h);
      if (typeof host.redraw === 'function') {
        host.redraw();
      }
    }
  }

  function handlePointer(
    x: number,
    y: number,
    button: number | undefined,
    shiftArg: number | boolean | undefined,
    isDoubleClick: boolean
  ): void {
    if (button !== undefined && button !== 0 && button !== 1) {
      return;
    }

    if (shiftArg === 1 || shiftArg === true) {
      if (!controller.getState().shiftHeld) {
        applyEffects(controller.setShiftHeld(true));
      }
    }

    const [w, h] = resolveSize();
    const regions = ensureRegions();
    const hitAction = !isDoubleClick ? findHitRegion(x, y, regions)?.action : undefined;

    if (
      hitAction &&
      (hitAction.kind === 'scroll_steps_prev' || hitAction.kind === 'scroll_steps_next')
    ) {
      const state = controller.getState();
      if (state.playingStepIndex === null) {
        const maxVisible = getStepStripMaxVisible(w);
        const delta = hitAction.kind === 'scroll_steps_prev' ? -maxVisible : maxVisible;
        stepScrollOffset = clampStepScrollOffset(
          stepScrollOffset + delta,
          state.progression.steps.length,
          maxVisible
        );
        syncScrollOffsetAndRegions(w, h);
        if (typeof host.redraw === 'function') {
          host.redraw();
        }
      }
      return;
    }

    const stateBeforeClick = controller.getState();
    const prevLen = stateBeforeClick.progression.steps.length;
    const totalBeatsBefore = getTotalBeats(stateBeforeClick.progression.steps);
    const baseLowMidi = DEFAULT_MELODY_ROLL_LOW_MIDI + stateBeforeClick.melodyOctave * 12;
    const lattice = controller.getLattice();
    const paneLayout = computeM4lPaneLayout(
      lattice,
      w,
      h,
      stateBeforeClick.viewMode,
      totalBeatsBefore > 0 ? totalBeatsBefore : 8,
      stateBeforeClick.melodyGrid,
      baseLowMidi,
      DEFAULT_MELODY_ROLL_ROWS,
      DEFAULT_M4L_LAYOUT
    );
    const transform = paneLayout.latticeTransform || computeViewportTransform(lattice, w, h);

    const effects = controller.handleCanvasClick(
      x,
      y,
      transform,
      regions,
      isDoubleClick,
      paneLayout.melodyGrid
    );
    const nextLen = controller.getState().progression.steps.length;
    const maxVisible = getStepStripMaxVisible(w);

    if (
      hitAction &&
      (hitAction.kind === 'cycle_preset' || hitAction.kind === 'clear_progression')
    ) {
      stepScrollOffset = 0;
    } else if (hitAction && hitAction.kind === 'duplicate_step' && nextLen > prevLen) {
      stepScrollOffset = revealStepInWindow(
        stepScrollOffset,
        hitAction.stepIndex + 1,
        nextLen,
        maxVisible
      );
    } else if (hitAction && hitAction.kind === 'move_step' && effects.length > 0) {
      stepScrollOffset = revealStepInWindow(
        stepScrollOffset,
        hitAction.stepIndex + hitAction.direction,
        nextLen,
        maxVisible
      );
    } else if (nextLen > prevLen) {
      stepScrollOffset = revealStepInWindow(
        stepScrollOffset,
        nextLen - 1,
        nextLen,
        maxVisible
      );
    } else {
      stepScrollOffset = clampStepScrollOffset(stepScrollOffset, nextLen, maxVisible);
    }

    applyEffects(effects);
  }

  const bridge: TonnetzUiBridge = {
    paint(): void {
      if (!host.mgraphics) {
        return;
      }
      const [w, h] = resolveSize();
      const state = controller.getState();
      stepScrollOffset = clampStepScrollOffset(
        stepScrollOffset,
        state.progression.steps.length,
        getStepStripMaxVisible(w)
      );
      const regionsOut: UiHitRegion[] = [];
      renderM4lLattice(
        host.mgraphics,
        state,
        w,
        h,
        regionsOut,
        controller.getLattice(),
        stepScrollOffset
      );
      latestRegions = regionsOut;
      latestRegionsWidth = w;
      latestRegionsHeight = h;
    },

    onclick(
      x: number,
      y: number,
      button?: number,
      _mod1?: number,
      shiftArg?: number | boolean
    ): void {
      handlePointer(x, y, button, shiftArg, false);
    },

    ondblclick(
      x: number,
      y: number,
      button?: number,
      _mod1?: number,
      shiftArg?: number | boolean
    ): void {
      handlePointer(x, y, button, shiftArg, true);
    },

    onidle(_x: number, _y: number): void {
      // Hover tracking reserved; avoid spurious redraws when idle
    },

    onidleout(): void {},

    onresize(width: number, height: number): void {
      if (
        typeof width === 'number' &&
        isFinite(width) &&
        width > 0 &&
        typeof height === 'number' &&
        isFinite(height) &&
        height > 0
      ) {
        const safe = sanitizeCanvasSize(width, height);
        canvasWidth = safe.width;
        canvasHeight = safe.height;
        syncScrollOffsetAndRegions(canvasWidth, canvasHeight);
        if (typeof host.redraw === 'function') {
          host.redraw();
        }
      }
    },

    shift(held: number | boolean): void {
      applyEffects(controller.setShiftHeld(coerceMaxBoolean(held)));
    },

    live_tempo(bpm: number): void {
      applyEffects(controller.onLiveTempo(Number(bpm)));
    },

    live_playing(playing: number | boolean): void {
      applyEffects(controller.onLivePlaying(coerceMaxBoolean(playing)));
    },

    live_beat(beat: number): void {
      applyEffects(controller.onLiveBeat(Number(beat)));
    },

    live_tick16(tick16: number): void {
      applyEffects(controller.onLiveTick16(Number(tick16)));
    },

    beat_tick(beatsPerTick?: number): void {
      const step = beatsPerTick !== undefined ? Number(beatsPerTick) : 1;
      applyEffects(controller.onLocalBeatTick(step));
    },

    tick16_step(ticks?: number): void {
      const stepTicks = ticks !== undefined ? Number(ticks) : 1;
      applyEffects(controller.onLocalTick16(stepTicks));
    },

    local_tick16(ticks?: number): void {
      const stepTicks = ticks !== undefined ? Number(ticks) : 1;
      applyEffects(controller.onLocalTick16(stepTicks));
    },

    msg_int(value: number): void {
      applyEffects(controller.onLiveBeat(Number(value)));
    },

    msg_float(value: number): void {
      applyEffects(controller.onLiveBeat(Number(value)));
    },

    cmd_play(value?: number | boolean): void {
      const current = controller.getState();
      const shouldToggle = current.transportSync
        ? value === undefined || coerceMaxBoolean(value)
        : value === undefined || coerceMaxBoolean(value) !== current.standalonePlaying;

      if (shouldToggle) {
        const effects = controller.toggleStandalonePlay();
        applyEffects(effects);
        if (
          !hasEffectType(effects, 'sync_state') &&
          !hasEffectType(effects, 'standalone_transport')
        ) {
          emit(['play_out', 'set', controller.getState().isPlaying ? 1 : 0]);
        }
        return;
      }

      emit(['play_out', 'set', current.isPlaying ? 1 : 0]);
    },

    cmd_loop(value?: number | boolean): void {
      if (value === undefined) {
        applyEffects(controller.toggleLoop());
        return;
      }
      applyEffects(controller.setLoop(coerceMaxBoolean(value)));
    },

    cmd_sync(value?: number | boolean): void {
      if (value === undefined) {
        applyEffects(controller.toggleTransportSync());
        return;
      }
      applyEffects(controller.setTransportSync(coerceMaxBoolean(value)));
    },

    cmd_octave(tabIndex: number): void {
      const idx = Number(tabIndex);
      if (!isFinite(idx)) {
        return;
      }
      const octave = Math.round(idx) - 1;
      applyEffects(controller.setOctave(octave));
    },

    cmd_velocity(velocity: number): void {
      applyEffects(controller.setVelocity(Number(velocity)));
    },

    cmd_transpose(transpose: number): void {
      const idx = Number(transpose);
      if (!isFinite(idx)) {
        return;
      }
      applyEffects(controller.setTranspose(Math.round(idx)));
    },

    cmd_view_mode(viewMode: M4lViewMode | number): void {
      const resolved = coerceViewMode(viewMode);
      if (resolved) {
        applyEffects(controller.setViewMode(resolved));
      }
    },

    cmd_entry_mode(entryMode: EntryMode | number): void {
      const resolved = coerceEntryMode(entryMode);
      if (resolved) {
        applyEffects(controller.setEntryMode(resolved));
      }
    },

    cmd_clip_target(target: M4lClipTarget | number): void {
      const resolved = coerceClipTarget(target);
      if (resolved) {
        applyEffects(controller.setClipTarget(resolved));
      }
    },

    cmd_mute_chords(muted?: number | boolean): void {
      if (muted === undefined) {
        applyEffects(controller.toggleChordsMuted());
        return;
      }
      applyEffects(controller.setChordsMuted(coerceMaxBoolean(muted)));
    },

    cmd_mute_melody(muted?: number | boolean): void {
      if (muted === undefined) {
        applyEffects(controller.toggleMelodyMuted());
        return;
      }
      applyEffects(controller.setMelodyMuted(coerceMaxBoolean(muted)));
    },

    cmd_melody_style(style: MelodyStyle | number): void {
      const resolved = coerceMelodyStyle(style);
      if (resolved) {
        applyEffects(controller.setMelodyStyle(resolved));
      }
    },

    cmd_melody_grid(grid: MelodyGridResolution | number): void {
      const n = Number(grid);
      if (n === 1 || n === 0.5 || n === 0.25) {
        applyEffects(controller.setMelodyGrid(n));
      }
    },

    cmd_melody_octave(octave: number): void {
      const n = Number(octave);
      if (isFinite(n)) {
        applyEffects(controller.setMelodyOctave(Math.round(n)));
      }
    },

    cmd_generate_melody(style?: MelodyStyle): void {
      const resolved = style !== undefined ? coerceMelodyStyle(style) : null;
      applyEffects(controller.generateMelody(resolved || undefined));
    },

    cmd_clear_melody(): void {
      applyEffects(controller.clearMelody());
    },

    cmd_insert_melody_rest(beats?: number): void {
      const safeBeats = beats !== undefined ? Number(beats) : undefined;
      applyEffects(
        controller.insertMelodyRest(
          safeBeats !== undefined && isFinite(safeBeats) ? safeBeats : undefined
        )
      );
    },

    cmd_undo(): void {
      applyEffects(controller.undo());
    },

    cmd_redo(): void {
      applyEffects(controller.redo());
    },

    cmd_create_clip(): void {
      applyEffects(controller.triggerCreateClip());
    },

    cmd_panic(): void {
      applyEffects(controller.panic());
    },

    cmd_add(): void {
      const prevLen = controller.getState().progression.steps.length;
      const effects = controller.addActiveChord();
      const nextLen = controller.getState().progression.steps.length;
      if (nextLen > prevLen) {
        const [w] = resolveSize();
        stepScrollOffset = revealStepInWindow(
          stepScrollOffset,
          nextLen - 1,
          nextLen,
          getStepStripMaxVisible(w)
        );
      }
      applyEffects(effects);
    },

    cmd_audition(): void {
      applyEffects(controller.auditionSelection());
    },

    cmd_clear(): void {
      applyEffects(controller.clearSelection());
    },

    cmd_preset(direction?: number): void {
      const dir = direction !== undefined && Number(direction) < 0 ? -1 : 1;
      const effects = controller.cyclePreset(dir);
      stepScrollOffset = 0;
      applyEffects(effects);
    },

    cmd_clear_progression(): void {
      const effects = controller.clearProgression();
      stepScrollOffset = 0;
      applyEffects(effects);
    },

    restore_state(encoded?: unknown): void {
      if (typeof encoded !== 'string') {
        return;
      }
      const trimmed = encoded.trim();
      if (trimmed.length === 0 || trimmed === 'bang' || trimmed === '0') {
        return;
      }
      const effects = controller.restoreSerializedState(trimmed);
      if (hasEffectType(effects, 'sync_state')) {
        stepScrollOffset = 0;
      } else {
        const [w] = resolveSize();
        stepScrollOffset = clampStepScrollOffset(
          stepScrollOffset,
          controller.getState().progression.steps.length,
          getStepStripMaxVisible(w)
        );
      }
      applyEffects(effects);
    },

    set_status(message: string): void {
      applyEffects(controller.setStatus(typeof message === 'string' ? message : String(message)));
    },

    sync_window(): void {
      let rawW = 0;
      let rawH = 0;
      try {
        const wind = host.patcher && host.patcher.wind;
        const size = wind && wind.size;
        if (!size || size.length < 2) {
          return;
        }
        rawW = Number(size[0]);
        rawH = Number(size[1]);
      } catch (_err) {
        return;
      }

      if (!isFinite(rawW) || !isFinite(rawH) || rawW <= 0 || rawH <= 0) {
        return;
      }

      const safe = sanitizeCanvasSize(rawW, rawH);
      const safeW = safe.width;
      const safeH = safe.height;

      if (canvasWidth === safeW && canvasHeight === safeH) {
        return;
      }

      if (host.box && typeof host.box === 'object') {
        try {
          host.box.rect = [0, 0, safeW, safeH];
        } catch (_err) {
          // Ignore read-only or unavailable Max box.rect
        }
      }

      bridge.onresize(safeW, safeH);
    },

    schedule_audition_release(delayMs?: number): void {
      scheduleAuditionRelease(delayMs);
    },

    cancel_audition_release(): void {
      cancelAuditionRelease();
    },

    syncOutputs(): void {
      emitSyncedControls(controller.getState(), true);
    },

    loadbang(): void {
      emitSyncedControls(controller.getState(), true);
      if (typeof host.redraw === 'function') {
        host.redraw();
      }
    },

    getState(): M4lViewState {
      return controller.getState();
    },

    getRegions(): UiHitRegion[] {
      return latestRegions.slice();
    },

    getController(): M4lController {
      return controller;
    },
  };

  return bridge;
}

const globalScope = getGlobalScope();
globalScope.__TonnetzM4lUi = {
  createTonnetzUiBridge,
  M4lController,
  hitTestLattice,
  findHitRegion,
  computeViewportTransform,
  computeM4lPaneLayout,
  renderM4lLattice,
  computeM4lLayoutRegions,
};
