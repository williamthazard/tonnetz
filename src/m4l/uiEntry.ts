import './es5Polyfills';
import {
  computeViewportTransform,
  findHitRegion,
  hitTestLattice,
  type UiHitRegion,
} from './hitTest';
import { M4lController, type M4lEffect, type M4lViewState } from './m4lController';
import {
  computeM4lLayoutRegions,
  renderM4lLattice,
  type MgraphicsLike,
} from './mgraphicsRenderer';

export interface TonnetzTaskHandle {
  cancel?: () => void;
}

export interface TonnetzUiHost {
  mgraphics?: MgraphicsLike;
  outlet?: (outletIndex: number, ...args: unknown[]) => void;
  box?: { rect?: number[] };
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
  beat_tick(beatsPerTick?: number): void;
  cmd_play(value?: number | boolean): void;
  cmd_loop(value?: number | boolean): void;
  cmd_sync(value?: number | boolean): void;
  cmd_octave(tabIndex: number): void;
  cmd_velocity(velocity: number): void;
  cmd_create_clip(): void;
  cmd_panic(): void;
  cmd_add(): void;
  cmd_audition(): void;
  cmd_clear(): void;
  cmd_preset(direction?: number): void;
  cmd_clear_progression(): void;
  restore_state(encoded: string): void;
  set_status(message: string): void;
  schedule_audition_release(delayMs?: number): void;
  cancel_audition_release(): void;
  syncOutputs(): void;
  loadbang(): void;
  getState(): M4lViewState;
  getRegions(): UiHitRegion[];
  getController(): M4lController;
}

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
  return Math.round(60000 / safeBpm);
}

/**
 * Creates a Max for Live `jsui` bridge wrapping `M4lController`, lattice hit-testing,
 * `mgraphics` rendering, audition release task scheduling, and Max route output messages.
 */
export function createTonnetzUiBridge(host: TonnetzUiHost = {}): TonnetzUiBridge {
  const controller = new M4lController();
  let canvasWidth =
    typeof host.initialWidth === 'number' && isFinite(host.initialWidth) && host.initialWidth > 0
      ? host.initialWidth
      : 860;
  let canvasHeight =
    typeof host.initialHeight === 'number' &&
    isFinite(host.initialHeight) &&
    host.initialHeight > 0
      ? host.initialHeight
      : 640;

  let latestRegions: UiHitRegion[] = [];
  let pendingAuditionTask: TonnetzTaskHandle | null = null;
  let auditionScheduleToken = 0;

  if (host.mgraphics && typeof host.mgraphics.init === 'function') {
    host.mgraphics.init();
  }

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
        canvasWidth = size[0];
        canvasHeight = size[1];
        return [canvasWidth, canvasHeight];
      }
    }

    if (host.box && Array.isArray(host.box.rect) && host.box.rect.length >= 4) {
      const rect = host.box.rect;
      const w = Number(rect[2]) - Number(rect[0]);
      const h = Number(rect[3]) - Number(rect[1]);
      if (isFinite(w) && isFinite(h) && w > 0 && h > 0) {
        canvasWidth = w;
        canvasHeight = h;
        return [canvasWidth, canvasHeight];
      }
    }

    return [canvasWidth, canvasHeight];
  }

  function ensureRegions(): UiHitRegion[] {
    const [w, h] = resolveSize();
    if (latestRegions.length === 0) {
      latestRegions = computeM4lLayoutRegions(
        controller.getState(),
        w,
        h,
        controller.getLattice()
      );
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

  function emitSyncedControls(state: M4lViewState, includeStatus: boolean): void {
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
    emit(['metro_ms', computeMetroMs(state.progression.bpm)]);
    emit(['metro_out', state.isPlaying && !state.transportSync ? 1 : 0]);
  }

  function applyEffects(effects: readonly M4lEffect[]): void {
    let statusAlreadyEmitted = false;
    let shouldRedraw = false;
    let syncedState: M4lViewState | null = null;
    let sawStandaloneTransport = false;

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
        case 'sync_state':
          syncedState = effect.state;
          emitSyncedControls(effect.state, !statusAlreadyEmitted);
          statusAlreadyEmitted = true;
          break;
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
      latestRegions = computeM4lLayoutRegions(
        controller.getState(),
        w,
        h,
        controller.getLattice()
      );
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
    const transform = computeViewportTransform(controller.getLattice(), w, h);
    applyEffects(controller.handleCanvasClick(x, y, transform, regions, isDoubleClick));
  }

  const bridge: TonnetzUiBridge = {
    paint(): void {
      if (!host.mgraphics) {
        return;
      }
      const [w, h] = resolveSize();
      const regionsOut: UiHitRegion[] = [];
      renderM4lLattice(
        host.mgraphics,
        controller.getState(),
        w,
        h,
        regionsOut,
        controller.getLattice()
      );
      latestRegions = regionsOut;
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
        canvasWidth = width;
        canvasHeight = height;
        latestRegions = computeM4lLayoutRegions(
          controller.getState(),
          canvasWidth,
          canvasHeight,
          controller.getLattice()
        );
        if (typeof host.redraw === 'function') {
          host.redraw();
        }
      }
    },

    shift(held: number | boolean): void {
      const flag = typeof held === 'boolean' ? held : Number(held) !== 0;
      applyEffects(controller.setShiftHeld(flag));
    },

    live_tempo(bpm: number): void {
      applyEffects(controller.onLiveTempo(Number(bpm)));
    },

    live_playing(playing: number | boolean): void {
      const flag = typeof playing === 'boolean' ? playing : Number(playing) !== 0;
      applyEffects(controller.onLivePlaying(flag));
    },

    live_beat(beat: number): void {
      applyEffects(controller.onLiveBeat(Number(beat)));
    },

    beat_tick(beatsPerTick?: number): void {
      const step = beatsPerTick !== undefined ? Number(beatsPerTick) : 1;
      applyEffects(controller.onLocalBeatTick(step));
    },

    cmd_play(value?: number | boolean): void {
      const current = controller.getState();
      if (current.transportSync) {
        applyEffects(controller.toggleStandalonePlay());
        emit(['play_out', 'set', controller.getState().isPlaying ? 1 : 0]);
        return;
      }

      if (value === undefined) {
        applyEffects(controller.toggleStandalonePlay());
        return;
      }

      const desired = typeof value === 'boolean' ? value : Number(value) !== 0;
      if (desired !== current.standalonePlaying) {
        applyEffects(controller.toggleStandalonePlay());
      } else {
        emit(['play_out', 'set', current.isPlaying ? 1 : 0]);
      }
    },

    cmd_loop(value?: number | boolean): void {
      if (value === undefined) {
        applyEffects(controller.toggleLoop());
        return;
      }
      const desired = typeof value === 'boolean' ? value : Number(value) !== 0;
      applyEffects(controller.setLoop(desired));
    },

    cmd_sync(value?: number | boolean): void {
      if (value === undefined) {
        applyEffects(controller.toggleTransportSync());
        return;
      }
      const desired = typeof value === 'boolean' ? value : Number(value) !== 0;
      applyEffects(controller.setTransportSync(desired));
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

    cmd_create_clip(): void {
      applyEffects(controller.triggerCreateClip());
    },

    cmd_panic(): void {
      applyEffects(controller.panic());
    },

    cmd_add(): void {
      applyEffects(controller.addActiveChord());
    },

    cmd_audition(): void {
      applyEffects(controller.auditionSelection());
    },

    cmd_clear(): void {
      applyEffects(controller.clearSelection());
    },

    cmd_preset(direction?: number): void {
      const dir = direction !== undefined && Number(direction) < 0 ? -1 : 1;
      applyEffects(controller.cyclePreset(dir));
    },

    cmd_clear_progression(): void {
      applyEffects(controller.clearProgression());
    },

    restore_state(encoded: string): void {
      applyEffects(controller.restoreSerializedState(typeof encoded === 'string' ? encoded : ''));
    },

    set_status(message: string): void {
      applyEffects(controller.setStatus(typeof message === 'string' ? message : String(message)));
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
  renderM4lLattice,
  computeM4lLayoutRegions,
};
