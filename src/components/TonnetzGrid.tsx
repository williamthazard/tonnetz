import { useEffect, useMemo, useRef } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { PITCH_NAMES, getTargetsCentroid, nodeId, targetKey } from '../music/tonnetz';
import type { ProgressionStep, SelectionTarget, TonnetzLattice } from '../music/types';

export interface TonnetzGridProps {
  lattice: TonnetzLattice;
  selection: readonly SelectionTarget[];
  steps: readonly ProgressionStep[];
  playingStepIndex: number | null;
  shiftHeld: boolean;
  onReplaceTarget: (target: SelectionTarget) => void;
  onToggleTarget: (target: SelectionTarget) => void;
  onAddTarget: (target: SelectionTarget) => void;
  onQuickAddTarget: (target: SelectionTarget) => void;
}

export function TonnetzGrid({
  lattice,
  selection,
  steps,
  playingStepIndex,
  shiftHeld,
  onReplaceTarget,
  onToggleTarget,
  onAddTarget,
  onQuickAddTarget,
}: TonnetzGridProps) {
  const activeTouchPointers = useRef<Set<number>>(new Set());
  const spaceShiftRef = useRef(false);

  useEffect(() => {
    const clearPointer = (event: globalThis.PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      activeTouchPointers.current.delete(event.pointerId);
    };
    const clearAllPointers = () => {
      activeTouchPointers.current.clear();
      spaceShiftRef.current = false;
    };

    window.addEventListener('pointerup', clearPointer);
    window.addEventListener('pointercancel', clearPointer);
    window.addEventListener('blur', clearAllPointers);
    return () => {
      window.removeEventListener('pointerup', clearPointer);
      window.removeEventListener('pointercancel', clearPointer);
      window.removeEventListener('blur', clearAllPointers);
    };
  }, []);

  const selectedKeys = useMemo(() => new Set(selection.map(targetKey)), [selection]);
  const bassAnchorKey = selection.length > 1 ? targetKey(selection[0]) : null;
  const bassRootNodeId =
    selection.length > 1 ? nodeId(selection[0].u, selection[0].v) : null;

  const playingKeys = useMemo(() => {
    if (playingStepIndex === null || !steps[playingStepIndex]) {
      return new Set<string>();
    }
    return new Set(steps[playingStepIndex].targets.map(targetKey));
  }, [playingStepIndex, steps]);

  const pathPoints = useMemo(() => {
    return steps
      .map((step, index) => {
        const centroid = getTargetsCentroid(step.targets, lattice);
        return centroid ? { index, stepId: step.id, ...centroid } : null;
      })
      .filter((pt): pt is { index: number; stepId: string; x: number; y: number } => pt !== null);
  }, [steps, lattice]);

  const handlePointerDown = (event: PointerEvent<SVGElement>, target: SelectionTarget) => {
    if (event.pointerType === 'mouse') {
      if (event.button !== 0) return;
      if (event.shiftKey) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
      return;
    }

    // Touch or pen: multitouch gesture layering with latch on release
    event.preventDefault();
    activeTouchPointers.current.delete(event.pointerId);
    const isFirstTouch = activeTouchPointers.current.size === 0;
    activeTouchPointers.current.add(event.pointerId);
    if (isFirstTouch) onReplaceTarget(target);
    else onAddTarget(target);
  };

  const handleDoubleClick = (event: MouseEvent<SVGElement>, target: SelectionTarget) => {
    if (event.shiftKey) return;
    onQuickAddTarget(target);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGElement>, target: SelectionTarget) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.shiftKey) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
    } else if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        spaceShiftRef.current = event.shiftKey;
      }
    }
  };

  const handleKeyUp = (event: KeyboardEvent<SVGElement>, target: SelectionTarget) => {
    if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      const withShift = event.shiftKey || spaceShiftRef.current;
      spaceShiftRef.current = false;
      if (withShift) {
        onToggleTarget(target);
      } else {
        onReplaceTarget(target);
      }
    }
  };

  const { minX, minY, width, height } = lattice.viewBox;

  return (
    <div className={`tonnetz-stage ${shiftHeld ? 'is-shift-held' : ''}`}>
      <svg
        className="tonnetz-svg"
        viewBox={`${minX} ${minY} ${width} ${height}`}
        style={{ touchAction: 'none', minWidth: '440px' }}
        role="group"
        aria-label="Interactive Tonnetz harmonic lattice"
        onBlur={() => {
          spaceShiftRef.current = false;
        }}
      >
        {/* Triangles layer */}
        <g className="tonnetz-triangles">
          {lattice.triangles.map((tri) => {
            const target: SelectionTarget = {
              kind: 'triangle',
              u: tri.u,
              v: tri.v,
              quality: tri.quality,
            };
            const isSelected = selectedKeys.has(tri.id);
            const isBassAnchor = bassAnchorKey === tri.id;
            const isPlaying = playingKeys.has(tri.id);
            const points = tri.vertices.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
            const noteList = tri.pitchClasses.map((pc) => PITCH_NAMES[pc]).join(', ');
            const qualityName = tri.quality === 'M' ? 'major' : 'minor';

            return (
              <g
                key={tri.id}
                data-testid={tri.id}
                className={[
                  'tonnetz-triangle',
                  tri.quality === 'M' ? 'is-major' : 'is-minor',
                  isSelected ? 'is-selected' : '',
                  isBassAnchor ? 'is-bass-anchor' : '',
                  isPlaying ? 'is-playing' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${PITCH_NAMES[tri.rootPc]} ${qualityName} triad (${noteList})`}
                onPointerDown={(e) => handlePointerDown(e, target)}
                onDoubleClick={(e) => handleDoubleClick(e, target)}
                onKeyDown={(e) => handleKeyDown(e, target)}
                onKeyUp={(e) => handleKeyUp(e, target)}
              >
                <polygon points={points} />
                <text
                  x={tri.centroid.x}
                  y={tri.centroid.y + (tri.quality === 'M' ? 5 : -1)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="triangle-label"
                  aria-hidden="true"
                  pointerEvents="none"
                >
                  {tri.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Harmonic path overlay */}
        {pathPoints.length > 0 && (
          <g className="tonnetz-path" aria-hidden="true" pointerEvents="none">
            {pathPoints.length > 1 && (
              <polyline
                className="harmonic-path-line"
                points={pathPoints.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')}
              />
            )}
            {pathPoints.map((pt) => {
              const isActiveStep = playingStepIndex === pt.index;
              return (
                <g
                  key={pt.stepId}
                  transform={`translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                  className={`path-badge ${isActiveStep ? 'is-playing' : ''}`}
                >
                  <circle r={11} />
                  <text textAnchor="middle" dominantBaseline="central">
                    {pt.index + 1}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Nodes layer (rendered on top for crisp vertex targeting) */}
        <g className="tonnetz-nodes">
          {lattice.nodes.map((node) => {
            const target: SelectionTarget = { kind: 'node', u: node.u, v: node.v };
            const isSelected = selectedKeys.has(node.id);
            const isBassAnchor = bassAnchorKey === node.id;
            const isBassRoot = bassRootNodeId === node.id;
            const isPlaying = playingKeys.has(node.id);
            const isOrigin = node.u === 0 && node.v === 0;

            return (
              <g
                key={node.id}
                data-testid={node.id}
                transform={`translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})`}
                className={[
                  'tonnetz-node',
                  isOrigin ? 'is-origin' : '',
                  isSelected ? 'is-selected' : '',
                  isBassAnchor ? 'is-bass-anchor' : '',
                  isBassRoot ? 'is-bass-root' : '',
                  isPlaying ? 'is-playing' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`Note ${node.name}`}
                onPointerDown={(e) => handlePointerDown(e, target)}
                onDoubleClick={(e) => handleDoubleClick(e, target)}
                onKeyDown={(e) => handleKeyDown(e, target)}
                onKeyUp={(e) => handleKeyUp(e, target)}
              >
                <circle className="tonnetz-node-hit" r={22} fill="transparent" stroke="none" />
                {isBassRoot && (
                  <circle
                    className="tonnetz-bass-ring"
                    r={20}
                    fill="none"
                    pointerEvents="none"
                    aria-hidden="true"
                  />
                )}
                <circle className="tonnetz-node-dot" r={16} />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  aria-hidden="true"
                  pointerEvents="none"
                >
                  {node.name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
