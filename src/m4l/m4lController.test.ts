import { describe, expect, it } from 'vitest';
import { decodeM4lState, encodeM4lState } from '../midi/progressionCodec';
import { STARTER_PRESETS } from '../music/presets';
import { buildTonnetzLattice } from '../music/tonnetz';
import { computeViewportTransform, latticeToScreen, type UiHitRegion } from './hitTest';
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
});
