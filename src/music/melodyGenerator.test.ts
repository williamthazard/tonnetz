import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRandomMelodySeed, generateMelodyForProgression } from './melodyGenerator';
import { beatToTick16, getTotalBeats } from './noteEvents';
import { STARTER_PRESETS } from './presets';
import { getTargetRootPc, getTargetsPitchClasses, normalizePc } from './tonnetz';
import type { MelodyNote, MelodyStyle, Progression } from './types';

const ALL_STYLES: readonly MelodyStyle[] = ['lyrical', 'arpeggio', 'syncopated', 'counterline'];

const FRACTIONAL_PROGRESSION: Progression = {
  id: 'frac-prog',
  name: 'Fractional Mixed',
  bpm: 108,
  octave: 0,
  transpose: 7, // test that base-C output remains aligned regardless of transpose
  steps: [
    {
      id: 'f1',
      beats: 0.75,
      targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], // C
    },
    {
      id: 'f2',
      beats: 1.25,
      targets: [
        { kind: 'triangle', u: -1, v: 1, quality: 'm' }, // Am
        { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // Am7
      ],
    },
    {
      id: 'f3',
      beats: 3,
      targets: [
        { kind: 'triangle', u: 1, v: 0, quality: 'M' }, // G
        { kind: 'node', u: 3, v: -1 }, // G7
      ],
    },
  ],
};

const SINGLE_AND_CUSTOM_PROGRESSION: Progression = {
  id: 'single-custom',
  name: 'Single & Custom',
  bpm: 100,
  octave: 0,
  steps: [
    {
      id: 'sc1',
      beats: 1.5,
      targets: [{ kind: 'node', u: 0, v: 0 }], // Single note C
    },
    {
      id: 'sc2',
      beats: 2,
      targets: [
        { kind: 'node', u: 0, v: 0 }, // C
        { kind: 'node', u: 1, v: 1 }, // B? Wait: 7*1 + 4*1 = 11 (B)
        { kind: 'node', u: -1, v: -1 }, // 7*-1 + 4*-1 = -11 -> 1 (C#)
      ],
    },
    {
      id: 'sc3',
      beats: 1,
      targets: [], // Rest step
    },
    {
      id: 'sc4',
      beats: 2,
      targets: [{ kind: 'triangle', u: -1, v: 0, quality: 'M' }], // F
    },
  ],
};

function isExactTick16(beat: number): boolean {
  const scaled = beat * 4;
  return Math.abs(scaled - Math.round(scaled)) < 1e-9;
}

function assertStructuralInvariants(notes: readonly MelodyNote[], progression: Progression): void {
  const totalBeats = getTotalBeats(progression.steps);
  const totalTicks = beatToTick16(totalBeats);

  expect(notes.length).toBeGreaterThan(0);

  const ids = new Set<string>();
  const pitchSpans = new Map<number, Array<{ start: number; end: number }>>();

  for (const note of notes) {
    expect(typeof note.id).toBe('string');
    expect(note.id.length).toBeGreaterThan(0);
    expect(ids.has(note.id)).toBe(false);
    ids.add(note.id);

    expect(isExactTick16(note.startBeat)).toBe(true);
    expect(isExactTick16(note.durationBeats)).toBe(true);
    expect(note.startBeat).toBeGreaterThanOrEqual(0);
    expect(note.startBeat).toBeLessThan(totalBeats);
    expect(note.durationBeats).toBeGreaterThanOrEqual(0.25);
    expect(note.startBeat + note.durationBeats).toBeLessThanOrEqual(totalBeats + 1e-9);

    expect(Number.isInteger(note.midi)).toBe(true);
    expect(note.midi).toBeGreaterThanOrEqual(0);
    expect(note.midi).toBeLessThanOrEqual(127);

    const startTick = beatToTick16(note.startBeat);
    const durTick = beatToTick16(note.durationBeats);
    expect(startTick).toBeGreaterThanOrEqual(0);
    expect(startTick + durTick).toBeLessThanOrEqual(totalTicks);

    const spans = pitchSpans.get(note.midi) ?? [];
    for (const span of spans) {
      const overlaps = startTick < span.end && startTick + durTick > span.start;
      expect(overlaps).toBe(false);
    }
    spans.push({ start: startTick, end: startTick + durTick });
    pitchSpans.set(note.midi, spans);
  }
}

function assertChordDownbeatAndStyleInvariants(
  notes: readonly MelodyNote[],
  progression: Progression,
  style: MelodyStyle
): void {
  let cursorTick = 0;

  for (const step of progression.steps) {
    const durTicks = beatToTick16(step.beats);
    if (step.targets.length > 0 && durTicks > 0) {
      const chordPcs = getTargetsPitchClasses(step.targets, 0);
      const bassRootPc = getTargetRootPc(step.targets[0], 0);
      const downbeatNotes = notes.filter((n) => beatToTick16(n.startBeat) === cursorTick);

      if (style === 'lyrical' || style === 'arpeggio' || style === 'counterline') {
        expect(downbeatNotes.length).toBeGreaterThan(0);
        for (const n of downbeatNotes) {
          expect(chordPcs).toContain(normalizePc(n.midi));
        }
      }

      if (style === 'counterline') {
        expect(downbeatNotes.length).toBeGreaterThan(0);
        const opensOnBassOrChord = downbeatNotes.some(
          (n) => normalizePc(n.midi) === bassRootPc || chordPcs.includes(normalizePc(n.midi))
        );
        expect(opensOnBassOrChord).toBe(true);
        // Primary counterline downbeat tracks bass/root anchor
        expect(normalizePc(downbeatNotes[0].midi)).toBe(bassRootPc);
      }
    }
    cursorTick += durTicks;
  }

  if (style === 'counterline') {
    for (const n of notes) {
      expect(n.midi).toBeLessThanOrEqual(67);
      expect(n.midi).toBeGreaterThanOrEqual(48);
    }
  }
}

describe('generateMelodyForProgression', () => {
  it('satisfies structural and musical invariants across all 4 styles on standard, fractional, and single/custom progressions', () => {
    const progressions = [STARTER_PRESETS[0], FRACTIONAL_PROGRESSION, SINGLE_AND_CUSTOM_PROGRESSION];

    for (const prog of progressions) {
      for (const style of ALL_STYLES) {
        const notes = generateMelodyForProgression(prog, style, 1);
        assertStructuralInvariants(notes, prog);
        assertChordDownbeatAndStyleInvariants(notes, prog, style);
      }
    }
  });

  it('is deterministic per (progression, style, seed) and varies between seed=1 and seed=2', () => {
    for (const style of ALL_STYLES) {
      const run1A = generateMelodyForProgression(STARTER_PRESETS[0], style, 1);
      const run1B = generateMelodyForProgression(STARTER_PRESETS[0], style, 1);
      const run2 = generateMelodyForProgression(STARTER_PRESETS[0], style, 2);

      expect(run1A).toEqual(run1B);

      const sig1 = run1A.map((n) => `${n.startBeat}:${n.durationBeats}:${n.midi}`);
      const sig2 = run2.map((n) => `${n.startBeat}:${n.durationBeats}:${n.midi}`);
      expect(sig1).not.toEqual(sig2);
    }
  });

  it('exhibits distinct register and rhythmic traits across the 4 styles', () => {
    const lyrical = generateMelodyForProgression(STARTER_PRESETS[0], 'lyrical', 1);
    const arpeggio = generateMelodyForProgression(STARTER_PRESETS[0], 'arpeggio', 1);
    const syncopated = generateMelodyForProgression(STARTER_PRESETS[0], 'syncopated', 1);
    const counterline = generateMelodyForProgression(STARTER_PRESETS[0], 'counterline', 1);

    const avgMidi = (arr: readonly MelodyNote[]) =>
      arr.reduce((sum, n) => sum + n.midi, 0) / arr.length;

    // Counterline sits distinctly lower than treble styles
    expect(avgMidi(counterline)).toBeLessThan(avgMidi(lyrical));
    expect(avgMidi(counterline)).toBeLessThan(avgMidi(arpeggio));
    expect(Math.max(...counterline.map((n) => n.midi))).toBeLessThanOrEqual(67);

    // Arpeggio has higher rhythmic density than counterline
    expect(arpeggio.length).toBeGreaterThan(counterline.length);

    // Syncopated uses off-beat subdivisions (non-integer beat starts or dotted 0.75b lengths)
    const hasSyncopation = syncopated.some(
      (n) =>
        beatToTick16(n.startBeat) % 4 !== 0 ||
        beatToTick16(n.durationBeats) === 3
    );
    expect(hasSyncopation).toBe(true);
  });

  it('returns empty array cleanly for empty progressions and all-rest progressions', () => {
    const emptyProg: Progression = {
      id: 'empty',
      name: 'Empty',
      bpm: 100,
      octave: 0,
      steps: [],
    };
    const restOnlyProg: Progression = {
      id: 'rest-only',
      name: 'Rest Only',
      bpm: 100,
      octave: 0,
      steps: [{ id: 'r1', beats: 2, targets: [] }],
    };

    for (const style of ALL_STYLES) {
      expect(generateMelodyForProgression(emptyProg, style, 1)).toEqual([]);
      expect(generateMelodyForProgression(restOnlyProg, style, 1)).toEqual([]);
    }
  });
});

describe('createRandomMelodySeed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns positive 31-bit integer seeds in [1..0x7fffffff], varies on fresh calls, and never repeats previousSeed', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_123);
    let draw = 0;
    const sequence = [0.11, 0.73, 0.42, 0.19, 0.87, 0.05];
    vi.spyOn(Math, 'random').mockImplementation(() => {
      const val = sequence[draw % sequence.length];
      draw += 1;
      return val;
    });

    const first = createRandomMelodySeed();
    const second = createRandomMelodySeed(first);
    expect(Number.isInteger(first)).toBe(true);
    expect(first).toBeGreaterThanOrEqual(1);
    expect(first).toBeLessThanOrEqual(0x7fffffff);
    expect(Number.isInteger(second)).toBe(true);
    expect(second).toBeGreaterThanOrEqual(1);
    expect(second).toBeLessThanOrEqual(0x7fffffff);
    expect(second).not.toBe(first);

    // Identical RNG inputs passed previousSeed = candidate must still shift away cleanly
    vi.restoreAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_555);
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const same = createRandomMelodySeed();
    const nudged = createRandomMelodySeed(same);
    expect(nudged).not.toBe(same);
    expect(nudged).toBeGreaterThanOrEqual(1);
    expect(nudged).toBeLessThanOrEqual(0x7fffffff);
  });
});
