import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ProgressionStep } from '../music/types';
import { ProgressionStrip } from './ProgressionStrip';

function makeSteps(): ProgressionStep[] {
  return [
    {
      id: 's0',
      beats: 0.25,
      targets: [
        { kind: 'triangle', u: -2, v: 1, quality: 'm' },
        { kind: 'triangle', u: -1, v: 0, quality: 'M' },
      ], // Dm7 -> Am7 in G
    },
    {
      id: 's1',
      beats: 16,
      targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }], // G -> D in G
    },
  ];
}

describe('ProgressionStrip', () => {
  it('renders transposed chord labels, total beats, and opens duration popover with boundary steppers and outside-click close', async () => {
    const user = userEvent.setup();
    const onSetStepBeats = vi.fn();
    const steps = makeSteps();

    const { rerender } = render(
      <div>
        <button type="button">Outside Target</button>
        <ProgressionStrip
          steps={steps}
          transpose={7}
          playingStepIndex={null}
          onSelectStep={vi.fn()}
          onSetStepBeats={onSetStepBeats}
          onMoveStep={vi.fn()}
          onDuplicateStep={vi.fn()}
          onRemoveStep={vi.fn()}
          onClearAll={vi.fn()}
        />
      </div>
    );

    expect(screen.getByTestId('step-card-0')).toHaveTextContent('Am7');
    expect(screen.getByTestId('step-card-1')).toHaveTextContent('D');
    expect(screen.getByTestId('progression-total-beats')).toHaveTextContent('16.25b total');

    // Step 0 at MIN_STEP_BEATS (0.25b): -0.25b disabled, +0.25b enabled -> 0.5
    await user.click(screen.getByRole('button', { name: /change duration of step 1/i }));
    const dialog0 = screen.getByRole('dialog', { name: /duration for step 1 \(Am7\)/i });
    expect(within(dialog0).getByRole('button', { name: /-0\.25b/i })).toBeDisabled();
    await user.click(within(dialog0).getByRole('button', { name: /\+0\.25b/i }));
    expect(onSetStepBeats).toHaveBeenCalledWith('s0', 0.5);

    // Step 1 at MAX_STEP_BEATS (16b): +0.25b disabled, quick chip 3b calls onSetStepBeats('s1', 3)
    await user.click(screen.getByRole('button', { name: /change duration of step 2/i }));
    const dialog1 = screen.getByRole('dialog', { name: /duration for step 2 \(D\)/i });
    expect(within(dialog1).getByRole('button', { name: /\+0\.25b/i })).toBeDisabled();
    await user.click(within(dialog1).getByRole('button', { name: '3b' }));
    expect(onSetStepBeats).toHaveBeenCalledWith('s1', 3);

    // Removing the open step closes its popover cleanly
    rerender(
      <div>
        <button type="button">Outside Target</button>
        <ProgressionStrip
          steps={[steps[0]]}
          transpose={7}
          playingStepIndex={null}
          onSelectStep={vi.fn()}
          onSetStepBeats={onSetStepBeats}
          onMoveStep={vi.fn()}
          onDuplicateStep={vi.fn()}
          onRemoveStep={vi.fn()}
          onClearAll={vi.fn()}
        />
      </div>
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Outside click closes an open popover
    await user.click(screen.getByRole('button', { name: /change duration of step 1/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /outside target/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
