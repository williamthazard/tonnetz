import { useRef } from 'react';
import type { AudioOutputMode } from '../audio/outputRouter';
import type { WebMidiSnapshot } from '../midi/webMidi';
import type { Progression } from '../music/types';
import { MidiPopover } from './MidiPopover';

export interface HeaderBarProps {
  progression: Progression;
  presets: readonly Progression[];
  savedProgressions: readonly Progression[];
  onSelectProgression: (progression: Progression) => void;
  onRename: (name: string) => void;
  onSave: () => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onCopyLink: () => void;
  onExportMidi: () => void;
  canExportMidi: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  midiOpen: boolean;
  midiSnapshot: WebMidiSnapshot;
  outputMode: AudioOutputMode;
  onToggleMidi: () => void;
  onCloseMidi: () => void;
  onOutputModeChange: (mode: AudioOutputMode) => void;
  onMidiConnect: () => void;
  onMidiPortChange: (portId: string | null) => void;
  onMidiChannelChange: (channel: number) => void;
  onMidiMelodyChannelChange: (channel: number | null) => void;
  onMidiVelocityChange: (velocity: number) => void;
  onMidiPanic: () => void;
}

export function HeaderBar({
  progression,
  presets,
  savedProgressions,
  onSelectProgression,
  onRename,
  onSave,
  onNew,
  onDelete,
  onCopyLink,
  onExportMidi,
  canExportMidi,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  midiOpen,
  midiSnapshot,
  outputMode,
  onToggleMidi,
  onCloseMidi,
  onOutputModeChange,
  onMidiConnect,
  onMidiPortChange,
  onMidiChannelChange,
  onMidiMelodyChannelChange,
  onMidiVelocityChange,
  onMidiPanic,
}: HeaderBarProps) {
  const midiButtonRef = useRef<HTMLButtonElement | null>(null);
  const isSavedByUser = savedProgressions.some((p) => p.id === progression.id);
  const isMidiConnected =
    midiSnapshot.supported &&
    midiSnapshot.connectionState === 'connected' &&
    midiSnapshot.selectedPortId !== null;
  const isMidiRoutingActive = isMidiConnected && outputMode !== 'sine';

  const handleSelectChange = (id: string) => {
    const found =
      presets.find((p) => p.id === id) ?? savedProgressions.find((p) => p.id === id);
    if (found) onSelectProgression(found);
  };

  return (
    <header className="header-bar">
      <div className="header-brand">
        <h1>Tonnetz Studio</h1>
        <span className="header-subtitle">Harmonic Lattice Progression Builder</span>
      </div>

      <div className="header-controls">
        <div className="field-group">
          <label htmlFor="progression-select" className="visually-hidden">
            Load preset or saved progression
          </label>
          <select
            id="progression-select"
            className="control-select"
            value={
              presets.some((p) => p.id === progression.id) || isSavedByUser
                ? progression.id
                : ''
            }
            onChange={(e) => handleSelectChange(e.target.value)}
          >
            <option value="" disabled>
              Load progression…
            </option>
            <optgroup label="Starter Presets">
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {savedProgressions.length > 0 && (
              <optgroup label="Saved in Browser">
                {savedProgressions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="progression-name" className="visually-hidden">
            Progression name
          </label>
          <input
            id="progression-name"
            type="text"
            className="control-input"
            value={progression.name}
            maxLength={80}
            onChange={(e) => onRename(e.target.value)}
            placeholder="Progression name"
          />
        </div>

        <div className="button-group">
          <button
            type="button"
            className="btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo last edit (Cmd/Ctrl+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo last edit (Cmd/Ctrl+Shift+Z)"
          >
            Redo
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave}>
            Save
          </button>
          <button type="button" className="btn" onClick={onNew}>
            New
          </button>
          {isSavedByUser && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onDelete(progression.id)}
            >
              Delete
            </button>
          )}
          <button type="button" className="btn" onClick={onCopyLink}>
            Copy Link
          </button>
          <button
            type="button"
            className="btn"
            onClick={onExportMidi}
            disabled={!canExportMidi}
            title={
              canExportMidi
                ? 'Export progression as a Standard MIDI File (.mid)'
                : 'Add at least one chord to export a .mid file'
            }
          >
            Export .mid
          </button>

          <div className="midi-control-anchor">
            <button
              ref={midiButtonRef}
              type="button"
              className={`btn midi-trigger-btn ${midiOpen || isMidiRoutingActive ? 'btn-toggle-on' : ''}`}
              aria-expanded={midiOpen}
              aria-controls="midi-popover"
              onClick={onToggleMidi}
            >
              {isMidiRoutingActive && (
                <span className="midi-status-dot is-connected" aria-hidden="true" />
              )}
              MIDI
            </button>

            {midiOpen && (
              <MidiPopover
                open={midiOpen}
                snapshot={midiSnapshot}
                outputMode={outputMode}
                triggerRef={midiButtonRef}
                onClose={onCloseMidi}
                onModeChange={onOutputModeChange}
                onConnect={onMidiConnect}
                onPortChange={onMidiPortChange}
                onChannelChange={onMidiChannelChange}
                onMelodyChannelChange={onMidiMelodyChannelChange}
                onVelocityChange={onMidiVelocityChange}
                onPanic={onMidiPanic}
              />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
