import { useRef, useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AudioOutputMode } from '../audio/outputRouter';
import type { WebMidiSnapshot } from '../midi/webMidi';
import { MidiPopover } from './MidiPopover';

function makeSnapshot(overrides: Partial<WebMidiSnapshot> = {}): WebMidiSnapshot {
  return {
    supported: true,
    connectionState: 'disconnected',
    ports: [],
    selectedPortId: null,
    channel: 1,
    melodyChannel: 2,
    velocity: 96,
    error: null,
    ...overrides,
  };
}

interface HarnessProps {
  snapshot?: WebMidiSnapshot;
  outputMode?: AudioOutputMode;
  initialOpen?: boolean;
  onClose?: () => void;
  onModeChange?: (mode: AudioOutputMode) => void;
  onConnect?: () => void;
  onPortChange?: (portId: string | null) => void;
  onChannelChange?: (channel: number) => void;
  onMelodyChannelChange?: (channel: number | null) => void;
  onVelocityChange?: (velocity: number) => void;
  onPanic?: () => void;
  onParentKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  closeOnEscapeProp?: boolean;
}

function PopoverTestHarness({
  snapshot = makeSnapshot(),
  outputMode = 'sine',
  initialOpen = true,
  onClose = vi.fn(),
  onModeChange = vi.fn(),
  onConnect = vi.fn(),
  onPortChange = vi.fn(),
  onChannelChange = vi.fn(),
  onMelodyChannelChange = vi.fn(),
  onVelocityChange = vi.fn(),
  onPanic = vi.fn(),
  onParentKeyDown,
  closeOnEscapeProp = false,
}: HarnessProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(initialOpen);

  const handleClose = () => {
    onClose();
    if (closeOnEscapeProp) {
      setOpen(false);
    }
  };

  return (
    <div onKeyDown={onParentKeyDown}>
      <button type="button" data-testid="outside-btn">
        Outside Control
      </button>
      <div className="midi-control-anchor">
        <button
          ref={triggerRef}
          type="button"
          data-testid="midi-trigger"
          aria-expanded={open}
          aria-controls="midi-popover"
          onClick={() => setOpen((prev) => !prev)}
        >
          MIDI
        </button>
        {open && (
          <MidiPopover
            open={open}
            snapshot={snapshot}
            outputMode={outputMode}
            triggerRef={triggerRef}
            onClose={handleClose}
            onModeChange={onModeChange}
            onConnect={onConnect}
            onPortChange={onPortChange}
            onChannelChange={onChannelChange}
            onMelodyChannelChange={onMelodyChannelChange}
            onVelocityChange={onVelocityChange}
            onPanic={onPanic}
          />
        )}
      </div>
    </div>
  );
}

describe('MidiPopover', () => {
  it('renders Safari/unsupported notice, keeps Sine mode active, and disables MIDI controls when supported === false', () => {
    render(
      <PopoverTestHarness
        snapshot={makeSnapshot({
          supported: false,
          connectionState: 'unsupported',
        })}
        outputMode="sine"
      />
    );

    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    expect(dialog).toHaveAttribute('id', 'midi-popover');

    expect(dialog).toHaveTextContent(/chrome/i);
    expect(dialog).toHaveTextContent(/edge/i);
    expect(dialog).toHaveTextContent(/firefox/i);
    expect(dialog).toHaveTextContent(/opera/i);
    expect(dialog).toHaveTextContent(/export \.mid/i);
    expect(dialog).toHaveTextContent(/m4l\/Tonnetz Studio\//);

    const sineBtn = within(dialog).getByRole('button', { name: /^sine$/i });
    const bothBtn = within(dialog).getByRole('button', { name: /^both$/i });
    const midiBtn = within(dialog).getByRole('button', { name: /^midi$/i });
    expect(sineBtn).toHaveAttribute('aria-pressed', 'true');
    expect(bothBtn).toBeDisabled();
    expect(midiBtn).toBeDisabled();

    expect(screen.getByRole('button', { name: /connect midi/i })).toBeDisabled();
    expect(screen.getByLabelText(/output port/i)).toBeDisabled();
    expect(screen.getByLabelText(/chords channel/i)).toBeDisabled();
    expect(screen.getByLabelText(/melody channel/i)).toBeDisabled();
    expect(screen.getByLabelText(/velocity/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: /panic/i })).toBeDisabled();
  });

  it('renders output mode buttons, port/dual-channel/velocity controls, Panic button, and 3-step IAC guide when supported', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    const onConnect = vi.fn();
    const onPortChange = vi.fn();
    const onChannelChange = vi.fn();
    const onMelodyChannelChange = vi.fn();
    const onVelocityChange = vi.fn();
    const onPanic = vi.fn();

    const connectedSnapshot = makeSnapshot({
      supported: true,
      connectionState: 'connected',
      ports: [
        {
          id: 'usb-1',
          name: 'USB Synth',
          manufacturer: 'Acme',
          state: 'connected',
          connection: 'open',
        },
        {
          id: 'iac-1',
          name: 'IAC Driver Bus 1',
          manufacturer: 'Apple Inc.',
          state: 'connected',
          connection: 'open',
        },
      ],
      selectedPortId: 'iac-1',
      channel: 3,
      melodyChannel: 2,
      velocity: 108,
    });

    const { rerender } = render(
      <PopoverTestHarness
        snapshot={makeSnapshot({ supported: true, connectionState: 'disconnected' })}
        outputMode="sine"
        onModeChange={onModeChange}
        onConnect={onConnect}
      />
    );

    expect(screen.getByRole('button', { name: /connect midi/i })).toBeEnabled();

    rerender(
      <PopoverTestHarness
        snapshot={connectedSnapshot}
        outputMode="both"
        onModeChange={onModeChange}
        onConnect={onConnect}
        onPortChange={onPortChange}
        onChannelChange={onChannelChange}
        onMelodyChannelChange={onMelodyChannelChange}
        onVelocityChange={onVelocityChange}
        onPanic={onPanic}
      />
    );

    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    const sineBtn = within(dialog).getByRole('button', { name: /^sine$/i });
    const bothBtn = within(dialog).getByRole('button', { name: /^both$/i });
    const midiModeBtn = within(dialog).getByRole('button', { name: /^midi$/i });
    expect(sineBtn).toHaveAttribute('aria-pressed', 'false');
    expect(bothBtn).toHaveAttribute('aria-pressed', 'true');
    expect(midiModeBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(midiModeBtn);
    expect(onModeChange).toHaveBeenCalledWith('midi');

    const refreshBtn = screen.getByRole('button', { name: /refresh/i });
    await user.click(refreshBtn);
    expect(onConnect).toHaveBeenCalledTimes(1);

    const portSelect = screen.getByLabelText(/output port/i) as HTMLSelectElement;
    expect(portSelect).toHaveAttribute('id', 'midi-port-select');
    expect(portSelect.value).toBe('iac-1');
    expect(Array.from(portSelect.options).map((o) => o.textContent)).toEqual([
      'USB Synth',
      'IAC Driver Bus 1',
    ]);
    await user.selectOptions(portSelect, 'usb-1');
    expect(onPortChange).toHaveBeenCalledWith('usb-1');

    const channelSelect = screen.getByLabelText(/chords channel/i) as HTMLSelectElement;
    expect(channelSelect).toHaveAttribute('id', 'midi-channel-select');
    expect(channelSelect.options).toHaveLength(16);
    expect(channelSelect.value).toBe('3');
    await user.selectOptions(channelSelect, '12');
    expect(onChannelChange).toHaveBeenCalledWith(12);

    const melodyChannelSelect = screen.getByLabelText(/melody channel/i) as HTMLSelectElement;
    expect(melodyChannelSelect).toHaveAttribute('id', 'midi-melody-channel-select');
    expect(melodyChannelSelect.options).toHaveLength(17);
    expect(melodyChannelSelect.options[0].textContent).toBe('Same as Chords');
    expect(melodyChannelSelect.value).toBe('2');
    await user.selectOptions(melodyChannelSelect, '6');
    expect(onMelodyChannelChange).toHaveBeenCalledWith(6);
    await user.selectOptions(melodyChannelSelect, '');
    expect(onMelodyChannelChange).toHaveBeenCalledWith(null);

    const velocityInput = screen.getByLabelText(/velocity/i) as HTMLInputElement;
    expect(velocityInput).toHaveAttribute('id', 'midi-velocity-range');
    expect(velocityInput).toHaveAttribute('min', '1');
    expect(velocityInput).toHaveAttribute('max', '127');
    expect(velocityInput.value).toBe('108');
    fireEvent.change(velocityInput, { target: { value: '75' } });
    expect(onVelocityChange).toHaveBeenCalledWith(75);

    const panicBtn = screen.getByRole('button', { name: /panic \(all notes off\)/i });
    await user.click(panicBtn);
    expect(onPanic).toHaveBeenCalledTimes(1);

    const details = document.querySelector('details.midi-iac-guide') as HTMLDetailsElement | null;
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);
    const summary = screen.getByText(/macos iac driver/i);
    await user.click(summary);
    expect(details!.open).toBe(true);
    expect(details!).toHaveTextContent(/audio midi setup/i);
    expect(details!).toHaveTextContent(/link, tempo & midi/i);
    expect(details!).toHaveTextContent(/melody/i);
  });

  it('closes on Escape, stops propagation, restores focus to triggerRef, and closes cleanly on outside clicks', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onParentKeyDown = vi.fn();
    const windowKeySpy = vi.fn();
    window.addEventListener('keydown', windowKeySpy);

    try {
      const { rerender } = render(
        <PopoverTestHarness
          snapshot={makeSnapshot({ supported: true })}
          onClose={onClose}
          onParentKeyDown={onParentKeyDown}
          closeOnEscapeProp
        />
      );

      const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
      const triggerBtn = screen.getByTestId('midi-trigger');
      const melodyChannelSelect = screen.getByLabelText(/melody channel/i);
      melodyChannelSelect.focus();
      expect(melodyChannelSelect).toHaveFocus();

      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      const stopPropSpy = vi.spyOn(escapeEvent, 'stopPropagation');
      act(() => {
        melodyChannelSelect.dispatchEvent(escapeEvent);
      });

      expect(stopPropSpy).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onParentKeyDown).not.toHaveBeenCalled();
      expect(windowKeySpy).not.toHaveBeenCalled();
      expect(triggerBtn).toHaveFocus();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Reopen via trigger button, then verify inside click does NOT close, trigger toggle closes, and outside click closes
      await user.click(triggerBtn);
      expect(screen.getByRole('dialog', { name: /ableton live midi settings/i })).toBeInTheDocument();

      await user.click(screen.getByLabelText(/chords channel/i));
      expect(onClose).toHaveBeenCalledTimes(1);

      await user.click(triggerBtn);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(triggerBtn);
      expect(screen.getByRole('dialog', { name: /ableton live midi settings/i })).toBeInTheDocument();

      await user.click(screen.getByTestId('outside-btn'));
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Render fresh standalone open=true and verify single outside click invokes onClose once
      const standaloneClose = vi.fn();
      rerender(
        <PopoverTestHarness
          key="standalone"
          snapshot={makeSnapshot({ supported: true })}
          initialOpen
          onClose={standaloneClose}
        />
      );
      await user.click(screen.getByTestId('outside-btn'));
      expect(standaloneClose).toHaveBeenCalledTimes(1);

      // Clicking the Close button inside dialog invokes onClose and restores focus to triggerRef
      const standaloneTrigger = screen.getByTestId('midi-trigger');
      await user.click(screen.getByRole('button', { name: /close midi settings/i }));
      expect(standaloneClose).toHaveBeenCalledTimes(2);
      expect(standaloneTrigger).toHaveFocus();
      expect(dialog).not.toBeInTheDocument();
    } finally {
      window.removeEventListener('keydown', windowKeySpy);
    }
  });

  it('displays denied permission errors and empty-port connection guidance', () => {
    const { rerender } = render(
      <PopoverTestHarness
        snapshot={makeSnapshot({
          supported: true,
          connectionState: 'denied',
          error: 'Web MIDI permission denied.',
        })}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Web MIDI permission denied.');

    rerender(
      <PopoverTestHarness
        key="empty-ports"
        snapshot={makeSnapshot({
          supported: true,
          connectionState: 'connected',
          ports: [],
          selectedPortId: null,
        })}
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(/no midi output ports found/i);
    expect(screen.getByLabelText(/output port/i)).toBeDisabled();
  });
});
