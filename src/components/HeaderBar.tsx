import type { Progression } from '../music/types';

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
}: HeaderBarProps) {
  const isSavedByUser = savedProgressions.some((p) => p.id === progression.id);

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
        </div>
      </div>
    </header>
  );
}
