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

interface ParsedSmfTrack {
  trackChunkId: string;
  declaredTrackLength: number;
  actualTrackLength: number;
  events: ParsedTrackEvent[];
  endOfTrackTick: number;
}

interface ParsedSmf {
  headerChunkId: string;
  headerLength: number;
  format: number;
  trackCount: number;
  division: number;
  tracks: ParsedSmfTrack[];
  trackChunkId: string;
  declaredTrackLength: number;
  actualTrackLength: number;
  events: ParsedTrackEvent[];
  endOfTrackTick: number;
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
 * Independent Standard MIDI File Format 0 & Format 1 binary parser used solely in tests
 * so assertions never reuse encoding logic from src/midi/smf.ts.
 */
function parseSmfTrackChunk(
  bytes: Uint8Array,
  offset: number,
  trackIndex: number,
  utf8Decoder: TextDecoder
): { track: ParsedSmfTrack; nextOffset: number } {
  if (offset + 8 > bytes.length) {
    throw new Error(`Missing MTrk chunk header for track ${trackIndex}.`);
  }

  const trackChunkId = readAscii(bytes, offset, 4);
  if (trackChunkId !== 'MTrk') {
    throw new Error(`Invalid MTrk chunk id on track ${trackIndex}: ${trackChunkId}`);
  }

  const declaredTrackLength = readUint32BE(bytes, offset + 4);
  const trackStart = offset + 8;
  const availableLength = bytes.length - trackStart;
  if (declaredTrackLength > availableLength) {
    throw new Error(
      `MTrk length mismatch on track ${trackIndex}: declared=${declaredTrackLength}, available=${availableLength}`
    );
  }

  const trackEnd = trackStart + declaredTrackLength;
  let cursor = trackStart;
  let absoluteTick = 0;
  let runningStatus = 0;
  let endOfTrackTick: number | null = null;
  const events: ParsedTrackEvent[] = [];

  const readByte = (): number => {
    if (cursor >= trackEnd) {
      throw new Error(`Unexpected end of MTrk data on track ${trackIndex}.`);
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
      throw new Error(`Unexpected bytes after End of Track meta event on track ${trackIndex}.`);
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

  if (endOfTrackTick === null) {
    throw new Error(`Missing End of Track meta event on track ${trackIndex}.`);
  }

  return {
    track: {
      trackChunkId,
      declaredTrackLength,
      actualTrackLength: cursor - trackStart,
      events,
      endOfTrackTick,
    },
    nextOffset: trackEnd,
  };
}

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
  if (trackCount < 1) {
    throw new Error(`Expected at least 1 MTrk chunk, got ${trackCount}.`);
  }

  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
  const tracks: ParsedSmfTrack[] = [];
  let offset = 14;
  for (let i = 0; i < trackCount; i++) {
    const parsedTrack = parseSmfTrackChunk(bytes, offset, i, utf8Decoder);
    tracks.push(parsedTrack.track);
    offset = parsedTrack.nextOffset;
  }

  if (offset !== bytes.length) {
    throw new Error(
      `Unexpected trailing bytes after ${trackCount} MTrk chunk(s): ${bytes.length - offset}`
    );
  }

  const firstTrack = tracks[0];
  return {
    headerChunkId,
    headerLength,
    format,
    trackCount,
    division,
    tracks,
    trackChunkId: firstTrack.trackChunkId,
    declaredTrackLength: firstTrack.declaredTrackLength,
    actualTrackLength: firstTrack.actualTrackLength,
    events: firstTrack.events,
    endOfTrackTick: firstTrack.endOfTrackTick,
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

  it('keeps SMF Format 0 when melody is empty, out-of-window, or includeMelody is false', () => {
    const emptyMelodyProg: Progression = {
      ...STARTER_PRESETS[0],
      melody: [],
    };
    const emptyMelodyParsed = parseSmfBinary(encodeProgressionToMidi(emptyMelodyProg));
    expect(emptyMelodyParsed.format).toBe(0);
    expect(emptyMelodyParsed.trackCount).toBe(1);
    expect(emptyMelodyParsed.tracks).toHaveLength(1);

    const transposedWithMelody: Progression = {
      id: 'g-exclude-melody',
      name: 'G Without Melody Track',
      bpm: 120,
      octave: 0,
      transpose: 7,
      steps: STARTER_PRESETS[0].steps.slice(0, 3),
      melody: [{ id: 'm1', startBeat: 0, durationBeats: 1, midi: 76 }],
    };
    const excludedParsed = parseSmfBinary(
      encodeProgressionToMidi(transposedWithMelody, { includeMelody: false })
    );
    expect(excludedParsed.format).toBe(0);
    expect(excludedParsed.trackCount).toBe(1);
    expect(excludedParsed.tracks).toHaveLength(1);

    const markers = excludedParsed.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(markers.map((m) => m.text)).toEqual(['Am7', 'D7', 'Gmaj7']);
    const tickZeroNoteOns = excludedParsed.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' && e.tick === 0
    );
    expect(tickZeroNoteOns.map((n) => n.pitch)).toEqual([57, 60, 64, 67]);

    const outOfWindowOnlyProg: Progression = {
      ...transposedWithMelody,
      melody: [{ id: 'out-1', startBeat: 6, durationBeats: 1, midi: 76 }],
    };
    const outOfWindowParsed = parseSmfBinary(encodeProgressionToMidi(outOfWindowOnlyProg));
    expect(outOfWindowParsed.format).toBe(0);
    expect(outOfWindowParsed.trackCount).toBe(1);
  });

  it('encodes transposed chords + melody as SMF Format 1 with Ch 1 chords, Ch 2 melody, 1-tick gaps, and matching End of Track', () => {
    const gTransposeMelodyProg: Progression = {
      id: 'g-format1',
      name: 'G Key ii–V–I + Melody',
      bpm: 120,
      octave: 0,
      transpose: 7,
      steps: STARTER_PRESETS[0].steps.slice(0, 3),
      melody: [
        { id: 'm1', startBeat: 0, durationBeats: 1, midi: 76 },
        { id: 'm2', startBeat: 1, durationBeats: 1, midi: 76 },
        { id: 'm3', startBeat: 4, durationBeats: 1, midi: 74, velocity: 112 },
      ],
    };

    const bytes = encodeProgressionToMidi(gTransposeMelodyProg, { channel: 1 });
    const parsed = parseSmfBinary(bytes);

    expect(parsed.format).toBe(1);
    expect(parsed.trackCount).toBe(2);
    expect(parsed.division).toBe(480);
    expect(parsed.tracks).toHaveLength(2);

    const track0 = parsed.tracks[0];
    expect(track0.trackChunkId).toBe('MTrk');
    expect(track0.declaredTrackLength).toBe(track0.actualTrackLength);

    const track0Names = track0.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x03
    );
    expect(track0Names).toHaveLength(1);
    expect(track0Names[0].text).toBe('G Key ii–V–I + Melody');

    const track0Tempos = track0.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x51
    );
    expect(track0Tempos).toHaveLength(1);
    expect(track0Tempos[0].microsecondsPerBeat).toBe(500000);

    const track0Markers = track0.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(track0Markers.map((m) => ({ tick: m.tick, text: m.text }))).toEqual([
      { tick: 0, text: 'Am7' },
      { tick: 960, text: 'D7' },
      { tick: 1920, text: 'Gmaj7' },
    ]);

    const track0Notes = track0.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(track0Notes.length).toBeGreaterThan(0);
    expect(track0Notes.every((n) => n.channel === 0)).toBe(true);
    expect(
      track0Notes.filter((n) => n.kind === 'noteOn' && n.tick === 0).map((n) => n.pitch)
    ).toEqual([57, 60, 64, 67]);
    expect(
      track0Notes.filter((n) => n.kind === 'noteOn' && n.tick === 960).map((n) => n.pitch)
    ).toEqual([62, 66, 69, 72]);
    expect(
      track0Notes.filter((n) => n.kind === 'noteOn' && n.tick === 1920).map((n) => n.pitch)
    ).toEqual([55, 59, 62, 66]);
    expect(track0.endOfTrackTick).toBe(2880);

    const track1 = parsed.tracks[1];
    expect(track1.trackChunkId).toBe('MTrk');
    expect(track1.declaredTrackLength).toBe(track1.actualTrackLength);

    const track1Names = track1.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x03
    );
    expect(track1Names).toHaveLength(1);
    expect(track1Names[0].text).toBe('Melody');
    expect(
      track1.events.some((e) => e.kind === 'meta' && (e.metaType === 0x51 || e.metaType === 0x06))
    ).toBe(false);

    const track1Notes = track1.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(track1Notes.every((n) => n.channel === 1)).toBe(true);

    const repeatedB4 = track1Notes.filter((n) => n.pitch === 71);
    expect(repeatedB4.map((n) => ({ kind: n.kind, tick: n.tick, velocity: n.velocity }))).toEqual([
      { kind: 'noteOn', tick: 0, velocity: 96 },
      { kind: 'noteOff', tick: 479, velocity: 0 },
      { kind: 'noteOn', tick: 480, velocity: 96 },
      { kind: 'noteOff', tick: 959, velocity: 0 },
    ]);
    expect(repeatedB4[1].tick).toBeLessThan(repeatedB4[2].tick);

    const a4Notes = track1Notes.filter((n) => n.pitch === 69);
    expect(a4Notes.map((n) => ({ kind: n.kind, tick: n.tick, velocity: n.velocity }))).toEqual([
      { kind: 'noteOn', tick: 1920, velocity: 112 },
      { kind: 'noteOff', tick: 2399, velocity: 0 },
    ]);
    expect(track1.endOfTrackTick).toBe(2880);
  });

  it('routes Track 1 using configurable melodyChannel, melodyChannel: null, and melodyVelocity', () => {
    const prog: Progression = {
      id: 'channel-routing',
      name: 'Melody Routing',
      bpm: 120,
      octave: 0,
      transpose: 0,
      steps: [
        {
          id: 's1',
          beats: 2,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
        },
      ],
      melody: [
        { id: 'm1', startBeat: 0, durationBeats: 1, midi: 72 },
        { id: 'm2', startBeat: 1, durationBeats: 1, midi: 76, velocity: 115 },
      ],
    };

    const customChannelParsed = parseSmfBinary(
      encodeProgressionToMidi(prog, {
        channel: 1,
        melodyChannel: 4,
        velocity: 80,
        melodyVelocity: 108,
      })
    );
    expect(customChannelParsed.format).toBe(1);
    expect(customChannelParsed.trackCount).toBe(2);
    expect(customChannelParsed.tracks[0].declaredTrackLength).toBe(
      customChannelParsed.tracks[0].actualTrackLength
    );
    expect(customChannelParsed.tracks[1].declaredTrackLength).toBe(
      customChannelParsed.tracks[1].actualTrackLength
    );
    expect(customChannelParsed.tracks[0].endOfTrackTick).toBe(960);
    expect(customChannelParsed.tracks[1].endOfTrackTick).toBe(960);

    const chTrack0Notes = customChannelParsed.tracks[0].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(chTrack0Notes.every((n) => n.channel === 0)).toBe(true);
    expect(chTrack0Notes.filter((n) => n.kind === 'noteOn').every((n) => n.velocity === 80)).toBe(
      true
    );

    const chTrack1Notes = customChannelParsed.tracks[1].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(chTrack1Notes.every((n) => n.channel === 3)).toBe(true);
    expect(
      chTrack1Notes
        .filter((n) => n.kind === 'noteOn')
        .map((n) => ({ pitch: n.pitch, velocity: n.velocity }))
    ).toEqual([
      { pitch: 72, velocity: 108 },
      { pitch: 76, velocity: 115 },
    ]);

    const sharedChannelParsed = parseSmfBinary(
      encodeProgressionToMidi(prog, { channel: 3, melodyChannel: null })
    );
    expect(sharedChannelParsed.format).toBe(1);
    expect(sharedChannelParsed.trackCount).toBe(2);
    expect(sharedChannelParsed.tracks[0].declaredTrackLength).toBe(
      sharedChannelParsed.tracks[0].actualTrackLength
    );
    expect(sharedChannelParsed.tracks[1].declaredTrackLength).toBe(
      sharedChannelParsed.tracks[1].actualTrackLength
    );
    expect(sharedChannelParsed.tracks[0].endOfTrackTick).toBe(960);
    expect(sharedChannelParsed.tracks[1].endOfTrackTick).toBe(960);
    const sharedTrack0Notes = sharedChannelParsed.tracks[0].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    const sharedTrack1Notes = sharedChannelParsed.tracks[1].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(sharedTrack0Notes.every((n) => n.channel === 2)).toBe(true);
    expect(sharedTrack1Notes.every((n) => n.channel === 2)).toBe(true);

    const velocityFallbackParsed = parseSmfBinary(encodeProgressionToMidi(prog, { velocity: 80 }));
    expect(velocityFallbackParsed.format).toBe(1);
    expect(velocityFallbackParsed.trackCount).toBe(2);
    expect(velocityFallbackParsed.tracks[0].declaredTrackLength).toBe(
      velocityFallbackParsed.tracks[0].actualTrackLength
    );
    expect(velocityFallbackParsed.tracks[1].declaredTrackLength).toBe(
      velocityFallbackParsed.tracks[1].actualTrackLength
    );
    expect(velocityFallbackParsed.tracks[0].endOfTrackTick).toBe(960);
    expect(velocityFallbackParsed.tracks[1].endOfTrackTick).toBe(960);
    const fallbackTrack0NoteOns = velocityFallbackParsed.tracks[0].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn'
    );
    expect(fallbackTrack0NoteOns.every((n) => n.velocity === 80)).toBe(true);
    const fallbackTrack1NoteOns = velocityFallbackParsed.tracks[1].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn'
    );
    expect(fallbackTrack1NoteOns.map((n) => ({ pitch: n.pitch, velocity: n.velocity }))).toEqual([
      { pitch: 72, velocity: 80 },
      { pitch: 76, velocity: 115 },
    ]);
  });

  it('avoids Ch 2 channel collision when melodyChannel is omitted and honors explicit Ch 2 sharing', () => {
    const prog: Progression = {
      id: 'ch2-collision-check',
      name: 'Channel 2 Routing',
      bpm: 120,
      octave: 0,
      transpose: 0,
      steps: [
        {
          id: 's1',
          beats: 2,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
        },
      ],
      melody: [{ id: 'm1', startBeat: 0, durationBeats: 1, midi: 72 }],
    };

    const routingCases = [
      // Omitted melodyChannel when Chords occupy Ch 2 (index 1) shifts Melody to Ch 3 (index 2).
      { options: { channel: 2 }, expectedTrack0Channel: 1, expectedTrack1Channel: 2 },
      // Explicit melodyChannel: 2 or melodyChannel: null routes both tracks to Ch 2 (index 1).
      {
        options: { channel: 2, melodyChannel: 2 },
        expectedTrack0Channel: 1,
        expectedTrack1Channel: 1,
      },
      {
        options: { channel: 2, melodyChannel: null },
        expectedTrack0Channel: 1,
        expectedTrack1Channel: 1,
      },
      // Chords on Ch 3 with omitted melodyChannel keeps Melody on default Ch 2 (index 1).
      { options: { channel: 3 }, expectedTrack0Channel: 2, expectedTrack1Channel: 1 },
    ];

    for (const { options, expectedTrack0Channel, expectedTrack1Channel } of routingCases) {
      const parsed = parseSmfBinary(encodeProgressionToMidi(prog, options));
      expect(parsed.format).toBe(1);
      expect(parsed.trackCount).toBe(2);
      expect(parsed.tracks[0].declaredTrackLength).toBe(parsed.tracks[0].actualTrackLength);
      expect(parsed.tracks[1].declaredTrackLength).toBe(parsed.tracks[1].actualTrackLength);
      expect(parsed.tracks[0].endOfTrackTick).toBe(960);
      expect(parsed.tracks[1].endOfTrackTick).toBe(960);

      const track0Notes = parsed.tracks[0].events.filter(
        (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
      );
      const track1Notes = parsed.tracks[1].events.filter(
        (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
      );
      expect(track0Notes.every((n) => n.channel === expectedTrack0Channel)).toBe(true);
      expect(track1Notes.every((n) => n.channel === expectedTrack1Channel)).toBe(true);
    }
  });

  it('handles 1-tick notes, skips sub-tick notes, and emits Format 0 when steps are empty with non-empty melody', () => {
    const oneTickProg: Progression = {
      id: 'one-tick-note',
      name: 'One Tick Melody',
      bpm: 120,
      octave: 0,
      steps: [
        {
          id: 's1',
          beats: 1,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
        },
      ],
      melody: [{ id: 'm1', startBeat: 0, durationBeats: 1 / 480, midi: 72 }],
    };

    const oneTickParsed = parseSmfBinary(encodeProgressionToMidi(oneTickProg));
    expect(oneTickParsed.format).toBe(1);
    expect(oneTickParsed.trackCount).toBe(2);
    expect(oneTickParsed.tracks[0].endOfTrackTick).toBe(480);
    expect(oneTickParsed.tracks[1].endOfTrackTick).toBe(480);
    const oneTickNotes = oneTickParsed.tracks[1].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(oneTickNotes.map((n) => ({ kind: n.kind, tick: n.tick, pitch: n.pitch }))).toEqual([
      { kind: 'noteOn', tick: 0, pitch: 72 },
      { kind: 'noteOff', tick: 1, pitch: 72 },
    ]);

    const subTickOnlyProg: Progression = {
      ...oneTickProg,
      id: 'sub-tick-only',
      melody: [{ id: 'sub', startBeat: 0, durationBeats: 0.0005, midi: 72 }],
    };
    const subTickOnlyParsed = parseSmfBinary(encodeProgressionToMidi(subTickOnlyProg));
    expect(subTickOnlyParsed.format).toBe(0);
    expect(subTickOnlyParsed.trackCount).toBe(1);
    expect(subTickOnlyParsed.tracks).toHaveLength(1);
    expect(subTickOnlyParsed.endOfTrackTick).toBe(480);

    const subTickMixedProg: Progression = {
      ...oneTickProg,
      id: 'sub-tick-mixed',
      melody: [
        { id: 'sub', startBeat: 0, durationBeats: 0.0005, midi: 72 },
        { id: 'valid', startBeat: 0.5, durationBeats: 0.5, midi: 74 },
      ],
    };
    const subTickMixedParsed = parseSmfBinary(encodeProgressionToMidi(subTickMixedProg));
    expect(subTickMixedParsed.format).toBe(1);
    expect(subTickMixedParsed.trackCount).toBe(2);
    expect(subTickMixedParsed.tracks[0].endOfTrackTick).toBe(480);
    expect(subTickMixedParsed.tracks[1].endOfTrackTick).toBe(480);
    const mixedTrack1Notes = subTickMixedParsed.tracks[1].events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(mixedTrack1Notes.map((n) => ({ kind: n.kind, tick: n.tick, pitch: n.pitch }))).toEqual([
      { kind: 'noteOn', tick: 240, pitch: 74 },
      { kind: 'noteOff', tick: 479, pitch: 74 },
    ]);

    const emptyStepsWithMelody: Progression = {
      id: 'empty-steps-with-melody',
      name: 'Empty Steps With Melody',
      bpm: 120,
      octave: 0,
      steps: [],
      melody: [{ id: 'm1', startBeat: 0, durationBeats: 1, midi: 72 }],
    };
    const emptyStepsParsed = parseSmfBinary(encodeProgressionToMidi(emptyStepsWithMelody));
    expect(emptyStepsParsed.format).toBe(0);
    expect(emptyStepsParsed.trackCount).toBe(1);
    expect(emptyStepsParsed.tracks).toHaveLength(1);
    expect(emptyStepsParsed.endOfTrackTick).toBe(0);
    expect(
      emptyStepsParsed.events.some((e) => e.kind === 'noteOn' || e.kind === 'noteOff')
    ).toBe(false);
  });

  it('aligns Track 0 markers/chords and Track 1 melody cleanly for fractional step beats ([0.75, 1.25])', () => {
    const fractionalProg: Progression = {
      id: 'fractional-format1',
      name: 'Fractional Alignment',
      bpm: 120,
      octave: 0,
      transpose: 0,
      steps: [
        {
          id: 'f1',
          beats: 0.75,
          targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }],
        },
        {
          id: 'f2',
          beats: 1.25,
          targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }],
        },
      ],
      melody: [
        { id: 'mf1', startBeat: 0, durationBeats: 0.75, midi: 72 },
        { id: 'mf2', startBeat: 0.75, durationBeats: 1.25, midi: 74 },
      ],
    };

    const parsed = parseSmfBinary(encodeProgressionToMidi(fractionalProg));
    expect(parsed.format).toBe(1);
    expect(parsed.trackCount).toBe(2);

    const track0 = parsed.tracks[0];
    const markers = track0.events.filter(
      (e): e is ParsedMetaEvent => e.kind === 'meta' && e.metaType === 0x06
    );
    expect(markers.map((m) => ({ tick: m.tick, text: m.text }))).toEqual([
      { tick: 0, text: 'C' },
      { tick: 360, text: 'G' },
    ]);

    const track0NoteOns = track0.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn'
    );
    const track0NoteOffs = track0.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOff'
    );
    expect(track0NoteOns.filter((n) => n.tick === 0).map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(track0NoteOffs.filter((n) => n.tick === 359).map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(track0NoteOns.filter((n) => n.tick === 360).map((n) => n.pitch)).toEqual([55, 59, 62]);
    expect(track0NoteOffs.filter((n) => n.tick === 959).map((n) => n.pitch)).toEqual([55, 59, 62]);
    expect(track0.endOfTrackTick).toBe(960);

    const track1 = parsed.tracks[1];
    const track1Notes = track1.events.filter(
      (e): e is ParsedChannelNoteEvent => e.kind === 'noteOn' || e.kind === 'noteOff'
    );
    expect(track1Notes.map((n) => ({ kind: n.kind, tick: n.tick, pitch: n.pitch }))).toEqual([
      { kind: 'noteOn', tick: 0, pitch: 72 },
      { kind: 'noteOff', tick: 359, pitch: 72 },
      { kind: 'noteOn', tick: 360, pitch: 74 },
      { kind: 'noteOff', tick: 959, pitch: 74 },
    ]);
    expect(track1.endOfTrackTick).toBe(960);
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
