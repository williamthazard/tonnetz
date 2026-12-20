import { clampMidiPitch, clampMidiVelocity } from '../music/noteEvents';

export type WebMidiConnectionState =
  | 'unsupported'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'denied';

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
  connection: string;
}

export interface MidiOutputPortLike {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  state?: string;
  connection?: string;
  send: (data: number[], timestamp?: number) => void;
  clear?: () => void;
}

export type MidiOutputLike = MidiOutputPortLike;

export interface MidiPortMapLike<T> {
  forEach: (callback: (value: T, key: string) => void) => void;
}

export interface MidiConnectionEventLike {
  port?: {
    id?: string;
    name?: string | null;
    type?: string;
    state?: string;
    connection?: string;
  } | null;
}

export interface MidiAccessLike {
  readonly outputs: MidiPortMapLike<MidiOutputPortLike>;
  onstatechange: ((this: never, event: never) => unknown) | null;
}

export interface WebMidiNavigatorLike {
  requestMIDIAccess?: (options?: { sysex?: boolean }) => Promise<MidiAccessLike>;
}

export interface WebMidiDependencies {
  navigator?: WebMidiNavigatorLike | null;
  requestMIDIAccess?: (options?: { sysex?: boolean }) => Promise<MidiAccessLike>;
}

export interface WebMidiSnapshot {
  supported: boolean;
  connectionState: WebMidiConnectionState;
  ports: MidiPortInfo[];
  selectedPortId: string | null;
  channel: number;
  melodyChannel?: number | null;
  velocity: number;
  error: string | null;
}

export interface ScheduledMidiHandle {
  cancel: () => void;
}

export type WebMidiListener = (snapshot: WebMidiSnapshot) => void;

interface HeldNoteEntry {
  portId: string;
  output: MidiOutputLike;
  channelIndex: number;
  pitch: number;
  count: number;
}

interface PendingOnsetTask {
  cancel: () => void;
}

interface ActiveReleaseTask {
  portId: string;
  channelIndex: number;
  releaseNow: (sendMidiOff?: boolean) => void;
}

const DEFAULT_CHANNEL = 1;
const DEFAULT_MELODY_CHANNEL = 2;
const DEFAULT_VELOCITY = 96;
const DEFAULT_DURATION_MS = 900;
const DEFAULT_MELODY_DURATION_MS = 450;
const IAC_DRIVER_PATTERN = /iac\s*driver/i;

function getDefaultNavigator(): WebMidiNavigatorLike | undefined {
  return typeof navigator !== 'undefined' ? navigator : undefined;
}

/** Returns true when the provided (or global) navigator exposes requestMIDIAccess. */
export function isWebMidiSupported(nav?: WebMidiNavigatorLike | null): boolean {
  const target = arguments.length === 0 ? getDefaultNavigator() : nav;
  return Boolean(target && typeof target.requestMIDIAccess === 'function');
}

/**
 * Selects the best connected MIDI output port:
 * preserves currentPortId if connected; otherwise prefers macOS IAC Driver,
 * falling back to the first connected output port.
 */
export function selectPreferredMidiPort(
  ports: readonly { id: string; name: string; state?: string }[],
  currentPortId?: string | null
): string | null {
  const connected = ports.filter((port) => port.state !== 'disconnected');
  if (connected.length === 0) {
    return null;
  }
  if (currentPortId && connected.some((port) => port.id === currentPortId)) {
    return currentPortId;
  }
  const iacPort = connected.find((port) => IAC_DRIVER_PATTERN.test(port.name));
  if (iacPort) {
    return iacPort.id;
  }
  return connected[0].id;
}

function clampChannel(channel: number): number | null {
  if (typeof channel !== 'number' || !isFinite(channel)) {
    return null;
  }
  const rounded = Math.round(channel);
  if (rounded < 1) return 1;
  if (rounded > 16) return 16;
  return rounded;
}

function sanitizeUniquePitches(midiNotes: readonly number[]): number[] {
  const seen = new Set<number>();
  const pitches: number[] = [];
  for (let i = 0; i < midiNotes.length; i++) {
    const raw = midiNotes[i];
    if (typeof raw !== 'number' || !isFinite(raw)) {
      continue;
    }
    const clamped = clampMidiPitch(raw);
    if (!seen.has(clamped)) {
      seen.add(clamped);
      pitches.push(clamped);
    }
  }
  return pitches;
}

function makeNoteKey(portId: string, channelIndex: number, pitch: number): string {
  return `${portId}:${channelIndex}:${pitch}`;
}

export class WebMidiOutputEngine {
  private readonly deps: WebMidiDependencies;
  private readonly listeners = new Set<WebMidiListener>();
  private readonly outputsById = new Map<string, MidiOutputLike>();
  private readonly heldNotes = new Map<string, HeldNoteEntry>();
  private readonly pendingOnsets = new Set<PendingOnsetTask>();
  private readonly activeReleases = new Set<ActiveReleaseTask>();

  private access: MidiAccessLike | null = null;
  private connectInFlight: Promise<WebMidiSnapshot> | null = null;
  private connectionState: WebMidiConnectionState;
  private ports: MidiPortInfo[] = [];
  private selectedPortId: string | null = null;
  private channel = DEFAULT_CHANNEL;
  private melodyChannel: number | null = DEFAULT_MELODY_CHANNEL;
  private velocity = DEFAULT_VELOCITY;
  private error: string | null = null;
  private disposed = false;
  private snapshot: WebMidiSnapshot;

  constructor(deps: WebMidiDependencies = {}) {
    this.deps = deps;
    const supported = this.isSupported();
    this.connectionState = supported ? 'disconnected' : 'unsupported';
    this.snapshot = this.buildSnapshot();
  }

  private getRequestMidiAccess():
    | ((options?: { sysex?: boolean }) => Promise<MidiAccessLike>)
    | null {
    if (typeof this.deps.requestMIDIAccess === 'function') {
      return this.deps.requestMIDIAccess;
    }
    const nav =
      this.deps.navigator !== undefined ? this.deps.navigator : getDefaultNavigator();
    if (nav && typeof nav.requestMIDIAccess === 'function') {
      return (options) => nav.requestMIDIAccess!(options);
    }
    return null;
  }

  isSupported(): boolean {
    if (typeof this.deps.requestMIDIAccess === 'function') {
      return true;
    }
    if (this.deps.navigator !== undefined) {
      return isWebMidiSupported(this.deps.navigator);
    }
    return isWebMidiSupported();
  }

  hasSelectedPort(): boolean {
    if (this.disposed || this.connectionState !== 'connected' || !this.selectedPortId) {
      return false;
    }
    const output = this.outputsById.get(this.selectedPortId);
    return Boolean(output && output.state !== 'disconnected');
  }

  getSnapshot(): WebMidiSnapshot {
    return this.snapshot;
  }

  subscribe(listener: WebMidiListener): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private buildSnapshot(): WebMidiSnapshot {
    return {
      supported: this.isSupported(),
      connectionState: this.connectionState,
      ports: this.ports.map((port) => ({ ...port })),
      selectedPortId: this.selectedPortId,
      channel: this.channel,
      melodyChannel: this.melodyChannel,
      velocity: this.velocity,
      error: this.error,
    };
  }

  private emitSnapshot(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of Array.from(this.listeners)) {
      listener(this.snapshot);
    }
  }

  async connect(): Promise<WebMidiSnapshot> {
    if (this.disposed) {
      return this.snapshot;
    }

    const requestAccess = this.getRequestMidiAccess();
    if (!requestAccess) {
      this.connectionState = 'unsupported';
      this.ports = [];
      this.selectedPortId = null;
      this.error = null;
      this.emitSnapshot();
      return this.snapshot;
    }

    if (this.access) {
      this.syncPortsFromAccess(this.access);
      return this.snapshot;
    }

    if (this.connectInFlight) {
      return this.connectInFlight;
    }

    this.connectionState = 'connecting';
    this.error = null;
    this.emitSnapshot();

    this.connectInFlight = (async () => {
      try {
        const access = await requestAccess({ sysex: false });
        if (this.disposed) {
          return this.snapshot;
        }
        this.access = access;
        access.onstatechange = () => {
          if (this.access === access && !this.disposed) {
            this.syncPortsFromAccess(access);
          }
        };
        this.connectionState = 'connected';
        this.error = null;
        this.syncPortsFromAccess(access);
        return this.snapshot;
      } catch (err) {
        if (this.disposed) {
          return this.snapshot;
        }
        this.access = null;
        this.outputsById.clear();
        this.ports = [];
        this.selectedPortId = null;
        this.connectionState = 'denied';
        const message = err instanceof Error ? err.message.trim() : '';
        this.error =
          message.length > 0 ? message : 'Web MIDI permission was denied or unavailable.';
        this.emitSnapshot();
        return this.snapshot;
      } finally {
        this.connectInFlight = null;
      }
    })();

    return this.connectInFlight;
  }

  private syncPortsFromAccess(access: MidiAccessLike): void {
    const nextOutputs = new Map<string, MidiOutputLike>();
    const nextPorts: MidiPortInfo[] = [];

    access.outputs.forEach((output, mapKey) => {
      const id = output.id || mapKey;
      const state = output.state ?? 'connected';
      if (state === 'disconnected') {
        return;
      }
      nextOutputs.set(id, output);
      nextPorts.push({
        id,
        name: output.name?.trim() || 'MIDI Output',
        manufacturer: output.manufacturer ?? '',
        state,
        connection: output.connection ?? 'open',
      });
    });

    for (const [oldPortId, oldOutput] of Array.from(this.outputsById.entries())) {
      if (!nextOutputs.has(oldPortId)) {
        this.releaseHeldNotes(oldOutput.state !== 'disconnected', oldPortId);
      }
    }

    this.outputsById.clear();
    for (const [id, output] of nextOutputs.entries()) {
      this.outputsById.set(id, output);
    }

    this.ports = nextPorts;
    this.selectedPortId = selectPreferredMidiPort(nextPorts, this.selectedPortId);
    this.connectionState = 'connected';
    this.error = null;
    this.emitSnapshot();
  }

  setPortId(portId: string | null): void {
    if (this.disposed) {
      return;
    }
    if (portId !== null && !this.outputsById.has(portId)) {
      return;
    }
    if (portId === this.selectedPortId) {
      return;
    }
    this.releaseHeldNotes(true);
    this.selectedPortId = portId;
    this.emitSnapshot();
  }

  private resolveChannelIndex(channelOverride?: number | null): number {
    if (typeof channelOverride === 'number' && isFinite(channelOverride)) {
      return (clampChannel(channelOverride) ?? this.channel) - 1;
    }
    return this.channel - 1;
  }

  private resolveMelodyChannelIndex(): number {
    return this.melodyChannel === null ? this.channel - 1 : this.melodyChannel - 1;
  }

  setChannel(channel: number): void {
    if (this.disposed) {
      return;
    }
    const clamped = clampChannel(channel);
    if (clamped === null || clamped === this.channel) {
      return;
    }
    this.releaseHeldNotes(true, undefined, this.channel - 1);
    this.channel = clamped;
    this.emitSnapshot();
  }

  setMelodyChannel(channel: number | null): void {
    if (this.disposed) {
      return;
    }
    let next: number | null;
    if (channel === null) {
      next = null;
    } else {
      const clamped = clampChannel(channel);
      if (clamped === null) {
        return;
      }
      next = clamped;
    }
    if (next === this.melodyChannel) {
      return;
    }
    this.releaseHeldNotes(true, undefined, this.resolveMelodyChannelIndex());
    this.melodyChannel = next;
    this.emitSnapshot();
  }

  setVelocity(velocity: number): void {
    if (this.disposed) {
      return;
    }
    if (typeof velocity !== 'number' || !isFinite(velocity)) {
      return;
    }
    const clamped = clampMidiVelocity(velocity);
    if (clamped === this.velocity) {
      return;
    }
    this.velocity = clamped;
    this.emitSnapshot();
  }

  playNotes(
    midiNotes: readonly number[],
    durationMs = DEFAULT_DURATION_MS,
    velocity?: number,
    channelOverride?: number | null
  ): ScheduledMidiHandle {
    return this.scheduleNotes(midiNotes, 0, durationMs, velocity, channelOverride);
  }

  playMelodyNote(
    midi: number,
    durationMs = DEFAULT_MELODY_DURATION_MS,
    velocity?: number
  ): ScheduledMidiHandle {
    return this.playNotes([midi], durationMs, velocity, this.melodyChannel);
  }

  scheduleNotes(
    midiNotes: readonly number[],
    delayMs: number,
    durationMs: number,
    velocity?: number,
    channelOverride?: number | null
  ): ScheduledMidiHandle {
    if (this.disposed) {
      return { cancel: () => {} };
    }

    const pitches = sanitizeUniquePitches(midiNotes);
    if (pitches.length === 0) {
      return { cancel: () => {} };
    }

    const safeDelayMs =
      typeof delayMs === 'number' && isFinite(delayMs) ? Math.max(0, delayMs) : 0;
    const safeDurationMs =
      typeof durationMs === 'number' && isFinite(durationMs)
        ? Math.max(1, durationMs)
        : DEFAULT_DURATION_MS;
    const safeVelocity = clampMidiVelocity(velocity ?? this.velocity);
    const resolvedChannelOverride =
      typeof channelOverride === 'number' && isFinite(channelOverride)
        ? clampChannel(channelOverride)
        : null;

    if (safeDelayMs === 0) {
      return this.startNoteGroup(
        pitches,
        safeDurationMs,
        safeVelocity,
        this.resolveChannelIndex(resolvedChannelOverride)
      );
    }

    let cancelled = false;
    let activeHandle: ScheduledMidiHandle | null = null;
    let onsetTimer: ReturnType<typeof setTimeout> | null = null;

    const pendingTask: PendingOnsetTask = {
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        if (onsetTimer !== null) {
          clearTimeout(onsetTimer);
          onsetTimer = null;
        }
        this.pendingOnsets.delete(pendingTask);
        activeHandle?.cancel();
      },
    };

    onsetTimer = setTimeout(() => {
      onsetTimer = null;
      this.pendingOnsets.delete(pendingTask);
      if (cancelled || this.disposed) {
        return;
      }
      activeHandle = this.startNoteGroup(
        pitches,
        safeDurationMs,
        safeVelocity,
        this.resolveChannelIndex(resolvedChannelOverride)
      );
    }, safeDelayMs);

    this.pendingOnsets.add(pendingTask);
    return { cancel: pendingTask.cancel };
  }

  scheduleMelodyNote(
    midi: number,
    delayMs: number,
    durationMs: number,
    velocity?: number
  ): ScheduledMidiHandle {
    return this.scheduleNotes([midi], delayMs, durationMs, velocity, this.melodyChannel);
  }

  private startNoteGroup(
    pitches: readonly number[],
    durationMs: number,
    velocity: number,
    channelIndex: number
  ): ScheduledMidiHandle {
    const portId = this.selectedPortId;
    const output = portId ? this.outputsById.get(portId) : undefined;
    if (!portId || !output || output.state === 'disconnected' || this.disposed) {
      return { cancel: () => {} };
    }

    const startedPitches: number[] = [];

    for (let i = 0; i < pitches.length; i++) {
      const pitch = pitches[i];
      if (!this.safeSend(output, [0x90 | channelIndex, pitch, velocity])) {
        continue;
      }
      startedPitches.push(pitch);
      const key = makeNoteKey(portId, channelIndex, pitch);
      const existing = this.heldNotes.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        this.heldNotes.set(key, {
          portId,
          output,
          channelIndex,
          pitch,
          count: 1,
        });
      }
    }

    if (startedPitches.length === 0) {
      return { cancel: () => {} };
    }

    let released = false;
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;

    const releaseTask: ActiveReleaseTask = {
      portId,
      channelIndex,
      releaseNow: (sendMidiOff = true) => {
        if (released) return;
        released = true;
        if (releaseTimer !== null) {
          clearTimeout(releaseTimer);
          releaseTimer = null;
        }
        this.activeReleases.delete(releaseTask);
        for (let i = 0; i < startedPitches.length; i++) {
          this.decrementHeldNote(portId, channelIndex, startedPitches[i], sendMidiOff);
        }
      },
    };

    releaseTimer = setTimeout(() => {
      releaseTimer = null;
      releaseTask.releaseNow(true);
    }, durationMs);

    this.activeReleases.add(releaseTask);
    return {
      cancel: () => {
        releaseTask.releaseNow(true);
      },
    };
  }

  private decrementHeldNote(
    portId: string,
    channelIndex: number,
    pitch: number,
    sendMidiOff: boolean
  ): void {
    const key = makeNoteKey(portId, channelIndex, pitch);
    const entry = this.heldNotes.get(key);
    if (!entry) {
      return;
    }
    if (entry.count <= 1) {
      this.heldNotes.delete(key);
      if (sendMidiOff && entry.output.state !== 'disconnected') {
        this.safeSend(entry.output, [0x80 | entry.channelIndex, entry.pitch, 0]);
      }
    } else {
      entry.count -= 1;
    }
  }

  private releaseHeldNotes(
    sendMidiOff: boolean,
    filterPortId?: string,
    filterChannelIndex?: number
  ): void {
    for (const task of Array.from(this.activeReleases)) {
      if (
        (filterPortId === undefined || task.portId === filterPortId) &&
        (filterChannelIndex === undefined || task.channelIndex === filterChannelIndex)
      ) {
        task.releaseNow(sendMidiOff);
      }
    }
    for (const [key, entry] of Array.from(this.heldNotes.entries())) {
      if (
        (filterPortId === undefined || entry.portId === filterPortId) &&
        (filterChannelIndex === undefined || entry.channelIndex === filterChannelIndex)
      ) {
        this.heldNotes.delete(key);
        if (sendMidiOff && entry.output.state !== 'disconnected') {
          this.safeSend(entry.output, [0x80 | entry.channelIndex, entry.pitch, 0]);
        }
      }
    }
  }

  private cancelPendingOnsets(): void {
    for (const pending of Array.from(this.pendingOnsets)) {
      pending.cancel();
    }
    this.pendingOnsets.clear();
  }

  private safeSend(output: MidiOutputLike, message: number[]): boolean {
    try {
      output.send(message);
      return true;
    } catch {
      return false;
    }
  }

  stopAll(): void {
    this.cancelPendingOnsets();
    this.releaseHeldNotes(true);
  }

  panic(): void {
    this.cancelPendingOnsets();

    const targets = new Map<string, { output: MidiOutputLike; channelIndex: number }>();
    const outputsToClear = new Map<string, MidiOutputLike>();

    for (const entry of this.heldNotes.values()) {
      const targetKey = `${entry.portId}:${entry.channelIndex}`;
      if (!targets.has(targetKey)) {
        targets.set(targetKey, { output: entry.output, channelIndex: entry.channelIndex });
      }
      outputsToClear.set(entry.portId, entry.output);
    }

    if (this.selectedPortId) {
      const selectedOutput = this.outputsById.get(this.selectedPortId);
      if (selectedOutput) {
        const channelIndex = this.channel - 1;
        const targetKey = `${this.selectedPortId}:${channelIndex}`;
        if (!targets.has(targetKey)) {
          targets.set(targetKey, { output: selectedOutput, channelIndex });
        }
        if (this.melodyChannel !== null) {
          const melodyChannelIndex = this.melodyChannel - 1;
          const melodyTargetKey = `${this.selectedPortId}:${melodyChannelIndex}`;
          if (!targets.has(melodyTargetKey)) {
            targets.set(melodyTargetKey, {
              output: selectedOutput,
              channelIndex: melodyChannelIndex,
            });
          }
        }
        outputsToClear.set(this.selectedPortId, selectedOutput);
      }
    }

    for (const output of outputsToClear.values()) {
      if (output.state !== 'disconnected') {
        try {
          output.clear?.();
        } catch {
          // Ignore clear failures on disconnected ports
        }
      }
    }

    this.releaseHeldNotes(true);

    for (const { output, channelIndex } of targets.values()) {
      if (output.state !== 'disconnected') {
        this.safeSend(output, [0xb0 | channelIndex, 123, 0]);
        this.safeSend(output, [0xb0 | channelIndex, 64, 0]);
      }
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.stopAll();
    if (this.access) {
      this.access.onstatechange = null;
      this.access = null;
    }
    this.outputsById.clear();
    this.listeners.clear();
    this.disposed = true;
  }
}
