import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  RotateCcw,
  Printer,
} from "lucide-react";
import type { AssemblyGuide, Snapshot } from "./types";
import { hardwareLabel } from "./guides";

export function GuidePanel({
  scene,
  guide,
  stepIndex,
  onGuide,
  onStep,
  onReplay,
}: {
  scene: Snapshot;
  guide: AssemblyGuide;
  stepIndex: number;
  onGuide: (id: string) => void;
  onStep: (index: number) => void;
  onReplay: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  const step = guide.steps[stepIndex];
  useEffect(() => {
    setPlaying(false);
  }, [guide.id]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (stepIndex < guide.steps.length - 1) onStep(stepIndex + 1);
      else setPlaying(false);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [playing, stepIndex, guide.id]);
  const go = (index: number) => {
    setPlaying(false);
    onStep(index);
  };
  const print = async () => {
    setPrinting(true);
    setError("");
    setPlaying(false);
    try {
      await window.cadkit.exportGuide(scene.revision, guide.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setPrinting(false);
    }
  };
  return (
    <div className="guide-panel" aria-label="Assembly guide">
      <div className="guide-toolbar">
        {(scene.guides?.length ?? 0) > 1 ? (
          <select
            aria-label="Assembly guide"
            value={guide.id}
            onChange={(e) => onGuide(e.target.value)}
          >
            {scene.guides!.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title} · {g.id}
              </option>
            ))}
          </select>
        ) : (
          <strong>{guide.title}</strong>
        )}
        <button
          title="Export printable assembly guide"
          aria-label="Export printable assembly guide"
          disabled={printing}
          onClick={() => void print()}
        >
          <Printer size={15} />
          {printing ? "Exporting…" : "Print"}
        </button>
      </div>
      {error && (
        <p role="alert" className="guide-error">
          {error}
        </p>
      )}
      <select
        className="guide-step-select"
        aria-label="Assembly step"
        value={stepIndex}
        onChange={(e) => go(Number(e.target.value))}
      >
        <option value={-1}>Before assembly</option>
        {guide.steps.map((s, i) => (
          <option key={s.id} value={i}>
            {i + 1}. {s.title}
          </option>
        ))}
      </select>
      <div className="guide-controls">
        <button
          aria-label="Previous assembly step"
          disabled={stepIndex < 0}
          onClick={() => go(stepIndex - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <span>
          {stepIndex + 1} / {guide.steps.length}
        </span>
        <button
          aria-label={playing ? "Pause assembly guide" : "Play assembly guide"}
          onClick={() => {
            if (
              !playing &&
              (stepIndex < 0 || stepIndex === guide.steps.length - 1)
            )
              onStep(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          aria-label="Replay assembly step"
          disabled={!step}
          onClick={() => {
            setPlaying(false);
            onReplay();
          }}
        >
          <RotateCcw size={15} />
        </button>
        <button
          aria-label="Next assembly step"
          disabled={stepIndex === guide.steps.length - 1}
          onClick={() => go(stepIndex + 1)}
        >
          <ChevronRight size={17} />
        </button>
      </div>
      {step ? (
        <article key={step.id} data-guide-step={step.id}>
          <h2>{step.title}</h2>
          <p>{step.instruction}</p>
          {!!step.add.length && (
            <>
              <h3>Parts</h3>
              <ul>
                {step.add.map((id) => (
                  <li key={id}>
                    {scene.components
                      .find((c) => c.id === id)
                      ?.name.replaceAll("_", " ") ?? id}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!step.hardware.length && (
            <>
              <h3>Hardware</h3>
              <ul>
                {step.hardware.map((row, i) => (
                  <li key={i}>
                    {row.quantity} × {hardwareLabel(row.spec)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!step.checks.length && (
            <>
              <h3>Check</h3>
              <ul className="guide-checks">
                {step.checks.map((check, i) => (
                  <li key={i}>{check}</li>
                ))}
              </ul>
            </>
          )}
          <p className="guide-caption">
            {step.focus.length ? "Detail" : "Assembly"} · Installed positions
          </p>
        </article>
      ) : (
        <article>
          <h2>Before assembly</h2>
          <ul>
            {guide.preparation.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
          {!!guide.tools.length && (
            <>
              <h3>Tools</h3>
              <ul>
                {guide.tools.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
        </article>
      )}
    </div>
  );
}
