import { clampMidiPitch, clampMidiVelocity } from '../music/noteEvents';
import type { M4lClipPayload } from './m4lController';

export type ClipCreatePayload = M4lClipPayload;

export interface ClipSourceNote {
  pitch: number;
  startBeat: number;
  durationBeats: number;
  velocity?: number;
  label?: string;
  stepIndex?: number;
}

export interface LiveApiLike {
  readonly id: number | string;
  readonly path?: string;
  readonly unquotedpath?: string;
  readonly type?: string;
  get(property: string): unknown;
  getcount(property: string): number | number[];
  set(property: string, value: unknown): unknown;
  call(method: string, ...args: unknown[]): unknown;
}

export interface CreateMidiClipOptions {
  trackId?: number | string;
}

export type LiveApiFactory = (path: string) => LiveApiLike;

export interface LiveClipNote {
  pitch: number;
  start_time: number;
  duration: number;
  velocity: number;
  mute: 0 | 1;
}

export interface LiveNoteDictionary {
  notes: LiveClipNote[];
}

export type ClipBuildResult =
  | {
      ok: true;
      slotIndex: number;
      noteCount: number;
      totalBeats: number;
      message: string;
    }
  | {
      ok: false;
      slotIndex: null;
      noteCount: number;
      totalBeats: number;
      message: string;
    };

const TRACK_CANONICAL_PARENT_PATH = 'this_device canonical_parent';
const DEFAULT_CLIP_NAME = 'Tonnetz Progression';
const MIN_CLIP_NOTE_DURATION = 0.001;

function normalizeLiveScalar(value: unknown): number {
  const raw = Array.isArray(value)
    ? value.length > 0
      ? value[0]
      : undefined
    : value;

  if (typeof raw === 'boolean') {
    return raw ? 1 : 0;
  }
  if (typeof raw === 'number') {
    return isFinite(raw) ? raw : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return 0;
    }
    const parsed = Number(trimmed);
    return isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeLiveCount(value: unknown): number {
  const count = Math.floor(normalizeLiveScalar(value));
  return isFinite(count) && count > 0 ? count : 0;
}

function isValidLiveApi(api: LiveApiLike | null | undefined): api is LiveApiLike {
  if (!api || typeof api !== 'object') {
    return false;
  }
  const id = api.id;
  if (id === undefined || id === null) {
    return false;
  }
  if (typeof id === 'number') {
    return isFinite(id) && id !== 0;
  }
  if (typeof id === 'string') {
    const trimmed = id.trim();
    return trimmed.length > 0 && trimmed !== '0';
  }
  return false;
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed.charAt(0);
    const last = trimmed.charAt(trimmed.length - 1);
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, trimmed.length - 1).trim();
    }
  }
  return trimmed;
}

function resolveLiveApiPath(api: LiveApiLike, fallbackPath: string): string {
  if (typeof api.unquotedpath === 'string') {
    const cleanUnquoted = stripOuterQuotes(api.unquotedpath);
    if (cleanUnquoted.length > 0) {
      return cleanUnquoted;
    }
  }
  if (typeof api.path === 'string') {
    const cleanPath = stripOuterQuotes(api.path);
    if (cleanPath.length > 0) {
      return cleanPath;
    }
  }
  return fallbackPath;
}

function failureResult(totalBeats: number, message: string): ClipBuildResult {
  return {
    ok: false,
    slotIndex: null,
    noteCount: 0,
    totalBeats,
    message,
  };
}

/**
 * Converts progression note events into Live 11/12's `add_new_notes` dictionary format.
 * Explicitly omits `note_id`, as required by the Live Object Model Clip Notes API.
 */
export function buildClipNoteDictionary(
  notes: readonly ClipSourceNote[]
): LiveNoteDictionary {
  const mapped: LiveClipNote[] = [];
  if (!Array.isArray(notes)) {
    return { notes: mapped };
  }

  for (let i = 0; i < notes.length; i++) {
    const source = notes[i];
    const startTime =
      typeof source.startBeat === 'number' &&
      isFinite(source.startBeat) &&
      source.startBeat > 0
        ? source.startBeat
        : 0;
    const duration =
      typeof source.durationBeats === 'number' &&
      isFinite(source.durationBeats) &&
      source.durationBeats > 0
        ? source.durationBeats
        : MIN_CLIP_NOTE_DURATION;

    mapped.push({
      pitch: clampMidiPitch(source.pitch),
      start_time: startTime,
      duration,
      velocity: clampMidiVelocity(source.velocity),
      mute: 0,
    });
  }

  return { notes: mapped };
}

function normalizeLiveObjectId(value: unknown): number | null {
  if (typeof value === 'number') {
    const rounded = Math.floor(value);
    return isFinite(value) && rounded > 0 ? rounded : null;
  }
  if (typeof value === 'string') {
    const trimmed = stripOuterQuotes(value);
    if (trimmed.length === 0) {
      return null;
    }
    const stripped =
      trimmed.slice(0, 3).toLowerCase() === 'id '
        ? trimmed.slice(3).trim()
        : trimmed;
    const match = /^\d+$/.exec(stripped);
    if (!match) {
      return null;
    }
    const parsed = Number(stripped);
    return isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  return null;
}

function parseLiveIdList(raw: unknown): number[] {
  const ids: number[] = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const token = raw[i];
      if (token === 'id') {
        continue;
      }
      const id = normalizeLiveObjectId(token);
      if (id !== null) {
        ids.push(id);
      }
    }
    return ids;
  }
  if (typeof raw === 'string') {
    const parts = raw.trim().split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === 'id') {
        continue;
      }
      const id = normalizeLiveObjectId(parts[i]);
      if (id !== null) {
        ids.push(id);
      }
    }
  }
  return ids;
}

function isRackOrNestedContainer(obj: LiveApiLike, objPath: string): boolean {
  const objType = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (objType === 'Track') {
    return false;
  }
  if (
    objType === 'Chain' ||
    objType === 'DrumChain' ||
    objType === 'RackDevice' ||
    objType === 'Device' ||
    objType === 'MidiEffectDevice' ||
    objType === 'InstrumentDevice' ||
    objType === 'AudioEffectDevice' ||
    objType === 'GroupDevice'
  ) {
    return true;
  }
  return objPath.indexOf(' chains ') >= 0 || objPath.indexOf(' devices ') >= 0;
}

function resolveOwningTrack(
  initialObj: LiveApiLike,
  initialPath: string,
  createLiveApi: LiveApiFactory
): { track: LiveApiLike; trackPath: string } {
  let current = initialObj;
  let currentPath = initialPath;

  for (let depth = 0; depth < 8; depth++) {
    const resolvedPath = resolveLiveApiPath(current, currentPath);
    if (!isRackOrNestedContainer(current, resolvedPath)) {
      return { track: current, trackPath: resolvedPath };
    }
    const currentId = normalizeLiveObjectId(current.id);
    const parentPath =
      currentId !== null ? 'id ' + currentId + ' canonical_parent' : resolvedPath + ' canonical_parent';
    const parent = createLiveApi(parentPath);
    if (!isValidLiveApi(parent)) {
      return { track: current, trackPath: resolvedPath };
    }
    current = parent;
    currentPath = parentPath;
  }

  return {
    track: current,
    trackPath: resolveLiveApiPath(current, currentPath),
  };
}

/**
 * Scans Session `clip_slots` on the device's parent track via `LiveAPI` and writes a
 * MIDI clip into the first unoccupied slot without ever throwing.
 */
export function createMidiClipOnCurrentTrack(
  payload: ClipCreatePayload,
  createLiveApi: LiveApiFactory,
  options?: CreateMidiClipOptions
): ClipBuildResult {
  const safeTotalBeats =
    payload &&
    typeof payload.totalBeats === 'number' &&
    isFinite(payload.totalBeats) &&
    payload.totalBeats > 0
      ? payload.totalBeats
      : 0;

  if (
    !payload ||
    !Array.isArray(payload.notes) ||
    payload.notes.length === 0 ||
    safeTotalBeats <= 0
  ) {
    const emptyMsg =
      payload && payload.clipTarget === 'melody' && safeTotalBeats > 0
        ? 'Add or generate melody notes before creating a MIDI clip.'
        : 'Add at least one chord step before creating a MIDI clip.';
    return failureResult(safeTotalBeats, emptyMsg);
  }

  if (typeof createLiveApi !== 'function') {
    return failureResult(safeTotalBeats, 'LiveAPI factory is unavailable.');
  }

  const noteDictionary = buildClipNoteDictionary(payload.notes);
  if (noteDictionary.notes.length === 0) {
    return failureResult(
      safeTotalBeats,
      'Add at least one valid note before creating a MIDI clip.'
    );
  }

  const rawName = typeof payload.clipName === 'string' ? payload.clipName.trim() : '';
  const clipName = rawName.length > 0 ? rawName : DEFAULT_CLIP_NAME;

  try {
    const explicitTrackId = options ? normalizeLiveObjectId(options.trackId) : null;
    let initialPath =
      explicitTrackId !== null ? 'id ' + explicitTrackId : TRACK_CANONICAL_PARENT_PATH;
    let rawTrack = createLiveApi(initialPath);
    if (!isValidLiveApi(rawTrack) && explicitTrackId !== null) {
      initialPath = TRACK_CANONICAL_PARENT_PATH;
      rawTrack = createLiveApi(initialPath);
    }
    if (!isValidLiveApi(rawTrack)) {
      return failureResult(
        safeTotalBeats,
        'Could not resolve the hosting Ableton Live track (invalid LiveAPI).'
      );
    }

    const owned = resolveOwningTrack(rawTrack, initialPath, createLiveApi);
    const track = owned.track;
    const resolvedTrackPath = owned.trackPath;

    const hasMidiInput = normalizeLiveScalar(track.get('has_midi_input'));
    if (hasMidiInput <= 0) {
      return failureResult(
        safeTotalBeats,
        'Current track has no MIDI input. Place Tonnetz Studio on a MIDI track.'
      );
    }

    const trackId = normalizeLiveObjectId(track.id);
    const trackPath =
      resolvedTrackPath.length > 0
        ? resolvedTrackPath
        : trackId !== null
          ? 'id ' + trackId
          : TRACK_CANONICAL_PARENT_PATH;
    const isIdOnlyTrackPath = trackPath.slice(0, 3) === 'id ';

    let slotIds: number[] = [];
    let slotCount = normalizeLiveCount(track.getcount('clip_slots'));
    if (slotCount <= 0 || isIdOnlyTrackPath) {
      slotIds = parseLiveIdList(track.get('clip_slots'));
      if (slotCount <= 0) {
        slotCount = slotIds.length;
      }
    }

    if (slotCount <= 0) {
      return failureResult(
        safeTotalBeats,
        'No Session clip slots found on the current track.'
      );
    }

    let foundValidSlot = false;

    for (let i = 0; i < slotCount; i++) {
      let candidateSlotPath =
        isIdOnlyTrackPath && i < slotIds.length
          ? 'id ' + slotIds[i]
          : trackPath + ' clip_slots ' + i;
      let slot = createLiveApi(candidateSlotPath);
      if (!isValidLiveApi(slot) && !isIdOnlyTrackPath) {
        if (slotIds.length === 0) {
          slotIds = parseLiveIdList(track.get('clip_slots'));
        }
        if (i < slotIds.length) {
          candidateSlotPath = 'id ' + slotIds[i];
          slot = createLiveApi(candidateSlotPath);
        }
      }
      if (!isValidLiveApi(slot)) {
        continue;
      }

      foundValidSlot = true;
      const hasClip = normalizeLiveScalar(slot.get('has_clip'));
      if (hasClip > 0) {
        continue;
      }

      slot.call('create_clip', safeTotalBeats);

      const resolvedSlotPath = resolveLiveApiPath(slot, candidateSlotPath);
      let clip: LiveApiLike | null = null;
      if (resolvedSlotPath.length > 0 && resolvedSlotPath.slice(0, 3) !== 'id ') {
        clip = createLiveApi(resolvedSlotPath + ' clip');
      }
      if (!isValidLiveApi(clip)) {
        const clipIds = parseLiveIdList(slot.get('clip'));
        if (clipIds.length > 0) {
          clip = createLiveApi('id ' + clipIds[0]);
        }
      }
      if (!isValidLiveApi(clip)) {
        return failureResult(
          safeTotalBeats,
          'Created clip in slot ' +
            (i + 1) +
            ', but LiveAPI returned an invalid clip reference.'
        );
      }

      clip.set('name', clipName);
      clip.call('add_new_notes', noteDictionary);

      return {
        ok: true,
        slotIndex: i,
        noteCount: noteDictionary.notes.length,
        totalBeats: safeTotalBeats,
        message:
          'Created ' +
          noteDictionary.notes.length +
          '-note clip "' +
          clipName +
          '" in slot ' +
          (i + 1) +
          ' (' +
          safeTotalBeats +
          'b).',
      };
    }

    if (!foundValidSlot) {
      return failureResult(
        safeTotalBeats,
        'Could not resolve any valid Session clip slots on the current track.'
      );
    }

    return failureResult(
      safeTotalBeats,
      'All Session clip slots on the current track are occupied. Clear or add a slot first.'
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return failureResult(
      safeTotalBeats,
      'Failed to create MIDI clip via LiveAPI: ' + detail
    );
  }
}
