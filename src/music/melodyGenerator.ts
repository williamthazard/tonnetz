import { describeTargets } from './chords';
import { sanitizeMelodyNotes } from './melody';
import { beatToTick16, getTotalBeats, tick16ToBeat } from './noteEvents';
import { getTargetRootPc, getTargetsPitchClasses, normalizePc } from './tonnetz';
import type { MelodyNote, MelodyStyle, Progression, ProgressionStep } from './types';

const MAJOR_SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE_INTERVALS = [0, 2, 3, 5, 7, 8, 10];

function imul32(a: number, b: number): number {
  const ah = (a >>> 16) & 0xffff;
  const al = a & 0xffff;
  const bh = (b >>> 16) & 0xffff;
  const bl = b & 0xffff;
  return (al * bl + (((ah * bl + al * bh) << 16) >>> 0)) | 0;
}

/** Deterministic 32-bit PRNG (`mulberry32`) implemented in pure ES5 arithmetic. */
export function mulberry32(seed: number): () => number {
  let state = (typeof seed === 'number' && isFinite(seed) ? Math.floor(seed) : 1) >>> 0;
  return function nextRandom(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = imul32(state ^ (state >>> 15), 1 | state);
    t = (t + imul32(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws a fresh positive 31-bit integer seed (`1..0x7fffffff`) using time + `Math.random()`
 * in pure ES5, guaranteed distinct from `previousSeed` when supplied.
 */
export function createRandomMelodySeed(previousSeed?: number): number {
  const nowBits =
    typeof Date !== 'undefined' && typeof Date.now === 'function'
      ? Math.floor(Date.now()) >>> 0
      : 0x1234567;
  const randA =
    typeof Math !== 'undefined' && typeof Math.random === 'function'
      ? Math.floor(Math.random() * 0x7fffffff) >>> 0
      : 0x2468ace;
  const randB =
    typeof Math !== 'undefined' && typeof Math.random === 'function'
      ? Math.floor(Math.random() * 0x7fffffff) >>> 0
      : 0x13579bd;
  const mixed =
    (imul32(nowBits ^ randA, 0x9e3779b1) ^ imul32(randB ^ (nowBits >>> 7), 0x85ebca6b)) &
    0x7fffffff;
  let candidate = mixed > 0 ? mixed : 1;

  if (typeof previousSeed === 'number' && isFinite(previousSeed)) {
    const prev = Math.floor(previousSeed) & 0x7fffffff;
    if (candidate === prev) {
      candidate = candidate >= 0x7fffffff ? 1 : candidate + 1;
    }
  }
  return candidate;
}

function haveIdenticalMelodyPitchesAndTimings(
  a: readonly MelodyNote[],
  b: readonly MelodyNote[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].startBeat !== b[i].startBeat ||
      a[i].durationBeats !== b[i].durationBeats ||
      a[i].midi !== b[i].midi
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Generates an unseeded melody distinct from `currentMelody` across fresh instances
 * and repeated clicks (retrying up to 3 times before advancing seed on collision).
 */
export function generateDistinctRandomMelody(
  progression: Progression,
  style: MelodyStyle,
  currentMelody: readonly MelodyNote[],
  previousSeed?: number
): { seed: number; notes: MelodyNote[] } {
  let seed = createRandomMelodySeed(previousSeed);
  let notes = generateMelodyForProgression(progression, style, seed);
  let attempts = 0;

  while (
    currentMelody.length > 0 &&
    haveIdenticalMelodyPitchesAndTimings(notes, currentMelody) &&
    attempts < 3
  ) {
    attempts += 1;
    seed = createRandomMelodySeed(seed);
    notes = generateMelodyForProgression(progression, style, seed);
  }

  return { seed, notes };
}

function getStyleSalt(style: MelodyStyle): number {
  switch (style) {
    case 'lyrical':
      return 0x11a5;
    case 'arpeggio':
      return 0x22b7;
    case 'syncopated':
      return 0x33c9;
    case 'counterline':
      return 0x44db;
  }
}

function containsNumber(arr: readonly number[], value: number): boolean {
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === value) return true;
  }
  return false;
}

function collectPitchesForPcs(
  pcs: readonly number[],
  minMidi: number,
  maxMidi: number
): number[] {
  const result: number[] = [];
  if (pcs.length === 0) return result;
  for (let midi = minMidi; midi <= maxMidi; midi++) {
    if (containsNumber(pcs, normalizePc(midi))) {
      result.push(midi);
    }
  }
  return result;
}

function findClosestMidi(
  targetMidi: number,
  candidates: readonly number[],
  avoidSameAs?: number | null
): number {
  if (candidates.length === 0) {
    return targetMidi;
  }
  let best = candidates[0];
  let bestScore = Math.abs(best - targetMidi) + (avoidSameAs === best ? 2 : 0);

  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    const score = Math.abs(candidate - targetMidi) + (avoidSameAs === candidate ? 2 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function buildStepScalePcs(chordPcs: readonly number[], rootPc: number | null): number[] {
  const anchor = rootPc !== null ? normalizePc(rootPc) : chordPcs.length > 0 ? chordPcs[0] : 0;
  const hasMinorThird =
    containsNumber(chordPcs, normalizePc(anchor + 3)) &&
    !containsNumber(chordPcs, normalizePc(anchor + 4));
  const intervals = hasMinorThird ? MINOR_SCALE_INTERVALS : MAJOR_SCALE_INTERVALS;
  const pcs: number[] = [];

  for (let i = 0; i < intervals.length; i++) {
    const pc = normalizePc(anchor + intervals[i]);
    if (!containsNumber(pcs, pc)) {
      pcs.push(pc);
    }
  }
  for (let i = 0; i < chordPcs.length; i++) {
    if (!containsNumber(pcs, chordPcs[i])) {
      pcs.push(chordPcs[i]);
    }
  }
  return pcs;
}

function buildLyricalSubdivisions(durTicks: number, rng: () => number): number[] {
  if (durTicks <= 0) return [];
  if (durTicks <= 2) return [durTicks];
  if (durTicks === 3) {
    return rng() < 0.65 ? [2, 1] : [3];
  }
  if (durTicks === 4) {
    return rng() < 0.55 ? [2, 2] : [3, 1];
  }
  if (durTicks === 5) {
    return rng() < 0.5 ? [3, 2] : [2, 2, 1];
  }

  const parts: number[] = [];
  let remaining = durTicks;
  while (remaining > 0) {
    if (remaining <= 4) {
      if (remaining === 4 && rng() < 0.6) {
        parts.push(2, 2);
      } else if (remaining === 3 && rng() < 0.5) {
        parts.push(2, 1);
      } else {
        parts.push(remaining);
      }
      break;
    }
    const choice = rng();
    const len = choice < 0.45 ? 2 : choice < 0.85 ? 3 : 4;
    parts.push(len);
    remaining -= len;
  }
  return parts;
}

function buildArpeggioSubdivisions(durTicks: number, rng: () => number): number[] {
  if (durTicks <= 0) return [];
  if (durTicks === 1) return [1];
  if (durTicks === 2) return rng() < 0.4 ? [1, 1] : [2];
  if (durTicks === 3) return rng() < 0.6 ? [1, 1, 1] : [2, 1];

  const useSixteenths = durTicks <= 4 ? rng() < 0.35 : rng() < 0.25;
  const pulse = useSixteenths ? 1 : 2;
  const parts: number[] = [];
  let remaining = durTicks;

  while (remaining > 0) {
    const take = remaining >= pulse ? pulse : remaining;
    parts.push(take);
    remaining -= take;
  }
  return parts;
}

function buildSyncopatedCells(
  durTicks: number,
  rng: () => number
): Array<{ offset: number; dur: number; isAnticipation: boolean }> {
  if (durTicks <= 0) return [];
  if (durTicks === 1) {
    return [{ offset: 0, dur: 1, isAnticipation: false }];
  }
  if (durTicks === 2) {
    return rng() < 0.5
      ? [{ offset: 0, dur: 2, isAnticipation: false }]
      : [
          { offset: 0, dur: 1, isAnticipation: false },
          { offset: 1, dur: 1, isAnticipation: true },
        ];
  }
  if (durTicks === 3) {
    return rng() < 0.45
      ? [{ offset: 0, dur: 3, isAnticipation: true }]
      : [
          { offset: 0, dur: 2, isAnticipation: false },
          { offset: 2, dur: 1, isAnticipation: true },
        ];
  }

  const cells: Array<{ offset: number; dur: number; isAnticipation: boolean }> = [];
  let offset = 0;

  while (offset < durTicks) {
    const remaining = durTicks - offset;
    if (remaining <= 3) {
      cells.push({
        offset,
        dur: remaining,
        isAnticipation: true,
      });
      break;
    }

    let len = 3;
    if (remaining === 4) {
      len = rng() < 0.7 ? 3 : 2;
    } else if (remaining === 5) {
      len = rng() < 0.5 ? 3 : 2;
    } else {
      const r = rng();
      len = r < 0.6 ? 3 : r < 0.85 ? 2 : 1;
    }

    const leaveRest = remaining >= 5 && offset > 0 && rng() < 0.25;
    const noteDur = leaveRest && len >= 2 ? len - 1 : len;
    cells.push({
      offset,
      dur: noteDur,
      isAnticipation: offset + len >= durTicks,
    });
    offset += len;
  }

  return cells;
}

function buildCounterlineSubdivisions(durTicks: number, rng: () => number): number[] {
  if (durTicks <= 0) return [];
  if (durTicks <= 2) return [durTicks];
  if (durTicks === 3) return rng() < 0.5 ? [3] : [2, 1];
  if (durTicks === 4) return rng() < 0.45 ? [4] : [2, 2];
  if (durTicks === 5) return rng() < 0.5 ? [3, 2] : [2, 3];

  const parts: number[] = [];
  let remaining = durTicks;
  while (remaining > 0) {
    if (remaining <= 4) {
      parts.push(remaining);
      break;
    }
    const len = rng() < 0.55 ? 4 : rng() < 0.85 ? 3 : 2;
    parts.push(len);
    remaining -= len;
  }
  return parts;
}

function pickNearestStepNeighbor(
  prevMidi: number,
  scaleMidis: readonly number[],
  chordMidis: readonly number[],
  rng: () => number
): number {
  const pool = scaleMidis.length > 0 ? scaleMidis : chordMidis;
  if (pool.length === 0) return prevMidi;

  const nearby: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    const dist = Math.abs(pool[i] - prevMidi);
    if (dist >= 1 && dist <= 4) {
      nearby.push(pool[i]);
    }
  }
  if (nearby.length > 0) {
    const idx = Math.floor(rng() * nearby.length);
    return nearby[idx];
  }
  return findClosestMidi(prevMidi, pool, prevMidi);
}

interface StepMeta {
  step: ProgressionStep;
  startTick: number;
  durTicks: number;
  chordPcs: number[];
  bassRootPc: number | null;
  chordRootPc: number | null;
}

function collectStepMetadata(steps: readonly ProgressionStep[]): {
  metas: StepMeta[];
  totalTicks: number;
} {
  const metas: StepMeta[] = [];
  let cursorTick = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const safeBeats = typeof step.beats === 'number' && isFinite(step.beats) && step.beats > 0 ? step.beats : 0;
    const durTicks = safeBeats > 0 ? beatToTick16(safeBeats) : 0;
    const chordPcs = step.targets.length > 0 ? getTargetsPitchClasses(step.targets, 0) : [];
    const bassRootPc = step.targets.length > 0 ? getTargetRootPc(step.targets[0], 0) : null;
    const chordIdentity = step.targets.length > 0 ? describeTargets(step.targets, 0) : null;

    metas.push({
      step,
      startTick: cursorTick,
      durTicks,
      chordPcs,
      bassRootPc,
      chordRootPc: chordIdentity ? chordIdentity.root : null,
    });
    cursorTick += durTicks;
  }

  return { metas, totalTicks: cursorTick };
}

function findNextNonRestChordPcs(metas: readonly StepMeta[], fromIndex: number): number[] {
  for (let i = fromIndex + 1; i < metas.length; i++) {
    if (metas[i].chordPcs.length > 0 && metas[i].durTicks > 0) {
      return metas[i].chordPcs;
    }
  }
  return [];
}

/**
 * Generates an editable, deterministic `MelodyNote[]` sequence in untransposed base-C
 * MIDI space (`[48..84]`) tailored to the progression's chords, timing, style, and seed.
 */
export function generateMelodyForProgression(
  progression: Progression,
  style: MelodyStyle = 'lyrical',
  seed: number = 1
): MelodyNote[] {
  if (!progression || !Array.isArray(progression.steps) || progression.steps.length === 0) {
    return [];
  }

  const totalBeats = getTotalBeats(progression.steps);
  if (totalBeats <= 0) {
    return [];
  }

  const safeSeed = typeof seed === 'number' && isFinite(seed) ? Math.floor(seed) : 1;
  const mixedSeed = (imul32(safeSeed, 0x9e3779b1) ^ getStyleSalt(style)) >>> 0;
  const rng = mulberry32(mixedSeed);

  const collected = collectStepMetadata(progression.steps);
  const metas = collected.metas;
  const totalTicks = collected.totalTicks;
  if (totalTicks <= 0) {
    return [];
  }

  const rawNotes: MelodyNote[] = [];
  let noteCounter = 0;

  function pushNote(startTick: number, durTick: number, midi: number): void {
    const id = 'gen-' + style + '-' + safeSeed + '-' + noteCounter;
    noteCounter += 1;
    rawNotes.push({
      id,
      startBeat: tick16ToBeat(startTick),
      durationBeats: tick16ToBeat(durTick),
      midi,
    });
  }

  if (style === 'lyrical') {
    let prevMidi = 65 + Math.floor(rng() * 10); // 65..74

    for (let s = 0; s < metas.length; s++) {
      const meta = metas[s];
      if (meta.durTicks <= 0 || meta.chordPcs.length === 0) continue;

      const chordMidis = collectPitchesForPcs(meta.chordPcs, 60, 81);
      const scalePcs = buildStepScalePcs(meta.chordPcs, meta.chordRootPc);
      const scaleMidis = collectPitchesForPcs(scalePcs, 60, 81);
      const colorPcs = meta.chordPcs.length > 1 ? meta.chordPcs.slice(1) : meta.chordPcs;
      const colorMidis = collectPitchesForPcs(colorPcs, 60, 81);

      const subDurs = buildLyricalSubdivisions(meta.durTicks, rng);
      let cursor = meta.startTick;

      for (let k = 0; k < subDurs.length; k++) {
        let dur = subDurs[k];
        let midi: number;

        if (k === 0) {
          // Strong downbeat: always a chord tone, preferring 3rd/5th/7th when available.
          const pool = colorMidis.length > 0 && rng() < 0.72 ? colorMidis : chordMidis;
          const anchorShift = s === 0 ? Math.floor(rng() * 5) - 2 : 0;
          midi = findClosestMidi(prevMidi + anchorShift, pool, s > 0 ? prevMidi : null);
        } else if (rng() < 0.38) {
          midi = findClosestMidi(prevMidi + (rng() < 0.5 ? 2 : -2), chordMidis, prevMidi);
        } else {
          midi = pickNearestStepNeighbor(prevMidi, scaleMidis, chordMidis, rng);
        }

        // Occasional phrase breath on phrase boundaries without dropping downbeat.
        if (
          k === subDurs.length - 1 &&
          dur >= 2 &&
          subDurs.length >= 2 &&
          (s % 2 === 1 || s === metas.length - 1) &&
          rng() < 0.4
        ) {
          dur -= 1;
        }

        pushNote(cursor, dur, midi);
        prevMidi = midi;
        cursor += subDurs[k];
      }
    }
  } else if (style === 'arpeggio') {
    let prevMidi = 62 + Math.floor(rng() * 8); // 62..69

    for (let s = 0; s < metas.length; s++) {
      const meta = metas[s];
      if (meta.durTicks <= 0 || meta.chordPcs.length === 0) continue;

      const chordMidis = collectPitchesForPcs(meta.chordPcs, 60, 81);
      const subDurs = buildArpeggioSubdivisions(meta.durTicks, rng);
      const closestStart = findClosestMidi(prevMidi, chordMidis, null);
      let startIdx = 0;
      for (let idx = 0; idx < chordMidis.length; idx++) {
        if (chordMidis[idx] === closestStart) {
          startIdx = idx;
          break;
        }
      }
      if (s === 0 && chordMidis.length > 1) {
        startIdx = Math.floor(rng() * Math.min(3, chordMidis.length));
      }

      const modeRoll = rng();
      const direction = modeRoll < 0.45 ? 1 : modeRoll < 0.8 ? -1 : 0; // 0 = wave
      let cursor = meta.startTick;

      for (let k = 0; k < subDurs.length; k++) {
        let arpIdx: number;
        if (direction === 1) {
          arpIdx = (startIdx + k) % chordMidis.length;
        } else if (direction === -1) {
          arpIdx =
            (((startIdx - k) % chordMidis.length) + chordMidis.length) % chordMidis.length;
        } else {
          const span = chordMidis.length > 1 ? chordMidis.length - 1 : 1;
          const stepPos = k % (span * 2);
          const waveOffset = stepPos <= span ? stepPos : span * 2 - stepPos;
          arpIdx = (startIdx + waveOffset) % chordMidis.length;
        }

        const midi = chordMidis[arpIdx];
        pushNote(cursor, subDurs[k], midi);
        prevMidi = midi;
        cursor += subDurs[k];
      }
    }
  } else if (style === 'syncopated') {
    let prevMidi = 64 + Math.floor(rng() * 11); // 64..74
    let skipDownbeatTicks = 0;

    for (let s = 0; s < metas.length; s++) {
      const meta = metas[s];
      if (meta.durTicks <= 0 || meta.chordPcs.length === 0) {
        skipDownbeatTicks = 0;
        continue;
      }

      const effectiveStart = meta.startTick + skipDownbeatTicks;
      const effectiveDur = meta.durTicks - skipDownbeatTicks;
      skipDownbeatTicks = 0;
      if (effectiveDur <= 0) {
        continue;
      }

      const chordMidis = collectPitchesForPcs(meta.chordPcs, 60, 83);
      const nextChordPcs = findNextNonRestChordPcs(metas, s);
      const nextChordMidis = collectPitchesForPcs(nextChordPcs, 60, 83);
      const cells = buildSyncopatedCells(effectiveDur, rng);

      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        const noteStart = effectiveStart + cell.offset;
        let noteDur = cell.dur;
        let pool = chordMidis;

        // Anticipate the upcoming step's harmony across the boundary when space permits.
        const canTieAcross =
          cell.isAnticipation &&
          nextChordMidis.length > 0 &&
          s + 1 < metas.length &&
          metas[s + 1].durTicks >= 2 &&
          noteStart + cell.dur === meta.startTick + meta.durTicks &&
          rng() < 0.6;

        if (canTieAcross) {
          pool = nextChordMidis;
          noteDur += 1;
          skipDownbeatTicks = 1;
        } else if (c > 0 && rng() < 0.3) {
          const scaleMidis = collectPitchesForPcs(
            buildStepScalePcs(meta.chordPcs, meta.chordRootPc),
            60,
            83
          );
          if (scaleMidis.length > 0) {
            pool = scaleMidis;
          }
        }

        const shift = c === 0 && s === 0 ? Math.floor(rng() * 5) - 2 : rng() < 0.5 ? 2 : -2;
        const midi = findClosestMidi(prevMidi + shift, pool, c > 0 ? prevMidi : null);
        pushNote(noteStart, noteDur, midi);
        prevMidi = midi;
      }
    }
  } else {
    // 'counterline': lower register (C3..G4 = 48..67), tracking bass/root on downbeats.
    let prevMidi = 52 + Math.floor(rng() * 6); // 52..57

    for (let s = 0; s < metas.length; s++) {
      const meta = metas[s];
      if (meta.durTicks <= 0 || meta.chordPcs.length === 0) continue;

      const rootPc = meta.bassRootPc !== null ? meta.bassRootPc : meta.chordPcs[0];
      const rootMidis = collectPitchesForPcs([rootPc], 48, 67);
      const chordMidis = collectPitchesForPcs(meta.chordPcs, 48, 67);
      const scaleMidis = collectPitchesForPcs(
        buildStepScalePcs(meta.chordPcs, meta.chordRootPc),
        48,
        67
      );

      const subDurs = buildCounterlineSubdivisions(meta.durTicks, rng);
      let cursor = meta.startTick;

      for (let k = 0; k < subDurs.length; k++) {
        let midi: number;
        if (k === 0) {
          // Prefer C3..C4 range for steady bass foundation while staying in 48..67
          const lowRoots = collectPitchesForPcs([rootPc], 48, 60);
          const pool = lowRoots.length > 0 ? lowRoots : rootMidis;
          const nudge = s === 0 ? (rng() < 0.5 ? -3 : 3) : 0;
          midi = findClosestMidi(prevMidi + nudge, pool, null);
        } else if (k === subDurs.length - 1 && meta.chordPcs.length > 1) {
          // Approach or chord 5th/3rd motion
          const altPool = scaleMidis.length > 0 ? scaleMidis : chordMidis;
          midi = findClosestMidi(prevMidi + (rng() < 0.5 ? 2 : -2), altPool, prevMidi);
        } else {
          midi = findClosestMidi(prevMidi + (rng() < 0.5 ? 4 : -3), chordMidis, prevMidi);
        }

        pushNote(cursor, subDurs[k], midi);
        prevMidi = midi;
        cursor += subDurs[k];
      }
    }
  }

  return sanitizeMelodyNotes(rawNotes, totalBeats);
}
