import { describe, expect, it, vi } from 'vitest';
import { decodeM4lState, encodeM4lState } from '../midi/progressionCodec';
import { STARTER_PRESETS } from '../music/presets';
import { buildTonnetzLattice, voiceMelodyNote } from '../music/tonnetz';
import {
  computeM4lPaneLayout,
  computeViewportTransform,
  latticeToScreen,
  melodyNoteToRect,
  type UiHitRegion,
} from './hitTest';
import { M4lController, type M4lEffect } from './m4lController';

function noteEffects(effects: readonly M4lEffect[]): Array<{ pitch: number; velocity: number }> {
  return effects
    .filter((e): e is Extract<M4lEffect, { type: 'note' }> => e.type === 'note')
    .map((e) => ({ pitch: e.pitch, velocity: e.velocity }));
}

describe('M4lController', () => {
  it('initializes with STARTER_PRESETS[0], transportSync=true, loop=true, velocity=96, and empty active notes', () => {
    const controller = new M4lController();
    const state = controller.getState();

    expect(state.progression.id).toBe(STARTER_PRESETS[0].id);
    expect(state.progression.name).toBe(STARTER_PRESETS[0].name);
    expect(state.progression.steps).toHaveLength(STARTER_PRESETS[0].steps.length);
    expect(state.transportSync).toBe(true);
    expect(state.loop).toBe(true);
    expect(state.velocity).toBe(96);
    expect(state.isPlaying).toBe(false);
    expect(state.playingStepIndex).toBeNull();
    expect(state.heldPitches).toEqual([]);
  });

  it('auditions plain lattice clicks without mutating progression steps or emitting state_out', () => {
    const controller = new M4lController();
    const initialStepCount = controller.getState().progression.steps.length;

    const effects = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });

    expect(controller.getState().selection).toEqual([{ kind: 'triangle', u: 0, v: 0, quality: 'M' }]);
    expect(controller.getState().activeChord.label).toBe('C');
    expect(controller.getState().progression.steps).toHaveLength(initialStepCount);
    expect(noteEffects(effects)).toEqual([
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
    ]);
    expect(effects.some((e) => e.type === 'schedule_audition_release')).toBe(true);
    expect(effects.some((e) => e.type === 'state_out')).toBe(false);

    // Clicking another chord before release turns off prior audition notes first
    const nextEffects = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
    expect(noteEffects(nextEffects)).toEqual([
      { pitch: 60, velocity: 0 },
      { pitch: 64, velocity: 0 },
      { pitch: 67, velocity: 0 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
      { pitch: 71, velocity: 96 },
    ]);
  });

  it('stages chords silently while Shift is held and auditions combined voiced chord with bass first on Shift release', () => {
    const controller = new M4lController();

    expect(noteEffects(controller.setShiftHeld(true))).toEqual([]);

    // Click #1: Em (t:0,1:m) starts fresh silent staging
    const click1 = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
    expect(noteEffects(click1)).toEqual([]);
    expect(click1.some((e) => e.type === 'schedule_audition_release')).toBe(false);
    expect(controller.getState().selection).toEqual([{ kind: 'triangle', u: 0, v: 1, quality: 'm' }]);

    // Click #2: C (t:0,0:M) -> Cmaj7/E silently
    const click2 = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    expect(noteEffects(click2)).toEqual([]);
    expect(controller.getState().activeChord.label).toBe('Cmaj7/E');
    expect(controller.getState().selection).toEqual([
      { kind: 'triangle', u: 0, v: 1, quality: 'm' },
      { kind: 'triangle', u: 0, v: 0, quality: 'M' },
    ]);

    // Click #3: C again toggles it off
    const click3 = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    expect(noteEffects(click3)).toEqual([]);
    expect(controller.getState().selection).toEqual([{ kind: 'triangle', u: 0, v: 1, quality: 'm' }]);

    // Click #4: C again toggles it back on -> [Em, C]
    const click4 = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    expect(noteEffects(click4)).toEqual([]);
    expect(controller.getState().selection).toEqual([
      { kind: 'triangle', u: 0, v: 1, quality: 'm' },
      { kind: 'triangle', u: 0, v: 0, quality: 'M' },
    ]);

    // Shift release emits audition notes with E4 (64) bass first!
    const releaseEffects = controller.setShiftHeld(false);
    expect(noteEffects(releaseEffects)).toEqual([
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
      { pitch: 71, velocity: 96 },
      { pitch: 72, velocity: 96 },
    ]);
    expect(releaseEffects.some((e) => e.type === 'schedule_audition_release')).toBe(true);

    // Releasing Shift again without staging emits nothing
    expect(noteEffects(controller.setShiftHeld(false))).toEqual([]);
  });

  it('quick-adds step (beats=2) on double-click, auditions it, updates status, and emits valid state_out', () => {
    const controller = new M4lController();
    const prevSteps = controller.getState().progression.steps.length;

    const effects = controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    const nextState = controller.getState();

    expect(nextState.progression.steps).toHaveLength(prevSteps + 1);
    const added = nextState.progression.steps[nextState.progression.steps.length - 1];
    expect(added.beats).toBe(2);
    expect(added.targets).toEqual([{ kind: 'triangle', u: 0, v: 0, quality: 'M' }]);
    expect(nextState.status.toLowerCase()).toContain('added');
    expect(noteEffects(effects)).toEqual([
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
    ]);

    const stateOut = effects.find((e) => e.type === 'state_out');
    expect(stateOut).toBeDefined();
    if (stateOut && stateOut.type === 'state_out') {
      expect(stateOut.encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      const decoded = decodeM4lState(stateOut.encoded);
      expect(decoded.error).toBeNull();
      expect(decoded.state?.progression.steps).toHaveLength(prevSteps + 1);
    }
  });

  it('drives synced Ableton playback accurately including 1-step loops and clean stops', () => {
    const controller = new M4lController();

    // Start Ableton transport -> beat 0 plays step 0 (Dm7: D3=50, F3=53, A3=57, C4=60 -> wait: D3? No: voiceChord(Dm7, D=2) -> anchor 62: [62, 65, 69, 72])
    const playStart = controller.onLivePlaying(true);
    expect(noteEffects(playStart)).toEqual([]);
    expect(controller.getState().isPlaying).toBe(true);

    const beat0 = controller.onLiveBeat(0);
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(noteEffects(beat0)).toEqual([
      { pitch: 62, velocity: 96 },
      { pitch: 65, velocity: 96 },
      { pitch: 69, velocity: 96 },
      { pitch: 72, velocity: 96 },
    ]);

    // Beat 1 inside a 2-beat step holds without retriggering
    const beat1 = controller.onLiveBeat(1);
    expect(noteEffects(beat1)).toEqual([]);
    expect(controller.getState().playingStepIndex).toBe(0);

    // Beat 2 turns off step 0 and plays step 1 (G7: G3=55, B3=59, D4=62, F4=65)
    const beat2 = controller.onLiveBeat(2);
    expect(controller.getState().playingStepIndex).toBe(1);
    expect(noteEffects(beat2)).toEqual([
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
      { pitch: 69, velocity: 0 },
      { pitch: 72, velocity: 0 },
      { pitch: 55, velocity: 96 },
      { pitch: 59, velocity: 96 },
      { pitch: 62, velocity: 96 },
      { pitch: 65, velocity: 96 },
    ]);

    // Stop Ableton transport releases all active sequence notes
    const stopEffects = controller.onLivePlaying(false);
    expect(controller.getState().isPlaying).toBe(false);
    expect(controller.getState().playingStepIndex).toBeNull();
    expect(noteEffects(stopEffects)).toEqual([
      { pitch: 55, velocity: 0 },
      { pitch: 59, velocity: 0 },
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
    ]);

    // Single-step progression with beats=2 and loop=true must retrigger on beat=2!
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // C: [60, 64, 67], beats=2
    controller.releaseAudition();
    controller.onLivePlaying(true);

    const single0 = controller.onLiveBeat(0);
    expect(noteEffects(single0)).toEqual([
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
    ]);
    expect(noteEffects(controller.onLiveBeat(1))).toEqual([]);

    const singleLoop2 = controller.onLiveBeat(2);
    expect(noteEffects(singleLoop2)).toEqual([
      { pitch: 60, velocity: 0 },
      { pitch: 64, velocity: 0 },
      { pitch: 67, velocity: 0 },
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
    ]);
  });

  it('ignores Ableton transport when transportSync=false, drives standalone ticks, and flushes notes on sync disable', () => {
    const controller = new M4lController();

    // Start Ableton synced playback at beat 0
    controller.onLivePlaying(true);
    controller.onLiveBeat(0);
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(controller.getState().heldPitches).toEqual([62, 65, 69, 72]);

    // Toggling Sync OFF mid-Ableton-playback flushes held sequence notes immediately
    const disableEffects = controller.setTransportSync(false);
    expect(controller.getState().transportSync).toBe(false);
    expect(controller.getState().isPlaying).toBe(false);
    expect(controller.getState().playingStepIndex).toBeNull();
    expect(controller.getState().heldPitches).toEqual([]);
    expect(noteEffects(disableEffects)).toEqual([
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
      { pitch: 69, velocity: 0 },
      { pitch: 72, velocity: 0 },
    ]);

    // Live transport messages are completely ignored while Sync is OFF
    expect(controller.onLivePlaying(true)).toEqual([]);
    expect(controller.onLiveBeat(0)).toEqual([]);
    expect(controller.getState().isPlaying).toBe(false);

    // Standalone play + local beat ticks drive progression independently
    const startStandalone = controller.toggleStandalonePlay();
    expect(controller.getState().isPlaying).toBe(true);
    expect(startStandalone.some((e) => e.type === 'standalone_transport' && e.active === true)).toBe(true);

    const tick0 = controller.onLocalBeatTick();
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(noteEffects(tick0)).toEqual([
      { pitch: 62, velocity: 96 },
      { pitch: 65, velocity: 96 },
      { pitch: 69, velocity: 96 },
      { pitch: 72, velocity: 96 },
    ]);

    // Tick 1 holds step 0 (2b), Tick 2 moves to step 1
    expect(noteEffects(controller.onLocalBeatTick())).toEqual([]);
    const tick2 = controller.onLocalBeatTick();
    expect(controller.getState().playingStepIndex).toBe(1);
    expect(noteEffects(tick2)).toEqual([
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
      { pitch: 69, velocity: 0 },
      { pitch: 72, velocity: 0 },
      { pitch: 55, velocity: 96 },
      { pitch: 59, velocity: 96 },
      { pitch: 62, velocity: 96 },
      { pitch: 65, velocity: 96 },
    ]);

    // Stop standalone playback cleanly
    const stopStandalone = controller.toggleStandalonePlay();
    expect(controller.getState().isPlaying).toBe(false);
    expect(controller.getState().playingStepIndex).toBeNull();
    expect(noteEffects(stopStandalone)).toEqual([
      { pitch: 55, velocity: 0 },
      { pitch: 59, velocity: 0 },
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
    ]);
  });

  it('syncs and clamps Live BPM [40, 200] without corrupting preset identity or state_out', () => {
    const controller = new M4lController();

    controller.onLiveTempo(134.6);
    expect(controller.getState().progression.bpm).toBe(135);
    expect(controller.getState().progression.id).toBe(STARTER_PRESETS[0].id);
    expect(controller.getState().progression.name).toBe(STARTER_PRESETS[0].name);

    controller.onLiveTempo(22);
    expect(controller.getState().progression.bpm).toBe(40);

    controller.onLiveTempo(255);
    expect(controller.getState().progression.bpm).toBe(200);

    controller.onLiveTempo(Number.NaN);
    expect(controller.getState().progression.bpm).toBe(200);
  });

  it('emits metro_interval instead of standalone_transport when Live tempo or BPM changes during standalone playback', () => {
    const controller = new M4lController();
    controller.setTransportSync(false);
    controller.toggleStandalonePlay();
    expect(controller.getState().standalonePlaying).toBe(true);

    const tempoEffects = controller.onLiveTempo(132);
    expect(tempoEffects).toContainEqual({ type: 'metro_interval', bpm: 132 });
    expect(tempoEffects.some((e) => e.type === 'standalone_transport')).toBe(false);

    const bpmEffects = controller.setBpm(140);
    expect(bpmEffects).toContainEqual({ type: 'metro_interval', bpm: 140 });
    expect(bpmEffects.some((e) => e.type === 'standalone_transport')).toBe(false);
  });

  it('maintains separate refcounted pools across sequence & audition and flushes everything on panic()', () => {
    const controller = new M4lController();
    // Set step 0 to C major [60, 64, 67]
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    controller.releaseAudition();

    controller.onLivePlaying(true);
    controller.onLiveBeat(0);
    expect(controller.getState().heldPitches).toEqual([60, 64, 67]);

    // Audition Em [64, 67, 71] while sequence holds [60, 64, 67]
    const auditionEffects = controller.clickLatticeTarget({ kind: 'triangle', u: 0, v: 1, quality: 'm' });
    expect(noteEffects(auditionEffects)).toEqual([
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
      { pitch: 71, velocity: 96 },
    ]);

    // releaseAudition() must turn off ONLY 71, keeping 60, 64, 67 sustained!
    const releaseAud = controller.releaseAudition();
    expect(noteEffects(releaseAud)).toEqual([{ pitch: 71, velocity: 0 }]);
    expect(controller.getState().heldPitches).toEqual([60, 64, 67]);

    // Audition F [53, 57, 60] again and then panic()
    controller.clickLatticeTarget({ kind: 'triangle', u: -1, v: 0, quality: 'M' });
    const panicEffects = controller.panic();
    expect(panicEffects.some((e) => e.type === 'panic_flush')).toBe(true);
    expect(noteEffects(panicEffects)).toEqual([
      { pitch: 53, velocity: 0 },
      { pitch: 57, velocity: 0 },
      { pitch: 60, velocity: 0 },
      { pitch: 64, velocity: 0 },
      { pitch: 67, velocity: 0 },
    ]);
    expect(controller.getState().heldPitches).toEqual([]);
    expect(controller.getState().playingStepIndex).toBeNull();
  });

  it('restores valid serialized state preserving bass-anchor order without re-emitting state_out, and rejects corrupt blobs safely', () => {
    const controller = new M4lController();
    const encoded = encodeM4lState({
      version: 1,
      progression: {
        id: 'als-saved',
        name: 'Bass Anchor Test',
        bpm: 108,
        octave: 1,
        isPreset: false,
        steps: [
          {
            id: 's-1',
            beats: 4,
            targets: [
              { kind: 'node', u: 0, v: 1 }, // E bass first!
              { kind: 'triangle', u: 0, v: 0, quality: 'M' }, // C -> Cmaj7/E (with G, B, C -> wait: E + C triad = E, C, E, G -> C/E!)
            ],
          },
        ],
      },
      velocity: 110,
      loop: false,
      transportSync: false,
    });

    const restoreEffects = controller.restoreSerializedState(encoded);
    expect(restoreEffects.some((e) => e.type === 'state_out')).toBe(false);
    expect(restoreEffects.some((e) => e.type === 'sync_state')).toBe(true);
    expect(restoreEffects.some((e) => e.type === 'redraw')).toBe(true);

    const restored = controller.getState();
    expect(restored.progression.name).toBe('Bass Anchor Test');
    expect(restored.progression.bpm).toBe(108);
    expect(restored.progression.octave).toBe(1);
    expect(restored.progression.steps[0].targets).toEqual([
      { kind: 'node', u: 0, v: 1 },
      { kind: 'triangle', u: 0, v: 0, quality: 'M' },
    ]);
    expect(restored.activeChord.label).toBe('C/E');
    expect(restored.velocity).toBe(110);
    expect(restored.loop).toBe(false);
    expect(restored.transportSync).toBe(false);

    // Corrupted blob preserves existing progression and surfaces helpful status notice
    const badEffects = controller.restoreSerializedState('%%%corrupted%%%');
    expect(badEffects.some((e) => e.type === 'state_out')).toBe(false);
    expect(badEffects.some((e) => e.type === 'status')).toBe(true);
    expect(controller.getState().progression.name).toBe('Bass Anchor Test');
    expect(controller.getState().status.toLowerCase()).toContain('restore');
  });

  it('emits create_clip_payload for non-empty progressions and actionable status notice when empty', () => {
    const controller = new M4lController();

    const clipEffects = controller.triggerCreateClip();
    const payloadEffect = clipEffects.find((e) => e.type === 'create_clip_payload');
    expect(payloadEffect).toBeDefined();
    if (payloadEffect && payloadEffect.type === 'create_clip_payload') {
      expect(payloadEffect.payload.clipName).toBe(STARTER_PRESETS[0].name);
      expect(payloadEffect.payload.totalBeats).toBe(8);
      expect(payloadEffect.payload.notes.length).toBeGreaterThan(0);
    }

    controller.clearProgression();
    const emptyEffects = controller.triggerCreateClip();
    expect(emptyEffects.some((e) => e.type === 'create_clip_payload')).toBe(false);
    expect(emptyEffects.some((e) => e.type === 'status')).toBe(true);
    expect(controller.getState().status.toLowerCase()).toContain('add');
  });

  it('handles canvas click routing across UI regions and lattice hits', () => {
    const controller = new M4lController();
    const lattice = buildTonnetzLattice();
    const transform = computeViewportTransform(lattice, 860, 640);
    const regions: UiHitRegion[] = [
      { id: 'btn-loop', x: 10, y: 10, width: 60, height: 30, action: { kind: 'toggle_loop' } },
      { id: 'btn-step-beats', x: 100, y: 530, width: 40, height: 24, action: { kind: 'cycle_step_beats', stepIndex: 0 } },
    ];

    controller.handleCanvasClick(30, 20, transform, regions);
    expect(controller.getState().loop).toBe(false);

    controller.handleCanvasClick(110, 540, transform, regions);
    expect(controller.getState().progression.steps[0].beats).toBe(4);

    const cTri = lattice.triangleById.get('t:0,0:M')!;
    const cScreen = latticeToScreen(cTri.centroid.x, cTri.centroid.y, transform);
    controller.handleCanvasClick(cScreen.x, cScreen.y, transform, regions, true);
    expect(controller.getState().progression.steps).toHaveLength(5);
    expect(controller.getState().activeChord.label).toBe('C');
  });

  it('supports non-loop playback stop at end, step manipulation, presets, velocity, and octave updates', () => {
    const controller = new M4lController();

    // Non-loop Ableton playback stops cleanly past totalBeats
    controller.setLoop(false);
    controller.onLivePlaying(true);
    controller.onLiveBeat(0); // step 0 (0..2)
    expect(controller.getState().playingStepIndex).toBe(0);
    const pastEnd = controller.onLiveBeat(8); // totalBeats = 8 -> null
    expect(controller.getState().playingStepIndex).toBeNull();
    expect(noteEffects(pastEnd)).toEqual([
      { pitch: 62, velocity: 0 },
      { pitch: 65, velocity: 0 },
      { pitch: 69, velocity: 0 },
      { pitch: 72, velocity: 0 },
    ]);
    controller.onLivePlaying(false);

    // Preset cycling
    controller.cyclePreset(1);
    expect(controller.getState().progression.id).toBe(STARTER_PRESETS[1].id);
    expect(controller.getState().presetIndex).toBe(1);

    // Velocity & Octave clamping + state_out
    const velEffects = controller.setVelocity(140);
    expect(controller.getState().velocity).toBe(127);
    expect(velEffects.some((e) => e.type === 'state_out')).toBe(true);

    const octEffects = controller.setOctave(-1);
    expect(controller.getState().progression.octave).toBe(-1);
    expect(octEffects.some((e) => e.type === 'state_out')).toBe(true);

    // Step editing: move, duplicate, remove, addActiveChord, selectStep, auditionSelection, clearSelection
    const initialLen = controller.getState().progression.steps.length;
    controller.duplicateStep(0);
    expect(controller.getState().progression.steps).toHaveLength(initialLen + 1);
    controller.moveStep(0, 1);
    controller.removeStep(1);
    expect(controller.getState().progression.steps).toHaveLength(initialLen);

    controller.clickLatticeTarget({ kind: 'node', u: 0, v: 0 });
    controller.addActiveChord();
    expect(controller.getState().progression.steps).toHaveLength(initialLen + 1);

    // Re-auditioning while node 48 is still held turns off 48 first, then re-triggers 48
    const audSelWhileHeld = controller.auditionSelection();
    expect(noteEffects(audSelWhileHeld)).toEqual([
      { pitch: 48, velocity: 0 },
      { pitch: 48, velocity: 127 },
    ]);

    controller.releaseAudition();
    const audSelClean = controller.auditionSelection();
    expect(noteEffects(audSelClean)).toEqual([{ pitch: 48, velocity: 127 }]);

    controller.selectStep(0);
    expect(controller.getState().selection).toEqual(STARTER_PRESETS[1].steps[0].targets);

    controller.clearSelection();
    expect(controller.getState().selection).toEqual([]);

    const statusEffects = controller.setStatus('Created 16-note clip in slot 2.');
    expect(controller.getState().status).toBe('Created 16-note clip in slot 2.');
    expect(statusEffects.some((e) => e.type === 'redraw')).toBe(true);
  });

  it('transposes key C..B by rebuilding lattice, relabeling chords without mutating coordinates, and supports undo/redo', () => {
    const controller = new M4lController();
    expect(controller.getState().transpose).toBe(0);
    expect(controller.getState().keyName).toBe('C');
    expect(controller.getState().canUndo).toBe(false);

    const effects = controller.setTranspose(7); // Key G
    const stateG = controller.getState();

    expect(stateG.transpose).toBe(7);
    expect(stateG.keyName).toBe('G');
    expect(stateG.progression.transpose).toBe(7);
    expect(stateG.canUndo).toBe(true);
    expect(controller.getLattice().nodeById.get('n:0,0')?.name).toBe('G');
    expect(controller.getLattice().triangleById.get('t:0,0:M')?.label).toBe('G');
    // Starter preset step 0 (Dm7 in C) becomes Am7 in G while keeping base target coords intact
    expect(stateG.activeChord.label).toBe('Am7');
    expect(stateG.progression.steps[0].targets).toEqual(STARTER_PRESETS[0].steps[0].targets);

    // State out encodes v2 with k=7
    const stateOut = effects.find((e) => e.type === 'state_out');
    expect(stateOut).toBeDefined();
    if (stateOut && stateOut.type === 'state_out') {
      const decoded = decodeM4lState(stateOut.encoded);
      expect(decoded.state?.progression.transpose).toBe(7);
    }

    // Wraparound nudgeTranspose across 11 -> 0 and 0 -> 11
    controller.setTranspose(11);
    expect(controller.getState().keyName).toBe('B');
    controller.nudgeTranspose(1);
    expect(controller.getState().transpose).toBe(0);
    controller.nudgeTranspose(-1);
    expect(controller.getState().transpose).toBe(11);

    // Undo back to 0 -> 7 -> 0
    controller.undo();
    expect(controller.getState().transpose).toBe(0);
    controller.undo();
    expect(controller.getState().transpose).toBe(11);
    controller.undo();
    expect(controller.getState().transpose).toBe(7);
    controller.undo();
    expect(controller.getState().transpose).toBe(0);
    expect(controller.getLattice().nodeById.get('n:0,0')?.name).toBe('C');
    expect(controller.getState().activeChord.label).toBe('Dm7');
    expect(controller.getState().canRedo).toBe(true);

    controller.redo();
    expect(controller.getState().transpose).toBe(7);
    expect(controller.getLattice().nodeById.get('n:0,0')?.name).toBe('G');
  });

  it('drives 16th-tick fractional playback with tied melody notes, independent refcounting, transpose, and track mutes', () => {
    const controller = new M4lController();
    controller.clearProgression();
    // Step 0: C (0.75b = 3 ticks -> [60, 64, 67]); Step 1: F (1.25b = 5 ticks -> [53, 57, 60])
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    controller.quickAddTarget({ kind: 'triangle', u: -1, v: 0, quality: 'M' });
    controller.releaseAudition();
    controller.setStepBeats(0, 0.75);
    controller.setStepBeats(1, 1.25);

    // Melody: C5 (72) at 0..0.5b (ticks 0..2), E4 (64) at 0.5..1.25b (ticks 2..5 — tied across tick 3 chord change!)
    controller.toggleMelodyCell(0, 72, 0.5);
    controller.toggleMelodyCell(0.5, 64, 0.75);
    controller.releaseAudition();

    controller.onLivePlaying(true);

    // Tick 0: Step 0 chords [60,64,67] + Melody 72 ON
    const t0 = controller.onLiveTick16(0);
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(controller.getState().playingTick16).toBe(0);
    expect(controller.getState().playheadBeat).toBe(0);
    expect(noteEffects(t0)).toEqual([
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
      { pitch: 72, velocity: 96 },
    ]);

    // Tick 1: holds cleanly
    expect(noteEffects(controller.onLiveTick16(1))).toEqual([]);
    expect(controller.getState().playingTick16).toBe(1);
    expect(controller.getState().playheadBeat).toBe(0.25);

    // Tick 2: Melody 72 OFF, Melody 64 ON (Step 0 chord still holds 64 too!)
    const t2 = controller.onLiveTick16(2);
    expect(noteEffects(t2)).toEqual([
      { pitch: 72, velocity: 0 },
      { pitch: 64, velocity: 96 },
    ]);

    // Tick 3 (0.75b chord change C -> F): 60 & 67 release, 64 MUST STAY ON via melodyCounts, F [53,57,60] triggers!
    const t3 = controller.onLiveTick16(3);
    expect(controller.getState().playingStepIndex).toBe(1);
    expect(noteEffects(t3)).toEqual([
      { pitch: 60, velocity: 0 },
      { pitch: 67, velocity: 0 },
      { pitch: 53, velocity: 96 },
      { pitch: 57, velocity: 96 },
      { pitch: 60, velocity: 96 },
    ]);
    expect(controller.getState().heldPitches).toEqual([53, 57, 60, 64]);

    // Tick 4: holds
    expect(noteEffects(controller.onLiveTick16(4))).toEqual([]);

    // Tick 5: tied melody 64 expires -> 64 OFF!
    const t5 = controller.onLiveTick16(5);
    expect(noteEffects(t5)).toEqual([{ pitch: 64, velocity: 0 }]);
    expect(controller.getState().heldPitches).toEqual([53, 57, 60]);

    // Tick 8: loop wrap -> Step 1 releases, Step 0 + Melody 72 re-trigger!
    const t8 = controller.onLiveTick16(8);
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(controller.getState().playingTick16).toBe(0);
    expect(noteEffects(t8)).toEqual([
      { pitch: 53, velocity: 0 },
      { pitch: 57, velocity: 0 },
      { pitch: 60, velocity: 0 },
      { pitch: 60, velocity: 96 },
      { pitch: 64, velocity: 96 },
      { pitch: 67, velocity: 96 },
      { pitch: 72, velocity: 96 },
    ]);
    controller.onLivePlaying(false);

    // Transpose to G (7) + standalone 16th-tick playback + live mute release
    controller.setTranspose(7);
    controller.setTransportSync(false);
    controller.toggleStandalonePlay();

    const local0 = controller.onLocalTick16();
    // In key G: C->G [55,59,62], C5(72)->G4(67)
    expect(noteEffects(local0)).toEqual([
      { pitch: 55, velocity: 96 },
      { pitch: 59, velocity: 96 },
      { pitch: 62, velocity: 96 },
      { pitch: 67, velocity: 96 },
    ]);

    // Muting chords mid-playback immediately turns off chord notes while melody stays held
    const muteChordsEffects = controller.toggleChordsMuted();
    expect(controller.getState().chordsMuted).toBe(true);
    expect(noteEffects(muteChordsEffects)).toEqual([
      { pitch: 55, velocity: 0 },
      { pitch: 59, velocity: 0 },
      { pitch: 62, velocity: 0 },
    ]);
    expect(controller.getState().heldPitches).toEqual([67]);

    // Muting melody mid-playback immediately turns off melody notes
    const muteMelEffects = controller.toggleMelodyMuted();
    expect(controller.getState().melodyMuted).toBe(true);
    expect(noteEffects(muteMelEffects)).toEqual([{ pitch: 67, velocity: 0 }]);
    expect(controller.getState().heldPitches).toEqual([]);
  });

  it('keeps back-to-back identical melody pitches separated with Note Off before re-attack', () => {
    const controller = new M4lController();
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    controller.releaseAudition();
    controller.toggleMelodyCell(0, 72, 0.5);
    controller.toggleMelodyCell(0.5, 72, 0.5);
    controller.releaseAudition();
    controller.toggleChordsMuted();

    controller.onLivePlaying(true);
    expect(noteEffects(controller.onLiveTick16(0))).toEqual([{ pitch: 72, velocity: 96 }]);
    expect(noteEffects(controller.onLiveTick16(1))).toEqual([]);
    expect(noteEffects(controller.onLiveTick16(2))).toEqual([
      { pitch: 72, velocity: 0 },
      { pitch: 72, velocity: 96 },
    ]);
  });

  it('synchronizes melody notes cleanly across fractional setStepBeats, adjustStepBeats, remove, duplicate, and move', () => {
    const controller = new M4lController();
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // 2b
    controller.quickAddTarget({ kind: 'triangle', u: 1, v: 0, quality: 'M' }); // 2b
    controller.toggleMelodyCell(0.5, 72, 0.5);
    controller.toggleMelodyCell(2.5, 74, 0.5);

    // Resize step 0 from 2b -> 1.5b via adjustStepBeats(-0.5) -> step 1 note shifts 2.5 -> 2.0
    controller.adjustStepBeats(0, -0.25);
    controller.adjustStepBeats(0, -0.25);
    expect(controller.getState().progression.steps[0].beats).toBe(1.5);
    expect(controller.getState().melody.map((n) => [n.startBeat, n.midi])).toEqual([
      [0.5, 72],
      [2, 74],
    ]);

    // Duplicate step 0 -> duplicates 72 into slot 1 (1.5..3.0), shifts 74 to 3.5
    controller.duplicateStep(0);
    expect(controller.getState().melody.map((n) => [n.startBeat, n.midi])).toEqual([
      [0.5, 72],
      [2, 72],
      [3.5, 74],
    ]);

    // Remove step 0 -> removes first 72, shifts later notes left by 1.5b
    controller.removeStep(0);
    expect(controller.getState().melody.map((n) => [n.startBeat, n.midi])).toEqual([
      [0.5, 72],
      [2, 74],
    ]);

    // Move step 0 (1.5b, note at 0.5) right past step 1 (2b, note at 2) -> notes swap with their steps!
    controller.moveStep(0, 1);
    expect(controller.getState().melody.map((n) => [n.startBeat, n.midi])).toEqual([
      [0.5, 74],
      [2.5, 72],
    ]);
  });

  it('supports entryMode melody vertex entry, + Rest cursor advance, Piano-Roll cell edits, and auto-generate melody', () => {
    const controller = new M4lController();
    controller.setTranspose(7); // G
    controller.setViewMode('split');
    controller.setEntryMode('melody');

    // Click vertex n:0,0 (base C -> C5=72, voiced in G -> G4=67), advances cursor 0 -> 0.5
    const v1 = controller.clickLatticeTarget({ kind: 'node', u: 0, v: 0 });
    expect(noteEffects(v1)).toEqual([{ pitch: voiceMelodyNote(72, 7, 0), velocity: 96 }]);
    expect(controller.getState().melodyCursorBeat).toBe(0.5);
    expect(controller.getState().melody).toHaveLength(1);
    expect(controller.getState().melody[0].midi).toBe(72);

    // Insert rest advances cursor 0.5 -> 1.0 without adding note
    controller.insertMelodyRest();
    expect(controller.getState().melodyCursorBeat).toBe(1.0);
    expect(controller.getState().melody).toHaveLength(1);

    // Click vertex n:1,0 (base G -> G5=79, voiced in G -> D5=74) turns off previous audition 67 first
    const v2 = controller.clickLatticeTarget({ kind: 'node', u: 1, v: 0 });
    expect(noteEffects(v2)).toEqual([
      { pitch: 67, velocity: 0 },
      { pitch: 74, velocity: 96 },
    ]);
    expect(controller.getState().melody[1].startBeat).toBe(1.0);
    expect(controller.getState().melody[1].midi).toBe(79);
    expect(controller.getState().melodyCursorBeat).toBe(1.5);

    // Adjust selected note duration +0.25 and remove
    const noteId = controller.getState().selectedMelodyNoteId!;
    controller.dispatchUiAction({ kind: 'set_melody_duration', noteId, delta: 0.25 });
    expect(controller.getState().melody[1].durationBeats).toBe(0.75);
    controller.dispatchUiAction({ kind: 'remove_melody_note', noteId });
    expect(controller.getState().melody).toHaveLength(1);

    // Auto-generate melody across style cycling + deterministic seed vs fresh variation
    controller.cycleMelodyStyle(1);
    expect(controller.getState().melodyStyle).toBe('arpeggio');
    controller.generateMelody();
    const firstGen = controller.getState().melody.map((n) => ({
      startBeat: n.startBeat,
      durationBeats: n.durationBeats,
      midi: n.midi,
    }));
    expect(firstGen.length).toBeGreaterThan(0);

    controller.generateMelody();
    const secondGen = controller.getState().melody.map((n) => ({
      startBeat: n.startBeat,
      durationBeats: n.durationBeats,
      midi: n.midi,
    }));
    expect(secondGen).not.toEqual(firstGen);

    // Explicit seed is deterministic
    controller.generateMelody('lyrical', 42);
    const seed42A = controller.getState().melody.map((n) => [n.startBeat, n.midi]);
    controller.generateMelody('lyrical', 42);
    const seed42B = controller.getState().melody.map((n) => [n.startBeat, n.midi]);
    expect(seed42A).toEqual(seed42B);

    controller.clearMelody();
    expect(controller.getState().melody).toEqual([]);

    // Canvas click inside Melody Roll grid toggles cell, and in viewMode='melody' ignores lattice hits
    controller.setViewMode('melody');
    const layout = computeM4lPaneLayout(
      controller.getLattice(),
      860,
      640,
      'melody',
      8,
      0.5,
      60,
      24
    );
    const cellRect = melodyNoteToRect(1.5, 0.5, 72, layout.melodyGrid!)!;
    controller.handleCanvasClick(
      cellRect.x + 4,
      cellRect.y + cellRect.height / 2,
      computeViewportTransform(controller.getLattice(), 860, 640),
      [],
      false,
      layout.melodyGrid
    );
    expect(controller.getState().melody).toHaveLength(1);
    expect(controller.getState().melody[0].startBeat).toBe(1.5);
    expect(controller.getState().melody[0].midi).toBe(72);
  });

  it('filters create_clip_payload by clipTarget (all, chords, melody) and emits notice when melody clip is empty', () => {
    const controller = new M4lController();
    controller.setTranspose(7); // Key G
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' }); // C -> G [55, 59, 62]
    controller.releaseAudition();

    // clipTarget='melody' with empty melody emits status notice and NO payload
    controller.setClipTarget('melody');
    const emptyMelClip = controller.triggerCreateClip();
    expect(emptyMelClip.some((e) => e.type === 'create_clip_payload')).toBe(false);
    expect(emptyMelClip.some((e) => e.type === 'status')).toBe(true);
    expect(controller.getState().status.toLowerCase()).toContain('melody');

    // Add a melody note C5 (72) -> voiced G4 (67)
    controller.toggleMelodyCell(0, 72, 1);

    // 'melody' exports only melody (1 note: pitch 67)
    const melOnly = controller.triggerCreateClip();
    const melPayload = melOnly.find((e) => e.type === 'create_clip_payload');
    expect(melPayload?.type === 'create_clip_payload' && melPayload.payload.notes).toHaveLength(1);
    if (melPayload?.type === 'create_clip_payload') {
      expect(melPayload.payload.notes[0].pitch).toBe(67);
    }

    // 'chords' exports only chords (3 notes: [55, 59, 62])
    controller.setClipTarget('chords');
    const chordsOnly = controller.triggerCreateClip();
    const chordsPayload = chordsOnly.find((e) => e.type === 'create_clip_payload');
    if (chordsPayload?.type === 'create_clip_payload') {
      expect(chordsPayload.payload.notes.map((n) => n.pitch)).toEqual([55, 59, 62]);
    }

    // 'all' exports chords + melody (4 notes total)
    controller.cycleClipTarget(-1); // back to 'all' (chords -> all)
    expect(controller.getState().clipTarget).toBe('all');
    const allClip = controller.triggerCreateClip();
    const allPayload = allClip.find((e) => e.type === 'create_clip_payload');
    if (allPayload?.type === 'create_clip_payload') {
      expect(allPayload.payload.notes.map((n) => n.pitch).sort((a, b) => a - b)).toEqual([
        55, 59, 62, 67,
      ]);
    }
  });

  it('persists and restores v2 state including transpose, fractional beats, melody, clipTarget, and mutes', () => {
    const controller = new M4lController();
    controller.setTranspose(7);
    controller.setStepBeats(0, 1.5);
    controller.toggleMelodyCell(0.5, 72, 0.75);
    controller.setClipTarget('melody');
    controller.toggleChordsMuted();

    const stateOutEffect = controller
      .toggleMelodyMuted()
      .find((e): e is Extract<M4lEffect, { type: 'state_out' }> => e.type === 'state_out');
    expect(stateOutEffect).toBeDefined();

    const fresh = new M4lController();
    const restoreEffects = fresh.restoreSerializedState(stateOutEffect!.encoded);
    expect(restoreEffects.some((e) => e.type === 'state_out')).toBe(false);

    const restored = fresh.getState();
    expect(restored.transpose).toBe(7);
    expect(restored.keyName).toBe('G');
    expect(fresh.getLattice().nodeById.get('n:0,0')?.name).toBe('G');
    expect(restored.progression.steps[0].beats).toBe(1.5);
    expect(restored.melody).toHaveLength(1);
    expect(restored.melody[0].startBeat).toBe(0.5);
    expect(restored.melody[0].durationBeats).toBe(0.75);
    expect(restored.clipTarget).toBe('melody');
    expect(restored.chordsMuted).toBe(true);
    expect(restored.melodyMuted).toBe(true);
  });

  it('handles 0.25b/3b steps, quick beat cycling, rewind flush, non-loop standalone stop, and melodyMuted audition suppression', () => {
    const controller = new M4lController();
    controller.clearProgression();
    controller.quickAddTarget({ kind: 'triangle', u: 0, v: 0, quality: 'M' });
    controller.quickAddTarget({ kind: 'triangle', u: 1, v: 0, quality: 'M' });
    controller.releaseAudition();

    // Quick beat cycle over QUICK_STEP_BEATS: 2 -> 3 -> 4 -> 6 -> 8 -> 0.5 -> 1 -> 1.5
    controller.dispatchUiAction({ kind: 'cycle_step_beats', stepIndex: 0, quick: true });
    expect(controller.getState().progression.steps[0].beats).toBe(3);
    controller.setStepBeats(1, 0.25);
    expect(controller.getState().progression.steps[1].beats).toBe(0.25);

    // Melody muted suppresses audition on vertex entry & cell toggle while still editing melody
    controller.setMelodyMuted(true);
    controller.setEntryMode('melody');
    const mutedEntry = controller.clickLatticeTarget({ kind: 'node', u: 0, v: 0 });
    expect(noteEffects(mutedEntry)).toEqual([]);
    expect(controller.getState().melody).toHaveLength(1);
    expect(controller.getState().melodyCursorBeat).toBe(0.5);

    // Live rewind (tick 12 -> tick 0) cleanly flushes active notes and restarts step 0
    controller.setMelodyMuted(false);
    controller.onLivePlaying(true);
    controller.onLiveTick16(12); // inside step 1 (3.0b = tick 12)
    expect(controller.getState().playingStepIndex).toBe(1);
    const rewound = controller.onLiveTick16(0);
    expect(controller.getState().playingStepIndex).toBe(0);
    expect(noteEffects(rewound)).toContainEqual({ pitch: 60, velocity: 96 });
    controller.onLivePlaying(false);

    // Standalone 16th-tick non-loop stops cleanly after totalTicks (3.25b = 13 ticks)
    controller.setLoop(false);
    controller.setTransportSync(false);
    controller.toggleStandalonePlay();
    for (let t = 0; t < 13; t++) {
      controller.onLocalTick16(1);
      expect(controller.getState().standalonePlaying).toBe(true);
    }
    const endEffects = controller.onLocalTick16(1); // tick 13 === totalTicks -> stops!
    expect(controller.getState().standalonePlaying).toBe(false);
    expect(controller.getState().playingStepIndex).toBeNull();
    expect(controller.getState().playingTick16).toBeNull();
    expect(endEffects.some((e) => e.type === 'standalone_transport' && e.active === false)).toBe(
      true
    );
  });

  it('generates distinct unseeded melodies across fresh controller instances and repeated clicks while preserving explicit seeds', () => {
    try {
      let randIdx = 0;
      const randSeq = [0.17, 0.83, 0.53, 0.21, 0.69, 0.37];
      vi.spyOn(Math, 'random').mockImplementation(() => {
        const v = randSeq[randIdx % randSeq.length];
        randIdx += 1;
        return v;
      });

      const lead = new M4lController();
      const bass = new M4lController();

      lead.generateMelody('lyrical');
      bass.generateMelody('lyrical');

      const leadNotes = lead.getState().melody.map((n) => [n.startBeat, n.durationBeats, n.midi]);
      const bassNotes = bass.getState().melody.map((n) => [n.startBeat, n.durationBeats, n.midi]);
      expect(leadNotes.length).toBeGreaterThan(0);
      expect(bassNotes.length).toBeGreaterThan(0);
      expect(bassNotes).not.toEqual(leadNotes);

      // Even if Math.random returns a constant value across clicks, repeated clicks must not repeat the exact same melody
      vi.restoreAllMocks();
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_999);
      vi.spyOn(Math, 'random').mockReturnValue(0.25);
      lead.generateMelody('arpeggio');
      const arpA = lead.getState().melody.map((n) => [n.startBeat, n.durationBeats, n.midi]);
      lead.generateMelody('arpeggio');
      const arpB = lead.getState().melody.map((n) => [n.startBeat, n.durationBeats, n.midi]);
      expect(arpB).not.toEqual(arpA);

      // Explicit seeds stay strictly deterministic
      lead.generateMelody('lyrical', 42);
      bass.generateMelody('lyrical', 42);
      expect(lead.getState().melody.map((n) => [n.startBeat, n.midi])).toEqual(
        bass.getState().melody.map((n) => [n.startBeat, n.midi])
      );
    } finally {
      vi.restoreAllMocks();
    }
  });
});
