import { PITCH_NAMES } from '../music/tonnetz';
import type { OctaveOffset } from '../music/types';

export interface TransportBarProps {
  isPlaying: boolean;
  canPlay: boolean;
  loop: boolean;
  bpm: number;
  volume: number;
  octave: OctaveOffset;
  transpose: number;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onBpmChange: (bpm: number) => void;
  onVolumeChange: (volume: number) => void;
  onOctaveChange: (octave: OctaveOffset) => void;
  onTransposeChange: (transpose: number) => void;
  onNudgeTranspose: (delta: number) => void;
}

const OCTAVE_OPTIONS: readonly OctaveOffset[] = [-1, 0, 1];

export function TransportBar({
  isPlaying,
  canPlay,
  loop,
  bpm,
  volume,
  octave,
  transpose,
  onTogglePlay,
  onToggleLoop,
  onBpmChange,
  onVolumeChange,
  onOctaveChange,
  onTransposeChange,
  onNudgeTranspose,
}: TransportBarProps) {
  return (
    <div className="transport-bar">
      <div className="transport-primary">
        <button
          type="button"
          className={`btn ${isPlaying ? 'btn-stop' : 'btn-play'}`}
          onClick={onTogglePlay}
          disabled={!canPlay && !isPlaying}
        >
          {isPlaying ? '■ Stop' : '▶ Play'}
        </button>

        <button
          type="button"
          className={`btn ${loop ? 'btn-toggle-on' : ''}`}
          aria-pressed={loop}
          onClick={onToggleLoop}
        >
          Loop
        </button>
      </div>

      <div className="transport-sliders">
        <div className="slider-control">
          <label htmlFor="bpm-range">BPM</label>
          <input
            id="bpm-range"
            type="range"
            min={40}
            max={200}
            step={1}
            value={bpm}
            onChange={(e) => onBpmChange(Number(e.target.value))}
          />
          <span className="slider-value">{bpm}</span>
        </div>

        <div className="slider-control">
          <label htmlFor="volume-range">Vol</label>
          <input
            id="volume-range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(volume * 100)}
            onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
          />
          <span className="slider-value">{Math.round(volume * 100)}%</span>
        </div>

        <div className="octave-control" role="group" aria-label="Octave offset">
          <span className="octave-label">Oct</span>
          {OCTAVE_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              className={`btn btn-oct ${octave === opt ? 'is-active' : ''}`}
              aria-pressed={octave === opt}
              onClick={() => onOctaveChange(opt)}
            >
              {opt > 0 ? `+${opt}` : String(opt)}
            </button>
          ))}
        </div>

        <div className="key-control">
          <label htmlFor="key-transpose-select" className="octave-label">
            Key
          </label>
          <button
            type="button"
            className="btn btn-oct"
            aria-label="Transpose -1 semitone"
            title="Transpose down 1 semitone"
            onClick={() => onNudgeTranspose(-1)}
          >
            -1
          </button>
          <select
            id="key-transpose-select"
            className="control-select key-select"
            value={transpose}
            onChange={(e) => onTransposeChange(Number(e.target.value))}
          >
            {PITCH_NAMES.map((name, pc) => (
              <option key={name} value={pc}>
                {name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-oct"
            aria-label="Transpose +1 semitone"
            title="Transpose up 1 semitone"
            onClick={() => onNudgeTranspose(1)}
          >
            +1
          </button>
        </div>
      </div>
    </div>
  );
}
