import { AlertTriangle, Check, RefreshCw, Ruler, X } from "lucide-react";
import type { Component, Measurement } from "./types";

const title = (value: string) =>
  value
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");

const mm = (value: number) => value.toFixed(3);

interface Props {
  components: Component[];
  selected: string[];
  measurement: Measurement | null;
  measuring: boolean;
  measureError: string;
  previewActive: boolean;
  onResetPreview: () => void;
  onChangePair: (next: string[]) => void;
  onClose: () => void;
}

export function MeasureHud({
  components,
  selected,
  measurement,
  measuring,
  measureError,
  previewActive,
  onResetPreview,
  onChangePair,
  onClose,
}: Props) {
  return (
    <div
      className="measure-hud"
      role="region"
      aria-label="Measure"
      data-testid="measure-hud"
    >
      <div className="measure-hud-header">
        <span className="measure-hud-title">
          <Ruler size={13} />
          Measure <span>mm</span>
        </span>
        <button
          type="button"
          className="clip-icon-btn"
          aria-label="Close measure"
          title="Close measure"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      {previewActive && (
        <button
          type="button"
          className="preview-measure-warning"
          onClick={onResetPreview}
        >
          <AlertTriangle size={13} />
          Return to installed pose
        </button>
      )}
      <div className="measure-hud-slots">
        {[0, 1].map((index) => (
          <label className="measure-slot" key={index}>
            <span>{index ? "B" : "A"}</span>
            <select
              aria-label={`Measurement object ${index ? "B" : "A"}`}
              value={selected[index] ?? ""}
              disabled={previewActive}
              onChange={(event) => {
                const next = [...selected];
                next[index] = event.target.value;
                onChangePair(
                  next
                    .filter(Boolean)
                    .filter(
                      (value, position, values) =>
                        values.indexOf(value) === position,
                    ),
                );
              }}
            >
              <option value="">—</option>
              {components.map((c) => (
                <option value={c.id} key={c.id}>
                  {title(c.name)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {measuring && (
        <p className="measurement-pending">
          <RefreshCw size={12} className="spin" />
          Measuring…
        </p>
      )}
      {measureError && <p className="inline-error">{measureError}</p>}
      {measurement && (
        <div className="measure-hud-readout">
          <span className="measure-hud-method">
            <Check size={11} />
            {measurement.method === "native" ? "Native CAD" : "≈ Mesh"}
          </span>
          <strong>
            {mm(measurement.minimum_mm)} <small>mm</small>
          </strong>
        </div>
      )}
    </div>
  );
}
