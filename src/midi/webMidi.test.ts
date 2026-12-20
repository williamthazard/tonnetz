import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WebMidiOutputEngine,
  isWebMidiSupported,
  selectPreferredMidiPort,
  type MidiAccessLike,
  type MidiConnectionEventLike,
  type MidiOutputLike,
  type MidiOutputPortLike,
  type WebMidiNavigatorLike,
} from './webMidi';

interface MockMidiOutput extends MidiOutputLike {
  sent: number[][];
  clear: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}

function createMockOutput(
  id: string,
  name: string,
  overrides: Partial<MidiOutputLike> = {}
): MockMidiOutput {
  const sent: number[][] = [];
  const send = vi.fn((data: number[] | Uint8Array) => {
    sent.push(Array.from(data));
  });
  const clear = vi.fn();
  return {
    id,
    name,
    manufacturer: 'MockManufacturer',
    state: 'connected',
    connection: 'open',
    ...overrides,
    sent,
    send,
    clear,
  };
}

interface MockMidiAccess extends MidiAccessLike {
  onstatechange: ((event: MidiConnectionEventLike) => void) | null;
}

function createMockMidiAccess(initialOutputs: MockMidiOutput[] = []) {
  const outputs = new Map<string, MockMidiOutput>();
  for (const out of initialOutputs) {
    outputs.set(out.id, out);
  }

  const access: MockMidiAccess = {
    outputs,
    onstatechange: null,
  };

  return {
    access,
    outputs,
    triggerStateChange: (port?: MidiConnectionEventLike['port']) => {
      access.onstatechange?.({ port: port ?? null });
    },
  };
}

describe('isWebMidiSupported and selectPreferredMidiPort', () => {
  it('detects requestMIDIAccess support safely across environments', () => {
    expect(isWebMidiSupported(undefined)).toBe(false);
    expect(isWebMidiSupported(null)).toBe(false);
    expect(isWebMidiSupported({})).toBe(false);
    expect(isWebMidiSupported({ requestMIDIAccess: undefined })).toBe(false);
    expect(isWebMidiSupported({ requestMIDIAccess: vi.fn() })).toBe(true);
  });

  it('prefers IAC Driver over other ports when no current port is preserved', () => {
    const ports = [
      { id: 'p1', name: 'USB Synth' },
      { id: 'p2', name: 'IAC Driver Bus 1' },
    ];
    expect(selectPreferredMidiPort(ports)).toBe('p2');
    expect(selectPreferredMidiPort(ports, 'missing-port')).toBe('p2');
  });

  it('preserves the currently selected connected port and falls back to the first connected port', () => {
    const ports = [
      { id: 'p1', name: 'USB Synth' },
      { id: 'p2', name: 'IAC Driver Bus 1' },
    ];
    expect(selectPreferredMidiPort(ports, 'p1')).toBe('p1');

    const usbOnly = [
      { id: 'p1', name: 'USB Synth' },
      { id: 'p3', name: 'Studio Controller' },
    ];
    expect(selectPreferredMidiPort(usbOnly)).toBe('p1');

    expect(
      selectPreferredMidiPort([
        { id: 'p1', name: 'USB Synth', state: 'disconnected' },
        { id: 'p2', name: 'IAC Driver Bus 1', state: 'connected' },
      ], 'p1')
    ).toBe('p2');

    expect(selectPreferredMidiPort([])).toBeNull();
  });
});

describe('WebMidiOutputEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('handles unsupported browsers (e.g. Safari with navigator = {}) gracefully', async () => {
    const engine = new WebMidiOutputEngine({ navigator: {} });

    expect(engine.isSupported()).toBe(false);
    expect(engine.getSnapshot()).toMatchObject({
      supported: false,
      connectionState: 'unsupported',
      ports: [],
      selectedPortId: null,
    });

    const snapshot = await engine.connect();
    expect(snapshot.supported).toBe(false);
    expect(snapshot.connectionState).toBe('unsupported');
    expect(snapshot.ports).toEqual([]);
    expect(snapshot.selectedPortId).toBeNull();

    expect(() => engine.playNotes([60, 64, 67], 300, 100)).not.toThrow();
    expect(() => engine.panic()).not.toThrow();
  });

  it('sets connectionState to denied with a non-empty error when requestMIDIAccess rejects', async () => {
    const requestMIDIAccess = vi.fn().mockRejectedValue(new Error('Permission denied by user'));
    const engine = new WebMidiOutputEngine({
      navigator: { requestMIDIAccess },
    });

    expect(engine.isSupported()).toBe(true);
    const snapshot = await engine.connect();

    expect(requestMIDIAccess).toHaveBeenCalledTimes(1);
    expect(snapshot.connectionState).toBe('denied');
    expect(typeof snapshot.error).toBe('string');
    expect(snapshot.error?.trim().length).toBeGreaterThan(0);
    expect(snapshot.selectedPortId).toBeNull();
  });

  it('surfaces a fallback non-empty error string if requestMIDIAccess rejects without a message', async () => {
    const requestMIDIAccess = vi.fn().mockRejectedValue('blocked');
    const engine = new WebMidiOutputEngine({
      navigator: { requestMIDIAccess },
    });

    const snapshot = await engine.connect();
    expect(snapshot.connectionState).toBe('denied');
    expect(snapshot.error?.trim().length).toBeGreaterThan(0);
  });

  it('auto-selects IAC Driver on connect and sends exact raw MIDI bytes for channel 3', async () => {
    const usb = createMockOutput('p1', 'USB Synth');
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([usb, iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });

    const snapshot = await engine.connect();
    expect(snapshot.connectionState).toBe('connected');
    expect(snapshot.selectedPortId).toBe('p2');
    expect(snapshot.ports.map((p) => p.id)).toEqual(['p1', 'p2']);

    engine.setChannel(3);
    engine.playNotes([60, 64, 67], 500, 100);

    expect(iac.sent).toEqual([
      [0x92, 60, 100],
      [0x92, 64, 100],
      [0x92, 67, 100],
    ]);
    expect(usb.sent).toEqual([]);

    vi.advanceTimersByTime(499);
    expect(iac.sent).toHaveLength(3);

    vi.advanceTimersByTime(1);
    expect(iac.sent).toEqual([
      [0x92, 60, 100],
      [0x92, 64, 100],
      [0x92, 67, 100],
      [0x82, 60, 0],
      [0x82, 64, 0],
      [0x82, 67, 0],
    ]);
  });

  it('maintains active-note refcounts so overlapping chords do not cut off shared pitches early', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    engine.playNotes([60, 64], 500, 96);
    expect(iac.sent).toEqual([
      [0x90, 60, 96],
      [0x90, 64, 96],
    ]);

    vi.advanceTimersByTime(200);
    engine.playNotes([60, 67], 500, 96);
    expect(iac.sent.slice(2)).toEqual([
      [0x90, 60, 96],
      [0x90, 67, 96],
    ]);

    // First chord timer fires at t=500ms: only 64 ends (refcount 1 -> 0); 60 stays sounding (2 -> 1)
    vi.advanceTimersByTime(300);
    expect(iac.sent.slice(4)).toEqual([[0x80, 64, 0]]);

    vi.advanceTimersByTime(199);
    expect(iac.sent).toHaveLength(5);

    // Second chord timer fires at t=700ms: 60 (1 -> 0) and 67 (1 -> 0) both release
    vi.advanceTimersByTime(1);
    expect(iac.sent.slice(5)).toEqual([
      [0x80, 60, 0],
      [0x80, 67, 0],
    ]);
  });

  it('sends Note Off on the previous port and channel when switching port or channel mid-note', async () => {
    const usb = createMockOutput('p1', 'USB Synth');
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([usb, iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    // Start active notes on p2, channel 2 (0-indexed 1)
    engine.setChannel(2);
    engine.playNotes([60, 64], 500, 100);
    expect(iac.sent).toEqual([
      [0x91, 60, 100],
      [0x91, 64, 100],
    ]);

    // Switch port mid-note: Note Off must go to p2 on channel 2 before updating to p1
    vi.advanceTimersByTime(150);
    engine.setPortId('p1');
    expect(engine.getSnapshot().selectedPortId).toBe('p1');
    expect(iac.sent.slice(2)).toEqual([
      [0x81, 60, 0],
      [0x81, 64, 0],
    ]);
    expect(usb.sent).toEqual([]);

    // Original 500ms timer must not emit duplicate Note Offs
    vi.advanceTimersByTime(400);
    expect(iac.sent).toHaveLength(4);
    expect(usb.sent).toEqual([]);

    // Play notes on p1 channel 2, then switch channel to 5 mid-note
    engine.playNotes([62, 65], 500, 90);
    expect(usb.sent).toEqual([
      [0x91, 62, 90],
      [0x91, 65, 90],
    ]);

    vi.advanceTimersByTime(100);
    engine.setChannel(5);
    expect(engine.getSnapshot().channel).toBe(5);
    expect(usb.sent.slice(2)).toEqual([
      [0x81, 62, 0],
      [0x81, 65, 0],
    ]);

    // Subsequent notes use channel 5 (0-indexed 4)
    engine.playNotes([67], 200, 80);
    expect(usb.sent.slice(4)).toEqual([[0x94, 67, 80]]);
    vi.advanceTimersByTime(500);
    expect(usb.sent.slice(5)).toEqual([[0x84, 67, 0]]);
  });

  it('cancels scheduleNotes cleanly both before onset and during sustain', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    // Case 1: cancel before 250ms onset -> zero Note Ons ever sent
    const earlyHandle = engine.scheduleNotes([60, 64], 250, 400, 100);
    vi.advanceTimersByTime(100);
    earlyHandle.cancel();
    vi.advanceTimersByTime(1000);
    expect(iac.sent).toEqual([]);

    // Case 2: cancel during [250ms, 650ms) -> immediate Note Offs and release timer cancelled
    const sustainHandle = engine.scheduleNotes([60, 64], 250, 400, 100);
    vi.advanceTimersByTime(249);
    expect(iac.sent).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(iac.sent).toEqual([
      [0x90, 60, 100],
      [0x90, 64, 100],
    ]);

    vi.advanceTimersByTime(100); // t=350ms
    sustainHandle.cancel();
    expect(iac.sent.slice(2)).toEqual([
      [0x80, 60, 0],
      [0x80, 64, 0],
    ]);

    // Passing 650ms emits nothing more; repeated cancel is idempotent
    vi.advanceTimersByTime(500);
    sustainHandle.cancel();
    expect(iac.sent).toHaveLength(4);
  });

  it('panic() clears pending timers, releases held notes, sends CC 123 & CC 64, and calls output.clear()', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();
    engine.setChannel(4); // 0-indexed 3

    engine.playNotes([60, 64], 1000, 100);
    engine.scheduleNotes([67, 71], 300, 500, 100);

    engine.panic();

    expect(iac.clear).toHaveBeenCalledTimes(1);
    expect(iac.sent).toContainEqual([0x83, 60, 0]);
    expect(iac.sent).toContainEqual([0x83, 64, 0]);
    expect(iac.sent).toContainEqual([0xb3, 123, 0]);
    expect(iac.sent).toContainEqual([0xb3, 64, 0]);

    const countAfterPanic = iac.sent.length;
    vi.advanceTimersByTime(2000);
    expect(iac.sent).toHaveLength(countAfterPanic);
  });

  it('updates ports list on hot-plug onstatechange and handles disconnected active port safely', async () => {
    const usb = createMockOutput('p1', 'USB Synth');
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([usb, iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });

    const snapshots: string[][] = [];
    const unsubscribe = engine.subscribe((snap) => {
      snapshots.push(snap.ports.map((p) => p.id));
    });

    await engine.connect();
    expect(engine.getSnapshot().selectedPortId).toBe('p2');

    // Start playing notes on p2
    engine.playNotes([60, 64], 800, 100);

    // Hot-plug a new port p3 -> active port p2 stays selected
    const synth = createMockOutput('p3', 'Prophet 6');
    mock.outputs.set('p3', synth);
    mock.triggerStateChange(synth);

    expect(engine.getSnapshot().ports.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(engine.getSnapshot().selectedPortId).toBe('p2');

    // Disconnect active port p2 (marked disconnected and removed from outputs)
    iac.state = 'disconnected';
    iac.send.mockImplementation(() => {
      throw new Error('Port disconnected');
    });
    mock.outputs.delete('p2');

    expect(() => mock.triggerStateChange(iac)).not.toThrow();
    expect(engine.getSnapshot().ports.map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(engine.getSnapshot().selectedPortId).toBe('p1');

    // Advancing past the old p2 chord timer does not throw or send bogus notes to p1
    vi.advanceTimersByTime(1000);
    expect(usb.sent).toEqual([]);

    // Disconnect remaining ports
    mock.outputs.delete('p1');
    mock.outputs.delete('p3');
    mock.triggerStateChange();
    expect(engine.getSnapshot().ports).toEqual([]);
    expect(engine.getSnapshot().selectedPortId).toBeNull();
    expect(snapshots.length).toBeGreaterThanOrEqual(3);

    unsubscribe();
  });

  it('clamps channel, velocity, and pitch values and cleans up cleanly on stopAll() and dispose()', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    engine.setChannel(0);
    expect(engine.getSnapshot().channel).toBe(1);
    engine.setChannel(25);
    expect(engine.getSnapshot().channel).toBe(16);

    engine.setVelocity(0);
    expect(engine.getSnapshot().velocity).toBe(1);
    engine.setVelocity(180);
    expect(engine.getSnapshot().velocity).toBe(127);

    engine.playNotes([-5, 130, Number.NaN], 400);
    expect(iac.sent).toEqual([
      [0x9f, 0, 127],
      [0x9f, 127, 127],
    ]);

    engine.scheduleNotes([60], 200, 300, 80);
    engine.stopAll();
    expect(iac.sent.slice(2)).toEqual([
      [0x8f, 0, 0],
      [0x8f, 127, 0],
    ]);
    // stopAll does not emit panic CCs
    expect(iac.sent.some((m) => (m[0] & 0xf0) === 0xb0)).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(iac.sent).toHaveLength(4);

    engine.dispose();
    expect(mock.access.onstatechange).toBeNull();
    engine.playNotes([60], 200, 96);
    expect(iac.sent).toHaveLength(4);
  });

  it('keeps Web MIDI interfaces strictly assignable from real DOM types without casts', () => {
    const domNavCheck: WebMidiNavigatorLike | undefined =
      typeof navigator !== 'undefined' ? navigator : undefined;
    const domWindowNavCheck: WebMidiNavigatorLike | undefined =
      typeof window !== 'undefined' ? window.navigator : undefined;
    const checkDomAccess = (access: MIDIAccess): MidiAccessLike => access;
    const checkDomOutput = (output: MIDIOutput): MidiOutputPortLike => output;

    expect(domNavCheck).toBe(typeof navigator !== 'undefined' ? navigator : undefined);
    expect(domWindowNavCheck).toBe(typeof window !== 'undefined' ? window.navigator : undefined);
    expect(typeof checkDomAccess).toBe('function');
    expect(typeof checkDomOutput).toBe('function');
  });

  it('deduplicates duplicate pitches within a single playNotes call', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    engine.playNotes([60, 60], 300, 90);
    expect(iac.sent).toEqual([[0x90, 60, 90]]);

    vi.advanceTimersByTime(300);
    expect(iac.sent).toEqual([
      [0x90, 60, 90],
      [0x80, 60, 0],
    ]);
  });

  it('tracks hasSelectedPort() across connect, port changes, disconnect, and dispose', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });

    expect(engine.hasSelectedPort()).toBe(false);
    await engine.connect();
    expect(engine.hasSelectedPort()).toBe(true);

    engine.setPortId(null);
    expect(engine.hasSelectedPort()).toBe(false);

    engine.setPortId('p2');
    expect(engine.hasSelectedPort()).toBe(true);

    mock.outputs.delete('p2');
    mock.triggerStateChange();
    expect(engine.hasSelectedPort()).toBe(false);

    mock.outputs.set('p2', iac);
    mock.triggerStateChange();
    expect(engine.hasSelectedPort()).toBe(true);

    engine.dispose();
    expect(engine.hasSelectedPort()).toBe(false);
  });

  it('ignores setPortId, setChannel, and setVelocity after dispose()', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    const listener = vi.fn();
    engine.subscribe(listener);
    engine.dispose();

    engine.setPortId(null);
    engine.setChannel(7);
    engine.setMelodyChannel(9);
    engine.setVelocity(42);

    expect(engine.getSnapshot()).toMatchObject({
      selectedPortId: 'p2',
      channel: 1,
      melodyChannel: 2,
      velocity: 96,
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('defaults melodyChannel to 2, updates 1..16 or null via setMelodyChannel(), and flushes held notes before switching', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    expect(engine.getSnapshot().melodyChannel).toBe(2);

    // Start chord on Ch 1 and melody note on Ch 2
    engine.playNotes([60, 64], 800, 96);
    engine.playMelodyNote(72, 600, 104);
    expect(iac.sent).toEqual([
      [0x90, 60, 96],
      [0x90, 64, 96],
      [0x91, 72, 104],
    ]);

    // Switching melodyChannel mid-note flushes held melody note on Ch 2 before switching
    vi.advanceTimersByTime(150);
    engine.setMelodyChannel(5);
    expect(engine.getSnapshot().melodyChannel).toBe(5);
    expect(iac.sent.slice(3)).toEqual([[0x81, 72, 0]]);

    // Old melody release timer does not emit duplicate Note Off
    vi.advanceTimersByTime(500);
    expect(iac.sent.slice(4)).toEqual([]);

    // Chord on Ch 1 releases cleanly at t=800ms
    vi.advanceTimersByTime(200);
    expect(iac.sent.slice(4)).toEqual([
      [0x80, 60, 0],
      [0x80, 64, 0],
    ]);

    // Clamps out-of-range channel numbers and accepts null ("Same as Chords")
    engine.setMelodyChannel(0);
    expect(engine.getSnapshot().melodyChannel).toBe(1);
    engine.setMelodyChannel(25);
    expect(engine.getSnapshot().melodyChannel).toBe(16);
    engine.setMelodyChannel(Number.NaN);
    expect(engine.getSnapshot().melodyChannel).toBe(16);
    engine.setMelodyChannel(null);
    expect(engine.getSnapshot().melodyChannel).toBeNull();
  });

  it('routes chords to Ch 1 and melody to Ch 2 with independent pitch refcounts, and shares refcounts when melodyChannel is null', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();

    // Chord on Ch 1 holds C4 (60), E4 (64), G4 (67)
    engine.playNotes([60, 64, 67], 600, 96);
    // Melody note on Ch 2 plays same pitch C4 (60) + scheduled E4 (64) via channelOverride=2
    engine.playMelodyNote(60, 200, 100);
    engine.scheduleNotes([64], 50, 150, 88, 2);

    expect(iac.sent).toEqual([
      [0x90, 60, 96],
      [0x90, 64, 96],
      [0x90, 67, 96],
      [0x91, 60, 100],
    ]);

    vi.advanceTimersByTime(50);
    expect(iac.sent.slice(4)).toEqual([[0x91, 64, 88]]);

    // At 200ms both Ch 2 melody notes end -> [0x81, ...] only, Ch 1 chord stays active
    vi.advanceTimersByTime(150);
    expect(iac.sent.slice(5)).toEqual([
      [0x81, 60, 0],
      [0x81, 64, 0],
    ]);

    // At 600ms Ch 1 chord ends
    vi.advanceTimersByTime(400);
    expect(iac.sent.slice(7)).toEqual([
      [0x80, 60, 0],
      [0x80, 64, 0],
      [0x80, 67, 0],
    ]);

    // Now set melodyChannel = null ("Same as Chords") -> shares refcounts cleanly on Ch 1
    iac.sent.length = 0;
    engine.setMelodyChannel(null);
    engine.playNotes([60, 64], 600, 96);
    engine.scheduleMelodyNote(60, 100, 200, 100);

    expect(iac.sent).toEqual([
      [0x90, 60, 96],
      [0x90, 64, 96],
    ]);

    vi.advanceTimersByTime(100);
    expect(iac.sent.slice(2)).toEqual([[0x90, 60, 100]]);

    // At 300ms melody note releases, but chord still holds pitch 60 on Ch 1 -> NO Note Off yet
    vi.advanceTimersByTime(200);
    expect(iac.sent).toHaveLength(3);

    // At 600ms chord releases both 60 and 64 on Ch 1
    vi.advanceTimersByTime(300);
    expect(iac.sent.slice(3)).toEqual([
      [0x80, 60, 0],
      [0x80, 64, 0],
    ]);
  });

  it('panic() clears timers, releases all held channels, and sends CC 123 & CC 64 on both chord and distinct melody channels', async () => {
    const iac = createMockOutput('p2', 'IAC Driver Bus 1');
    const mock = createMockMidiAccess([iac]);
    const engine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mock.access),
    });
    await engine.connect();
    engine.setChannel(1);
    engine.setMelodyChannel(2);

    engine.playNotes([60, 64], 1000, 96);
    engine.playMelodyNote(72, 1000, 100);
    engine.scheduleMelodyNote(74, 300, 400, 90);

    engine.panic();

    expect(iac.clear).toHaveBeenCalledTimes(1);
    expect(iac.sent).toContainEqual([0x80, 60, 0]);
    expect(iac.sent).toContainEqual([0x80, 64, 0]);
    expect(iac.sent).toContainEqual([0x81, 72, 0]);
    expect(iac.sent).toContainEqual([0xb0, 123, 0]);
    expect(iac.sent).toContainEqual([0xb0, 64, 0]);
    expect(iac.sent).toContainEqual([0xb1, 123, 0]);
    expect(iac.sent).toContainEqual([0xb1, 64, 0]);

    const countAfterPanic = iac.sent.length;
    vi.advanceTimersByTime(2000);
    expect(iac.sent).toHaveLength(countAfterPanic);
  });
});
