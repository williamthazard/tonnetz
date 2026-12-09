import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompositeSynth } from './audio/outputRouter';
import type { AudioOutputMode } from './audio/outputRouter';
import { ProgressionScheduler } from './audio/scheduler';
import { SineSynth } from './audio/synth';
import type { SynthEngine } from './audio/synth';
import { ActiveChordBar } from './components/ActiveChordBar';
import { HeaderBar } from './components/HeaderBar';
import { ProgressionStrip } from './components/ProgressionStrip';
import { TonnetzGrid } from './components/TonnetzGrid';
import { TransportBar } from './components/TransportBar';
import { downloadProgressionMidi } from './midi/smf';
import { WebMidiOutputEngine } from './midi/webMidi';
import type { WebMidiSnapshot } from './midi/webMidi';
import { describeTargets } from './music/chords';
import { STARTER_PRESETS } from './music/presets';
import {
  buildTonnetzLattice,
  getTargetRootPc,
  getTargetsPitchClasses,
  midiToNoteName,
  targetKey,
  voiceChord,
} from './music/tonnetz';
import type { ProgressionStep, SelectionTarget } from './music/types';
import { useStudioState } from './state/useStudioState';
import { encodeProgressionHash } from './storage/progressions';

export interface AppProps {
  synth?: SynthEngine;
  midiEngine?: WebMidiOutputEngine;
}

function isInteractiveOrEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toUpperCase();
  if (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'BUTTON' ||
    tag === 'A' ||
    tag === 'SUMMARY' ||
    tag === 'DETAILS'
  ) {
    return true;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }
  return target.closest('[role="button"], [role="dialog"]') !== null;
}

export function App({ synth: injectedSynth, midiEngine: injectedMidiEngine }: AppProps) {
  const lattice = useMemo(() => buildTonnetzLattice(), []);
  const { state, dispatch, clearNotice } = useStudioState();

  const sineSynthRef = useRef<SynthEngine | null>(null);
  if (!sineSynthRef.current) {
    sineSynthRef.current = injectedSynth ?? new SineSynth();
  }
  const midiEngineRef = useRef<WebMidiOutputEngine | null>(null);
  if (!midiEngineRef.current) {
    midiEngineRef.current = injectedMidiEngine ?? new WebMidiOutputEngine();
  }

  const [outputMode, setOutputMode] = useState<AudioOutputMode>('sine');
  const outputModeRef = useRef<AudioOutputMode>(outputMode);
  outputModeRef.current = outputMode;

  const [midiOpen, setMidiOpen] = useState(false);
  const midiOpenRef = useRef(midiOpen);
  midiOpenRef.current = midiOpen;

  const [midiSnapshot, setMidiSnapshot] = useState<WebMidiSnapshot>(() =>
    midiEngineRef.current!.getSnapshot()
  );

  const volumeRef = useRef(state.volume);
  volumeRef.current = state.volume;

  const compositeSynthRef = useRef<CompositeSynth | null>(null);
  if (!compositeSynthRef.current) {
    compositeSynthRef.current = new CompositeSynth(
      sineSynthRef.current,
      midiEngineRef.current
    );
  }
  const schedulerRef = useRef<ProgressionScheduler | null>(null);
  if (!schedulerRef.current) {
    schedulerRef.current = new ProgressionScheduler(compositeSynthRef.current);
  }

  const ownsMidiEngineRef = useRef(!injectedMidiEngine);
  ownsMidiEngineRef.current = !injectedMidiEngine;
  const internalMidiDisposedRef = useRef(false);

  const playRequestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const shiftStagingActiveRef = useRef(false);
  const selectionRef = useRef(state.selection);
  selectionRef.current = state.selection;

  const activeChord = useMemo(() => describeTargets(state.selection), [state.selection]);
  const activeVoicedNotes = useMemo(() => {
    if (state.selection.length === 0) return [];
    const pcs = getTargetsPitchClasses(state.selection);
    const root = getTargetRootPc(state.selection[0]);
    return voiceChord(pcs, root, state.progression.octave).map(midiToNoteName);
  }, [state.selection, state.progression.octave]);

  const auditionTargets = useCallback(
    (targets: readonly SelectionTarget[]) => {
      if (targets.length === 0) return;
      const synth = compositeSynthRef.current!;
      if (synth.getMode() === 'midi' && !midiEngineRef.current?.hasSelectedPort()) {
        dispatch({
          type: 'SET_NOTICE',
          notice: 'No MIDI output port connected. Open MIDI settings to connect IAC Driver.',
        });
        return;
      }
      const pcs = getTargetsPitchClasses(targets);
      const root = getTargetRootPc(targets[0]);
      const midiNotes = voiceChord(pcs, root, state.progression.octave);
      void synth.ensureReady().then((ok) => {
        if (!mountedRef.current) return;
        if (!ok) {
          dispatch({
            type: 'SET_NOTICE',
            notice: synth.isAvailable()
              ? 'WebAudio could not start in this browser.'
              : 'WebAudio is unavailable in this browser. Visual editing still works.',
          });
          return;
        }
        synth.playAudition(midiNotes);
      });
    },
    [state.progression.octave, dispatch]
  );

  // Sync volume & live playback config
  useEffect(() => {
    compositeSynthRef.current?.setVolume(state.volume);
  }, [state.volume]);

  useEffect(() => {
    schedulerRef.current?.updateConfig({
      bpm: state.progression.bpm,
      loop: state.loop,
      octave: state.progression.octave,
    });
  }, [state.progression.bpm, state.loop, state.progression.octave]);

  // Subscribe to Web MIDI updates and manage internal engine lifecycle
  useEffect(() => {
    mountedRef.current = true;

    if (ownsMidiEngineRef.current && internalMidiDisposedRef.current) {
      const freshMidiEngine = new WebMidiOutputEngine();
      const freshComposite = new CompositeSynth(sineSynthRef.current!, freshMidiEngine, {
        mode: outputModeRef.current,
      });
      midiEngineRef.current = freshMidiEngine;
      compositeSynthRef.current = freshComposite;
      schedulerRef.current = new ProgressionScheduler(freshComposite);
      freshComposite.setVolume(volumeRef.current);
      internalMidiDisposedRef.current = false;
    } else if (injectedMidiEngine && midiEngineRef.current !== injectedMidiEngine) {
      midiEngineRef.current = injectedMidiEngine;
      const nextComposite = new CompositeSynth(sineSynthRef.current!, injectedMidiEngine, {
        mode: outputModeRef.current,
      });
      compositeSynthRef.current = nextComposite;
      schedulerRef.current = new ProgressionScheduler(nextComposite);
      nextComposite.setVolume(volumeRef.current);
    }

    const activeMidiEngine = midiEngineRef.current!;
    setMidiSnapshot(activeMidiEngine.getSnapshot());
    const unsubscribeMidi = activeMidiEngine.subscribe(setMidiSnapshot);

    return () => {
      mountedRef.current = false;
      playRequestIdRef.current += 1;
      schedulerRef.current?.stop(false);
      unsubscribeMidi();
      if (ownsMidiEngineRef.current) {
        activeMidiEngine.dispose();
        internalMidiDisposedRef.current = true;
      }
    };
  }, [injectedMidiEngine]);

  const stopPlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    schedulerRef.current?.stop(false);
    dispatch({ type: 'SET_PLAYING', isPlaying: false });
  }, [dispatch]);

  const startPlayback = useCallback(async () => {
    if (state.progression.steps.length === 0) return;
    const synth = compositeSynthRef.current!;
    if (synth.getMode() === 'midi' && !midiEngineRef.current?.hasSelectedPort()) {
      dispatch({
        type: 'SET_NOTICE',
        notice: 'No MIDI output port connected. Open MIDI settings to connect IAC Driver.',
      });
      return;
    }

    const requestId = ++playRequestIdRef.current;
    const ready = await synth.ensureReady();
    if (!mountedRef.current || playRequestIdRef.current !== requestId) return;
    if (!ready) {
      dispatch({
        type: 'SET_NOTICE',
        notice: 'WebAudio could not start in this browser.',
      });
      return;
    }

    dispatch({ type: 'SET_PLAYING', isPlaying: true, stepIndex: 0 });
    schedulerRef.current!.start(
      state.progression.steps,
      {
        bpm: state.progression.bpm,
        loop: state.loop,
        octave: state.progression.octave,
      },
      {
        onStepChange: (index) => dispatch({ type: 'SET_PLAYING_STEP', stepIndex: index }),
        onStop: () => dispatch({ type: 'SET_PLAYING', isPlaying: false }),
      }
    );
  }, [state.progression.steps, state.progression.bpm, state.progression.octave, state.loop, dispatch]);

  const togglePlay = useCallback(() => {
    if (state.isPlaying) {
      stopPlayback();
    } else {
      void startPlayback();
    }
  }, [state.isPlaying, stopPlayback, startPlayback]);

  // Stop playback if progression steps change while playing or starting
  const prevStepsRef = useRef(state.progression.steps);
  useEffect(() => {
    if (prevStepsRef.current !== state.progression.steps) {
      prevStepsRef.current = state.progression.steps;
      playRequestIdRef.current += 1;
      if (state.isPlaying || schedulerRef.current?.isRunning()) {
        stopPlayback();
      }
    }
  }, [state.progression.steps, state.isPlaying, stopPlayback]);

  // Global keyboard shortcuts and Shift indicator
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: true });
        return;
      }

      if (event.key === 'Escape') {
        if (midiOpenRef.current) {
          return;
        }
        shiftStagingActiveRef.current = false;
        if (state.isPlaying || schedulerRef.current?.isRunning()) {
          stopPlayback();
        } else {
          playRequestIdRef.current += 1;
        }
        selectionRef.current = [];
        dispatch({ type: 'CLEAR_SELECTION' });
        return;
      }

      if (isInteractiveOrEditableElement(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;

      if (event.key === 'Enter' && selectionRef.current.length > 0) {
        event.preventDefault();
        dispatch({ type: 'ADD_ACTIVE_CHORD' });
      } else if (event.key === ' ') {
        event.preventDefault();
        togglePlay();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        const shouldAudition = shiftStagingActiveRef.current && selectionRef.current.length > 0;
        shiftStagingActiveRef.current = false;
        dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: false });
        if (shouldAudition) {
          auditionTargets(selectionRef.current);
        }
      }
    };

    const onBlur = () => {
      shiftStagingActiveRef.current = false;
      dispatch({ type: 'SET_SHIFT_HELD', shiftHeld: false });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [state.isPlaying, stopPlayback, togglePlay, auditionTargets, dispatch]);

  const handleReplaceTarget = useCallback(
    (target: SelectionTarget) => {
      shiftStagingActiveRef.current = false;
      const next = [target];
      selectionRef.current = next;
      dispatch({ type: 'REPLACE_SELECTION', target });
      auditionTargets(next);
    },
    [dispatch, auditionTargets]
  );

  const handleToggleTarget = useCallback(
    (target: SelectionTarget) => {
      if (!shiftStagingActiveRef.current) {
        shiftStagingActiveRef.current = true;
        const next = [target];
        selectionRef.current = next;
        dispatch({ type: 'REPLACE_SELECTION', target });
        return;
      }

      const current = selectionRef.current;
      const key = targetKey(target);
      const exists = current.some((t) => targetKey(t) === key);
      const next = exists
        ? current.filter((t) => targetKey(t) !== key)
        : [...current, target];
      selectionRef.current = next;
      dispatch({ type: 'TOGGLE_SELECTION', target });
    },
    [dispatch]
  );

  const handleAddTarget = useCallback(
    (target: SelectionTarget) => {
      shiftStagingActiveRef.current = false;
      const current = selectionRef.current;
      const key = targetKey(target);
      const alreadyPresent = current.some((t) => targetKey(t) === key);
      const next = alreadyPresent ? current : [...current, target];
      selectionRef.current = next;
      dispatch({ type: 'ADD_SELECTION', target });
      auditionTargets(next);
    },
    [dispatch, auditionTargets]
  );

  const handleQuickAddTarget = useCallback(
    (target: SelectionTarget) => {
      shiftStagingActiveRef.current = false;
      const next = [target];
      selectionRef.current = next;
      dispatch({ type: 'QUICK_ADD_TARGET', target });
      auditionTargets(next);
    },
    [dispatch, auditionTargets]
  );

  const handleSelectStep = useCallback(
    (step: ProgressionStep) => {
      shiftStagingActiveRef.current = false;
      selectionRef.current = step.targets;
      dispatch({ type: 'SET_SELECTION', targets: step.targets });
      auditionTargets(step.targets);
    },
    [dispatch, auditionTargets]
  );

  const handleCopyLink = useCallback(async () => {
    const hash = encodeProgressionHash(state.progression);
    window.history.replaceState(null, '', hash);
    const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      if (!mountedRef.current) return;
      dispatch({ type: 'SET_NOTICE', notice: 'Shareable link copied to clipboard.' });
    } catch {
      if (!mountedRef.current) return;
      dispatch({ type: 'SET_NOTICE', notice: 'URL updated — copy it from your address bar.' });
    }
  }, [state.progression, dispatch]);

  const handleExportMidi = useCallback(() => {
    if (state.progression.steps.length === 0) return;
    const result = downloadProgressionMidi(state.progression, {
      channel: midiSnapshot.channel,
      velocity: midiSnapshot.velocity,
    });
    if (result.ok) {
      const count = state.progression.steps.length;
      dispatch({
        type: 'SET_NOTICE',
        notice: `Exported "${result.filename}" (${count} ${count === 1 ? 'step' : 'steps'}).`,
      });
    } else {
      dispatch({
        type: 'SET_NOTICE',
        notice: result.error ?? 'Failed to export MIDI file.',
      });
    }
  }, [state.progression, midiSnapshot.channel, midiSnapshot.velocity, dispatch]);

  const handleOutputModeChange = useCallback(
    (nextMode: AudioOutputMode) => {
      if (nextMode !== 'sine' && !midiEngineRef.current?.isSupported()) {
        return;
      }
      stopPlayback();
      compositeSynthRef.current?.setMode(nextMode);
      setOutputMode(nextMode);
    },
    [stopPlayback]
  );

  const handleMidiConnect = useCallback(() => {
    void midiEngineRef.current?.connect();
  }, []);

  const handleMidiPortChange = useCallback((portId: string | null) => {
    midiEngineRef.current?.setPortId(portId);
  }, []);

  const handleMidiChannelChange = useCallback((channel: number) => {
    midiEngineRef.current?.setChannel(channel);
  }, []);

  const handleMidiVelocityChange = useCallback((velocity: number) => {
    midiEngineRef.current?.setVelocity(velocity);
  }, []);

  const handleMidiPanic = useCallback(() => {
    stopPlayback();
    compositeSynthRef.current?.stopAll();
    midiEngineRef.current?.panic();
    dispatch({ type: 'SET_NOTICE', notice: 'MIDI Panic: All Notes Off sent.' });
  }, [stopPlayback, dispatch]);

  const handleToggleMidi = useCallback(() => {
    setMidiOpen((prev) => !prev);
  }, []);

  const handleCloseMidi = useCallback(() => {
    setMidiOpen(false);
  }, []);

  return (
    <div className="studio-shell">
      <HeaderBar
        progression={state.progression}
        presets={STARTER_PRESETS}
        savedProgressions={state.savedProgressions}
        onSelectProgression={(prog) => {
          shiftStagingActiveRef.current = false;
          stopPlayback();
          dispatch({ type: 'SELECT_PROGRESSION', progression: prog });
        }}
        onRename={(name) => dispatch({ type: 'SET_PROGRESSION_NAME', name })}
        onSave={() => dispatch({ type: 'SAVE_CURRENT' })}
        onNew={() => {
          shiftStagingActiveRef.current = false;
          stopPlayback();
          dispatch({ type: 'NEW_PROGRESSION' });
        }}
        onDelete={(id) => {
          shiftStagingActiveRef.current = false;
          stopPlayback();
          dispatch({ type: 'DELETE_SAVED', id });
        }}
        onCopyLink={() => void handleCopyLink()}
        onExportMidi={handleExportMidi}
        canExportMidi={state.progression.steps.length > 0}
        midiOpen={midiOpen}
        midiSnapshot={midiSnapshot}
        outputMode={outputMode}
        onToggleMidi={handleToggleMidi}
        onCloseMidi={handleCloseMidi}
        onOutputModeChange={handleOutputModeChange}
        onMidiConnect={handleMidiConnect}
        onMidiPortChange={handleMidiPortChange}
        onMidiChannelChange={handleMidiChannelChange}
        onMidiVelocityChange={handleMidiVelocityChange}
        onMidiPanic={handleMidiPanic}
      />

      <main className="studio-main">
        <div className="notice-region" aria-live="polite" aria-atomic="true">
          {state.notice && (
            <div className="notice-banner">
              <span>{state.notice}</span>
              <button
                type="button"
                className="notice-dismiss"
                onClick={clearNotice}
                aria-label="Dismiss message"
              >
                ×
              </button>
            </div>
          )}
        </div>

        <TonnetzGrid
          lattice={lattice}
          selection={state.selection}
          steps={state.progression.steps}
          playingStepIndex={state.playingStepIndex}
          shiftHeld={state.shiftHeld}
          onReplaceTarget={handleReplaceTarget}
          onToggleTarget={handleToggleTarget}
          onAddTarget={handleAddTarget}
          onQuickAddTarget={handleQuickAddTarget}
        />

        <ActiveChordBar
          chord={activeChord}
          voicedNotes={activeVoicedNotes}
          targetCount={state.selection.length}
          shiftHeld={state.shiftHeld}
          onAddChord={() => dispatch({ type: 'ADD_ACTIVE_CHORD' })}
          onAudition={() => auditionTargets(state.selection)}
          onClearSelection={() => {
            shiftStagingActiveRef.current = false;
            selectionRef.current = [];
            dispatch({ type: 'CLEAR_SELECTION' });
          }}
        />
      </main>

      <footer className="studio-dock">
        <TransportBar
          isPlaying={state.isPlaying}
          canPlay={state.progression.steps.length > 0}
          loop={state.loop}
          bpm={state.progression.bpm}
          volume={state.volume}
          octave={state.progression.octave}
          onTogglePlay={togglePlay}
          onToggleLoop={() => dispatch({ type: 'TOGGLE_LOOP' })}
          onBpmChange={(bpm) => dispatch({ type: 'SET_BPM', bpm })}
          onVolumeChange={(volume) => dispatch({ type: 'SET_VOLUME', volume })}
          onOctaveChange={(octave) => dispatch({ type: 'SET_OCTAVE', octave })}
        />

        <ProgressionStrip
          steps={state.progression.steps}
          playingStepIndex={state.playingStepIndex}
          onSelectStep={handleSelectStep}
          onCycleBeats={(stepId) => dispatch({ type: 'CYCLE_STEP_BEATS', stepId })}
          onMoveStep={(index, direction) => dispatch({ type: 'MOVE_STEP', index, direction })}
          onDuplicateStep={(stepId) => dispatch({ type: 'DUPLICATE_STEP', stepId })}
          onRemoveStep={(stepId) => dispatch({ type: 'REMOVE_STEP', stepId })}
          onClearAll={() => {
            stopPlayback();
            dispatch({ type: 'CLEAR_PROGRESSION' });
          }}
        />
      </footer>
    </div>
  );
}

export default App;
