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

    // Cycle beats on step 0 (2b -> 4b) and duplicate step 0
    await user.click(screen.getByRole('button', { name: /change duration of step 1/i }));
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
});
