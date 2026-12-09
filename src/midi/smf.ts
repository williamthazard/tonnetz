import {
  buildProgressionNoteEvents,
  buildStepBeatRanges,
  getTotalBeats,
} from '../music/noteEvents';
import type { Progression } from '../music/types';
import { encodeUtf8 } from './progressionCodec';

export const MIDI_TPQN = 480;

const MAX_VLQ_VALUE = 0x0fffffff;
const DEFAULT_MIDI_FILENAME = 'tonnetz-progression.mid';
const DEFAULT_TRACK_NAME = 'Tonnetz Progression';

const EVENT_ORDER = {
  trackName: 0,
  tempo: 1,
  noteOff: 2,
  marker: 3,
  noteOn: 4,
} as const;

export interface EncodeMidiOptions {
  velocity?: number;
  channel?: number;
}

export interface DownloadMidiOptions extends EncodeMidiOptions {
  filename?: string;
}

export interface DownloadMidiResult {
  ok: boolean;
  filename: string;
  byteLength: number;
  error: string | null;
}

interface ScheduledTrackEvent {
  tick: number;
  order: number;
  seq: number;
  bytes: number[];
}

function clampBpm(bpm: number): number {
  if (typeof bpm !== 'number' || !isFinite(bpm)) {
    return 100;
  }
  const rounded = Math.round(bpm);
  if (rounded < 40) return 40;
  if (rounded > 200) return 200;
  return rounded;
}

function clampChannelIndex(channel?: number): number {
  if (typeof channel !== 'number' || !isFinite(channel)) {
    return 0;
  }
  const rounded = Math.round(channel);
  if (rounded < 1) return 0;
  if (rounded > 16) return 15;
  return rounded - 1;
}

function writeAscii(out: Uint8Array, offset: number, text: string): number {
  for (let i = 0; i < text.length; i++) {
    out[offset + i] = text.charCodeAt(i) & 0xff;
  }
  return offset + text.length;
}

function writeUint16BE(out: Uint8Array, offset: number, value: number): number {
  out[offset] = (value >>> 8) & 0xff;
  out[offset + 1] = value & 0xff;
  return offset + 2;
}

function writeUint32BE(out: Uint8Array, offset: number, value: number): number {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
  return offset + 4;
}

function makeMetaEventBytes(metaType: number, payload: Uint8Array | readonly number[]): number[] {
  const bytes: number[] = [0xff, metaType & 0xff, ...encodeVlq(payload.length)];
  for (let i = 0; i < payload.length; i++) {
    bytes.push(payload[i] & 0xff);
  }
  return bytes;
}

/** Encodes a non-negative 28-bit integer as a Standard MIDI File Variable-Length Quantity. */
export function encodeVlq(value: number): number[] {
  if (
    typeof value !== 'number' ||
    !isFinite(value) ||
    Math.floor(value) !== value ||
    value < 0 ||
    value > MAX_VLQ_VALUE
  ) {
    throw new RangeError(
      `VLQ value must be an integer between 0 and ${MAX_VLQ_VALUE}, received ${String(value)}.`
    );
  }

  let remaining = value;
  const bytes: number[] = [remaining & 0x7f];
  remaining >>>= 7;

  while (remaining > 0) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }

  bytes.reverse();
  return bytes;
}

/** Encodes a progression into a binary Standard MIDI File Format 0 clip at 480 TPQN. */
export function encodeProgressionToMidi(
  progression: Progression,
  options?: EncodeMidiOptions
): Uint8Array {
  const safeBpm = clampBpm(progression.bpm);
  const microsecondsPerBeat = Math.round(60_000_000 / safeBpm);
  const channelIndex = clampChannelIndex(options?.channel);
  const trackName =
    typeof progression.name === 'string' && progression.name.trim().length > 0
      ? progression.name.trim()
      : DEFAULT_TRACK_NAME;

  const events: ScheduledTrackEvent[] = [];
  let seq = 0;

  const pushEvent = (tick: number, order: number, bytes: number[]) => {
    events.push({ tick, order, seq: seq++, bytes });
  };

  pushEvent(0, EVENT_ORDER.trackName, makeMetaEventBytes(0x03, encodeUtf8(trackName)));
  pushEvent(
    0,
    EVENT_ORDER.tempo,
    makeMetaEventBytes(0x51, [
      (microsecondsPerBeat >>> 16) & 0xff,
      (microsecondsPerBeat >>> 8) & 0xff,
      microsecondsPerBeat & 0xff,
    ])
  );

  const ranges = buildStepBeatRanges(progression.steps);
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    if (range.endBeat <= range.startBeat) {
      continue;
    }
    const startTick = Math.round(range.startBeat * MIDI_TPQN);
    pushEvent(startTick, EVENT_ORDER.marker, makeMetaEventBytes(0x06, encodeUtf8(range.label)));
  }

  const noteEvents = buildProgressionNoteEvents(
    progression.steps,
    progression.octave,
    options?.velocity
  );
  for (let i = 0; i < noteEvents.length; i++) {
    const note = noteEvents[i];
    const startTick = Math.round(note.startBeat * MIDI_TPQN);
    const rawEndTick = Math.round((note.startBeat + note.durationBeats) * MIDI_TPQN);
    const durationTicks = rawEndTick - startTick;
    if (durationTicks <= 0) {
      continue;
    }

    const offTick = durationTicks > 1 ? rawEndTick - 1 : rawEndTick;
    pushEvent(startTick, EVENT_ORDER.noteOn, [0x90 | channelIndex, note.pitch, note.velocity]);
    pushEvent(offTick, EVENT_ORDER.noteOff, [0x80 | channelIndex, note.pitch, 0]);
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order || a.seq - b.seq);

  const trackBytes: number[] = [];
  let prevTick = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const delta = event.tick - prevTick;
    prevTick = event.tick;
    const vlq = encodeVlq(delta);
    for (let j = 0; j < vlq.length; j++) {
      trackBytes.push(vlq[j]);
    }
    for (let j = 0; j < event.bytes.length; j++) {
      trackBytes.push(event.bytes[j]);
    }
  }

  const totalTicks = Math.round(getTotalBeats(progression.steps) * MIDI_TPQN);
  const endOfTrackTick = Math.max(prevTick, totalTicks);
  const eotVlq = encodeVlq(endOfTrackTick - prevTick);
  for (let i = 0; i < eotVlq.length; i++) {
    trackBytes.push(eotVlq[i]);
  }
  trackBytes.push(0xff, 0x2f, 0x00);

  const smf = new Uint8Array(22 + trackBytes.length);
  let cursor = 0;
  cursor = writeAscii(smf, cursor, 'MThd');
  cursor = writeUint32BE(smf, cursor, 6);
  cursor = writeUint16BE(smf, cursor, 0);
  cursor = writeUint16BE(smf, cursor, 1);
  cursor = writeUint16BE(smf, cursor, MIDI_TPQN);
  cursor = writeAscii(smf, cursor, 'MTrk');
  cursor = writeUint32BE(smf, cursor, trackBytes.length);
  smf.set(trackBytes, cursor);

  return smf;
}

/** Sanitizes a progression name into a safe cross-platform `.mid` filename. */
export function makeMidiFilename(name: string): string {
  if (typeof name !== 'string') {
    return DEFAULT_MIDI_FILENAME;
  }

  const withoutExt = name.trim().replace(/\.mid$/i, '');
  const sanitized = withoutExt
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 80)
    .replace(/^[-_]+|[-_]+$/g, '');

  return sanitized.length > 0 ? `${sanitized}.mid` : DEFAULT_MIDI_FILENAME;
}

/** Encodes a progression as a Standard MIDI File and triggers an offline browser download. */
export function downloadProgressionMidi(
  progression: Progression,
  options?: DownloadMidiOptions
): DownloadMidiResult {
  const filename = makeMidiFilename(options?.filename ?? progression.name);

  let midiBytes: Uint8Array;
  try {
    midiBytes = encodeProgressionToMidi(progression, options);
  } catch (err) {
    return {
      ok: false,
      filename,
      byteLength: 0,
      error: err instanceof Error ? err.message : 'Failed to encode MIDI progression.',
    };
  }

  const byteLength = midiBytes.length;

  if (
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function'
  ) {
    return {
      ok: false,
      filename,
      byteLength,
      error: 'Browser file download APIs are unavailable in this environment.',
    };
  }

  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;

  try {
    const blobBytes = new Uint8Array(midiBytes.length);
    blobBytes.set(midiBytes);
    const blob = new Blob([blobBytes], { type: 'audio/midi' });
    objectUrl = URL.createObjectURL(blob);

    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    if (anchor.style) {
      anchor.style.display = 'none';
    }
    document.body?.appendChild?.(anchor);
    anchor.click();

    return {
      ok: true,
      filename,
      byteLength,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      filename,
      byteLength,
      error: err instanceof Error ? err.message : 'Failed to trigger MIDI file download.',
    };
  } finally {
    anchor?.remove?.();
    if (objectUrl !== null && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
