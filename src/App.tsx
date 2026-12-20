import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompositeSynth } from './audio/outputRouter';
import type { AudioOutputMode } from './audio/outputRouter';
import { ProgressionScheduler } from './audio/scheduler';
import { SineSynth } from './audio/synth';
import type { SynthEngine } from './audio/synth';
import { ActiveChordBar } from './components/ActiveChordBar';
import { HeaderBar } from './components/HeaderBar';
import { MelodyLane } from './components/MelodyLane';
import { ProgressionStrip } from './components/ProgressionStrip';
import { TonnetzGrid } from './components/TonnetzGrid';
import { TransportBar } from './components/TransportBar';
import { downloadProgressionMidi } from './midi/smf';
import { WebMidiOutputEngine } from './midi/webMidi';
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

interface StudioEngines {
  sineSynth: SynthEngine;
  midiEngine: WebMidiOutputEngine;
  compositeSynth: CompositeSynth;
  scheduler: ProgressionScheduler;
  ownsMidiEngine: boolean;
}

function createStudioEngines(
  sineSynth: SynthEngine,
  midiEngine: WebMidiOutputEngine,
  ownsMidiEngine: boolean,
  mode: AudioOutputMode,
  volume: number
): StudioEngines {
  const compositeSynth = new CompositeSynth(sineSynth, midiEngine, { mode });
  compositeSynth.setVolume(volume);
  const scheduler = new ProgressionScheduler(compositeSynth);
  return {
    sineSynth,
    midiEngine,
    compositeSynth,
    scheduler,
    ownsMidiEngine,
  };
}

function isTextEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target instanceof HTMLElement && target.isContentEditable;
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
  const [outputMode, setOutputMode] = useState<AudioOutputMode>('sine');
  const outputModeRef = useRef<AudioOutputMode>(outputMode);
  outputModeRef.current = outputMode;

  const [midiOpen, setMidiOpen] = useState(false);
  const midiOpenRef = useRef(midiOpen);
  midiOpenRef.current = midiOpen;

  const internalMidiDisposedRef = useRef(false);
  const [engines, setEngines] = useState<StudioEngines>(() =>
    createStudioEngines(
      injectedSynth ?? new SineSynth(),
      injectedMidiEngine ?? new WebMidiOutputEngine(),
      !injectedMidiEngine,
      'sine',
      0.75
    )
  );
  const enginesRef = useRef(engines);
  enginesRef.current = engines;

  const {
    state,
    dispatch,
    clearNotice,
    midiSnapshot,
    setTranspose,
    nudgeTranspose,
    setStepBeats,
    setEntryMode,
    setMelodyGrid,
    setMelodyOctave,
    setMelodyStyle,
    setMelodyCursorBeat,
    selectMelodyNote,
    toggleMelodyNote,
    setMelodyNoteDuration,
    removeMelodyNote,
    clearMelody,
    generateMelody,
    insertMelodyRest,
    addMelodyVertexNote,
    toggleChordsMuted,
    toggleMelodyMuted,
    setMelodyChannel,
    startPlayback: studioStartPlayback,
    stopPlayback,
    undo,
    redo,
  } = useStudioState({
    synth: engines.compositeSynth,
    scheduler: engines.scheduler,
    midiEngine: engines.midiEngine,
    autosave: true,
  });

  const lattice = useMemo(
    () => buildTonnetzLattice(state.progression.transpose),
    [state.progression.transpose]
  );

  const volumeRef = useRef(state.volume);
  volumeRef.current = state.volume;

  const mountedRef = useRef(true);
  const shiftStagingActiveRef = useRef(false);
  const selectionRef = useRef(state.selection);
  selectionRef.current = state.selection;

  const activeMidiSnapshot = midiSnapshot ?? engines.midiEngine.getSnapshot();

  const activeChord = useMemo(
    () => describeTargets(state.selection, state.progression.transpose),
    [state.selection, state.progression.transpose]
  );
  const activeVoicedNotes = useMemo(() => {
    if (state.selection.length === 0) return [];
    const pcs = getTargetsPitchClasses(state.selection, state.progression.transpose);
    const root = getTargetRootPc(state.selection[0], state.progression.transpose);
    return voiceChord(pcs, root, state.progression.octave).map(midiToNoteName);
  }, [state.selection, state.progression.octave, state.progression.transpose]);

  const auditionTargets = useCallback(
    (targets: readonly SelectionTarget[]) => {
      if (targets.length === 0) return;
      const { compositeSynth, midiEngine } = enginesRef.current;
      if (compositeSynth.getMode() === 'midi' && !midiEngine.hasSelectedPort()) {
        dispatch({
          type: 'SET_NOTICE',
          notice: 'No MIDI output port connected. Open MIDI settings to connect IAC Driver.',
        });
        return;
      }
      const pcs = getTargetsPitchClasses(targets, state.progression.transpose);
      const root = getTargetRootPc(targets[0], state.progression.transpose);
      const midiNotes = voiceChord(pcs, root, state.progression.octave);
      void compositeSynth.ensureReady().then((ok) => {
        if (!mountedRef.current) return;
        if (!ok) {
          dispatch({
            type: 'SET_NOTICE',
            notice: compositeSynth.isAvailable()
              ? 'WebAudio could not start in this browser.'
              : 'WebAudio is unavailable in this browser. Visual editing still works.',
          });
          return;
        }
        compositeSynth.playAudition(midiNotes);
      });
    },
    [state.progression.octave, state.progression.transpose, dispatch]
  );

  // Sync volume onto active composite synth
  useEffect(() => {
    engines.compositeSynth.setVolume(state.volume);
  }, [engines.compositeSynth, state.volume]);

  // Manage internal engine lifecycle across StrictMode mount/remount and injected prop updates
  useEffect(() => {
    mountedRef.current = true;
    const current = enginesRef.current;
    const nextOwnsMidi = !injectedMidiEngine;
    const needsNewSine = injectedSynth !== undefined && current.sineSynth !== injectedSynth;
    const needsNewMidi =
      (injectedMidiEngine !== undefined && current.midiEngine !== injectedMidiEngine) ||
      (injectedMidiEngine === undefined &&
        (!current.ownsMidiEngine || internalMidiDisposedRef.current));

    if (needsNewSine || needsNewMidi) {
      const nextSine = injectedSynth ?? current.sineSynth;
      const nextMidi =
        injectedMidiEngine ??
        (current.ownsMidiEngine && !internalMidiDisposedRef.current
          ? current.midiEngine
          : new WebMidiOutputEngine());
      internalMidiDisposedRef.current = false;
      const nextEngines = createStudioEngines(
        nextSine,
        nextMidi,
        nextOwnsMidi,
        outputModeRef.current,
        volumeRef.current
      );
      enginesRef.current = nextEngines;
      setEngines(nextEngines);
    }

    return () => {
      mountedRef.current = false;
      if (enginesRef.current.ownsMidiEngine) {
        enginesRef.current.midiEngine.dispose();
        internalMidiDisposedRef.current = true;
      }
    };
  }, [injectedMidiEngine, injectedSynth]);

  const startPlayback = useCallback(async () => {
    if (state.progression.steps.length === 0) return;
    const { compositeSynth, midiEngine } = enginesRef.current;
    if (compositeSynth.getMode() === 'midi' && !midiEngine.hasSelectedPort()) {
      dispatch({
        type: 'SET_NOTICE',
        notice: 'No MIDI output port connected. Open MIDI settings to connect IAC Driver.',
      });
      return;
    }
    await studioStartPlayback();
  }, [state.progression.steps.length, studioStartPlayback, dispatch]);

  const togglePlay = useCallback(() => {
    if (state.isPlaying) {
      stopPlayback();
    } else {
      void startPlayback();
    }
  }, [state.isPlaying, stopPlayback, startPlayback]);

  // Global keyboard shortcuts (Undo/Redo, Escape, Enter, Space) and Shift indicator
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
        stopPlayback();
        selectionRef.current = [];
        dispatch({ type: 'CLEAR_SELECTION' });
        return;
      }

      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (isTextEditableElement(event.target)) return;
        const lower = event.key.toLowerCase();
        if (lower === 'z') {
          event.preventDefault();
          if (!event.repeat) {
            if (event.shiftKey) {
              redo();
            } else {
              undo();
            }
          }
          return;
        }
        if (lower === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) {
          event.preventDefault();
          if (!event.repeat) {
            redo();
          }
          return;
        }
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
  }, [stopPlayback, togglePlay, auditionTargets, undo, redo, dispatch]);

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

  const handleInsertMelodyTarget = useCallback(
    (target: SelectionTarget) => {
      if (state.progression.steps.length === 0) {
        dispatch({
          type: 'SET_NOTICE',
          notice: 'Add at least one chord step before entering melody notes.',
        });
        return;
      }
      const { compositeSynth, midiEngine } = enginesRef.current;
      if (
        !state.melodyMuted &&
        compositeSynth.getMode() === 'midi' &&
        !midiEngine.hasSelectedPort()
      ) {
        dispatch({
          type: 'SET_NOTICE',
          notice: 'No MIDI output port connected. Open MIDI settings to connect IAC Driver.',
        });
      }
      addMelodyVertexNote(target);
    },
    [state.progression.steps.length, state.melodyMuted, addMelodyVertexNote, dispatch]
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
      channel: activeMidiSnapshot.channel,
      melodyChannel: activeMidiSnapshot.melodyChannel,
      velocity: activeMidiSnapshot.velocity,
    });
    if (result.ok) {
      const count = state.progression.steps.length;
      const melCount = state.progression.melody.length;
      dispatch({
        type: 'SET_NOTICE',
        notice:
          melCount > 0
            ? `Exported "${result.filename}" (${count} ${count === 1 ? 'step' : 'steps'} + ${melCount} melody ${melCount === 1 ? 'note' : 'notes'}).`
            : `Exported "${result.filename}" (${count} ${count === 1 ? 'step' : 'steps'}).`,
      });
    } else {
      dispatch({
        type: 'SET_NOTICE',
        notice: result.error ?? 'Failed to export MIDI file.',
      });
    }
  }, [
    state.progression,
    activeMidiSnapshot.channel,
    activeMidiSnapshot.melodyChannel,
    activeMidiSnapshot.velocity,
    dispatch,
  ]);

  const handleOutputModeChange = useCallback(
    (nextMode: AudioOutputMode) => {
      if (nextMode !== 'sine' && !enginesRef.current.midiEngine.isSupported()) {
        return;
      }
      stopPlayback();
      enginesRef.current.compositeSynth.setMode(nextMode);
      setOutputMode(nextMode);
    },
    [stopPlayback]
  );

  const handleMidiConnect = useCallback(() => {
    void enginesRef.current.midiEngine.connect();
  }, []);

  const handleMidiPortChange = useCallback((portId: string | null) => {
    enginesRef.current.midiEngine.setPortId(portId);
  }, []);

  const handleMidiChannelChange = useCallback((channel: number) => {
    enginesRef.current.midiEngine.setChannel(channel);
  }, []);

  const handleMidiVelocityChange = useCallback((velocity: number) => {
    enginesRef.current.midiEngine.setVelocity(velocity);
  }, []);

  const handleMidiPanic = useCallback(() => {
    stopPlayback();
    enginesRef.current.compositeSynth.stopAll();
    enginesRef.current.midiEngine.panic();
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
        canUndo={state.canUndo}
        canRedo={state.canRedo}
        onUndo={undo}
        onRedo={redo}
        midiOpen={midiOpen}
        midiSnapshot={activeMidiSnapshot}
        outputMode={outputMode}
        onToggleMidi={handleToggleMidi}
        onCloseMidi={handleCloseMidi}
        onOutputModeChange={handleOutputModeChange}
        onMidiConnect={handleMidiConnect}
        onMidiPortChange={handleMidiPortChange}
        onMidiChannelChange={handleMidiChannelChange}
        onMidiMelodyChannelChange={setMelodyChannel}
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
          entryMode={state.entryMode}
          onReplaceTarget={handleReplaceTarget}
          onToggleTarget={handleToggleTarget}
          onAddTarget={handleAddTarget}
          onQuickAddTarget={handleQuickAddTarget}
          onInsertMelodyTarget={handleInsertMelodyTarget}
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
          transpose={state.progression.transpose}
          onTogglePlay={togglePlay}
          onToggleLoop={() => dispatch({ type: 'TOGGLE_LOOP' })}
          onBpmChange={(bpm) => dispatch({ type: 'SET_BPM', bpm })}
          onVolumeChange={(volume) => dispatch({ type: 'SET_VOLUME', volume })}
          onOctaveChange={(octave) => dispatch({ type: 'SET_OCTAVE', octave })}
          onTransposeChange={setTranspose}
          onNudgeTranspose={nudgeTranspose}
        />

        <ProgressionStrip
          steps={state.progression.steps}
          transpose={state.progression.transpose}
          playingStepIndex={state.playingStepIndex}
          onSelectStep={handleSelectStep}
          onSetStepBeats={setStepBeats}
          onMoveStep={(index, direction) => dispatch({ type: 'MOVE_STEP', index, direction })}
          onDuplicateStep={(stepId) => dispatch({ type: 'DUPLICATE_STEP', stepId })}
          onRemoveStep={(stepId) => dispatch({ type: 'REMOVE_STEP', stepId })}
          onClearAll={() => {
            stopPlayback();
            dispatch({ type: 'CLEAR_PROGRESSION' });
          }}
        />

        <MelodyLane
          steps={state.progression.steps}
          melody={state.progression.melody}
          transpose={state.progression.transpose}
          progressionOctave={state.progression.octave}
          entryMode={state.entryMode}
          melodyGrid={state.melodyGrid}
          melodyOctave={state.melodyOctave}
          melodyStyle={state.melodyStyle}
          melodyCursorBeat={state.melodyCursorBeat}
          selectedMelodyNoteId={state.selectedMelodyNoteId}
          chordsMuted={state.chordsMuted}
          melodyMuted={state.melodyMuted}
          playheadBeat={state.playheadBeat}
          onEntryModeChange={setEntryMode}
          onMelodyGridChange={setMelodyGrid}
          onMelodyOctaveChange={setMelodyOctave}
          onMelodyStyleChange={setMelodyStyle}
          onSetMelodyCursorBeat={setMelodyCursorBeat}
          onSelectMelodyNote={selectMelodyNote}
          onToggleMelodyNote={toggleMelodyNote}
          onSetMelodyNoteDuration={setMelodyNoteDuration}
          onRemoveMelodyNote={removeMelodyNote}
          onInsertRest={() => insertMelodyRest()}
          onGenerateMelody={(style) => generateMelody(style)}
          onClearMelody={clearMelody}
          onToggleChordsMuted={toggleChordsMuted}
          onToggleMelodyMuted={toggleMelodyMuted}
        />
      </footer>
    </div>
  );
}

export default App;
