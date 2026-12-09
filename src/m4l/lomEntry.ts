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
}

function getGlobalScope(): Record<string, unknown> {
  if (typeof globalThis !== 'undefined') {
    return globalThis as unknown as Record<string, unknown>;
  }
  // eslint-disable-next-line no-new-func
  return Function('return this')() as Record<string, unknown>;
}

function resolveDefaultLiveApiFactory(): LiveApiFactory | null {
  const g = getGlobalScope();
  const LiveApiCtor = g.LiveAPI as (new (path: string) => LiveApiLike) | undefined;
  if (typeof LiveApiCtor !== 'function') {
    return null;
  }
  return function createFromGlobalLiveApi(path: string): LiveApiLike {
    return new LiveApiCtor(path);
  };
}

function resolveDefaultOutlet(): ((outletIndex: number, ...args: unknown[]) => void) | undefined {
  const g = getGlobalScope();
  return typeof g.outlet === 'function'
    ? (g.outlet as (outletIndex: number, ...args: unknown[]) => void)
    : undefined;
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
 */
export function createTonnetzLomBridge(host: TonnetzLomHost = {}): TonnetzLomBridge {
  function emitStatus(message: string): void {
    const outFn = typeof host.outlet === 'function' ? host.outlet : resolveDefaultOutlet();
    if (typeof outFn === 'function') {
      outFn(0, ['status', message]);
    }
  }

  return {
    create_clip_json(jsonPayload: unknown): ClipBuildResult {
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

      const result = createMidiClipOnCurrentTrack(parsed.payload, apiFactory);
      emitStatus(result.message);
      return result;
    },
  };
}

const defaultLomBridge = createTonnetzLomBridge();
const globalScope = getGlobalScope();
globalScope.__TonnetzM4lLom = {
  createTonnetzLomBridge,
  createMidiClipOnCurrentTrack,
  buildClipNoteDictionary,
  create_clip_json: defaultLomBridge.create_clip_json,
};
