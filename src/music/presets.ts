import type { Progression } from './types';

export const STARTER_PRESETS: readonly Progression[] = [
  {
    id: 'preset-jazz-ii-v-i',
    name: 'Jazz ii–V–I (7ths)',
    bpm: 96,
    octave: 0,
    isPreset: true,
    steps: [
      {
        id: 'jazz-1',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -2, v: 1, quality: 'm' }, // Dm
          { kind: 'triangle', u: -1, v: 0, quality: 'M' }, // F  -> Dm7
        ],
      },
      {
        id: 'jazz-2',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 1, v: 0, quality: 'M' }, // G
          { kind: 'node', u: 3, v: -1 }, // F -> G7
        ],
      },
      {
        id: 'jazz-3',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C
          { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em -> Cmaj7
        ],
      },
      {
        id: 'jazz-4',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -1, v: 1, quality: 'm' }, // Am
          { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C -> Am7
        ],
      },
    ],
  },
  {
    id: 'preset-pop-axis',
    name: 'Pop I–V–vi–IV',
    bpm: 112,
    octave: 0,
    isPreset: true,
    steps: [
      { id: 'pop-1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
      { id: 'pop-2', beats: 2, targets: [{ kind: 'triangle', u: 1, v: 0, quality: 'M' }] }, // G
      { id: 'pop-3', beats: 2, targets: [{ kind: 'triangle', u: -1, v: 1, quality: 'm' }] }, // Am
      { id: 'pop-4', beats: 2, targets: [{ kind: 'triangle', u: -1, v: 0, quality: 'M' }] }, // F
    ],
  },
  {
    id: 'preset-dreamy-maj7',
    name: 'Dreamy Maj7 Drift',
    bpm: 84,
    octave: 0,
    isPreset: true,
    steps: [
      {
        id: 'dream-1',
        beats: 4,
        targets: [
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
        ],
      },
      {
        id: 'dream-2',
        beats: 4,
        targets: [
          { kind: 'triangle', u: -1, v: 0, quality: 'M' },
          { kind: 'triangle', u: -1, v: 1, quality: 'm' },
        ],
      },
      {
        id: 'dream-3',
        beats: 2,
        targets: [
          { kind: 'triangle', u: 0, v: 1, quality: 'm' },
          { kind: 'triangle', u: 1, v: 0, quality: 'M' },
        ],
      },
      {
        id: 'dream-4',
        beats: 2,
        targets: [
          { kind: 'triangle', u: -1, v: 1, quality: 'm' },
          { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        ],
      },
    ],
  },
  {
    id: 'preset-hexatonic',
    name: 'Neo-Riemannian Hexatonic',
    bpm: 92,
    octave: 0,
    isPreset: true,
    steps: [
      { id: 'hex-1', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }] }, // C
      { id: 'hex-2', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'm' }] }, // Cm
      { id: 'hex-3', beats: 2, targets: [{ kind: 'triangle', u: 0, v: -1, quality: 'M' }] }, // Ab
      { id: 'hex-4', beats: 2, targets: [{ kind: 'triangle', u: 0, v: -1, quality: 'm' }] }, // Abm
      { id: 'hex-5', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'M' }] }, // E
      { id: 'hex-6', beats: 2, targets: [{ kind: 'triangle', u: 0, v: 1, quality: 'm' }] }, // Em
    ],
  },
];

export function cloneProgression(progression: Progression, newId?: string): Progression {
  return {
    id: newId ?? progression.id,
    name: progression.name,
    bpm: progression.bpm,
    octave: progression.octave,
    isPreset: false,
    steps: progression.steps.map((step, index) => ({
      id: `${newId ?? progression.id}-s${index}-${Math.random().toString(36).slice(2, 6)}`,
      beats: step.beats,
      targets: step.targets.map((t) => ({ ...t })),
    })),
  };
}
