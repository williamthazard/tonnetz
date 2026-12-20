import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { SynthEngine } from './audio/synth';
import { WebMidiOutputEngine, type MidiAccessLike, type MidiOutputPortLike } from './midi/webMidi';
import { STARTER_PRESETS } from './music/presets';
import { STORAGE_KEY, encodeProgressionHash } from './storage/progressions';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createStubSynth(): SynthEngine {
  return {
    ensureReady: vi.fn().mockResolvedValue(true),
    isAvailable: () => true,
    getCurrentTime: () => 0,
    setVolume: vi.fn(),
    playAudition: vi.fn(),
    scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
    stopAll: vi.fn(),
  };
}

beforeAll(() => {
  if (typeof window.PointerEvent === 'undefined') {
    class MockPointerEvent extends MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      readonly isPrimary: boolean;

      constructor(type: string, params: PointerEventInit = {}) {
        super(type, params);
        this.pointerId = params.pointerId ?? 0;
        this.pointerType = params.pointerType ?? '';
        this.isPrimary = params.isPrimary ?? false;
      }
    }
    window.PointerEvent = MockPointerEvent as unknown as typeof PointerEvent;
    globalThis.PointerEvent = window.PointerEvent;
  }
});

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalCreateObjectUrlDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

function restoreUrlMethod(
  key: 'createObjectURL' | 'revokeObjectURL',
  descriptor: PropertyDescriptor | undefined
) {
  if (descriptor) {
    Object.defineProperty(URL, key, descriptor);
  } else {
    Reflect.deleteProperty(URL, key);
  }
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

describe('App end-to-end studio flow', () => {
  beforeEach(() => {
    if (!window.localStorage) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        writable: true,
        value: createMemoryStorage(),
      });
    }
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    restoreUrlMethod('createObjectURL', originalCreateObjectUrlDescriptor);
    restoreUrlMethod('revokeObjectURL', originalRevokeObjectUrlDescriptor);
    vi.restoreAllMocks();
  });

  it('stages two triangles silently while Shift is held into Cmaj7, plays on Shift release, and saves to localStorage', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    render(<App synth={synth} />);

    // Clear starter preset progression first
    await user.click(screen.getByRole('button', { name: /clear all/i }));
    expect(screen.getByText(/no chords yet/i)).toBeInTheDocument();

    // Hold Shift and stage C major + E minor silently -> Cmaj7
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();
    expect(synth.playAudition).not.toHaveBeenCalled();

    fireEvent.pointerDown(screen.getByTestId('t:0,1:m'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    expect(screen.getByRole('button', { name: 'Audition Cmaj7' })).toBeInTheDocument();
    expect(synth.playAudition).not.toHaveBeenCalled();

    // Releasing Shift plays the combined Cmaj7 chord once
    fireEvent.keyUp(window, { key: 'Shift' });
    await waitFor(() => {
      expect(synth.playAudition).toHaveBeenCalledTimes(1);
    });
    expect(synth.playAudition).toHaveBeenCalledWith([60, 64, 67, 71]);

    // Add to progression
    await user.click(screen.getByRole('button', { name: /\+ add chord/i }));
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('Cmaj7');

    // Rename & save
    const nameInput = screen.getByLabelText(/progression name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'My Four-Note Sketch');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(screen.getByText(/saved "my four-note sketch"/i)).toBeInTheDocument();
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain('My Four-Note Sketch');
  });

  it('resets Shift indicator and cancels staged audition on window blur', () => {
    const synth = createStubSynth();
    render(<App synth={synth} />);
    fireEvent.keyDown(window, { key: 'Shift' });
    expect(screen.getByText(/shift held — 1st click sets bass, release to play/i)).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.blur(window);
    expect(screen.getByText(/hold shift to stage chord/i)).toBeInTheDocument();

    fireEvent.keyUp(window, { key: 'Shift' });
    expect(synth.playAudition).not.toHaveBeenCalled();
  });

  it('supports consecutive fresh Shift-hold 3-triangle chords, unstaging, empty Shift release, and Escape cancel', async () => {
    const synth = createStubSynth();
    render(<App synth={synth} />);

    // Starting preset already has Dm7 selected; pressing/releasing Shift alone stays silent
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.keyUp(window, { key: 'Shift' });
    expect(synth.playAudition).not.toHaveBeenCalled();

    // First Shift-hold starts fresh 3-triangle chord (C + Em + G -> Cmaj9), silent until release
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:0,1:m'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:1,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    expect(screen.getByRole('button', { name: 'Audition Cmaj9' })).toBeInTheDocument();
    expect(synth.playAudition).not.toHaveBeenCalled();

    fireEvent.keyUp(window, { key: 'Shift' });
    await waitFor(() => {
      expect(synth.playAudition).toHaveBeenCalledTimes(1);
    });
    expect(synth.playAudition).toHaveBeenLastCalledWith([60, 62, 64, 67, 71]);

    // Second Shift-hold starts a fresh chord (F + Am -> Fmaj7) without Esc, plus unstaging F# or G
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.pointerDown(screen.getByTestId('t:-1,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:1,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:1,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:-1,1:m'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    expect(screen.getByRole('button', { name: 'Audition Fmaj7' })).toBeInTheDocument();
    expect(synth.playAudition).toHaveBeenCalledTimes(1);

    fireEvent.keyUp(window, { key: 'Shift' });
    await waitFor(() => {
      expect(synth.playAudition).toHaveBeenCalledTimes(2);
    });
    expect(synth.playAudition).toHaveBeenLastCalledWith([53, 57, 60, 64]);

    // Pressing Escape mid-Shift-hold clears selection and suppresses audition on Shift release
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyUp(window, { key: 'Shift' });
    expect(screen.getByRole('button', { name: 'No chord selected' })).toBeDisabled();
    expect(synth.playAudition).toHaveBeenCalledTimes(2);
  });

  it('supports global Space play/stop, Enter add-chord, and Escape clear/stop without hijacking focused interactive elements', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    render(<App synth={synth} />);

    // Initial preset has 4 steps and step 0 (Dm7) selected
    expect(screen.getByRole('heading', { name: /progression \(4\)/i })).toBeInTheDocument();

    // Space on document.body toggles Play -> Stop
    fireEvent.keyDown(document.body, { key: ' ' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    });
    expect(synth.ensureReady).toHaveBeenCalled();

    // Focused button must NOT have Space or Enter hijacked by global shortcuts
    const clearBtn = screen.getByRole('button', { name: /^clear$/i });
    clearBtn.focus();
    fireEvent.keyDown(clearBtn, { key: ' ' });
    expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    fireEvent.keyDown(clearBtn, { key: 'Enter' });
    expect(screen.getByRole('heading', { name: /progression \(4\)/i })).toBeInTheDocument();

    // Focused text input must NOT have Space or Enter hijacked
    const nameInput = screen.getByLabelText(/progression name/i);
    nameInput.focus();
    fireEvent.keyDown(nameInput, { key: ' ' });
    expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    expect(screen.getByRole('heading', { name: /progression \(4\)/i })).toBeInTheDocument();

    // Focused select must NOT have Space or Enter hijacked
    const select = screen.getByLabelText(/load preset or saved progression/i);
    select.focus();
    fireEvent.keyDown(select, { key: ' ' });
    expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();

    // Focused SVG [role="button"] (or child polygon) activates lattice target, NOT global shortcuts
    const gMaj = screen.getByTestId('t:1,0:M');
    gMaj.focus();
    fireEvent.keyDown(gMaj, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Audition G' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /progression \(4\)/i })).toBeInTheDocument();

    const gMajPolygon = gMaj.querySelector('polygon')!;
    fireEvent.keyDown(gMajPolygon, { key: ' ' });
    fireEvent.keyUp(gMajPolygon, { key: ' ' });
    expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();

    // Escape stops playback AND clears selection globally even when focus is on an interactive element
    fireEvent.keyDown(gMaj, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No chord selected' })).toBeDisabled();

    // Select C major and press Enter on document.body to append a step
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(screen.getByRole('heading', { name: /progression \(5\)/i })).toBeInTheDocument();
    expect(screen.getByTestId('step-card-4')).toHaveTextContent('C');

    // Space on body starts then stops playback
    fireEvent.keyDown(document.body, { key: ' ' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.keyDown(document.body, { key: ' ' });
    });
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();

    // Dismissing notice if any or clicking Loop toggles aria-pressed
    const loopBtn = screen.getByRole('button', { name: /^loop$/i });
    expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
    await user.click(loopBtn);
    expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('switches presets, edits steps and transport, copies share link, loads from URL hash, and deletes saved progressions', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { unmount } = render(<App synth={synth} />);

    // Select second starter preset
    const select = screen.getByLabelText(/load preset or saved progression/i);
    await user.selectOptions(select, STARTER_PRESETS[1].id);
    expect(screen.getByLabelText(/progression name/i)).toHaveValue(STARTER_PRESETS[1].name);
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('C');

    // Open step duration popover on step 0, pick 4b, and duplicate step 0
    await user.click(screen.getByRole('button', { name: /change duration of step 1/i }));
    const durationDialog = screen.getByRole('dialog', { name: /duration for step 1/i });
    await user.click(within(durationDialog).getByRole('button', { name: '4b' }));
    expect(screen.getByRole('button', { name: /change duration of step 1/i })).toHaveTextContent('4b');
    await user.click(screen.getByRole('button', { name: /duplicate step 1/i }));
    expect(screen.getByRole('heading', { name: /progression \(5\)/i })).toBeInTheDocument();

    // Change octave and BPM/Volume
    await user.click(screen.getByRole('button', { name: '+1' }));
    expect(screen.getByRole('button', { name: '+1' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText(/^bpm$/i), { target: { value: '128' } });
    expect(screen.getByText('128')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^vol$/i), { target: { value: '50' } });
    expect(synth.setVolume).toHaveBeenLastCalledWith(0.5);

    // Save and then Delete
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    const deleteBtn = screen.getByRole('button', { name: /^delete$/i });
    expect(deleteBtn).toBeInTheDocument();

    // Copy Link updates window.location.hash and copies share URL
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(window.location.hash).toMatch(/^#p=/);
    expect(screen.getByText(/shareable link copied to clipboard/i)).toBeInTheDocument();

    // Delete saved progression restores starter preset 0
    await user.click(deleteBtn);
    expect(screen.getByText(/deleted saved progression/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/progression name/i)).toHaveValue(STARTER_PRESETS[0].name);

    unmount();

    // Loading a fresh App with a hash decodes that progression
    const hash = encodeProgressionHash(STARTER_PRESETS[3]);
    window.history.replaceState(null, '', hash);
    render(
      <StrictMode>
        <App synth={createStubSynth()} />
      </StrictMode>
    );
    expect(screen.getByLabelText(/progression name/i)).toHaveValue(STARTER_PRESETS[3].name);
  });

  it('handles step reordering/removal, double-click quick add, clipboard fallback, and WebAudio unavailable notices', async () => {
    const user = userEvent.setup();
    const unavailableSynth: SynthEngine = {
      ensureReady: vi.fn().mockResolvedValue(false),
      isAvailable: () => false,
      getCurrentTime: () => 0,
      setVolume: vi.fn(),
      playAudition: vi.fn(),
      scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
      stopAll: vi.fn(),
    };

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    render(
      <StrictMode>
        <App synth={unavailableSynth} />
      </StrictMode>
    );

    // Start new draft & double-click C major to quick-add
    await user.click(screen.getByRole('button', { name: /^new$/i }));
    expect(screen.getByText(/no chords yet/i)).toBeInTheDocument();

    fireEvent.doubleClick(screen.getByTestId('t:0,0:M'));
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('C');
    await waitFor(() => {
      expect(screen.getByText(/webaudio is unavailable in this browser/i)).toBeInTheDocument();
    });

    // Dismiss notice
    await user.click(screen.getByRole('button', { name: /dismiss message/i }));
    expect(screen.queryByText(/webaudio is unavailable/i)).not.toBeInTheDocument();

    // Quick-add G major, then move it left, then remove step 1
    fireEvent.doubleClick(screen.getByTestId('t:1,0:M'));
    expect(screen.getByTestId('step-card-1')).toHaveTextContent('G');
    await user.click(screen.getByRole('button', { name: /move step 2 left/i }));
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('G');
    expect(screen.getByTestId('step-card-1')).toHaveTextContent('C');

    // Audition step 1 selects C
    await user.click(screen.getByRole('button', { name: /audition step 2: c/i }));
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /remove step 1 \(g\)/i }));
    expect(screen.getByRole('heading', { name: /progression \(1\)/i })).toBeInTheDocument();

    // Play with unavailable WebAudio shows notice
    await user.click(screen.getByRole('button', { name: /▶ play/i }));
    await waitFor(() => {
      expect(screen.getByText(/webaudio could not start in this browser/i)).toBeInTheDocument();
    });

    // Copy Link fallback when clipboard rejects
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    await waitFor(() => {
      expect(screen.getByText(/url updated — copy it from your address bar/i)).toBeInTheDocument();
    });
    expect(window.location.hash).toMatch(/^#p=/);
  });

  it('stops the scheduler cleanly when the last remaining progression step is removed during playback', async () => {
    vi.useFakeTimers();
    let audioNow = 0;
    const synth: SynthEngine = {
      ensureReady: vi.fn().mockResolvedValue(true),
      isAvailable: () => true,
      getCurrentTime: () => audioNow,
      setVolume: vi.fn(),
      playAudition: vi.fn(),
      scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
      stopAll: vi.fn(),
    };

    render(<App synth={synth} />);

    // Create a single-step progression
    fireEvent.click(screen.getByRole('button', { name: /^new$/i }));
    fireEvent.doubleClick(screen.getByTestId('t:0,0:M'));
    expect(screen.getByRole('heading', { name: /progression \(1\)/i })).toBeInTheDocument();

    // Start playback
    fireEvent.click(screen.getByRole('button', { name: /▶ play/i }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    expect(screen.getByTestId('step-card-0')).toHaveClass('is-playing');
    expect(synth.scheduleChord).toHaveBeenCalledTimes(1);
    expect(synth.stopAll).not.toHaveBeenCalled();

    // Remove the final step during playback
    fireEvent.click(screen.getByRole('button', { name: /remove step 1 \(c\)/i }));

    expect(screen.getByRole('heading', { name: /progression \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeDisabled();
    expect(synth.stopAll).toHaveBeenCalledTimes(1);

    // Advancing audio clock and timers must not schedule any further chords or step ticks
    const scheduledCount = (synth.scheduleChord as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      audioNow = 1.5;
      vi.advanceTimersByTime(1500);
      audioNow = 3.0;
      vi.advanceTimersByTime(1500);
    });

    expect(synth.scheduleChord).toHaveBeenCalledTimes(scheduledCount);
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeDisabled();

    // Re-adding a chord confirms SET_PLAYING_STEP did not leave a stale playingStepIndex
    fireEvent.doubleClick(screen.getByTestId('t:1,0:M'));
    expect(screen.getByTestId('step-card-0')).not.toHaveClass('is-playing');
  });

  it('auditions combined Cmaj7 notes on same-frame multitouch before re-render', async () => {
    const synth = createStubSynth();
    render(<App synth={synth} />);

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');

    await act(async () => {
      fireEvent.pointerDown(cMajor, { pointerId: 10, pointerType: 'touch' });
      fireEvent.pointerDown(eMinor, { pointerId: 11, pointerType: 'touch' });
    });

    await waitFor(() => {
      expect(synth.playAudition).toHaveBeenCalledTimes(2);
    });
    expect(synth.playAudition).toHaveBeenNthCalledWith(1, [60, 64, 67]);
    expect(synth.playAudition).toHaveBeenNthCalledWith(2, [60, 64, 67, 71]);
    expect(screen.getByRole('button', { name: 'Audition Cmaj7' })).toBeInTheDocument();
  });

  it('guards against blocked AudioContext resume, cancelled pending playback, and post-unmount audition', async () => {
    let resolveReady!: (ok: boolean) => void;
    const synth: SynthEngine = {
      ensureReady: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveReady = resolve;
          })
      ),
      isAvailable: () => true,
      getCurrentTime: () => 0,
      setVolume: vi.fn(),
      playAudition: vi.fn(),
      scheduleChord: vi.fn(() => ({ cancel: vi.fn() })),
      stopAll: vi.fn(),
    };

    const { unmount } = render(<App synth={synth} />);

    // 1. Blocked resume (ready === false while isAvailable() === true) shows notice and does not play
    fireEvent.click(screen.getByRole('button', { name: /▶ play/i }));
    await act(async () => {
      resolveReady(false);
    });
    expect(screen.getByText(/webaudio could not start in this browser/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();
    expect(synth.scheduleChord).not.toHaveBeenCalled();

    // 2. Step edit while ensureReady() is pending cancels startPlayback
    fireEvent.click(screen.getByRole('button', { name: /▶ play/i }));
    fireEvent.click(screen.getByRole('button', { name: /remove step 1/i }));
    await act(async () => {
      resolveReady(true);
    });
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();
    expect(synth.scheduleChord).not.toHaveBeenCalled();

    // 3. Escape while ensureReady() is pending cancels startPlayback
    fireEvent.click(screen.getByRole('button', { name: /▶ play/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => {
      resolveReady(true);
    });
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();
    expect(synth.scheduleChord).not.toHaveBeenCalled();

    // 4. Unmounting before audition's ensureReady() resolves prevents playAudition
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });
    unmount();
    await act(async () => {
      resolveReady(true);
    });
    expect(synth.playAudition).not.toHaveBeenCalled();
  });

  it('shows start-failure notice and skips playAudition when clicking a triangle with blocked AudioContext resume', async () => {
    const synth: SynthEngine = {
      ...createStubSynth(),
      ensureReady: vi.fn().mockResolvedValue(false),
      isAvailable: () => true,
    };

    render(<App synth={synth} />);

    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });

    await waitFor(() => {
      expect(screen.getByText('WebAudio could not start in this browser.')).toBeInTheDocument();
    });
    expect(synth.ensureReady).toHaveBeenCalledTimes(1);
    expect(synth.playAudition).not.toHaveBeenCalled();
  });

  it('displays slash chord label, voiced octave chips with bass tag, and lattice bass anchor when layering Em then C', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    render(<App synth={synth} />);

    await user.click(screen.getByRole('button', { name: /clear all/i }));

    // Stage Em first, then C -> Cmaj7/E voiced as E4 (bass), G4, B4, C5
    fireEvent.keyDown(window, { key: 'Shift' });
    fireEvent.pointerDown(screen.getByTestId('t:0,1:m'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: true,
    });
    fireEvent.keyUp(window, { key: 'Shift' });

    expect(screen.getByRole('button', { name: 'Audition Cmaj7/E' })).toBeInTheDocument();
    expect(screen.getByTestId('t:0,1:m')).toHaveClass('is-selected', 'is-bass-anchor');
    expect(screen.getByTestId('n:0,1')).toHaveClass('is-bass-root');

    const chipContainer = screen.getByLabelText('Selected notes');
    const chips = Array.from(chipContainer.querySelectorAll('.note-chip'));
    expect(chips.map((el) => el.textContent)).toEqual(['E4bass', 'G4', 'B4', 'C5']);
    expect(chips[0]).toHaveClass('is-bass');

    await waitFor(() => {
      expect(synth.playAudition).toHaveBeenCalledWith([64, 67, 71, 72]);
    });

    // Shifting Octave to +1 updates voiced chips live
    await user.click(screen.getByRole('button', { name: '+1' }));
    const shiftedChips = Array.from(chipContainer.querySelectorAll('.note-chip'));
    expect(shiftedChips.map((el) => el.textContent)).toEqual(['E5bass', 'G5', 'B5', 'C6']);

    // Adding to progression records the slash chord label
    await user.click(screen.getByRole('button', { name: /\+ add chord/i }));
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('Cmaj7/E');
  });

  it('exports a binary .mid audio/midi Blob starting with MThd and disables Export .mid when progression has 0 steps', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const capturedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob);
      return 'blob:app-midi-export';
    });
    const revokeObjectUrlSpy = vi.fn();

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });

    const originalCreateElement = document.createElement.bind(document);
    const createdAnchors: HTMLAnchorElement[] = [];
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = originalCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        const anchor = element as HTMLAnchorElement;
        anchor.click = vi.fn();
        createdAnchors.push(anchor);
      }
      return element;
    });

    render(<App synth={synth} />);

    const exportBtn = screen.getByRole('button', { name: /export \.mid/i });
    expect(exportBtn).toBeEnabled();

    await user.click(exportBtn);

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:app-midi-export');
    expect(capturedBlobs).toHaveLength(1);
    expect(capturedBlobs[0].type).toBe('audio/midi');

    const bytes = await readBlobBytes(capturedBlobs[0]);
    expect(bytes.length).toBeGreaterThan(22);
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x4d, 0x54, 0x68, 0x64]);
    expect(createdAnchors).toHaveLength(1);
    expect(createdAnchors[0].download).toBe('Jazz-ii-V-I-7ths.mid');
    expect(screen.getByText(/exported "Jazz-ii-V-I-7ths\.mid"/i)).toBeInTheDocument();

    // Clearing progression disables Export .mid
    await user.click(screen.getByRole('button', { name: /clear all/i }));
    expect(exportBtn).toBeDisabled();
  });

  it('routes lattice chords to connected IAC Web MIDI output, preserves active C on Escape from popover, and stops notes on Panic', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const sentMessages: number[][] = [];
    const iacOutput: MidiOutputPortLike = {
      id: 'iac-bus-1',
      name: 'IAC Driver Bus 1',
      manufacturer: 'Apple Inc.',
      state: 'connected',
      connection: 'open',
      send: vi.fn((data: number[]) => {
        sentMessages.push([...data]);
      }),
      clear: vi.fn(),
    };
    const mockAccess: MidiAccessLike = {
      outputs: new Map([['iac-bus-1', iacOutput]]),
      onstatechange: null,
    };
    const midiEngine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mockAccess),
    });
    await midiEngine.connect();

    const playNotesSpy = vi.spyOn(midiEngine, 'playNotes');
    const panicSpy = vi.spyOn(midiEngine, 'panic');
    const disposeSpy = vi.spyOn(midiEngine, 'dispose');

    const { unmount } = render(<App synth={synth} midiEngine={midiEngine} />);

    const midiBtn = screen.getByRole('button', { name: /^midi$/i });
    expect(midiBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(midiBtn);
    expect(midiBtn).toHaveAttribute('aria-expanded', 'true');

    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/output port/i)).toHaveValue('iac-bus-1');

    const midiModeBtn = within(dialog).getByRole('button', { name: /^midi$/i });
    await user.click(midiModeBtn);
    expect(midiModeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(midiBtn.querySelector('.midi-status-dot.is-connected')).not.toBeNull();

    // Click C major on the Tonnetz lattice -> closes popover (outside click) and sends MIDI Note On [60, 64, 67]
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });

    await waitFor(() => {
      expect(playNotesSpy).toHaveBeenCalledWith([60, 64, 67], expect.any(Number));
    });
    expect(synth.playAudition).not.toHaveBeenCalled();
    expect(sentMessages).toEqual([
      [0x90, 60, 96],
      [0x90, 64, 96],
      [0x90, 67, 96],
    ]);
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();

    // Reopen MIDI popover and press Escape -> closes popover without clearing C selection and restores focus to MIDI button
    await user.click(midiBtn);
    expect(screen.getByRole('dialog', { name: /ableton live midi settings/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(midiBtn).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Audition C' })).toBeInTheDocument();

    // Reopen MIDI popover and click Panic -> stops active notes and sends All Notes Off
    await user.click(midiBtn);
    await user.click(screen.getByRole('button', { name: /panic \(all notes off\)/i }));
    expect(panicSpy).toHaveBeenCalledTimes(1);
    expect(sentMessages).toContainEqual([0x80, 60, 0]);
    expect(sentMessages).toContainEqual([0x80, 64, 0]);
    expect(sentMessages).toContainEqual([0x80, 67, 0]);
    expect(sentMessages).toContainEqual([0xb0, 123, 0]);
    expect(sentMessages).toContainEqual([0xb0, 64, 0]);

    // Switching mode mid-playback stops playback cleanly before changing clock epoch
    await user.click(screen.getByRole('button', { name: /▶ play/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    });
    await user.click(midiBtn);
    const openDialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    await user.click(within(openDialog).getByRole('button', { name: /^sine$/i }));
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();

    // Unmounting App with an injected midiEngine must NOT dispose the caller-owned engine
    unmount();
    expect(disposeSpy).not.toHaveBeenCalled();
  });

  it('surfaces an actionable notice when trying to play or audition in MIDI mode without a connected port', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const midiEngine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue({
        outputs: new Map(),
        onstatechange: null,
      }),
    });

    render(<App synth={synth} midiEngine={midiEngine} />);

    await user.click(screen.getByRole('button', { name: /^midi$/i }));
    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    await user.click(within(dialog).getByRole('button', { name: /^midi$/i }));

    // Click Play without a connected MIDI port
    await user.click(screen.getByRole('button', { name: /▶ play/i }));
    expect(
      screen.getByText('No MIDI output port connected. Open MIDI settings to connect IAC Driver.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /▶ play/i })).toBeInTheDocument();
    expect(synth.scheduleChord).not.toHaveBeenCalled();

    // Dismiss notice, then click C major triangle -> also surfaces actionable notice
    await user.click(screen.getByRole('button', { name: /dismiss message/i }));
    fireEvent.pointerDown(screen.getByTestId('t:0,0:M'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });
    expect(
      screen.getByText('No MIDI output port connected. Open MIDI settings to connect IAC Driver.')
    ).toBeInTheDocument();
    expect(synth.playAudition).not.toHaveBeenCalled();
  });

  it('transposes Tonnetz lattice, chord cards, active readout, and melody display in lockstep when changing Key', async () => {
    const user = userEvent.setup();
    const synth: SynthEngine = {
      ...createStubSynth(),
      playMelodyNote: vi.fn(),
      scheduleMelodyNote: vi.fn(() => ({ cancel: vi.fn() })),
    };

    render(<App synth={synth} />);

    // Add a melody note at beat 0 on base C5 (72) first
    await user.click(screen.getByTestId('melody-cell-0-72'));
    expect(screen.getByTestId('melody-row-label-72')).toHaveTextContent('C5');
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);

    // Select Key = G (7) in TransportBar
    const keySelect = screen.getByLabelText(/^key$/i) as HTMLSelectElement;
    expect(keySelect).toHaveAttribute('id', 'key-transpose-select');
    await user.selectOptions(keySelect, '7');

    // Lattice rotates to G center without altering base coordinates
    expect(screen.getByTestId('n:0,0')).toHaveTextContent('G');
    expect(screen.getByTestId('t:0,0:M')).toHaveTextContent('G');

    // Starter Jazz ii-V-I (Dm7, G7, Cmaj7, Am7) transposes to Am7, D7, Gmaj7, Em7
    expect(screen.getByTestId('step-card-0')).toHaveTextContent('Am7');
    expect(screen.getByTestId('step-card-1')).toHaveTextContent('D7');
    expect(screen.getByTestId('step-card-2')).toHaveTextContent('Gmaj7');
    expect(screen.getByTestId('step-card-3')).toHaveTextContent('Em7');

    // Active chord bar reflects transposed selection (Dm7 -> Am7)
    expect(screen.getByRole('button', { name: 'Audition Am7' })).toBeInTheDocument();

    // Custom melody is preserved and transposed cleanly in Piano Roll readout (C5 -> G4)
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);
    expect(screen.getByTestId('melody-row-label-72')).toHaveTextContent('G4');

    // Transpose +1 / -1 buttons step semitones cleanly (G -> Ab -> G)
    await user.click(screen.getByRole('button', { name: /transpose \+1 semitone/i }));
    expect(keySelect.value).toBe('8');
    expect(screen.getByTestId('n:0,0')).toHaveTextContent('Ab');
    await user.click(screen.getByRole('button', { name: /transpose -1 semitone/i }));
    expect(keySelect.value).toBe('7');
  });

  it('opens step duration popover, sets fractional durations with melody sync, closes cleanly on Escape, and exports fractional ticks', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const capturedBlobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlobs.push(blob);
        return 'blob:frac-export';
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName.toLowerCase() === 'a') {
        (el as HTMLAnchorElement).click = vi.fn();
      }
      return el;
    });

    render(<App synth={synth} />);

    // Add a melody note inside step 1 (beat 2) so we can verify smart melody shift on step 0 resize
    await user.click(screen.getByTestId('melody-cell-2-72'));
    expect(screen.getByTestId('melody-chord-band-0')).toHaveTextContent('2b');

    // Open step 1 duration popover, select 1.5b then nudge -0.25b -> 1.25b
    const step0BeatBtn = screen.getByRole('button', { name: /change duration of step 1/i });
    await user.click(step0BeatBtn);
    const dialog = screen.getByRole('dialog', { name: /duration for step 1/i });
    await user.click(within(dialog).getByRole('button', { name: '1.5b' }));
    expect(step0BeatBtn).toHaveTextContent('1.5b');
    expect(screen.getByTestId('progression-total-beats')).toHaveTextContent('7.5b');

    await user.click(within(dialog).getByRole('button', { name: /-0\.25/i }));
    expect(step0BeatBtn).toHaveTextContent('1.25b');
    expect(screen.getByTestId('progression-total-beats')).toHaveTextContent('7.25b');
    expect(screen.getByTestId('melody-chord-band-0')).toHaveTextContent('1.25b');

    // Pressing Escape closes duration popover, restores focus to step0BeatBtn, and preserves active Dm7 selection
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /duration for step 1/i })).not.toBeInTheDocument();
    expect(step0BeatBtn).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Audition Dm7' })).toBeInTheDocument();

    // Melody note shifted from beat 2 to beat 1.25 (so cell 1.25 has the note)
    const noteEls = screen.getAllByTestId(/^melody-note-/);
    expect(noteEls).toHaveLength(1);
    expect(noteEls[0]).toHaveAttribute('data-start-beat', '1.25');

    // Export .mid and verify total 2 tracks (Format 1) with fractional timing
    await user.click(screen.getByRole('button', { name: /export \.mid/i }));
    expect(capturedBlobs).toHaveLength(1);
    const bytes = await readBlobBytes(capturedBlobs[0]);
    // Header bytes 8..9 = format (1), 10..11 = ntrks (2)
    expect((bytes[8] << 8) | bytes[9]).toBe(1);
    expect((bytes[10] << 8) | bytes[11]).toBe(2);
  });

  it('generates editable melody, supports Lattice Melody mode + Rest entry, and exports Format 1 transposed .mid', async () => {
    const user = userEvent.setup();
    const playMelodyNote = vi.fn();
    const synth: SynthEngine = {
      ...createStubSynth(),
      playMelodyNote,
      scheduleMelodyNote: vi.fn(() => ({ cancel: vi.fn() })),
    };

    const capturedBlobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlobs.push(blob);
        return 'blob:melody-export';
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName.toLowerCase() === 'a') {
        (el as HTMLAnchorElement).click = vi.fn();
      }
      return el;
    });

    render(<App synth={synth} />);

    // Generate melody -> populates editable melody notes
    await user.selectOptions(screen.getByLabelText(/melody style/i), 'arpeggio');
    await user.click(screen.getByRole('button', { name: /^generate$/i }));
    expect(screen.getAllByTestId(/^melody-note-/).length).toBeGreaterThan(0);

    // Clear melody -> empties notes
    await user.click(screen.getByRole('button', { name: /clear melody/i }));
    expect(screen.queryAllByTestId(/^melody-note-/)).toHaveLength(0);

    // Transpose to G (7), switch Lattice Entry Mode to Melody, click n:0,0 (G) and + Rest
    await user.selectOptions(screen.getByLabelText(/^key$/i), '7');
    await user.click(screen.getByRole('button', { name: /^melody$/i }));

    const stepsBefore = screen.getAllByTestId(/^step-card-/).length;
    fireEvent.pointerDown(screen.getByTestId('n:0,0'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });

    // Clicking n:0,0 in Melody mode adds a melody note, auditions G4 (67), and keeps chord steps untouched
    expect(screen.getAllByTestId(/^step-card-/)).toHaveLength(stepsBefore);
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);
    await waitFor(() => {
      expect(playMelodyNote).toHaveBeenCalledWith(67, expect.any(Number));
    });

    // + Rest advances cursor by 0.5b (from 0.5b to 1b), then clicking n:1,0 inserts at beat 1
    await user.click(screen.getByRole('button', { name: /\+ rest/i }));
    fireEvent.pointerDown(screen.getByTestId('n:1,0'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });
    const notes = screen.getAllByTestId(/^melody-note-/);
    expect(notes).toHaveLength(2);
    expect(notes[1]).toHaveAttribute('data-start-beat', '1');

    // Export .mid -> Format 1 with 2 tracks containing transposed G chords and melody notes
    await user.click(screen.getByRole('button', { name: /export \.mid/i }));
    const bytes = await readBlobBytes(capturedBlobs[0]);
    expect((bytes[8] << 8) | bytes[9]).toBe(1);
    expect((bytes[10] << 8) | bytes[11]).toBe(2);
    const asciiDump = Array.from(bytes)
      .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' '))
      .join('');
    expect(asciiDump).toContain('Am7');
    expect(asciiDump).toContain('Gmaj7');
    expect(asciiDump).toContain('Melody');
  });

  it('supports Undo/Redo buttons and Cmd/Ctrl+Z shortcuts while skipping editable controls', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();

    render(<App synth={synth} />);

    const undoBtn = screen.getByRole('button', { name: /^undo$/i });
    const redoBtn = screen.getByRole('button', { name: /^redo$/i });
    expect(undoBtn).toBeDisabled();
    expect(redoBtn).toBeDisabled();

    // 1. Transpose to D (2)
    const keySelect = screen.getByLabelText(/^key$/i) as HTMLSelectElement;
    await user.selectOptions(keySelect, '2');
    expect(keySelect.value).toBe('2');
    expect(undoBtn).toBeEnabled();

    // 2. Add melody note
    await user.click(screen.getByTestId('melody-cell-0-72'));
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);

    // Focusing an <input> skips Cmd/Ctrl+Z global undo
    const nameInput = screen.getByLabelText(/progression name/i);
    nameInput.focus();
    fireEvent.keyDown(nameInput, { key: 'z', ctrlKey: true });
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);
    expect(keySelect.value).toBe('2');

    // Focusing a <select> skips Cmd/Ctrl+Z global undo
    keySelect.focus();
    fireEvent.keyDown(keySelect, { key: 'z', metaKey: true });
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);

    // Blurring to body allows Cmd/Ctrl+Z undo -> removes melody note, then undoes transpose
    nameInput.blur();
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(screen.queryAllByTestId(/^melody-note-/)).toHaveLength(0);
    expect(redoBtn).toBeEnabled();

    await user.click(undoBtn);
    expect(keySelect.value).toBe('0');
    expect(undoBtn).toBeDisabled();

    // Cmd/Ctrl+Shift+Z redoes transpose, then Redo button redoes melody note
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(keySelect.value).toBe('2');
    await user.click(redoBtn);
    expect(screen.getAllByTestId(/^melody-note-/)).toHaveLength(1);
    expect(redoBtn).toBeDisabled();
  });

  it('routes melody notes to the selected Melody Web MIDI channel via MidiPopover', async () => {
    const user = userEvent.setup();
    const synth = createStubSynth();
    const sentMessages: number[][] = [];
    const iacOutput: MidiOutputPortLike = {
      id: 'iac-bus-1',
      name: 'IAC Driver Bus 1',
      manufacturer: 'Apple Inc.',
      state: 'connected',
      connection: 'open',
      send: vi.fn((data: number[]) => {
        sentMessages.push([...data]);
      }),
      clear: vi.fn(),
    };
    const mockAccess: MidiAccessLike = {
      outputs: new Map([['iac-bus-1', iacOutput]]),
      onstatechange: null,
    };
    const midiEngine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue(mockAccess),
    });
    await midiEngine.connect();

    render(<App synth={synth} midiEngine={midiEngine} />);

    await user.click(screen.getByRole('button', { name: /^midi$/i }));
    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    await user.click(within(dialog).getByRole('button', { name: /^midi$/i }));
    await user.selectOptions(within(dialog).getByLabelText(/melody channel/i), '4');
    expect(midiEngine.getSnapshot().melodyChannel).toBe(4);
    await user.keyboard('{Escape}');

    // Switch to Melody mode and click Tonnetz node n:0,0 -> sends Note On on MIDI Ch 4 (0x93)
    await user.click(screen.getByRole('button', { name: /^melody$/i }));
    fireEvent.pointerDown(screen.getByTestId('n:0,0'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
    });

    await waitFor(() => {
      expect(sentMessages).toContainEqual([0x93, 72, 96]);
    });
  });

  it('rebinds live scheduler and midiEngine cleanly across StrictMode remounts and injected midiEngine changes', async () => {
    const user = userEvent.setup();
    const synth: SynthEngine = {
      ...createStubSynth(),
      playMelodyNote: vi.fn(),
      scheduleMelodyNote: vi.fn(() => ({ cancel: vi.fn() })),
    };

    const { rerender } = render(
      <StrictMode>
        <App synth={synth} />
      </StrictMode>
    );

    // StrictMode internal engine remount must still bind live scheduler to Play & Stop cleanly
    await user.click(screen.getByRole('button', { name: /▶ play/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /■ stop/i })).toBeInTheDocument();
    });
    expect(synth.scheduleChord).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /■ stop/i }));

    // Swapping injected midiEngine rebinds MIDI snapshot and Melody Channel callback cleanly
    const iacOutput: MidiOutputPortLike = {
      id: 'iac-rebind',
      name: 'IAC Rebound Port',
      manufacturer: 'Apple Inc.',
      state: 'connected',
      connection: 'open',
      send: vi.fn(),
      clear: vi.fn(),
    };
    const reboundEngine = new WebMidiOutputEngine({
      requestMIDIAccess: vi.fn().mockResolvedValue({
        outputs: new Map([['iac-rebind', iacOutput]]),
        onstatechange: null,
      }),
    });
    await reboundEngine.connect();

    rerender(
      <StrictMode>
        <App synth={synth} midiEngine={reboundEngine} />
      </StrictMode>
    );

    await user.click(screen.getByRole('button', { name: /^midi$/i }));
    const dialog = screen.getByRole('dialog', { name: /ableton live midi settings/i });
    expect(within(dialog).getByLabelText(/output port/i)).toHaveValue('iac-rebind');
    await user.selectOptions(within(dialog).getByLabelText(/melody channel/i), '8');
    expect(reboundEngine.getSnapshot().melodyChannel).toBe(8);
  });
});
