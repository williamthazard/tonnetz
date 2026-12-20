import { describeTargets } from './chords';
import {
  beatToTick16,
  clampMidiPitch,
  clampMidiVelocity,
  getTotalBeats,
  resolveStepAtBeat,
  sanitizeStepBeats,
  tick16ToBeat,
} from './noteEvents';
import { normalizeTranspose } from './tonnetz';
import type { ChordIdentity, MelodyNote, ProgressionStep } from './types';

const TICK_FLOAT_EPSILON = 1e-9;

export interface BeatChordContext {
  stepIndex: number;
  step: ProgressionStep;
  startBeat: number;
  endBeat: number;
  chord: ChordIdentity;
  baseChord: ChordIdentity;
  pitchClasses: number[];
  basePitchClasses: number[];
  rootPc: number | null;
  baseRootPc: number | null;
}

interface TickNoteCandidate {
  rawIndex: number;
  rawId: string;
  startTick: number;
  durTick: number;
  midi: number;
  hasVelocity: boolean;
  velocity: number;
}

interface StepTickSpan {
  stepIndex: number;
  startTick: number;
  endTick: number;
  durTicks: number;
}

function hasOwn(obj: Record<string, boolean> | Record<number, number>, key: string | number): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function makeUniqueId(usedIds: Record<string, boolean>, basePrefix: string): string {
  if (basePrefix.length > 0 && !hasOwn(usedIds, basePrefix)) {
    usedIds[basePrefix] = true;
    return basePrefix;
  }
  const safeBase = basePrefix.length > 0 ? basePrefix : 'mel';
  let suffix = 1;
  while (true) {
    const candidate = safeBase + '-' + suffix;
    if (!hasOwn(usedIds, candidate)) {
      usedIds[candidate] = true;
      return candidate;
    }
    suffix += 1;
  }
}

function makeMelodyNoteRecord(
  id: string,
  startTick: number,
  durTick: number,
  midi: number,
  hasVelocity: boolean,
  velocity: number
): MelodyNote {
  const note: MelodyNote = {
    id,
    startBeat: tick16ToBeat(startTick),
    durationBeats: tick16ToBeat(durTick),
    midi,
  };
  if (hasVelocity) {
    note.velocity = velocity;
  }
  return note;
}

function cloneRawNote(note: MelodyNote): MelodyNote {
  const cloned: MelodyNote = {
    id: note.id,
    startBeat: note.startBeat,
    durationBeats: note.durationBeats,
    midi: note.midi,
  };
  if (typeof note.velocity === 'number' && isFinite(note.velocity)) {
    cloned.velocity = note.velocity;
  }
  return cloned;
}

function buildStepTickSpans(steps: readonly ProgressionStep[]): {
  spans: StepTickSpan[];
  totalTicks: number;
} {
  const spans: StepTickSpan[] = [];
  let cursorTick = 0;

  for (let i = 0; i < steps.length; i++) {
    const rawBeats = steps[i].beats;
    const safeBeats = typeof rawBeats === 'number' && isFinite(rawBeats) && rawBeats > 0 ? rawBeats : 0;
    const durTicks = safeBeats > 0 ? beatToTick16(safeBeats) : 0;
    const startTick = cursorTick;
    const endTick = startTick + durTicks;
    spans.push({
      stepIndex: i,
      startTick,
      endTick,
      durTicks,
    });
    cursorTick = endTick;
  }

  return { spans, totalTicks: cursorTick };
}

/**
 * Aligns melody notes onto the 0.25-beat (`tick16`) grid, drops out-of-window notes,
 * trims cross-boundary durations to `totalBeats`, clamps MIDI `0..127` & optional
 * velocity `1..127`, removes overlapping same-pitch duplicates, and sorts deterministically.
 */
export function sanitizeMelodyNotes(
  melody: readonly MelodyNote[],
  totalBeats: number
): MelodyNote[] {
  if (
    !Array.isArray(melody) ||
    melody.length === 0 ||
    typeof totalBeats !== 'number' ||
    !isFinite(totalBeats) ||
    totalBeats <= 0
  ) {
    return [];
  }

  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0) {
    return [];
  }

  const candidates: TickNoteCandidate[] = [];

  for (let i = 0; i < melody.length; i++) {
    const note = melody[i];
    if (!note || typeof note !== 'object') {
      continue;
    }
    if (
      typeof note.startBeat !== 'number' ||
      !isFinite(note.startBeat) ||
      note.startBeat < -TICK_FLOAT_EPSILON
    ) {
      continue;
    }
    if (
      typeof note.durationBeats !== 'number' ||
      !isFinite(note.durationBeats) ||
      note.durationBeats <= TICK_FLOAT_EPSILON
    ) {
      continue;
    }
    if (typeof note.midi !== 'number' || !isFinite(note.midi)) {
      continue;
    }

    const clampedStart = note.startBeat < 0 ? 0 : note.startBeat;
    const startTick = beatToTick16(clampedStart);
    if (startTick < 0 || startTick >= totalTicks) {
      continue;
    }

    const rawDurTick = beatToTick16(note.durationBeats);
    const minDurTick = rawDurTick >= 1 ? rawDurTick : 1;
    const remainingTicks = totalTicks - startTick;
    const durTick = minDurTick < remainingTicks ? minDurTick : remainingTicks;
    if (durTick <= 0) {
      continue;
    }

    const midi = clampMidiPitch(note.midi);
    const hasVelocity = typeof note.velocity === 'number' && isFinite(note.velocity);
    const velocity = hasVelocity ? clampMidiVelocity(note.velocity) : 96;
    const rawId = typeof note.id === 'string' && note.id.length > 0 ? note.id : '';

    candidates.push({
      rawIndex: i,
      rawId,
      startTick,
      durTick,
      midi,
      hasVelocity,
      velocity,
    });
  }

  candidates.sort(function compareCandidates(a, b): number {
    if (a.startTick !== b.startTick) return a.startTick - b.startTick;
    if (a.midi !== b.midi) return a.midi - b.midi;
    if (a.durTick !== b.durTick) return b.durTick - a.durTick;
    if (a.rawId !== b.rawId) return a.rawId < b.rawId ? -1 : 1;
    return a.rawIndex - b.rawIndex;
  });

  const lastEndTickByMidi: Record<number, number> = {};
  const usedIds: Record<string, boolean> = {};
  const result: MelodyNote[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const prevEnd = hasOwn(lastEndTickByMidi, cand.midi) ? lastEndTickByMidi[cand.midi] : -1;
    if (cand.startTick < prevEnd) {
      continue;
    }

    lastEndTickByMidi[cand.midi] = cand.startTick + cand.durTick;
    const basePrefix =
      cand.rawId.length > 0 ? cand.rawId : 'mel-' + cand.startTick + '-' + cand.midi;
    const id = makeUniqueId(usedIds, basePrefix);

    result.push(
      makeMelodyNoteRecord(
        id,
        cand.startTick,
        cand.durTick,
        cand.midi,
        cand.hasVelocity,
        cand.velocity
      )
    );
  }

  return result;
}

/**
 * Inserts a note at `(startBeat, midi)`, toggles off if an exact `(startBeat, midi)`
 * note already exists, replaces overlapping same-pitch notes, and clamps duration to
 * `<= totalBeats - startBeat`.
 */
export function toggleOrAddMelodyNote(
  melody: readonly MelodyNote[],
  startBeat: number,
  midi: number,
  durationBeats: number,
  totalBeats: number,
  velocity?: number
): MelodyNote[] {
  if (typeof totalBeats !== 'number' || !isFinite(totalBeats) || totalBeats <= 0) {
    return [];
  }
  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0) {
    return [];
  }

  const existing = sanitizeMelodyNotes(melody, totalBeats);

  if (
    typeof startBeat !== 'number' ||
    !isFinite(startBeat) ||
    startBeat < -TICK_FLOAT_EPSILON ||
    typeof midi !== 'number' ||
    !isFinite(midi)
  ) {
    return existing;
  }

  const startTick = beatToTick16(startBeat < 0 ? 0 : startBeat);
  if (startTick < 0 || startTick >= totalTicks) {
    return existing;
  }
  const safeMidi = clampMidiPitch(midi);

  let exactMatchIndex = -1;
  for (let i = 0; i < existing.length; i++) {
    const n = existing[i];
    if (n.midi === safeMidi && beatToTick16(n.startBeat) === startTick) {
      exactMatchIndex = i;
      break;
    }
  }

  if (exactMatchIndex >= 0) {
    const toggledOff: MelodyNote[] = [];
    for (let i = 0; i < existing.length; i++) {
      if (i !== exactMatchIndex) {
        toggledOff.push(cloneRawNote(existing[i]));
      }
    }
    return toggledOff;
  }

  const safeDurInput =
    typeof durationBeats === 'number' && isFinite(durationBeats) && durationBeats > TICK_FLOAT_EPSILON
      ? durationBeats
      : 0.5;
  const rawDurTick = beatToTick16(safeDurInput);
  const minDurTick = rawDurTick >= 1 ? rawDurTick : 1;
  const remainingTicks = totalTicks - startTick;
  const durTick = minDurTick < remainingTicks ? minDurTick : remainingTicks;
  const endTick = startTick + durTick;

  const kept: MelodyNote[] = [];
  const usedIds: Record<string, boolean> = {};

  for (let i = 0; i < existing.length; i++) {
    const n = existing[i];
    const nStart = beatToTick16(n.startBeat);
    const nEnd = nStart + beatToTick16(n.durationBeats);
    const overlapsSamePitch = n.midi === safeMidi && nStart < endTick && nEnd > startTick;
    if (!overlapsSamePitch) {
      usedIds[n.id] = true;
      kept.push(cloneRawNote(n));
    }
  }

  const newId = makeUniqueId(usedIds, 'mel-' + startTick + '-' + safeMidi);
  const hasVelocity = typeof velocity === 'number' && isFinite(velocity);
  const safeVel = hasVelocity ? clampMidiVelocity(velocity) : 96;

  kept.push(makeMelodyNoteRecord(newId, startTick, durTick, safeMidi, hasVelocity, safeVel));
  return sanitizeMelodyNotes(kept, totalBeats);
}

/**
 * Updates a note's duration (`>= 0.25`, `<= totalBeats - startBeat`) while removing
 * any overlapping same-pitch notes caused by extension.
 */
export function setMelodyNoteDuration(
  melody: readonly MelodyNote[],
  noteId: string,
  durationBeats: number,
  totalBeats: number
): MelodyNote[] {
  if (typeof totalBeats !== 'number' || !isFinite(totalBeats) || totalBeats <= 0) {
    return [];
  }
  const totalTicks = beatToTick16(totalBeats);
  if (totalTicks <= 0) {
    return [];
  }

  const existing = sanitizeMelodyNotes(melody, totalBeats);
  let targetIndex = -1;
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].id === noteId) {
      targetIndex = i;
      break;
    }
  }
  if (targetIndex < 0 || typeof durationBeats !== 'number' || !isFinite(durationBeats)) {
    return existing;
  }

  const target = existing[targetIndex];
  const startTick = beatToTick16(target.startBeat);
  const remainingTicks = totalTicks - startTick;
  const rawDurTick = beatToTick16(durationBeats);
  const minDurTick = rawDurTick >= 1 ? rawDurTick : 1;
  const nextDurTick = minDurTick < remainingTicks ? minDurTick : remainingTicks;
  const nextEndTick = startTick + nextDurTick;

  const updated: MelodyNote[] = [];
  for (let i = 0; i < existing.length; i++) {
    const n = existing[i];
    if (i === targetIndex) {
      const hasVelocity = typeof n.velocity === 'number' && isFinite(n.velocity);
      updated.push(
        makeMelodyNoteRecord(
          n.id,
          startTick,
          nextDurTick,
          n.midi,
          hasVelocity,
          hasVelocity ? clampMidiVelocity(n.velocity) : 96
        )
      );
      continue;
    }

    const otherStart = beatToTick16(n.startBeat);
    const otherEnd = otherStart + beatToTick16(n.durationBeats);
    const overlapsTarget =
      n.midi === target.midi && otherStart < nextEndTick && otherEnd > startTick;
    if (!overlapsTarget) {
      updated.push(cloneRawNote(n));
    }
  }

  return sanitizeMelodyNotes(updated, totalBeats);
}

/** Deletes a melody note by ID without mutating the input array. */
export function removeMelodyNote(
  melody: readonly MelodyNote[],
  noteId: string,
  totalBeats?: number
): MelodyNote[] {
  if (!Array.isArray(melody)) {
    return [];
  }
  const filtered: MelodyNote[] = [];
  for (let i = 0; i < melody.length; i++) {
    const n = melody[i];
    if (n && n.id !== noteId) {
      filtered.push(cloneRawNote(n));
    }
  }
  if (typeof totalBeats === 'number' && isFinite(totalBeats)) {
    return sanitizeMelodyNotes(filtered, totalBeats);
  }
  filtered.sort(function compareNotes(a, b): number {
    const startDiff = beatToTick16(a.startBeat) - beatToTick16(b.startBeat);
    if (startDiff !== 0) return startDiff;
    return a.midi - b.midi;
  });
  return filtered;
}

/**
 * Resolves the active harmonic context at `beat` (using non-looping `tick16` bounds),
 * returning both transposed chord metadata and base-C pitch classes for Piano-Roll alignment.
 */
export function getChordContextAtBeat(
  steps: readonly ProgressionStep[],
  beat: number,
  transpose: number = 0
): BeatChordContext | null {
  if (!Array.isArray(steps) || steps.length === 0) {
    return null;
  }
  const pos = resolveStepAtBeat(steps, beat, false);
  if (!pos) {
    return null;
  }

  const built = buildStepTickSpans(steps);
  const span = built.spans[pos.stepIndex];
  if (!span) {
    return null;
  }

  const step = steps[pos.stepIndex];
  const safeTranspose = normalizeTranspose(transpose);
  const chord = describeTargets(step.targets, safeTranspose);
  const baseChord = describeTargets(step.targets, 0);

  return {
    stepIndex: pos.stepIndex,
    step,
    startBeat: tick16ToBeat(span.startTick),
    endBeat: tick16ToBeat(span.endTick),
    chord,
    baseChord,
    pitchClasses: chord.pitchClasses.slice(),
    basePitchClasses: baseChord.pitchClasses.slice(),
    rootPc: chord.root,
    baseRootPc: baseChord.root,
  };
}

/**
 * Synchronizes melody notes when `stepsBefore[stepIndex]` is resized to `newBeats`:
 * shifts downstream notes by `deltaBeats`, clamps notes inside the resized step when shrunk,
 * and preserves notes tied across `oldEnd` cleanly.
 */
export function adjustMelodyForStepResize(
  melody: readonly MelodyNote[],
  stepsBefore: readonly ProgressionStep[],
  stepIndex: number,
  newBeats: number
): MelodyNote[] {
  if (!Array.isArray(stepsBefore) || stepsBefore.length === 0) {
    return [];
  }

  const built = buildStepTickSpans(stepsBefore);
  const totalBeforeBeat = tick16ToBeat(built.totalTicks);
  if (stepIndex < 0 || stepIndex >= built.spans.length) {
    return sanitizeMelodyNotes(melody, totalBeforeBeat);
  }

  const span = built.spans[stepIndex];
  const sanitized = sanitizeMelodyNotes(melody, totalBeforeBeat);
  const newDurTicks = beatToTick16(sanitizeStepBeats(newBeats));
  const deltaTicks = newDurTicks - span.durTicks;
  const newEndTick = span.startTick + newDurTicks;
  const totalAfterTicks = built.totalTicks + deltaTicks;
  if (totalAfterTicks <= 0) {
    return [];
  }
  if (deltaTicks === 0) {
    return sanitizeMelodyNotes(sanitized, tick16ToBeat(totalAfterTicks));
  }

  const adjusted: MelodyNote[] = [];
  for (let i = 0; i < sanitized.length; i++) {
    const n = sanitized[i];
    const nStart = beatToTick16(n.startBeat);
    const nDur = beatToTick16(n.durationBeats);
    const nEnd = nStart + nDur;
    const hasVel = typeof n.velocity === 'number' && isFinite(n.velocity);
    const vel = hasVel ? clampMidiVelocity(n.velocity) : 96;

    if (nStart >= span.endTick) {
      adjusted.push(makeMelodyNoteRecord(n.id, nStart + deltaTicks, nDur, n.midi, hasVel, vel));
      continue;
    }

    if (nStart >= span.startTick) {
      if (nStart >= newEndTick) {
        continue;
      }
      let nextEnd = nEnd;
      if (nEnd > span.endTick) {
        // Tied across oldEnd: shift end by deltaTicks so boundary overhang stays preserved.
        nextEnd = nEnd + deltaTicks;
      } else if (deltaTicks < 0 && nEnd > newEndTick) {
        nextEnd = newEndTick;
      }
      const nextDur = nextEnd - nStart >= 1 ? nextEnd - nStart : 1;
      adjusted.push(makeMelodyNoteRecord(n.id, nStart, nextDur, n.midi, hasVel, vel));
      continue;
    }

    // Started before resized step
    let nextEnd = nEnd;
    if (nEnd > span.endTick) {
      nextEnd = nEnd + deltaTicks;
    } else if (nEnd > span.startTick && deltaTicks < 0 && nEnd > newEndTick) {
      nextEnd = newEndTick;
    }
    const nextDur = nextEnd - nStart >= 1 ? nextEnd - nStart : 1;
    adjusted.push(makeMelodyNoteRecord(n.id, nStart, nextDur, n.midi, hasVel, vel));
  }

  return sanitizeMelodyNotes(adjusted, tick16ToBeat(totalAfterTicks));
}

/**
 * Removes melody notes starting inside `stepsBefore[removedIndex]`, shifts later notes
 * left, and trims surviving notes at the new `totalBeats`.
 */
export function adjustMelodyForStepRemove(
  melody: readonly MelodyNote[],
  stepsBefore: readonly ProgressionStep[],
  removedIndex: number
): MelodyNote[] {
  if (!Array.isArray(stepsBefore) || stepsBefore.length === 0) {
    return [];
  }

  const built = buildStepTickSpans(stepsBefore);
  if (removedIndex < 0 || removedIndex >= built.spans.length) {
    return sanitizeMelodyNotes(melody, tick16ToBeat(built.totalTicks));
  }

  const span = built.spans[removedIndex];
  const totalAfterTicks = built.totalTicks - span.durTicks;
  if (totalAfterTicks <= 0) {
    return [];
  }

  const sanitized = sanitizeMelodyNotes(melody, tick16ToBeat(built.totalTicks));
  const adjusted: MelodyNote[] = [];

  for (let i = 0; i < sanitized.length; i++) {
    const n = sanitized[i];
    const nStart = beatToTick16(n.startBeat);
    const nDur = beatToTick16(n.durationBeats);
    const nEnd = nStart + nDur;
    const hasVel = typeof n.velocity === 'number' && isFinite(n.velocity);
    const vel = hasVel ? clampMidiVelocity(n.velocity) : 96;

    if (nStart >= span.startTick && nStart < span.endTick) {
      continue;
    }
    if (nStart >= span.endTick) {
      adjusted.push(
        makeMelodyNoteRecord(n.id, nStart - span.durTicks, nDur, n.midi, hasVel, vel)
      );
      continue;
    }

    let nextEnd = nEnd;
    if (nEnd > span.endTick) {
      nextEnd = nEnd - span.durTicks;
    } else if (nEnd > span.startTick) {
      nextEnd = span.startTick;
    }
    const nextDur = nextEnd - nStart >= 1 ? nextEnd - nStart : 1;
    adjusted.push(makeMelodyNoteRecord(n.id, nStart, nextDur, n.midi, hasVel, vel));
  }

  return sanitizeMelodyNotes(adjusted, tick16ToBeat(totalAfterTicks));
}

/**
 * Copies melody notes starting inside `stepsBefore[sourceIndex]` with new unique IDs
 * into the inserted duplicate slot (`sourceIndex + 1`) and shifts later notes right.
 */
export function adjustMelodyForStepDuplicate(
  melody: readonly MelodyNote[],
  stepsBefore: readonly ProgressionStep[],
  sourceIndex: number
): MelodyNote[] {
  if (!Array.isArray(stepsBefore) || stepsBefore.length === 0) {
    return [];
  }

  const built = buildStepTickSpans(stepsBefore);
  if (sourceIndex < 0 || sourceIndex >= built.spans.length) {
    return sanitizeMelodyNotes(melody, tick16ToBeat(built.totalTicks));
  }

  const span = built.spans[sourceIndex];
  const totalAfterTicks = built.totalTicks + span.durTicks;
  const sanitized = sanitizeMelodyNotes(melody, tick16ToBeat(built.totalTicks));

  const usedIds: Record<string, boolean> = {};
  for (let i = 0; i < sanitized.length; i++) {
    usedIds[sanitized[i].id] = true;
  }

  const adjusted: MelodyNote[] = [];
  for (let i = 0; i < sanitized.length; i++) {
    const n = sanitized[i];
    const nStart = beatToTick16(n.startBeat);
    const nDur = beatToTick16(n.durationBeats);
    const nEnd = nStart + nDur;
    const hasVel = typeof n.velocity === 'number' && isFinite(n.velocity);
    const vel = hasVel ? clampMidiVelocity(n.velocity) : 96;

    if (nStart >= span.endTick) {
      adjusted.push(
        makeMelodyNoteRecord(n.id, nStart + span.durTicks, nDur, n.midi, hasVel, vel)
      );
      continue;
    }

    if (nStart >= span.startTick) {
      const clampedInSlotEnd = nEnd <= span.endTick ? nEnd : span.endTick;
      const inSlotDur = clampedInSlotEnd - nStart >= 1 ? clampedInSlotEnd - nStart : 1;
      adjusted.push(makeMelodyNoteRecord(n.id, nStart, inSlotDur, n.midi, hasVel, vel));

      const dupId = makeUniqueId(usedIds, n.id + '-dup');
      adjusted.push(
        makeMelodyNoteRecord(
          dupId,
          nStart + span.durTicks,
          inSlotDur,
          n.midi,
          hasVel,
          vel
        )
      );
      continue;
    }

    const nextEnd = nEnd > span.endTick ? nEnd + span.durTicks : nEnd;
    adjusted.push(makeMelodyNoteRecord(n.id, nStart, nextEnd - nStart, n.midi, hasVel, vel));
  }

  return sanitizeMelodyNotes(adjusted, tick16ToBeat(totalAfterTicks));
}

/**
 * Swaps note blocks cleanly when moving `stepsBefore[fromIndex]` by `direction` (`-1 | 1`),
 * correctly re-indexing steps of unequal durations so every note travels with its chord.
 */
export function adjustMelodyForStepMove(
  melody: readonly MelodyNote[],
  stepsBefore: readonly ProgressionStep[],
  fromIndex: number,
  direction: -1 | 1
): MelodyNote[] {
  if (!Array.isArray(stepsBefore) || stepsBefore.length === 0) {
    return [];
  }

  const totalBeats = getTotalBeats(stepsBefore);
  const sanitized = sanitizeMelodyNotes(melody, totalBeats);
  if (direction !== -1 && direction !== 1) {
    return sanitized;
  }

  const toIndex = fromIndex + direction;
  const built = buildStepTickSpans(stepsBefore);
  if (
    fromIndex < 0 ||
    fromIndex >= built.spans.length ||
    toIndex < 0 ||
    toIndex >= built.spans.length
  ) {
    return sanitized;
  }

  const leftIndex = fromIndex < toIndex ? fromIndex : toIndex;
  const rightIndex = leftIndex + 1;
  const leftSpan = built.spans[leftIndex];
  const rightSpan = built.spans[rightIndex];

  const blockStart = leftSpan.startTick;
  const splitOld = leftSpan.endTick;
  const blockEnd = rightSpan.endTick;
  const splitNew = blockStart + rightSpan.durTicks;

  const adjusted: MelodyNote[] = [];
  for (let i = 0; i < sanitized.length; i++) {
    const n = sanitized[i];
    const nStart = beatToTick16(n.startBeat);
    const nDur = beatToTick16(n.durationBeats);
    const nEnd = nStart + nDur;
    const hasVel = typeof n.velocity === 'number' && isFinite(n.velocity);
    const vel = hasVel ? clampMidiVelocity(n.velocity) : 96;

    if (nStart >= blockStart && nStart < splitOld) {
      const nextStart = nStart + rightSpan.durTicks;
      const movedEnd = nEnd + rightSpan.durTicks;
      const clampedEnd = movedEnd <= blockEnd ? movedEnd : blockEnd;
      const nextDur = clampedEnd - nextStart >= 1 ? clampedEnd - nextStart : 1;
      adjusted.push(makeMelodyNoteRecord(n.id, nextStart, nextDur, n.midi, hasVel, vel));
      continue;
    }

    if (nStart >= splitOld && nStart < blockEnd) {
      const nextStart = nStart - leftSpan.durTicks;
      const movedEnd = nEnd - leftSpan.durTicks;
      const clampedEnd = movedEnd <= splitNew ? movedEnd : splitNew;
      const nextDur = clampedEnd - nextStart >= 1 ? clampedEnd - nextStart : 1;
      adjusted.push(makeMelodyNoteRecord(n.id, nextStart, nextDur, n.midi, hasVel, vel));
      continue;
    }

    adjusted.push(makeMelodyNoteRecord(n.id, nStart, nDur, n.midi, hasVel, vel));
  }

  return sanitizeMelodyNotes(adjusted, tick16ToBeat(built.totalTicks));
}
