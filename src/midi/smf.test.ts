import { afterEach, describe, expect, it, vi } from 'vitest';
import { STARTER_PRESETS } from '../music/presets';
import type { Progression } from '../music/types';
import {
  MIDI_TPQN,
  downloadProgressionMidi,
  encodeProgressionToMidi,
  encodeVlq,
  makeMidiFilename,
} from './smf';

interface ParsedMetaEvent {
  kind: 'meta';
  tick: number;
  metaType: number;
  data: Uint8Array;
  text?: string;
  microsecondsPerBeat?: number;
}

interface ParsedChannelNoteEvent {
  kind: 'noteOn' | 'noteOff';
  tick: number;
  channel: number;
  pitch: number;
  velocity: number;
}

type ParsedTrackEvent = ParsedMetaEvent | ParsedChannelNoteEvent;

interface ParsedSmf {
  headerChunkId: string;
  headerLength: number;
  format: number;
  trackCount: number;
  division: number;
  trackChunkId: string;
  declaredTrackLength: number;
  actualTrackLength: number;
  events: ParsedTrackEvent[];
  endOfTrackTick: number | null;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

/**
 * Independent Standard MIDI File Format 0 binary parser used solely in tests
 * so assertions never reuse encoding logic from src/midi/smf.ts.
 */
function parseSmfBinary(bytes: Uint8Array): ParsedSmf {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error('Expected Uint8Array SMF payload.');
  }
  if (bytes.length < 22) {
    throw new Error(`SMF payload too short (${bytes.length} bytes).`);
  }

  const headerChunkId = readAscii(bytes, 0, 4);
  if (headerChunkId !== 'MThd') {
    throw new Error(`Invalid MThd chunk id: ${headerChunkId}`);
  }
  const headerLength = readUint32BE(bytes, 4);
  if (headerLength !== 6) {
    throw new Error(`Unexpected MThd length: ${headerLength}`);
  }
  const format = readUint16BE(bytes, 8);
  const trackCount = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);

  const trackChunkId = readAscii(bytes, 14, 4);
  if (trackChunkId !== 'MTrk') {
    throw new Error(`Invalid MTrk chunk id: ${trackChunkId}`);
  }
  const declaredTrackLength = readUint32BE(bytes, 18);
  const trackStart = 22;
  const actualTrackLength = bytes.length - trackStart;
  if (declaredTrackLength !== actualTrackLength) {
    throw new Error(
      `MTrk length mismatch: declared=${declaredTrackLength}, actual=${actualTrackLength}`
    );
  }

  const trackEnd = trackStart + declaredTrackLength;
  let cursor = trackStart;
  let absoluteTick = 0;
  let runningStatus = 0;
  let endOfTrackTick: number | null = null;
  const events: ParsedTrackEvent[] = [];
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

  const readByte = (): number => {
    if (cursor >= trackEnd) {
      throw new Error('Unexpected end of MTrk data.');
    }
    return bytes[cursor++];
  };

  const readVlq = (): number => {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = readByte();
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) {
        return value;
      }
      if (i === 3) {
        throw new Error('VLQ exceeds maximum 4 bytes.');
      }
    }
    throw new Error('Unreachable VLQ exit.');
  };

  while (cursor < trackEnd) {
    if (endOfTrackTick !== null) {
      throw new Error('Unexpected bytes after End of Track meta event.');
    }

    const delta = readVlq();
    absoluteTick += delta;

    let status = readByte();
    if (status < 0x80) {
      if (runningStatus === 0) {
        throw new Error('Running status byte encountered before channel status.');
      }
      cursor -= 1;
      status = runningStatus;
    } else if (status < 0xf0) {
      runningStatus = status;
    } else {
      runningStatus = 0;
    }

    if (status === 0xff) {
      const metaType = readByte();
      const length = readVlq();
      if (cursor + length > trackEnd) {
        throw new Error('Meta event payload overruns MTrk.');
      }
      const data = bytes.slice(cursor, cursor + length);
      cursor += length;

      const metaEvent: ParsedMetaEvent = {
        kind: 'meta',
        tick: absoluteTick,
        metaType,
        data,
      };

      if (metaType === 0x03 || metaType === 0x06) {
        metaEvent.text = utf8Decoder.decode(data);
      } else if (metaType === 0x51) {
        if (data.length !== 3) {
          throw new Error(`Invalid Set Tempo payload length: ${data.length}`);
        }
        metaEvent.microsecondsPerBeat = (data[0] << 16) | (data[1] << 8) | data[2];
      } else if (metaType === 0x2f) {
        if (data.length !== 0) {
          throw new Error(`Invalid End of Track payload length: ${data.length}`);
        }
        endOfTrackTick = absoluteTick;
      }

      events.push(metaEvent);
    } else if (status === 0xf0 || status === 0xf7) {
      const length = readVlq();
      if (cursor + length > trackEnd) {
        throw new Error('SysEx payload overruns MTrk.');
      }
      cursor += length;
    } else {
      const highNibble = status & 0xf0;
      const channel = status & 0x0f;
      if (highNibble === 0x90) {
        const pitch = readByte();
        const velocity = readByte();
        events.push({
          kind: velocity > 0 ? 'noteOn' : 'noteOff',
          tick: absoluteTick,
          channel,
          pitch,
          velocity,
        });
      } else if (highNibble === 0x80) {
        const pitch = readByte();
        const velocity = readByte();
        events.push({
          kind: 'noteOff',
          tick: absoluteTick,
          channel,
          pitch,
          velocity,
        });
      } else if (highNibble === 0xc0 || highNibble === 0xd0) {
        readByte();
      } else {
        readByte();
        readByte();
      }
    }
  }

  return {
    headerChunkId,
    headerLength,
    format,
    trackCount,
    division,
    trackChunkId,
    declaredTrackLength,
    actualTrackLength,
    events,
    endOfTrackTick,
  };
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read Blob bytes.'));
    reader.readAsArrayBuffer(blob);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('encodeVlq', () => {
  it('encodes canonical Standard MIDI File VLQ byte vectors', () => {
    expect(Array.from(encodeVlq(0))).toEqual([0x00]);
    expect(Array.from(encodeVlq(127))).toEqual([0x7f]);
    expect(Array.from(encodeVlq(128))).toEqual([0x81, 0x00]);
    expect(Array.from(encodeVlq(480))).toEqual([0x83, 0x60]);
    expect(Array.from(encodeVlq(16384))).toEqual([0x81, 0x80, 0x00]);
    expect(Array.from(encodeVlq(0x0fffffff))).toEqual([0xff, 0xff, 0xff, 0x7f]);
  });

  it('rejects negative, non-integer, non-finite, and out-of-range inputs', () => {
    expect(() => encodeVlq(-1)).toThrow();
    expect(() => encodeVlq(-480)).toThrow();
    expect(() => encodeVlq(1.5)).toThrow();
    expect(() => encodeVlq(Number.NaN)).toThrow();
    expect(() => encodeVlq(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => encodeVlq(Number.NEGATIVE_INFINITY)).toThrow();
    expect(() => encodeVlq(0x10000000)).toThrow();
  });
});

describe('encodeProgressionToMidi', () => {
  it('encodes STARTER_PRESETS[0] as valid SMF Format 0 with 480 TPQN, UTF-8 track name, tempo, markers, and exact 3840-tick end', () => {
    expect(MIDI_TPQN).toBe(480);

    const bytes = encodeProgressionToMidi(STARTER_PRESETS[0]);
    expect(bytes).toBeInstanceOf(Uint8Array);

    const parsed = parseSmfBinary(bytes);
    expect(parsed.headerChunkId).toBe('MThd');
    expect(parsed.headerLength).toBe(6);
    expect(parsed.format).toBe(0);
    expect(parsed.trackCount).toBe(1);
    expect(parsed.division).toBe(480);
    expect(parsed.trackChunkId).toBe('MTrk');
    expect(parsed.declaredTrackLength).toBe(parsed.actualTrackLength);

    const trackNames = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x03
    );
    expect(trackNames).toHaveLength(1);
    expect(trackNames[0].tick).toBe(0);
    expect(trackNames[0].text).toBe('Jazz ii–V–I (7ths)');

    const tempos = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x51
    );
    expect(tempos).toHaveLength(1);
    expect(tempos[0].tick).toBe(0);
    expect(tempos[0].microsecondsPerBeat).toBe(625000);

    const markers = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(markers.map((m) => m.tick)).toEqual([0, 960, 1920, 2880]);
    expect(markers.map((m) => m.text)).toEqual(['Dm7', 'G7', 'Cmaj7', 'Am7']);

    expect(parsed.endOfTrackTick).toBe(3840);

    // Equal-tick order at tick 0: Track Name < Set Tempo < Marker < Note On
    const tickZeroKinds = parsed.events
      .filter((e) => e.tick === 0)
      .map((e) => (e.kind === 'meta' ? `meta:${e.metaType}` : e.kind));
    expect(tickZeroKinds.slice(0, 4)).toEqual(['meta:3', 'meta:81', 'meta:6', 'noteOn']);
  });

  it('clamps BPM into 40..200 when computing Set Tempo microsecondsPerBeat', () => {
    const slowProg: Progression = {
      ...STARTER_PRESETS[0],
      bpm: 12,
    };
    const fastProg: Progression = {
      ...STARTER_PRESETS[0],
      bpm: 360,
    };

    const slowParsed = parseSmfBinary(encodeProgressionToMidi(slowProg));
    const slowTempo = slowParsed.events.find(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x51
    );
    expect(slowTempo?.microsecondsPerBeat).toBe(Math.round(60_000_000 / 40));

    const fastParsed = parseSmfBinary(encodeProgressionToMidi(fastProg));
    const fastTempo = fastParsed.events.find(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x51
    );
    expect(fastTempo?.microsecondsPerBeat).toBe(Math.round(60_000_000 / 200));
  });

  it('inserts 1-tick Note Off separation for repeated pitches across adjacent steps and preserves bass inversion ordering', () => {
    const repeatedPitchProg: Progression = {
      id: 'repeat-test',
      name: 'Repeat Pitch & Inversion',
      bpm: 120,
      octave: 0,
      steps: [
        {
          id: 's1',
          beats: 2,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], // C: [60, 64, 67]
        },
        {
          id: 's2',
          beats: 2,
          targets: [
            { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C first
            { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em -> Cmaj7 [60, 64, 67, 71]
          ],
        },
      ],
    };

    const parsed = parseSmfBinary(encodeProgressionToMidi(repeatedPitchProg, { velocity: 105 }));
    const noteEvents = parsed.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );

    const pitch60Events = noteEvents.filter((e) => e.pitch === 60);
    expect(pitch60Events.map((e) => ({ kind: e.kind, tick: e.tick }))).toEqual([
      { kind: 'noteOn', tick: 0 },
      { kind: 'noteOff', tick: 959 },
      { kind: 'noteOn', tick: 960 },
      { kind: 'noteOff', tick: 1919 },
    ]);
    expect(pitch60Events[1].tick).toBeLessThan(pitch60Events[2].tick);
    expect(noteEvents.filter((e) => e.kind === 'noteOn').every((e) => e.velocity === 105)).toBe(true);
    expect(noteEvents.filter((e) => e.kind === 'noteOff').every((e) => e.velocity === 0)).toBe(true);
    expect(parsed.endOfTrackTick).toBe(1920);

    const invertedProg: Progression = {
      id: 'inversion-test',
      name: 'Cmaj7 over E',
      bpm: 100,
      octave: 0,
      steps: [
        {
          id: 'inv-1',
          beats: 2,
          targets: [
            { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em first -> E4 bass
            { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C second
          ],
        },
      ],
    };

    const parsedInv = parseSmfBinary(encodeProgressionToMidi(invertedProg));
    const invNoteOns = parsedInv.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn'
    );
    expect(invNoteOns.map((e) => e.pitch)).toEqual([64, 67, 71, 72]);

    const invMarkers = parsedInv.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(invMarkers.map((m) => m.text)).toEqual(['Cmaj7/E']);
  });

  it('encodes an empty progression with valid MThd, Track Name, Set Tempo, and End of Track at tick 0', () => {
    const emptyProg: Progression = {
      id: 'empty',
      name: 'Empty Sketch',
      bpm: 100,
      octave: 0,
      steps: [],
    };

    const parsed = parseSmfBinary(encodeProgressionToMidi(emptyProg));
    expect(parsed.headerChunkId).toBe('MThd');
    expect(parsed.format).toBe(0);
    expect(parsed.trackCount).toBe(1);
    expect(parsed.division).toBe(480);
    expect(parsed.declaredTrackLength).toBe(parsed.actualTrackLength);

    const trackNames = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x03
    );
    const tempos = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x51
    );
    const markers = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    const notes = parsed.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );

    expect(trackNames).toHaveLength(1);
    expect(trackNames[0].text).toBe('Empty Sketch');
    expect(tempos).toHaveLength(1);
    expect(tempos[0].microsecondsPerBeat).toBe(600000);
    expect(markers).toHaveLength(0);
    expect(notes).toHaveLength(0);
    expect(parsed.endOfTrackTick).toBe(0);
  });

  it('handles mixed beat lengths (1b + 4b), octave offsets, and custom channel option', () => {
    const mixedProg: Progression = {
      id: 'mixed',
      name: 'Mixed Lengths',
      bpm: 120,
      octave: 1,
      steps: [
        {
          id: 'm1',
          beats: 1,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], // C5: 72, 76, 79
        },
        {
          id: 'm2',
          beats: 4,
          targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }], // G4: 67, 71, 74
        },
      ],
    };

    const parsed = parseSmfBinary(encodeProgressionToMidi(mixedProg, { channel: 3, velocity: 88 }));
    const markers = parsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(markers.map((m) => ({ tick: m.tick, text: m.text }))).toEqual([
      { tick: 0, text: 'C' },
      { tick: 480, text: 'G' },
    ]);

    const noteOns = parsed.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn'
    );
    expect(noteOns.every((n) => n.channel === 2 && n.velocity === 88)).toBe(true);
    expect(noteOns.filter((n) => n.tick === 0).map((n) => n.pitch)).toEqual([72, 76, 79]);
    expect(noteOns.filter((n) => n.tick === 480).map((n) => n.pitch)).toEqual([67, 71, 74]);

    const noteOffs = parsed.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOff'
    );
    expect(noteOffs.filter((n) => n.tick === 479).map((n) => n.pitch)).toEqual([72, 76, 79]);
    expect(noteOffs.filter((n) => n.tick === 2399).map((n) => n.pitch)).toEqual([67, 71, 74]);
    expect(parsed.endOfTrackTick).toBe(2400);
  });
});

describe('makeMidiFilename and downloadProgressionMidi', () => {
  it('sanitizes filenames safely and falls back to tonnetz-progression.mid when empty', () => {
    expect(makeMidiFilename('Jazz ii–V–I / v2?')).toBe('Jazz-ii-V-I-v2.mid');
    expect(makeMidiFilename('Jazz ii–V–I (7ths)')).toBe('Jazz-ii-V-I-7ths.mid');
    expect(makeMidiFilename('my_progression.mid')).toBe('my_progression.mid');
    expect(makeMidiFilename('')).toBe('tonnetz-progression.mid');
    expect(makeMidiFilename('   / ??? ---  ')).toBe('tonnetz-progression.mid');
  });

  it('creates an audio/midi Blob, triggers anchor download, revokes the object URL, and returns summary metadata', async () => {
    const capturedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob);
      return 'blob:tonnetz-test-url';
    });
    const revokeObjectUrlSpy = vi.fn();

    vi.stubGlobal('URL', {
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    });

    const originalCreateElement = document.createElement.bind(document);
    let createdAnchor: HTMLAnchorElement | null = null;
    let clickSpy: ReturnType<typeof vi.fn> | null = null;
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        createdAnchor = el as HTMLAnchorElement;
        clickSpy = vi.fn();
        createdAnchor.click = clickSpy as unknown as () => void;
      }
      return el;
    });

    const expectedBytes = encodeProgressionToMidi(STARTER_PRESETS[0]);
    const result = downloadProgressionMidi(STARTER_PRESETS[0]);

    expect(result).toEqual({
      ok: true,
      filename: 'Jazz-ii-V-I-7ths.mid',
      byteLength: expectedBytes.length,
      error: null,
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(capturedBlobs).toHaveLength(1);
    expect(capturedBlobs[0].type).toBe('audio/midi');
    const blobBytes = await readBlobBytes(capturedBlobs[0]);
    expect(Array.from(blobBytes)).toEqual(Array.from(expectedBytes));
    expect(Array.from(blobBytes.slice(0, 4))).toEqual([0x4d, 0x54, 0x68, 0x64]);

    expect(createdAnchor).not.toBeNull();
    expect(createdAnchor!.download).toBe('Jazz-ii-V-I-7ths.mid');
    expect(createdAnchor!.href).toBe('blob:tonnetz-test-url');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:tonnetz-test-url');
  });

  it('returns a graceful error result when DOM or URL download APIs are unavailable', () => {
    vi.stubGlobal('URL', {});
    const noUrlResult = downloadProgressionMidi(STARTER_PRESETS[0]);
    expect(noUrlResult.ok).toBe(false);
    expect(noUrlResult.filename).toBe('Jazz-ii-V-I-7ths.mid');
    expect(noUrlResult.byteLength).toBeGreaterThan(0);
    expect(typeof noUrlResult.error).toBe('string');
    expect(noUrlResult.error!.length).toBeGreaterThan(0);

    vi.unstubAllGlobals();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:unused'),
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal('document', undefined);
    const noDomResult = downloadProgressionMidi(STARTER_PRESETS[0]);
    expect(noDomResult.ok).toBe(false);
    expect(noDomResult.filename).toBe('Jazz-ii-V-I-7ths.mid');
    expect(noDomResult.byteLength).toBeGreaterThan(0);
    expect(noDomResult.error).toBeTruthy();
  });
});
