import { ArrowLeftRight, RotateCcw, X } from "lucide-react";
import { AXES, defaultClipState, type AxisKey, type SceneBounds } from "./clip";
import type { ClipState } from "./types";

interface Props {
  clip: ClipState;
  bounds: SceneBounds;
  onChange: (next: ClipState) => void;
  onClose: () => void;
}

export function ClipPanel({ clip, bounds, onChange, onClose }: Props) {
  const switchMode = (mode: "slice" | "cutaway") => {
    if (mode === clip.mode && clip.enabled) return;
    onChange({
      ...defaultClipState(bounds, mode, true),
      caps: clip.caps,
    });
  };

  const updateAxis = (axis: AxisKey, patch: Partial<ClipState[AxisKey]>) => {
    onChange({
      ...clip,
      enabled: true,
      [axis]: { ...clip[axis], ...patch },
    });
  };

  return (
    <div
      className="clip-panel"
      role="region"
      aria-label="3D cutaway"
      data-testid="clip-panel"
    >
      <div className="clip-panel-header">
        <div className="clip-mode-tabs" role="tablist" aria-label="Clip mode">
          <button
            type="button"
            role="tab"
            aria-selected={clip.mode === "cutaway"}
            className={clip.mode === "cutaway" ? "active" : ""}
            onClick={() => switchMode("cutaway")}
          >
            Cutaway
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={clip.mode === "slice"}
            className={clip.mode === "slice" ? "active" : ""}
            onClick={() => switchMode("slice")}
          >
            Slice
          </button>
        </div>
        <button
          type="button"
          className="clip-icon-btn"
          aria-label="Close cutaway"
          title="Turn off cutaway"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <div className="clip-axes">
        {AXES.map((axis, idx) => {
          const plane = clip[axis];
          const span = Math.max(10, bounds.max[idx] - bounds.min[idx]);
          const pad = Math.max(2, Math.round(span * 0.05));
          const min = Math.floor(bounds.min[idx] - pad);
          const max = Math.ceil(bounds.max[idx] + pad);
          const step = span > 100 ? 0.5 : 0.1;
          return (
            <div
              key={axis}
              className={`clip-axis-row${plane.enabled ? " on" : ""}`}
            >
              <button
                type="button"
                className={`clip-axis-toggle${plane.enabled ? " active" : ""}`}
                aria-pressed={plane.enabled}
                aria-label={`Toggle ${axis.toUpperCase()} plane`}
                onClick={() => updateAxis(axis, { enabled: !plane.enabled })}
              >
                {axis.toUpperCase()}
              </button>
              <input
                type="range"
                aria-label={`${axis.toUpperCase()} plane offset`}
                min={min}
                max={max}
                step={step}
                value={Math.max(min, Math.min(max, plane.offset))}
                disabled={!plane.enabled}
                onChange={(event) =>
                  updateAxis(axis, { offset: Number(event.target.value) })
                }
              />
              <span className="clip-axis-value">{plane.offset.toFixed(1)}</span>
              <button
                type="button"
                className={`clip-icon-btn${plane.flip ? " flipped" : ""}`}
                aria-label={`Flip ${axis.toUpperCase()} plane`}
                title={`Flip ${axis.toUpperCase()} side`}
                disabled={!plane.enabled}
                onClick={() => updateAxis(axis, { flip: !plane.flip })}
              >
                <ArrowLeftRight size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="clip-panel-footer">
        <button
          type="button"
          className={`clip-pill-btn${clip.caps ? " active" : ""}`}
          aria-pressed={clip.caps}
          onClick={() => onChange({ ...clip, caps: !clip.caps })}
        >
          Caps
        </button>
        <button
          type="button"
          className="clip-pill-btn"
          title="Reset planes to center"
          onClick={() =>
            onChange({
              ...defaultClipState(bounds, clip.mode, true),
              caps: clip.caps,
            })
          }
        >
          <RotateCcw size={12} />
          Reset
        </button>
      </div>
    </div>
  );
}
