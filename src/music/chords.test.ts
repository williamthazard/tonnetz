import { describe, expect, it } from 'vitest';
import { describeTargets, identifyChord } from './chords';

describe('chord recognition', () => {
  it('identifies single notes and dyads', () => {
    expect(identifyChord([0]).label).toBe('C');
    expect(identifyChord([0, 7], 0).label).toBe('C5');
    expect(identifyChord([0, 4], 0).label).toBe('C + E');
    expect(identifyChord([]).label).toBe('—');
  });

  it('identifies standard triads', () => {
    expect(identifyChord([0, 4, 7]).label).toBe('C');
    expect(identifyChord([0, 3, 7]).label).toBe('Cm');
    expect(identifyChord([0, 3, 6]).label).toBe('Cdim');
    expect(identifyChord([0, 4, 8], 0).label).toBe('Caug');
    expect(identifyChord([0, 2, 7], 0).label).toBe('Csus2');
    expect(identifyChord([0, 5, 7], 0).label).toBe('Csus4');
  });

  it('identifies paired-triangle 7th, 6th, and 9th chords with root preference', () => {
    // C major + E minor = Cmaj7
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        { kind: 'triangle', u: 0, v: 1, quality: 'm' },
      ]).label
    ).toBe('Cmaj7');

    // C minor + Eb major = Cm7
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'm' },
        { kind: 'triangle', u: 1, v: -1, quality: 'M' },
      ]).label
    ).toBe('Cm7');

    // G major + F node = G7
    expect(
      describeTargets([
        { kind: 'triangle', u: 1, v: 0, quality: 'M' },
        { kind: 'node', u: 3, v: -1 },
      ]).label
    ).toBe('G7');

    // Ambiguous {A, C, E, G}: Am first -> Am7, C first -> C6, no preference -> Am7
    expect(identifyChord([0, 4, 7, 9], 9).label).toBe('Am7');
    expect(identifyChord([0, 4, 7, 9], 0).label).toBe('C6');
    expect(identifyChord([0, 4, 7, 9], null).label).toBe('Am7');

    // C major + G major = Cmaj9
    expect(
      describeTargets([
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        { kind: 'triangle', u: 1, v: 0, quality: 'M' },
      ]).label
    ).toBe('Cmaj9');

    // Other 4-note qualities
    expect(identifyChord([0, 3, 7, 11], 0).label).toBe('Cm(maj7)');
    expect(identifyChord([11, 2, 5, 9], 11).label).toBe('Bm7b5');
    expect(identifyChord([0, 3, 6, 9], 0).label).toBe('Cdim7');
    expect(identifyChord([0, 2, 4, 7], 0).label).toBe('Cadd9');
  });

  it('falls back to dot-separated note names for custom clusters', () => {
    const result = identifyChord([0, 1, 6, 7], 0);
    expect(result.label).toBe('C · C# · F# · G');
    expect(result.root).toBe(0);
    expect(result.bass).toBe(0);
    expect(result.noteNames).toEqual(['C', 'C#', 'F#', 'G']);
  });

  it('names inverted multi-triangle selections with slash bass and bass-ordered noteNames', () => {
    const cmaj7OverE = describeTargets([
      { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em first
      { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C second
    ]);
    expect(cmaj7OverE.label).toBe('Cmaj7/E');
    expect(cmaj7OverE.root).toBe(0);
    expect(cmaj7OverE.bass).toBe(4);
    expect(cmaj7OverE.noteNames).toEqual(['E', 'G', 'B', 'C']);

    const cmaj9OverG = describeTargets([
      { kind: 'triangle', u: 1, v: 0, quality: 'M' }, // G first
      { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C second
    ]);
    expect(cmaj9OverG.label).toBe('Cmaj9/G');
    expect(cmaj9OverG.root).toBe(0);
    expect(cmaj9OverG.bass).toBe(7);

    const g7OverF = describeTargets([
      { kind: 'node', u: 3, v: -1 }, // F node first
      { kind: 'triangle', u: 1, v: 0, quality: 'M' }, // G second
    ]);
    expect(g7OverF.label).toBe('G7/F');
    expect(g7OverF.root).toBe(7);
    expect(g7OverF.bass).toBe(5);
  });

  it('transposes chord labels, roots, and slash basses when transpose is supplied', () => {
    const gMaj7 = describeTargets(
      [
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
        { kind: 'triangle', u: 0, v: 1, quality: 'm' },
      ],
      7
    );
    expect(gMaj7.label).toBe('Gmaj7');
    expect(gMaj7.root).toBe(7);
    expect(gMaj7.bass).toBe(7);
    expect(gMaj7.noteNames).toEqual(['G', 'B', 'D', 'F#']);

    const gMaj7OverB = describeTargets(
      [
        { kind: 'triangle', u: 0, v: 1, quality: 'm' },
        { kind: 'triangle', u: 0, v: 0, quality: 'M' },
      ],
      7
    );
    expect(gMaj7OverB.label).toBe('Gmaj7/B');
    expect(gMaj7OverB.root).toBe(7);
    expect(gMaj7OverB.bass).toBe(11);
    expect(gMaj7OverB.noteNames).toEqual(['B', 'D', 'F#', 'G']);
  });
});
