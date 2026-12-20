import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { AudioOutputMode } from '../audio/outputRouter';
import type { WebMidiSnapshot } from '../midi/webMidi';

export interface MidiPopoverProps {
  open?: boolean;
  snapshot: WebMidiSnapshot;
  outputMode: AudioOutputMode;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onModeChange: (mode: AudioOutputMode) => void;
  onConnect: () => void;
  onPortChange: (portId: string | null) => void;
  onChannelChange: (channel: number) => void;
  onMelodyChannelChange?: (channel: number | null) => void;
  onVelocityChange: (velocity: number) => void;
  onPanic: () => void;
}

const OUTPUT_MODE_OPTIONS: ReadonlyArray<{ mode: AudioOutputMode; label: string }> = [
  { mode: 'sine', label: 'Sine' },
  { mode: 'both', label: 'Both' },
  { mode: 'midi', label: 'MIDI' },
];

const MIDI_CHANNELS = Array.from({ length: 16 }, (_, index) => index + 1);

export function MidiPopover({
  open = true,
  snapshot,
  outputMode,
  triggerRef,
  onClose,
  onModeChange,
  onConnect,
  onPortChange,
  onChannelChange,
  onMelodyChannelChange,
  onVelocityChange,
  onPanic,
}: MidiPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    popoverRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;

    let sawDownHandled = false;
    let pressedInside = false;

    const isInsideControl = (target: EventTarget | null) =>
      target instanceof Node &&
      (Boolean(popoverRef.current?.contains(target)) ||
        Boolean(triggerRef.current?.contains(target)));

    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      triggerRef.current?.focus();
      onCloseRef.current();
    };

    const handlePointerDownCapture = (event: PointerEvent) => {
      if (isInsideControl(event.target)) {
        pressedInside = true;
        sawDownHandled = false;
        return;
      }
      pressedInside = false;
      sawDownHandled = true;
      onCloseRef.current();
    };

    const handleMouseDownCapture = (event: MouseEvent) => {
      if (isInsideControl(event.target)) {
        pressedInside = true;
        sawDownHandled = false;
        return;
      }
      if (sawDownHandled) {
        return;
      }
      pressedInside = false;
      sawDownHandled = true;
      onCloseRef.current();
    };

    const handleClickCapture = (event: MouseEvent) => {
      const wasHandled = sawDownHandled;
      const startedInside = pressedInside;
      sawDownHandled = false;
      pressedInside = false;
      if (wasHandled || startedInside || isInsideControl(event.target)) {
        return;
      }
      onCloseRef.current();
    };

    window.addEventListener('keydown', handleEscapeCapture, true);
    document.addEventListener('pointerdown', handlePointerDownCapture, true);
    document.addEventListener('mousedown', handleMouseDownCapture, true);
    document.addEventListener('click', handleClickCapture, true);

    return () => {
      window.removeEventListener('keydown', handleEscapeCapture, true);
      document.removeEventListener('pointerdown', handlePointerDownCapture, true);
      document.removeEventListener('mousedown', handleMouseDownCapture, true);
      document.removeEventListener('click', handleClickCapture, true);
    };
  }, [open, triggerRef]);

  if (!open) {
    return null;
  }

  const selectedPort = snapshot.ports.find((port) => port.id === snapshot.selectedPortId) ?? null;
  const isConnecting = snapshot.connectionState === 'connecting';
  const isConnected = snapshot.connectionState === 'connected';
  const connectButtonLabel = isConnecting
    ? 'Connecting…'
    : isConnected
      ? 'Refresh'
      : 'Connect MIDI';

  const handleCloseButton = () => {
    triggerRef.current?.focus();
    onClose();
  };

  return (
    <div
      ref={popoverRef}
      id="midi-popover"
      className="midi-popover"
      role="dialog"
      aria-label="Ableton Live MIDI Settings"
      tabIndex={-1}
    >
      <div className="midi-popover-header">
        <span className="midi-popover-title">Ableton Live MIDI</span>
        <button
          type="button"
          className="btn btn-ghost midi-close-btn"
          onClick={handleCloseButton}
          aria-label="Close MIDI settings"
        >
          ×
        </button>
      </div>

      {!snapshot.supported ? (
        <div className="midi-unsupported-notice" role="status">
          <strong>Web MIDI is unavailable in this browser.</strong> Live Web MIDI output requires
          Chrome, Edge, Firefox, or Opera over HTTPS (or localhost). You can still use{' '}
          <strong>Export .mid</strong> in Safari right now, or load the offline Live 12 Max for
          Live device in <code>m4l/Tonnetz Studio/</code>.
        </div>
      ) : (
        <>
          {snapshot.error && (
            <p className="midi-status-msg is-error" role="alert">
              {snapshot.error}
            </p>
          )}
          {!snapshot.error && isConnected && snapshot.ports.length === 0 && (
            <p className="midi-status-msg" role="status">
              No MIDI output ports found. Enable macOS IAC Driver below and click Refresh.
            </p>
          )}
          {!snapshot.error && isConnected && selectedPort && (
            <p className="midi-status-msg is-connected" role="status">
              Connected: {selectedPort.name}
            </p>
          )}
        </>
      )}

      <div className="midi-field">
        <span className="midi-field-label" id="midi-output-mode-label">
          Output Mode
        </span>
        <div className="midi-mode-group" role="group" aria-labelledby="midi-output-mode-label">
          {OUTPUT_MODE_OPTIONS.map(({ mode, label }) => {
            const isSelected = outputMode === mode;
            return (
              <button
                key={mode}
                type="button"
                className={`btn midi-mode-btn ${isSelected ? 'btn-toggle-on' : ''}`}
                aria-pressed={isSelected}
                disabled={!snapshot.supported && mode !== 'sine'}
                onClick={() => onModeChange(mode)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="midi-field">
        <div className="midi-port-header">
          <label htmlFor="midi-port-select" className="midi-field-label">
            Output Port
          </label>
          <button
            type="button"
            className="btn btn-primary midi-connect-btn"
            disabled={!snapshot.supported || isConnecting}
            onClick={onConnect}
          >
            {connectButtonLabel}
          </button>
        </div>
        <select
          id="midi-port-select"
          className="control-select"
          value={snapshot.selectedPortId ?? ''}
          disabled={!snapshot.supported || snapshot.ports.length === 0}
          onChange={(e) => onPortChange(e.target.value || null)}
        >
          {snapshot.ports.length === 0 ? (
            <option value="">
              {!snapshot.supported
                ? 'Web MIDI unsupported'
                : isConnected
                  ? 'No MIDI ports found'
                  : 'Not connected'}
            </option>
          ) : (
            snapshot.ports.map((port) => (
              <option key={port.id} value={port.id}>
                {port.name}
              </option>
            ))
          )}
        </select>
      </div>

      <div className="midi-field-row midi-channel-row">
        <div className="midi-field">
          <label htmlFor="midi-channel-select" className="midi-field-label">
            Chords Channel
          </label>
          <select
            id="midi-channel-select"
            className="control-select"
            value={snapshot.channel}
            disabled={!snapshot.supported}
            onChange={(e) => onChannelChange(Number(e.target.value))}
          >
            {MIDI_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>
        </div>

        <div className="midi-field">
          <label htmlFor="midi-melody-channel-select" className="midi-field-label">
            Melody Channel
          </label>
          <select
            id="midi-melody-channel-select"
            className="control-select"
            value={snapshot.melodyChannel === null ? '' : String(snapshot.melodyChannel ?? 2)}
            disabled={!snapshot.supported}
            onChange={(e) => {
              const val = e.target.value;
              onMelodyChannelChange?.(val === '' ? null : Number(val));
            }}
          >
            <option value="">Same as Chords</option>
            {MIDI_CHANNELS.map((ch) => (
              <option key={ch} value={String(ch)}>
                {ch}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="midi-field">
        <label htmlFor="midi-velocity-range" className="midi-field-label">
          Velocity <span className="midi-velocity-value">({snapshot.velocity})</span>
        </label>
        <input
          id="midi-velocity-range"
          type="range"
          className="midi-velocity-input"
          min={1}
          max={127}
          step={1}
          value={snapshot.velocity}
          disabled={!snapshot.supported}
          onChange={(e) => onVelocityChange(Number(e.target.value))}
        />
      </div>

      <button
        type="button"
        className="btn btn-danger midi-panic-btn"
        disabled={!snapshot.supported}
        onClick={onPanic}
      >
        Panic (All Notes Off)
      </button>

      <details className="midi-iac-guide">
        <summary>macOS IAC Driver &amp; Ableton Live setup (dual-track ready)</summary>
        <ol className="midi-iac-steps">
          <li>
            Open macOS <strong>Audio MIDI Setup</strong> → MIDI Studio → double-click{' '}
            <strong>IAC Driver</strong> → check <strong>Device is online</strong>.
          </li>
          <li>
            In <strong>Ableton Live → Settings → Link, Tempo &amp; MIDI</strong>, enable{' '}
            <strong>Track</strong> input on the IAC Driver port.
          </li>
          <li>
            Select a MIDI track with an instrument, set Monitor/Arm, click{' '}
            <strong>Connect MIDI</strong> above, and set mode to <strong>MIDI</strong> (or{' '}
            <strong>Both</strong>).
          </li>
          <li>
            <strong>Dual-track Chords + Melody:</strong> Create two MIDI tracks fed by IAC Driver —
            set Track 1 MIDI From channel to <strong>Ch. 1</strong> (Chords) and Track 2 to{' '}
            <strong>Ch. 2</strong> (Melody).
          </li>
        </ol>
      </details>
    </div>
  );
}
