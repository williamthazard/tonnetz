import { describe, expect, it } from 'vitest';
import { describeTargets } from './chords';
import { STARTER_PRESETS, cloneProgression } from './presets';
import { buildTonnetzLattice, isValidTarget } from './tonnetz';

describe('starter presets', () => {
  it('contains 4 valid presets whose targets all exist on the Tonnetz lattice', () => {
    const lattice = buildTonnetzLattice();
    expect(STARTER_PRESETS).toHaveLength(4);

    for (const preset of STARTER_PRESETS) {
      expect(preset.steps.length).toBeGreaterThanOrEqual(4);
      for (const step of preset.steps) {
        expect(step.targets.length).toBeGreaterThanOrEqual(1);
        for (const target of step.targets) {
          expect(isValidTarget(target, lattice)).toBe(true);
        }
      }
    }
  });

  it('produces expected chord labels for Jazz ii-V-I and Dreamy Maj7 presets', () => {
    const jazz = STARTER_PRESETS[0];
    expect(jazz.steps.map((s) => describeTargets(s.targets).label)).toEqual([
      'Dm7',
      'G7',
      'Cmaj7',
      'Am7',
    ]);

    const dreamy = STARTER_PRESETS[2];
    expect(dreamy.steps.map((s) => describeTargets(s.targets).label)).toEqual([
      'Cmaj7',
      'Fmaj7',
      'Em7',
      'Am7',
    ]);
  });

  it('clones progressions deeply without mutating the source', () => {
    const cloned = cloneProgression(STARTER_PRESETS[0], 'custom-1');
    cloned.steps[0].beats = 4;
    expect(STARTER_PRESETS[0].steps[0].beats).not.toBe(4);
    expect(cloned.id).toBe('custom-1');
    expect(cloned.isPreset).toBe(false);
  });
});
