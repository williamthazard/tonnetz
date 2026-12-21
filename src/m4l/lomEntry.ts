import './es5Polyfills';
import {
  buildClipNoteDictionary,
  createMidiClipOnCurrentTrack,
  type ClipBuildResult,
  type ClipCreatePayload,
  type LiveApiFactory,
  type LiveApiLike,
} from './clipBuilder';

export interface TonnetzLomHost {
  outlet?: (outletIndex: number, ...args: unknown[]) => void;
  createLiveApi?: LiveApiFactory;
}

export interface TonnetzLomBridge {
  create_clip_json(jsonPayload: unknown): ClipBuildResult;
  queue_clip_json(jsonPayload: unknown): void;
  flush_clip_for_track(idOrTag: unknown, maybeId?: unknown): ClipBuildResult | null;
}

function resolveDefaultLiveApiFactory(): LiveApiFactory | null {
  if (typeof globalThis !== 'undefined') {
    const g = globalThis as unknown as Record<string, unknown>;
    const LiveApiCtor = g.LiveAPI as (new (path: string) => LiveApiLike) | undefined;
    if (typeof LiveApiCtor === 'function') {
      return function createFromGlobalLiveApi(path: string): LiveApiLike {
        return new LiveApiCtor(path);
      };
    }
  }
  return null;
}

function resolveDefaultOutlet(): ((outletIndex: number, ...args: unknown[]) => void) | undefined {
  if (typeof globalThis !== 'undefined') {
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof g.outlet === 'function') {
      return g.outlet as (outletIndex: number, ...args: unknown[]) => void;
    }
  }
  return undefined;
}

function failureWithStatus(
  emitStatus: (message: string) => void,
  message: string
): ClipBuildResult {
  emitStatus(message);
  return {
    ok: false,
    slotIndex: null,
    noteCount: 0,
    totalBeats: 0,
    message,
  };
}

function parseClipPayload(raw: unknown): { payload: ClipCreatePayload | null; error: string | null } {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return { payload: null, error: 'Empty MIDI clip payload.' };
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { payload: null, error: 'MIDI clip payload must be a JSON object.' };
      }
      return { payload: parsed as ClipCreatePayload, error: null };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { payload: null, error: 'Could not parse MIDI clip payload: ' + detail };
    }
  }

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { payload: raw as ClipCreatePayload, error: null };
  }

  return { payload: null, error: 'Invalid MIDI clip payload.' };
}

/**
 * Creates the Max for Live LOM bridge that parses clip creation JSON payloads,
 * delegates to `createMidiClipOnCurrentTrack`, and emits `['status', result.message]`.
 * Kept strictly per-instance with zero shared global side effects.
 */
export function createTonnetzLomBridge(host: TonnetzLomHost = {}): TonnetzLomBridge {
  let queuedPayload: unknown = null;

  function emitStatus(message: string): void {
    const outFn = typeof host.outlet === 'function' ? host.outlet : resolveDefaultOutlet();
    if (typeof outFn === 'function') {
      outFn(0, ['status', message]);
    }
  }

  function resolveExplicitTrackId(idOrTag: unknown, maybeId?: unknown): number | string | undefined {
    if (
      typeof idOrTag === 'string' &&
      idOrTag.trim().toLowerCase() === 'id' &&
      maybeId !== undefined
    ) {
      return typeof maybeId === 'number' || typeof maybeId === 'string' ? maybeId : undefined;
    }
    if (typeof idOrTag === 'number' || typeof idOrTag === 'string') {
      return idOrTag;
    }
    return undefined;
  }

  function runClipCreation(
    jsonPayload: unknown,
    trackId?: number | string
  ): ClipBuildResult {
    const parsed = parseClipPayload(jsonPayload);
    if (!parsed.payload) {
      return failureWithStatus(emitStatus, parsed.error || 'Invalid MIDI clip payload.');
    }

    const apiFactory =
      typeof host.createLiveApi === 'function'
        ? host.createLiveApi
        : resolveDefaultLiveApiFactory();

    if (!apiFactory) {
      return failureWithStatus(
        emitStatus,
        'LiveAPI is unavailable in this Max environment.'
      );
    }

    const result =
      trackId !== undefined
        ? createMidiClipOnCurrentTrack(parsed.payload, apiFactory, { trackId })
        : createMidiClipOnCurrentTrack(parsed.payload, apiFactory);
    emitStatus(result.message);
    return result;
  }

  return {
    create_clip_json(jsonPayload: unknown): ClipBuildResult {
      return runClipCreation(jsonPayload);
    },
    queue_clip_json(jsonPayload: unknown): void {
      queuedPayload = jsonPayload;
    },
    flush_clip_for_track(idOrTag: unknown, maybeId?: unknown): ClipBuildResult | null {
      if (queuedPayload === null) {
        return null;
      }
      const payloadToRun = queuedPayload;
      queuedPayload = null;
      const trackId = resolveExplicitTrackId(idOrTag, maybeId);
      return runClipCreation(payloadToRun, trackId);
    },
  };
}

export { createMidiClipOnCurrentTrack, buildClipNoteDictionary };
