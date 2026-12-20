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

  it('enforces pointer-events, touch-action, min-width, node hit target, and omits svg title', () => {
    const { container } = render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[{ id: 's1', targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], beats: 2 }]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    const svg = container.querySelector('svg.tonnetz-svg') as SVGSVGElement | null;
    expect(svg).not.toBeNull();
    expect(svg).toHaveStyle({ minWidth: '440px' });
    // jsdom's cssstyle omits touch-action from getComputedStyle; verify the property React assigns
    expect(svg?.style.touchAction).toBe('none');
    expect(svg?.querySelector('title')).toBeNull();

    const pathGroup = container.querySelector('g.tonnetz-path');
    expect(pathGroup).toHaveAttribute('pointer-events', 'none');

    const triangleText = screen.getByTestId('t:0,0:M').querySelector('text');
    expect(triangleText).toHaveAttribute('pointer-events', 'none');

    const node = screen.getByTestId('n:0,0');
    const hitCircle = node.querySelector('.tonnetz-node-hit');
    const dotCircle = node.querySelector('.tonnetz-node-dot');
    const nodeText = node.querySelector('text');
    expect(hitCircle).toHaveAttribute('r', '22');
    expect(dotCircle).toHaveAttribute('r', '16');
    expect(nodeText).toHaveAttribute('pointer-events', 'none');
  });

  it('renders 1 path badge and no harmonic-path-line for a single-step progression', () => {
    const { container } = render(
      <TonnetzGrid
        lattice={lattice}
        selection={[]}
        steps={[{ id: 's1', targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], beats: 2 }]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    expect(container.querySelectorAll('.path-badge')).toHaveLength(1);
    expect(container.querySelector('.harmonic-path-line')).toBeNull();
  });

  it('ignores repeated Enter keydown and remembers Shift from Space keydown when Shift is released early', () => {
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

    fireEvent.keyDown(cMajor, { key: 'Enter', repeat: true, shiftKey: false });
    expect(onReplaceTarget).not.toHaveBeenCalled();
    expect(onToggleTarget).not.toHaveBeenCalled();

    // Press Shift+Space, then release Shift before releasing Space
    fireEvent.keyDown(cMajor, { key: ' ', shiftKey: true, repeat: false });
    fireEvent.keyUp(cMajor, { key: ' ', shiftKey: false });
    expect(onToggleTarget).toHaveBeenCalledTimes(1);
    expect(onToggleTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    // Subsequent plain Space uses onReplaceTarget (captured shift flag was cleared)
    fireEvent.keyDown(cMajor, { key: ' ', shiftKey: false, repeat: false });
    fireEvent.keyUp(cMajor, { key: ' ', shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);

    // Blur clears latched Space shift state
    fireEvent.keyDown(cMajor, { key: ' ', shiftKey: true, repeat: false });
    fireEvent(window, new Event('blur'));
    fireEvent.keyUp(cMajor, { key: ' ', shiftKey: false });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);
    expect(onToggleTarget).toHaveBeenCalledTimes(1);
  });

  it('layers pen pointers like touch and resets cleanly when a touch pointerId repeats without pointerUp', () => {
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

    // Pen pointer 1 + pen pointer 2 layer like touch
    fireEvent.pointerDown(cMajor, { pointerId: 20, pointerType: 'pen' });
    fireEvent.pointerDown(eMinor, { pointerId: 21, pointerType: 'pen' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(onAddTarget).toHaveBeenCalledTimes(1);

    // Mouse pointerUp must not clear active pen/touch pointers
    fireEvent.pointerUp(window, { pointerId: 20, pointerType: 'mouse' });
    fireEvent.pointerDown(cMajor, { pointerId: 22, pointerType: 'pen' });
    expect(onAddTarget).toHaveBeenCalledTimes(2);

    fireEvent.pointerUp(window, { pointerId: 20, pointerType: 'pen' });
    fireEvent.pointerUp(window, { pointerId: 21, pointerType: 'pen' });
    fireEvent.pointerUp(window, { pointerId: 22, pointerType: 'pen' });

    // Single touch pointerId repeating without prior pointerUp resets cleanly
    fireEvent.pointerDown(cMajor, { pointerId: 30, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(2);
    fireEvent.pointerDown(eMinor, { pointerId: 30, pointerType: 'touch' });
    expect(onReplaceTarget).toHaveBeenCalledTimes(3);
    expect(onReplaceTarget).toHaveBeenLastCalledWith({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
  });

  it('highlights the bass anchor triangle and bass root node only when 2+ targets are selected', () => {
    const { container, rerender } = render(
      <TonnetzGrid
        lattice={lattice}
        selection={[{ kind: 'triangle', u: 0, v: 1, quality: 'm' }]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    expect(screen.getByTestId('t:0,1:m')).not.toHaveClass('is-bass-anchor');
    expect(screen.getByTestId('n:0,1')).not.toHaveClass('is-bass-root');
    expect(container.querySelector('.tonnetz-bass-ring')).not.toBeInTheDocument();

    rerender(
      <TonnetzGrid
        lattice={lattice}
        selection={[
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        ]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        onReplaceTarget={vi.fn()}
        onToggleTarget={vi.fn()}
        onAddTarget={vi.fn()}
        onQuickAddTarget={vi.fn()}
      />
    );

    expect(screen.getByTestId('t:0,1:m')).toHaveClass('is-selected', 'is-bass-anchor');
    expect(screen.getByTestId('t:0,0:M')).toHaveClass('is-selected');
    expect(screen.getByTestId('t:0,0:M')).not.toHaveClass('is-bass-anchor');
    expect(screen.getByTestId('n:0,1')).toHaveClass('is-bass-root');
    expect(screen.getByTestId('n:0,1').querySelector('.tonnetz-bass-ring')).toBeInTheDocument();
  });

  it('routes node and triangle clicks to onInsertMelodyTarget without chord quick-add when entryMode is melody', () => {
    const gLattice = buildTonnetzLattice(7);
    const onReplaceTarget = vi.fn();
    const onToggleTarget = vi.fn();
    const onQuickAddTarget = vi.fn();
    const onInsertMelodyTarget = vi.fn();

    const { container } = render(
      <TonnetzGrid
        lattice={gLattice}
        selection={[]}
        steps={[]}
        playingStepIndex={null}
        shiftHeld={false}
        entryMode="melody"
        onReplaceTarget={onReplaceTarget}
        onToggleTarget={onToggleTarget}
        onAddTarget={vi.fn()}
        onQuickAddTarget={onQuickAddTarget}
        onInsertMelodyTarget={onInsertMelodyTarget}
      />
    );

    expect(container.querySelector('.tonnetz-stage')).toHaveClass('is-melody-mode');
    const gNode = screen.getByTestId('n:0,0');
    expect(gNode).toHaveTextContent('G');
    expect(gNode).toHaveAttribute('aria-label', expect.stringMatching(/melody note G/i));

    fireEvent.pointerDown(gNode, { pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: true });
    expect(onInsertMelodyTarget).toHaveBeenCalledTimes(1);
    expect(onInsertMelodyTarget).toHaveBeenLastCalledWith({ kind: 'node', u: 0, v: 0 });
    expect(onReplaceTarget).not.toHaveBeenCalled();
    expect(onToggleTarget).not.toHaveBeenCalled();

    // Double click in melody mode must not trigger chord quick-add
    fireEvent.doubleClick(screen.getByTestId('t:0,0:M'));
    expect(onQuickAddTarget).not.toHaveBeenCalled();

    // Keyboard activation in melody mode inserts melody target
    fireEvent.keyDown(screen.getByTestId('t:0,0:M'), { key: 'Enter' });
    expect(onInsertMelodyTarget).toHaveBeenCalledTimes(2);
    expect(onInsertMelodyTarget).toHaveBeenLastCalledWith({
      kind: 'triangle',
      u: 0,
      v: 0,
      quality: 'M',
    });
  });
});
