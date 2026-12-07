import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTonnetzLattice } from '../music/tonnetz';
import { TonnetzGrid } from './TonnetzGrid';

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

describe('TonnetzGrid', () => {
  const lattice = buildTonnetzLattice();

  it('calls onReplaceTarget on plain mouse click and onToggleTarget on Shift+click', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onAddTarget = vi.fn();
    const onQuickAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={onAddTarget}
        onQuickAddTarget={onQuickAddTarget}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');

    fireEvent.pointerDown(cMajor, { pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    fireEvent.pointerDown(eMinor, { pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: true });
    expect(onToggleTarget).toHaveBeenCalledWith({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
  });

  it('supports multitouch layering and latches selection across staggered pointer lifts', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onAddTarget = vi.fn();
    const onQuickAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={onAddTarget}
        onQuickAddTarget={onQuickAddTarget}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');
    const fMajor = screen.getByTestId('t:-1,0:M');

    // Finger 1 touches C major -> fresh selection
    fireEvent.pointerDown(cMajor, { pointerId: 10, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    // Finger 2 touches E minor while finger 1 is down -> layers onto chord
    fireEvent.pointerDown(eMinor, { pointerId: 11, pointerType: 'touch' });
    expect(onAddTarget).toHaveBeenCalledTimes(1);
    expect(onAddTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 1, quality: 'm' });

    // Staggered lifts: lifting finger 1 then finger 2 must NOT replace/shrink selection
    fireEvent.pointerUp(window, { pointerId: 10, pointerType: 'touch' });
    fireEvent.pointerUp(window, { pointerId: 11, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onToggleTarget).not.toHaveBeenCalled();

    // Next fresh single touch replaces latched chord
    fireEvent.pointerDown(fMajor, { pointerId: 12, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: -1, v: 0, quality: 'M' });
  });

  it('exposes accessible labels and pressed states for triangles and nodes', () => {
    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[{ kind: 'triangle', u: 0, v: 0, quality: 'M' }]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    expect(cMajor).toHaveAttribute('role', 'button');
    expect(cMajor).toHaveAttribute('aria-pressed', 'true');
    expect(cMajor).toHaveAttribute('aria-label', expect.stringMatching(/C major triad/i));

    const cNode = screen.getByTestId('n:0,0');
    expect(cNode).toHaveAttribute('role', 'button');
    expect(cNode).toHaveAttribute('aria-label', 'Note C');
    expect(cNode).toHaveAttribute('aria-pressed', 'false');
  });

  it('ignores non-primary mouse buttons and handles double-click quick add', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onQuickAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={vi.fn()}
        onQuickAddTarget={onQuickAddTarget}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const cNode = screen.getByTestId('n:0,0');

    fireEvent.pointerDown(cMajor, { pointerId: 1, pointerType: 'mouse', button: 2, shiftKey: false });
    expect(onReplaceTarget).not.toHaveBeenCalled();
    expect(onToggleTarget).not.toHaveBeenCalled();

    fireEvent.doubleClick(cMajor, { shiftKey: true });
    expect(onQuickAddTarget).not.toHaveBeenCalled();

    fireEvent.doubleClick(cNode, { shiftKey: false });
    expect(onQuickAddTarget).toHaveBeenCalledWith({ kind: 'node', u: 0, v: 0 });
  });

  it('supports Enter and Space keyboard activation with and without Shift', () => {
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const cNode = screen.getByTestId('n:0,0');

    fireEvent.keyDown(cMajor, { key: 'Enter', shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    fireEvent.keyDown(cNode, { key: 'Enter', shiftKey: true });
    expect(onToggleTarget).toHaveBeenCalledWith({ kind: 'node', u: 0, v: 0 });

    fireEvent.keyDown(cNode, { key: ' ', shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);

    fireEvent.keyUp(cNode, { key: ' ', shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'node', u: 0, v: 0 });

    fireEvent.keyUp(cMajor, { key: ' ', shiftKey: true });
    expect(onToggleTarget).toHaveBeenCalledTimes(2);
    expect(onToggleTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
  });

  it('keeps layering while any touch pointer remains active and resets on pointercancel or blur', () => {
    const onReplaceTarget = vi.fn();
    const onAddTarget = vi.fn();

    render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={vi.fn()}
        onAddTarget={onAddTarget}
        onQuickAddTarget={vi.fn()}
      />
    );

    const cMajor = screen.getByTestId('t:0,0:M');
    const eMinor = screen.getByTestId('t:0,1:m');
    const fMajor = screen.getByTestId('t:-1,0:M');

    fireEvent.pointerDown(cMajor, { pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerDown(eMinor, { pointerId: 2, pointerType: 'touch' });
    // Lift finger 1 while finger 2 is still down
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'touch' });

    // Touching with finger 3 must still layer because finger 2 is active
    fireEvent.pointerDown(fMajor, { pointerId: 3, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onAddTarget).toHaveBeenCalledTimes(2);

    // Window blur clears all active pointers
    fireEvent(window, new Event('blur'));
    fireEvent.pointerDown(cMajor, { pointerId: 4, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);

    // pointercancel clears that pointer
    fireEvent.pointerCancel(window, { pointerId: 4, pointerType: 'touch' });
    fireEvent.pointerDown(eMinor, { pointerId: 5, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(3);
  });

  it('renders harmonic path polyline, step badges, playing highlights, and shift-held class', () => {
    const { container } = render(
      <TonnetzGrid
        lattice={lattice}
        selection={[{ kind: 'node', u: 0, v: 0 }]}
        steps={[
          { id: 's1', targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], beats: 2 },
          { id: 's2', targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'm' }], beats: 2 },
        ]}
        playingStepIndex={1}
        shiftHeld={true}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    expect(container.querySelector('.tonnetz-stage')).toHaveClass('is-shift-held');
    expect(container.querySelector('.harmonic-path-line')).toBeInTheDocument();
    const badges = container.querySelectorAll('.path-badge');
    expect(badges).toHaveLength(2);
    expect(badges[0]).not.toHaveClass('is-playing');
    expect(badges[1]).toHaveClass('is-playing');
    expect(screen.getByTestId('t:0,1:m')).toHaveClass('is-playing');
    expect(screen.getByTestId('n:0,0')).toHaveClass('is-origin', 'is-selected');
  });
});
