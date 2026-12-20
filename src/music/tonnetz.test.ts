import { describe, expect, it } from 'vitest';
import {
  PITCH_NAMES,
  buildTonnetzLattice,
  getTargetPitchClasses,
  getTargetRootPc,
  getTargetsCentroid,
  getTargetsPitchClasses,
  isValidTarget,
  melodyTransposeShift,
  midiToFreq,
  midiToNoteName,
  nodeId,
  normalizeTranspose,
  pitchClassAt,
  targetKey,
  triangleId,
  voiceChord,
  voiceMelodyNote,
} from './tonnetz';

describe('tonnetz geometry and voicing', () => {
  it('computes axial pitch classes mod 12 with C at origin', () => {
    expect(pitchClassAt(0, 0)).toBe(0); // C
    expect(pitchClassAt(1, 0)).toBe(7); // G (+P5)
    expect(pitchClassAt(0, 1)).toBe(4); // E (+M3)
    expect(pitchClassAt(1, -1)).toBe(3); // Eb (+m3)
    expect(pitchClassAt(-1, 0)).toBe(5); // F
    expect(pitchClassAt(-1, 1)).toBe(9); // A
    expect(PITCH_NAMES[pitchClassAt(-2, 1)]).toBe('D');
  });

  it('builds a symmetric 37-node, 52-triangle lattice covering all 12 pitch classes and 24 triads', () => {
    const lattice = buildTonnetzLattice();
    expect(lattice.nodes).toHaveLength(37);
    expect(lattice.triangles).toHaveLength(52);

    const majors = lattice.triangles.filter((t) => t.quality === 'M');
    const minors = lattice.triangles.filter((t) => t.quality === 'm');
    expect(majors).toHaveLength(26);
    expect(minors).toHaveLength(26);

    const uniqueNodePcs = new Set(lattice.nodes.map((n) => n.pc));
    expect(uniqueNodePcs.size).toBe(12);

    const uniqueMajorRoots = new Set(majors.map((t) => t.rootPc));
    const uniqueMinorRoots = new Set(minors.map((t) => t.rootPc));
    expect(uniqueMajorRoots.size).toBe(12);
    expect(uniqueMinorRoots.size).toBe(12);

    const cMajor = lattice.triangleById.get(triangleId(0, 0, 'M'));
    expect(cMajor).toBeDefined();
    expect(cMajor?.label).toBe('C');
    expect(cMajor?.pitchClasses).toEqual([0, 4, 7]);

    const cMinor = lattice.triangleById.get(triangleId(0, 0, 'm'));
    expect(cMinor).toBeDefined();
    expect(cMinor?.label).toBe('Cm');
    expect(cMinor?.pitchClasses).toEqual([0, 3, 7]);

    const eMinor = lattice.triangleById.get(triangleId(0, 1, 'm'));
    expect(eMinor?.label).toBe('Em');
    expect(eMinor?.pitchClasses).toEqual([4, 7, 11]);
  });

  it('deduplicates pitch classes across combined triangles and nodes', () => {
    const pcs = getTargetsPitchClasses([
      { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C, E, G
      { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // E, G, B
    ]);
    expect(pcs).toEqual([0, 4, 7, 11]);

    expect(getTargetPitchClasses({ kind: 'node', u: 0, v: 0 })).toEqual([0]);
    expect(targetKey({ kind: 'node', u: -1, v: 0 })).toBe(nodeId(-1, 0));
  });

  it('computes averaged centroid and validates targets against the lattice', () => {
    const lattice = buildTonnetzLattice();
    const cMaj = { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const };
    const eMin = { kind: 'triangle' as const, u: 0, v: 1, quality: 'm' as const };
    const c1 = lattice.triangleById.get(triangleId(0, 0, 'M'))!.centroid;
    const c2 = lattice.triangleById.get(triangleId(0, 1, 'm'))!.centroid;

    const avg = getTargetsCentroid([cMaj, eMin], lattice);
    expect(avg).not.toBeNull();
    expect(avg!.x).toBeCloseTo((c1.x + c2.x) / 2, 6);
    expect(avg!.y).toBeCloseTo((c1.y + c2.y) / 2, 6);

    expect(isValidTarget(cMaj, lattice)).toBe(true);
    expect(isValidTarget({ kind: 'node', u: 99, v: 99 }, lattice)).toBe(false);
    expect(getTargetsCentroid([], lattice)).toBeNull();
  });

  it('voices chords compactly in [F3..E4] anchor band with octave offset and accurate frequency', () => {
    // C major 7: C4(60), E4(64), G4(67), B4(71)
    expect(voiceChord([0, 4, 7, 11], 0, 0)).toEqual([60, 64, 67, 71]);
    // A minor 7: A3(57), C4(60), E4(64), G4(67)
    expect(voiceChord([9, 0, 4, 7], 9, 0)).toEqual([57, 60, 64, 67]);
    // Octave shift +1 and -1
    expect(voiceChord([0, 4, 7], 0, 1)).toEqual([72, 76, 79]);
    expect(voiceChord([0, 4, 7], 0, -1)).toEqual([48, 52, 55]);
    // Deduplication and empty input
    expect(voiceChord([0, 0, 4, 7, 4], 0, 0)).toEqual([60, 64, 67]);
    expect(voiceChord([], null, 0)).toEqual([]);

    // A4 = 440 Hz, C4 ≈ 261.6256 Hz
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(60)).toBeCloseTo(261.625565, 4);

    expect(midiToNoteName(53)).toBe('F3');
    expect(midiToNoteName(57)).toBe('A3');
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(64)).toBe('E4');
    expect(midiToNoteName(72)).toBe('C5');
  });

  it('centers the lattice on any key transpose without altering 37-node / 52-triangle geometry', () => {
    const cLattice = buildTonnetzLattice(0);
    const gLattice = buildTonnetzLattice(7);

    expect(gLattice.nodes).toHaveLength(37);
    expect(gLattice.triangles).toHaveLength(52);
    expect(gLattice.viewBox).toEqual(cLattice.viewBox);

    expect(gLattice.nodeById.get(nodeId(0, 0))).toMatchObject({ pc: 7, name: 'G' });
    expect(gLattice.nodeById.get(nodeId(1, 0))).toMatchObject({ pc: 2, name: 'D' });
    expect(gLattice.nodeById.get(nodeId(0, 1))).toMatchObject({ pc: 11, name: 'B' });

    const gMajor = gLattice.triangleById.get(triangleId(0, 0, 'M'));
    expect(gMajor?.label).toBe('G');
    expect(gMajor?.pitchClasses).toEqual([7, 11, 2]);

    expect(new Set(gLattice.nodes.map((n) => n.pc)).size).toBe(12);
    expect(new Set(gLattice.triangles.filter((t) => t.quality === 'M').map((t) => t.rootPc)).size).toBe(12);
    expect(new Set(gLattice.triangles.filter((t) => t.quality === 'm').map((t) => t.rootPc)).size).toBe(12);

    // Geometry coordinates remain undistorted across keys
    for (let i = 0; i < cLattice.nodes.length; i++) {
      expect(gLattice.nodes[i].x).toBe(cLattice.nodes[i].x);
      expect(gLattice.nodes[i].y).toBe(cLattice.nodes[i].y);
    }

    // Handles negative, out-of-range, non-integer, and non-finite transpose values cleanly
    expect(normalizeTranspose(-5)).toBe(7);
    expect(normalizeTranspose(19)).toBe(7);
    expect(normalizeTranspose(7.2)).toBe(7);
    expect(normalizeTranspose(Number.NaN)).toBe(0);
    expect(pitchClassAt(0, 0, -5)).toBe(7);
    expect(pitchClassAt(0, 0, 19)).toBe(7);
    expect(buildTonnetzLattice(-5).nodeById.get(nodeId(0, 0))?.name).toBe('G');
  });

  it('maintains exact chord-to-melody interval invariance across all 12 keys', () => {
    expect(melodyTransposeShift(0)).toBe(0);
    expect(melodyTransposeShift(4)).toBe(4);
    expect(melodyTransposeShift(5)).toBe(-7);
    expect(melodyTransposeShift(7)).toBe(-5);
    expect(melodyTransposeShift(-5)).toBe(-5);
    expect(melodyTransposeShift(19)).toBe(-5);

    const targets = [
      { kind: 'triangle' as const, u: 0, v: 0, quality: 'M' as const },
      { kind: 'triangle' as const, u: 0, v: 1, quality: 'm' as const },
    ];

    for (let transpose = 0; transpose < 12; transpose++) {
      const pcs = getTargetsPitchClasses(targets, transpose);
      const rootPc = getTargetRootPc(targets[0], transpose);
      const chordBass = voiceChord(pcs, rootPc, 0)[0];

      expect(voiceMelodyNote(72, transpose, 0) - chordBass).toBe(12);
      expect(voiceMelodyNote(64, transpose, 0) - chordBass).toBe(4);
    }

    expect(voiceMelodyNote(72, 7, 0)).toBe(67);
    expect(voiceMelodyNote(72, 7, 1)).toBe(79);
    expect(voiceMelodyNote(127, 4, 1)).toBe(127);
    expect(voiceMelodyNote(0, 7, -1)).toBe(0);
  });
});
