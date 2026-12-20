import { describe, expect, it } from 'vitest';
import {
  adjustMelodyForStepDuplicate,
  adjustMelodyForStepMove,
  adjustMelodyForStepRemove,
  adjustMelodyForStepResize,
  getChordContextAtBeat,
  removeMelodyNote,
  sanitizeMelodyNotes,
  setMelodyNoteDuration,
  toggleOrAddMelodyNote,
} from './melody';
import { beatToTick16 } from './noteEvents';
import type { MelodyNote, ProgressionStep } from './types';

const cTriadStep: ProgressionStep = {
  id: 's-c',
  beats: 0.75,
  targets: [{ kind: 'triangle', u: 0, v: 0, quality: 'M' }], // C E G
};

const am7Step: ProgressionStep = {
  id: 's-am7',
  beats: 1.25,
  targets: [
    { kind: 'triangle', u: -1, v: 1, quality: 'm' }, // Am
    { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C -> Am7
  ],
};

const cmaj7OverEStep: ProgressionStep = {
  id: 's-cmaj7-e',
  beats: 2,
  targets: [
    { kind: 'triangle', u: 0, v: 1, quality: 'm' }, // Em bass anchor
    { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C
  ],
};

const restStep: ProgressionStep = {
  id: 's-rest',
  beats: 1,
  targets: [],
};

function assertNoSamePitchOverlap(notes: readonly MelodyNote[]): void {
  const byPitch: Record<number, Array<{ start: number; end: number }>> = {};
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const start = beatToTick16(n.startBeat);
    const dur = beatToTick16(n.durationBeats);
    expect(dur).toBeGreaterThanOrEqual(1);
    const list = byPitch[n.midi] || [];
    for (let j = 0; j < list.length; j++) {
      const existing = list[j];
      const overlaps = start < existing.end && start + dur > existing.start;
      expect(overlaps).toBe(false);
    }
    list.push({ start, end: start + dur });
    byPitch[n.midi] = list;
  }
}

describe('sanitizeMelodyNotes', () => {
  it('aligns jittered values to 0.25 grid, drops out-of-range notes, trims boundary durations, and clamps MIDI/velocity', () => {
    const raw: MelodyNote[] = [
      { id: 'neg', startBeat: -0.25, durationBeats: 0.5, midi: 60 },
      { id: 'slightly-neg', startBeat: -0.05, durationBeats: 0.5, midi: 60 },
      { id: 'at-end', startBeat: 4, durationBeats: 0.5, midi: 64 },
      { id: 'snaps-to-end', startBeat: 3.9, durationBeats: 0.5, midi: 64 },
      { id: 'zero-dur', startBeat: 1, durationBeats: 0, midi: 67 },
      { id: 'jitter', startBeat: 0.1 + 0.2, durationBeats: 0.74, midi: 140, velocity: 200 },
      { id: 'trim-end', startBeat: 3.26, durationBeats: 2, midi: -5, velocity: 0 },
      { id: 'tiny-dur', startBeat: 1.5, durationBeats: 0.1, midi: 72.4 },
    ];

    const sanitized = sanitizeMelodyNotes(raw, 4);

    expect(sanitized).toEqual([
      { id: 'jitter', startBeat: 0.25, durationBeats: 0.75, midi: 127, velocity: 127 },
      { id: 'tiny-dur', startBeat: 1.5, durationBeats: 0.25, midi: 72 },
      { id: 'trim-end', startBeat: 3.25, durationBeats: 0.75, midi: 0, velocity: 1 },
    ]);
    expect('velocity' in sanitized[1]).toBe(false);
  });

  it('removes overlapping same-pitch duplicates cleanly while preserving harmony and back-to-back notes, and sorts deterministically', () => {
    const raw: MelodyNote[] = [
      { id: 'n-later', startBeat: 1, durationBeats: 1, midi: 60 },
      { id: 'n-back2back', startBeat: 2, durationBeats: 0.5, midi: 60 },
      { id: 'n-overlap', startBeat: 0.5, durationBeats: 1, midi: 60 },
      { id: 'n-dup-same-start', startBeat: 0, durationBeats: 1, midi: 60 },
      { id: 'n-base', startBeat: 0, durationBeats: 1.5, midi: 60 },
      { id: 'n-harmony', startBeat: 0, durationBeats: 1.5, midi: 64 },
    ];

    const first = sanitizeMelodyNotes(raw, 4);
    const reversed = sanitizeMelodyNotes([...raw].reverse(), 4);

    expect(first).toEqual(reversed);
    assertNoSamePitchOverlap(first);

    // Harmony (64) at beat 0 and back-to-back note (60) at beat 2 must survive
    expect(first.some((n) => n.midi === 64 && n.startBeat === 0)).toBe(true);
    expect(first.some((n) => n.midi === 60 && n.startBeat === 2)).toBe(true);
    expect(first.filter((n) => n.midi === 60 && n.startBeat === 0)).toHaveLength(1);
  });

  it('returns empty array when totalBeats is <= 0 or non-finite', () => {
    const notes: MelodyNote[] = [{ id: 'm1', startBeat: 0, durationBeats: 1, midi: 60 }];
    expect(sanitizeMelodyNotes(notes, 0)).toEqual([]);
    expect(sanitizeMelodyNotes(notes, -2)).toEqual([]);
    expect(sanitizeMelodyNotes(notes, Number.NaN)).toEqual([]);
  });
});

describe('toggleOrAddMelodyNote, setMelodyNoteDuration, and removeMelodyNote', () => {
  it('inserts, toggles off exact (startBeat, midi), replaces overlapping same-pitch notes, and clamps to totalBeats', () => {
    let melody: MelodyNote[] = [];

    // Insert C5 at beat 0, dur 1.5
    melody = toggleOrAddMelodyNote(melody, 0, 72, 1.5, 4);
    expect(melody).toHaveLength(1);
    expect(melody[0]).toMatchObject({ startBeat: 0, durationBeats: 1.5, midi: 72 });
    const firstId = melody[0].id;
    expect(firstId.length).toBeGreaterThan(0);

    // Harmony note at same beat on different pitch stays distinct
    melody = toggleOrAddMelodyNote(melody, 0, 76, 1, 4);
    expect(melody).toHaveLength(2);

    // Overlapping same-pitch note at beat 0.75 replaces [0, 1.5) cleanly
    melody = toggleOrAddMelodyNote(melody, 0.75, 72, 1, 4);
    expect(melody).toHaveLength(2);
    expect(melody.filter((n) => n.midi === 72)).toHaveLength(1);
    expect(melody.find((n) => n.midi === 72)).toMatchObject({
      startBeat: 0.75,
      durationBeats: 1,
      midi: 72,
    });
    assertNoSamePitchOverlap(melody);

    // Exact (startBeat, midi) toggles off
    melody = toggleOrAddMelodyNote(melody, 0.75, 72, 0.5, 4);
    expect(melody.filter((n) => n.midi === 72)).toHaveLength(0);
    expect(melody).toHaveLength(1);

    // Clamps duration to <= totalBeats - startBeat
    melody = toggleOrAddMelodyNote(melody, 3.25, 67, 2, 4);
    const clamped = melody.find((n) => n.midi === 67);
    expect(clamped).toMatchObject({ startBeat: 3.25, durationBeats: 0.75, midi: 67 });
  });

  it('updates note duration within [0.25, remaining] without leaving overlaps, and removes notes by id', () => {
    const initial: MelodyNote[] = [
      { id: 'a', startBeat: 0, durationBeats: 1, midi: 60 },
      { id: 'b', startBeat: 2, durationBeats: 1, midi: 60 },
      { id: 'c', startBeat: 1, durationBeats: 0.5, midi: 64 },
    ];

    // Extend 'a' over 'b' -> updates duration cleanly without leaving overlaps
    const extended = setMelodyNoteDuration(initial, 'a', 2.5, 4);
    const updatedA = extended.find((n) => n.id === 'a');
    expect(updatedA?.durationBeats).toBe(2.5);
    assertNoSamePitchOverlap(extended);
    expect(extended.some((n) => n.id === 'c')).toBe(true);

    // Floor at 0.25 and cap at remaining (4 - 1 = 3)
    const floored = setMelodyNoteDuration(extended, 'c', 0.05, 4);
    expect(floored.find((n) => n.id === 'c')?.durationBeats).toBe(0.25);

    const capped = setMelodyNoteDuration(floored, 'c', 10, 4);
    expect(capped.find((n) => n.id === 'c')?.durationBeats).toBe(3);

    // Delete by id
    const removed = removeMelodyNote(capped, 'a', 4);
    expect(removed.map((n) => n.id)).toEqual(['c']);
    // Does not mutate input
    expect(initial).toHaveLength(3);
  });
});

describe('getChordContextAtBeat', () => {
  it('returns active stepIndex, transposed and base-C chord identities, pitchClasses, rootPc, and span across fractional steps', () => {
    const steps: ProgressionStep[] = [cTriadStep, am7Step, cmaj7OverEStep, restStep];
    // Spans: [0, 0.75), [0.75, 2.0), [2.0, 4.0), [4.0, 5.0)

    const ctx0 = getChordContextAtBeat(steps, 0.5, 7);
    expect(ctx0).not.toBeNull();
    expect(ctx0?.stepIndex).toBe(0);
    expect(ctx0?.startBeat).toBe(0);
    expect(ctx0?.endBeat).toBe(0.75);
    expect(ctx0?.chord.label).toBe('G');
    expect(ctx0?.baseChord.label).toBe('C');
    expect(ctx0?.pitchClasses).toEqual([7, 11, 2]);
    expect(ctx0?.basePitchClasses).toEqual([0, 4, 7]);
    expect(ctx0?.rootPc).toBe(7);
    expect(ctx0?.baseRootPc).toBe(0);

    const ctx1 = getChordContextAtBeat(steps, 0.75, 7);
    expect(ctx1?.stepIndex).toBe(1);
    expect(ctx1?.startBeat).toBe(0.75);
    expect(ctx1?.endBeat).toBe(2);
    expect(ctx1?.chord.label).toBe('Em7');
    expect(ctx1?.baseChord.label).toBe('Am7');
    expect(ctx1?.rootPc).toBe(4);
    expect(ctx1?.baseRootPc).toBe(9);
    expect(ctx1?.pitchClasses).toEqual([4, 7, 11, 2]);
    expect(ctx1?.basePitchClasses).toEqual([9, 0, 4, 7]);

    // Inverted slash chord keeps harmonic rootPc distinct from bass
    const ctx2 = getChordContextAtBeat(steps, 2.5, 7);
    expect(ctx2?.stepIndex).toBe(2);
    expect(ctx2?.chord.label).toBe('Gmaj7/B');
    expect(ctx2?.baseChord.label).toBe('Cmaj7/E');
    expect(ctx2?.rootPc).toBe(7);
    expect(ctx2?.baseRootPc).toBe(0);

    // Rest step
    const ctxRest = getChordContextAtBeat(steps, 4.25, 7);
    expect(ctxRest?.stepIndex).toBe(3);
    expect(ctxRest?.chord.label).toBe('—');
    expect(ctxRest?.pitchClasses).toEqual([]);
    expect(ctxRest?.rootPc).toBeNull();
    expect(ctxRest?.baseRootPc).toBeNull();

    // Out-of-bounds returns null
    expect(getChordContextAtBeat(steps, -0.25, 7)).toBeNull();
    expect(getChordContextAtBeat(steps, 5, 7)).toBeNull();
    expect(getChordContextAtBeat([], 0, 7)).toBeNull();
  });
});

describe('smart step-edit melody synchronization', () => {
  const step0_2b: ProgressionStep = { id: 's0', beats: 2, targets: cTriadStep.targets };
  const step1_2b: ProgressionStep = { id: 's1', beats: 2, targets: am7Step.targets };
  const step2_2b: ProgressionStep = { id: 's2', beats: 2, targets: cmaj7OverEStep.targets };

  it('adjustMelodyForStepResize shifts downstream notes on expand, clamps inside on shrink, and adjusts tied notes across oldEnd', () => {
    const stepsBefore = [step0_2b, step1_2b]; // [0, 2), [2, 4)
    const melody: MelodyNote[] = [
      { id: 's0-in', startBeat: 0, durationBeats: 1, midi: 60 },
      { id: 's0-tied', startBeat: 1.5, durationBeats: 1, midi: 64 }, // crosses oldEnd=2 by 0.5b
      { id: 's1-note', startBeat: 2, durationBeats: 1.5, midi: 69 },
    ];

    // Expand step 0: 2b -> 4b ([0, 4), [4, 6))
    const expanded = adjustMelodyForStepResize(melody, stepsBefore, 0, 4);
    expect(expanded.find((n) => n.id === 's0-in')).toMatchObject({ startBeat: 0, durationBeats: 1 });
    // Tied note crossing oldEnd=2 by 0.5b adjusts cleanly to cross newEnd=4 by 0.5b
    expect(expanded.find((n) => n.id === 's0-tied')).toMatchObject({
      startBeat: 1.5,
      durationBeats: 3,
    });
    expect(expanded.find((n) => n.id === 's1-note')).toMatchObject({
      startBeat: 4,
      durationBeats: 1.5,
    });

    // Shrink step 0: 4b -> 1b
    const steps4bBefore = [{ ...step0_2b, beats: 4 }, step1_2b]; // [0, 4), [4, 6)
    const melody4b: MelodyNote[] = [
      { id: 'keep-clamp', startBeat: 0, durationBeats: 2, midi: 60 },
      { id: 'clamp-mid', startBeat: 0.5, durationBeats: 2, midi: 67 },
      { id: 'tail-drop', startBeat: 2, durationBeats: 1, midi: 64 },
      { id: 'tied-4b', startBeat: 0.5, durationBeats: 4, midi: 72 }, // crosses oldEnd=4 by 0.5b
      { id: 's1-after', startBeat: 4.5, durationBeats: 1, midi: 69 },
    ];

    const shrunk = adjustMelodyForStepResize(melody4b, steps4bBefore, 0, 1);
    expect(shrunk.find((n) => n.id === 'keep-clamp')).toMatchObject({
      startBeat: 0,
      durationBeats: 1,
    });
    expect(shrunk.find((n) => n.id === 'clamp-mid')).toMatchObject({
      startBeat: 0.5,
      durationBeats: 0.5,
    });
    expect(shrunk.some((n) => n.id === 'tail-drop')).toBe(false);
    expect(shrunk.find((n) => n.id === 'tied-4b')).toMatchObject({
      startBeat: 0.5,
      durationBeats: 1,
    });
    expect(shrunk.find((n) => n.id === 's1-after')).toMatchObject({
      startBeat: 1.5,
      durationBeats: 1,
    });
  });

  it('adjustMelodyForStepRemove removes notes in deleted step, shifts later notes left, and trims at new totalBeats', () => {
    const steps = [step0_2b, step1_2b, step2_2b]; // [0, 2), [2, 4), [4, 6)
    const melody: MelodyNote[] = [
      { id: 'n0', startBeat: 0.5, durationBeats: 1, midi: 60 },
      { id: 'n1-del', startBeat: 2.5, durationBeats: 1, midi: 64 },
      { id: 'n2-shift', startBeat: 4, durationBeats: 2, midi: 67 },
      { id: 'n-over', startBeat: 5.5, durationBeats: 0.5, midi: 71 },
    ];

    const afterRemove = adjustMelodyForStepRemove(melody, steps, 1);
    expect(afterRemove.some((n) => n.id === 'n1-del')).toBe(false);
    expect(afterRemove.find((n) => n.id === 'n0')).toMatchObject({ startBeat: 0.5, durationBeats: 1 });
    expect(afterRemove.find((n) => n.id === 'n2-shift')).toMatchObject({
      startBeat: 2,
      durationBeats: 2,
    });
    expect(afterRemove.find((n) => n.id === 'n-over')).toMatchObject({
      startBeat: 3.5,
      durationBeats: 0.5,
    });

    // Removing the last step trims any pre-existing tied note at the new totalBeats
    const afterRemoveLast = adjustMelodyForStepRemove(
      [{ id: 'tied-tail', startBeat: 3.5, durationBeats: 1.5, midi: 69 }],
      steps,
      2
    );
    expect(afterRemoveLast).toEqual([
      { id: 'tied-tail', startBeat: 3.5, durationBeats: 0.5, midi: 69 },
    ]);

    // Removing the last remaining step returns empty
    expect(adjustMelodyForStepRemove([melody[0]], [step0_2b], 0)).toEqual([]);
  });

  it('adjustMelodyForStepDuplicate copies source step notes with unique IDs into duplicated slot and shifts later notes right', () => {
    const steps = [step0_2b, step1_2b]; // [0, 2), [2, 4)
    const melody: MelodyNote[] = [
      { id: 'orig-0', startBeat: 0.5, durationBeats: 1, midi: 60 },
      { id: 'orig-1', startBeat: 2.5, durationBeats: 1, midi: 69 },
    ];

    const duplicated = adjustMelodyForStepDuplicate(melody, steps, 0);
    expect(duplicated).toHaveLength(3);

    const inSlot0 = duplicated.find((n) => n.startBeat === 0.5);
    const inSlot1 = duplicated.find((n) => n.startBeat === 2.5);
    const inSlot2 = duplicated.find((n) => n.startBeat === 4.5);

    expect(inSlot0).toMatchObject({ id: 'orig-0', startBeat: 0.5, durationBeats: 1, midi: 60 });
    expect(inSlot1).toBeDefined();
    expect(inSlot1?.midi).toBe(60);
    expect(inSlot1?.durationBeats).toBe(1);
    expect(inSlot1?.id).not.toBe('orig-0');
    expect(inSlot1?.id).not.toBe('orig-1');
    expect(inSlot2).toMatchObject({ id: 'orig-1', startBeat: 4.5, durationBeats: 1, midi: 69 });

    // All IDs unique
    const ids = duplicated.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('adjustMelodyForStepMove swaps note blocks cleanly across unequal step durations and handles out-of-bounds safely', () => {
    const steps: ProgressionStep[] = [
      { id: 'u0', beats: 1.5, targets: cTriadStep.targets }, // [0, 1.5)
      { id: 'u1', beats: 3, targets: am7Step.targets }, // [1.5, 4.5)
      { id: 'u2', beats: 2, targets: cmaj7OverEStep.targets }, // [4.5, 6.5)
    ];
    const melody: MelodyNote[] = [
      { id: 'm-u0-a', startBeat: 0.25, durationBeats: 0.75, midi: 60 }, // offset +0.25 inside u0
      { id: 'm-u1-a', startBeat: 1.5, durationBeats: 1, midi: 69 }, // offset +0 inside u1
      { id: 'm-u1-b', startBeat: 3.75, durationBeats: 0.75, midi: 72 }, // offset +2.25 inside u1
      { id: 'm-u2-a', startBeat: 4.5, durationBeats: 1.5, midi: 64 }, // offset +0 inside u2
    ];

    // Swap u0 (1.5b) forward (+1) with u1 (3b) -> new order: u1 [0, 3), u0 [3, 4.5), u2 [4.5, 6.5)
    const movedForward = adjustMelodyForStepMove(melody, steps, 0, 1);
    expect(movedForward.find((n) => n.id === 'm-u1-a')).toMatchObject({
      startBeat: 0,
      durationBeats: 1,
      midi: 69,
    });
    expect(movedForward.find((n) => n.id === 'm-u1-b')).toMatchObject({
      startBeat: 2.25,
      durationBeats: 0.75,
      midi: 72,
    });
    expect(movedForward.find((n) => n.id === 'm-u0-a')).toMatchObject({
      startBeat: 3.25,
      durationBeats: 0.75,
      midi: 60,
    });
    expect(movedForward.find((n) => n.id === 'm-u2-a')).toMatchObject({
      startBeat: 4.5,
      durationBeats: 1.5,
      midi: 64,
    });
    assertNoSamePitchOverlap(movedForward);

    // Swap u0 back (-1) from index 1 -> restores original beat positions!
    const swappedSteps: ProgressionStep[] = [steps[1], steps[0], steps[2]];
    const movedBack = adjustMelodyForStepMove(movedForward, swappedSteps, 1, -1);
    expect(movedBack).toEqual(sanitizeMelodyNotes(melody, 6.5));

    // Out-of-bounds direction returns sanitized copy safely
    expect(adjustMelodyForStepMove(melody, steps, 0, -1)).toEqual(sanitizeMelodyNotes(melody, 6.5));
    expect(adjustMelodyForStepMove(melody, steps, 2, 1)).toEqual(sanitizeMelodyNotes(melody, 6.5));
  });
});
