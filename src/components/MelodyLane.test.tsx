import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MelodyNote, ProgressionStep } from '../music/types';
import { MelodyLane, type MelodyLaneProps } from './MelodyLane';

function makeSteps(): ProgressionStep[] {
  return [
    {
      id: 's0',
      beats: 0.5,
      targets: [{ kind: 'triangle', u: -2, v: 1, quality: 'm' }], // Dm
    },
    {
      id: 's1',
      beats: 1.5,
      targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }], // G
    },
    {
      id: 's2',
      beats: 2,
      targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], // C
    },
  ];
}

function makeDefaultProps(overrides: Partial<MelodyLaneProps> = {}): MelodyLaneProps {
  return {
    steps: makeSteps(),
    melody: [],
    transpose: 0,
    progressionOctave: 0,
    entryMode: 'chords',
    melodyGrid: 0.5,
    melodyOctave: 0,
    melodyStyle: 'lyrical',
    melodyCursorBeat: 0,
    selectedMelodyNoteId: null,
    chordsMuted: false,
    melodyMuted: false,
    playheadBeat: null,
    onEntryModeChange: vi.fn(),
    onMelodyGridChange: vi.fn(),
    onMelodyOctaveChange: vi.fn(),
    onMelodyStyleChange: vi.fn(),
    onSetMelodyCursorBeat: vi.fn(),
    onSelectMelodyNote: vi.fn(),
    onToggleMelodyNote: vi.fn(),
    onSetMelodyNoteDuration: vi.fn(),
    onRemoveMelodyNote: vi.fn(),
    onInsertRest: vi.fn(),
    onGenerateMelody: vi.fn(),
    onClearMelody: vi.fn(),
    onToggleChordsMuted: vi.fn(),
    onToggleMelodyMuted: vi.fn(),
    ...overrides,
  };
}

describe('MelodyLane', () => {
  it('renders proportional chord context bands across uneven step durations and transposes labels + piano-roll pitches', () => {
    const props = makeDefaultProps({
      transpose: 7, // G -> Dm becomes Am, G becomes D, C becomes G
    });
    render(<MelodyLane {...props} />);

    const band0 = screen.getByTestId('melody-chord-band-0');
    const band1 = screen.getByTestId('melody-chord-band-1');
    const band2 = screen.getByTestId('melody-chord-band-2');

    expect(band0).toHaveTextContent('Am');
    expect(band0).toHaveTextContent('0.5b');
    expect(band1).toHaveTextContent('D');
    expect(band1).toHaveTextContent('1.5b');
    expect(band2).toHaveTextContent('G');
    expect(band2).toHaveTextContent('2b');

    // Proportional pixel widths match 0.5 : 1.5 : 2 (1 : 3 : 4)
    const w0 = parseFloat(band0.style.width);
    const w1 = parseFloat(band1.style.width);
    const w2 = parseFloat(band2.style.width);
    expect(w1).toBeCloseTo(w0 * 3, 2);
    expect(w2).toBeCloseTo(w0 * 4, 2);

    // Transposed pitch rows: base C5 (72) displays as G4 in key G
    expect(screen.getByTestId('melody-row-label-72')).toHaveTextContent('G4');

    // In step 0 (Am in key G -> base Dm: D=2 root, F=5, A=9), base D5 (74) is chord root & tone
    const rootCell = screen.getByTestId('melody-cell-0-74');
    expect(rootCell).toHaveClass('is-chord-tone', 'is-chord-root');

    // Base C5 (72) is NOT in Dm triad, so not a chord tone in step 0, but IS in step 2 (C triad)
    expect(screen.getByTestId('melody-cell-0-72')).not.toHaveClass('is-chord-tone');
    expect(screen.getByTestId('melody-cell-2-72')).toHaveClass('is-chord-tone', 'is-chord-root');
  });

  it('adds note on empty grid cell click and supports selecting, extending, shrinking, and deleting notes', async () => {
    const user = userEvent.setup();
    const onToggleMelodyNote = vi.fn();
    const onSelectMelodyNote = vi.fn();
    const onSetMelodyNoteDuration = vi.fn();
    const onRemoveMelodyNote = vi.fn();

    const note: MelodyNote = {
      id: 'mel-1',
      startBeat: 0.5,
      durationBeats: 1,
      midi: 72,
    };

    const { rerender } = render(
      <MelodyLane
        {...makeDefaultProps({
          melody: [note],
          melodyGrid: 0.5,
          selectedMelodyNoteId: null,
          onToggleMelodyNote,
          onSelectMelodyNote,
          onSetMelodyNoteDuration,
          onRemoveMelodyNote,
        })}
      />
    );

    // Clicking empty cell calls onToggleMelodyNote(startBeat, baseMidi, melodyGrid)
    await user.click(screen.getByTestId('melody-cell-0-76'));
    expect(onToggleMelodyNote).toHaveBeenCalledWith(0, 76, 0.5);

    // Clicking an unselected existing note bar selects it
    const noteBar = screen.getByTestId('melody-note-mel-1');
    await user.click(noteBar);
    expect(onSelectMelodyNote).toHaveBeenCalledWith('mel-1');

    // Rerender with selectedMelodyNoteId='mel-1' -> duration +/- & Delete controls work
    rerender(
      <MelodyLane
        {...makeDefaultProps({
          melody: [note],
          melodyGrid: 0.5,
          selectedMelodyNoteId: 'mel-1',
          onToggleMelodyNote,
          onSelectMelodyNote,
          onSetMelodyNoteDuration,
          onRemoveMelodyNote,
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: /extend selected melody note/i }));
    expect(onSetMelodyNoteDuration).toHaveBeenCalledWith('mel-1', 1.5);

    await user.click(screen.getByRole('button', { name: /shorten selected melody note/i }));
    expect(onSetMelodyNoteDuration).toHaveBeenCalledWith('mel-1', 0.5);

    // Clicking an already-selected note toggles it off
    await user.click(screen.getByTestId('melody-note-mel-1'));
    expect(onToggleMelodyNote).toHaveBeenCalledWith(0.5, 72);

    await user.click(screen.getByRole('button', { name: /delete selected melody note/i }));
    expect(onRemoveMelodyNote).toHaveBeenCalledWith('mel-1');
  });

  it('wires style selector, Generate, Clear Melody, grid resolution, entry mode, + Rest, and track mutes', async () => {
    const user = userEvent.setup();
    const props = makeDefaultProps({
      melody: [{ id: 'n1', startBeat: 0, durationBeats: 0.5, midi: 72 }],
    });

    render(<MelodyLane {...props} />);

    // Style select uses proper <label htmlFor>
    const styleSelect = screen.getByLabelText(/melody style/i) as HTMLSelectElement;
    expect(styleSelect).toHaveAttribute('id', 'melody-style-select');
    await user.selectOptions(styleSelect, 'syncopated');
    expect(props.onMelodyStyleChange).toHaveBeenCalledWith('syncopated');

    // Generate & Clear Melody
    await user.click(screen.getByRole('button', { name: /generate/i }));
    expect(props.onGenerateMelody).toHaveBeenCalledWith('lyrical');

    await user.click(screen.getByRole('button', { name: /clear melody/i }));
    expect(props.onClearMelody).toHaveBeenCalledTimes(1);

    // Grid resolution buttons
    const sixteenthBtn = screen.getByRole('button', { name: '1/16' });
    const eighthBtn = screen.getByRole('button', { name: '1/8' });
    expect(eighthBtn).toHaveAttribute('aria-pressed', 'true');
    expect(sixteenthBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(sixteenthBtn);
    expect(props.onMelodyGridChange).toHaveBeenCalledWith(0.25);

    // Entry mode & + Rest
    const chordsModeBtn = screen.getByRole('button', { name: /^chords$/i });
    const melodyModeBtn = screen.getByRole('button', { name: /^melody$/i });
    expect(chordsModeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(melodyModeBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(melodyModeBtn);
    expect(props.onEntryModeChange).toHaveBeenCalledWith('melody');

    await user.click(screen.getByRole('button', { name: /\+ rest/i }));
    expect(props.onInsertRest).toHaveBeenCalledTimes(1);

    // Mute toggles report aria-pressed
    const muteChordsBtn = screen.getByRole('button', { name: /mute chords/i });
    const muteMelodyBtn = screen.getByRole('button', { name: /mute melody/i });
    expect(muteChordsBtn).toHaveAttribute('aria-pressed', 'false');
    expect(muteMelodyBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(muteChordsBtn);
    await user.click(muteMelodyBtn);
    expect(props.onToggleChordsMuted).toHaveBeenCalledTimes(1);
    expect(props.onToggleMelodyMuted).toHaveBeenCalledTimes(1);
  });

  it('renders playhead cursor when playing, supports collapsible panel, and octave window shifts', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <MelodyLane {...makeDefaultProps({ playheadBeat: null, melodyCursorBeat: 1.5 })} />
    );

    expect(screen.queryByTestId('melody-playhead')).not.toBeInTheDocument();
    expect(screen.getByTestId('melody-cursor-line')).toBeInTheDocument();

    rerender(<MelodyLane {...makeDefaultProps({ playheadBeat: 2.25, melodyCursorBeat: 1.5 })} />);
    const playhead = screen.getByTestId('melody-playhead');
    expect(playhead).toBeInTheDocument();
    expect(parseFloat(playhead.style.left)).toBeGreaterThan(0);

    // Shift piano roll octave down -> C3..B4 range becomes visible (base MIDI 48)
    await user.click(screen.getByRole('button', { name: /shift piano roll down one octave/i }));
    expect(screen.getByTestId('melody-row-label-48')).toHaveTextContent('C3');

    // Collapse & expand Melody Lane
    const collapseBtn = screen.getByRole('button', { name: /melody lane/i });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(collapseBtn);
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('melody-cursor-line')).not.toBeInTheDocument();
  });
});
