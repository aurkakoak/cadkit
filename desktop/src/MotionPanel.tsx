import { useEffect, useState, useSyncExternalStore } from "react";
import { Play, Pause, RotateCcw, X, Layers } from "lucide-react";
import { controlRange, type MotionPlayer } from "./motion";

function JointRow({
  player,
  jointId,
  onStart,
  compact,
}: {
  player: MotionPlayer;
  jointId: string;
  onStart: () => void;
  compact: boolean;
}) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const j = player.graph.joints.find((item) => item.id === jointId);
  if (!j) return null;
  const coupled = player.graph.couplings.some((c) => c.driven === j.id);
  const range = controlRange(player.graph, j.id);
  const disabled = coupled || range[0] === range[1];
  const label = j.id.replaceAll("/", " / ").replaceAll("-", " ");
  const rotary = j.kind === "revolute";
  const value = state.values[j.id];
  const span = rotary ? 180 : 100;
  const min = Number.isFinite(range[0])
    ? range[0]
    : Math.min(j.position - span, rotary ? j.position : value);
  const max = Number.isFinite(range[1])
    ? range[1]
    : Math.max(j.position + span, rotary ? j.position : value);
  const shown =
    !rotary || Number.isFinite(range[0]) || Number.isFinite(range[1])
      ? value
      : ((((value - j.position + 180) % 360) + 360) % 360) + j.position - 180;
  return (
    <div
      className={`motion-hud-row${compact ? " compact" : ""}`}
      data-motion-joint={j.id}
    >
      {!compact && (
        <span className="motion-hud-label" title={label}>
          {label}
        </span>
      )}
      {!coupled ? (
        <button
          type="button"
          className={`motion-play-btn${state.playing[j.id] ? " playing" : ""}`}
          aria-label={`${state.playing[j.id] ? "Pause" : "Play"} ${label}`}
          title={state.playing[j.id] ? "Pause" : "Play"}
          disabled={disabled}
          onClick={() => {
            onStart();
            player.toggle(j.id);
          }}
        >
          {state.playing[j.id] ? <Pause size={13} /> : <Play size={13} />}
        </button>
      ) : (
        <span className="motion-coupled-tag">Coupled</span>
      )}
      <div className="motion-coordinate">
        <input
          aria-label={`${label} ${rotary ? "angle" : "position"}`}
          type="range"
          min={min}
          max={max}
          step="0.1"
          value={shown}
          disabled={disabled}
          onChange={(e) => {
            onStart();
            player.set(j.id, e.target.valueAsNumber);
          }}
        />
        <output>
          {shown.toFixed(1)}
          {rotary ? "°" : " mm"}
        </output>
      </div>
      {!coupled && (
        <div className="motion-playback">
          <label>
            <input
              aria-label={`${label} speed`}
              type="number"
              min={-120}
              max={120}
              step={1}
              value={state.speeds[j.id] ?? 10}
              disabled={disabled}
              onChange={(e) => player.speed(j.id, e.target.valueAsNumber)}
            />
            <span>{rotary ? "rpm" : "mm/s"}</span>
          </label>
        </div>
      )}
      {j.disabled_reason && (
        <small className="motion-disabled-note">{j.disabled_reason}</small>
      )}
    </div>
  );
}

export function MotionPanel({
  player,
  onStart,
  onClose,
}: {
  player: MotionPlayer;
  onStart: () => void;
  onClose: () => void;
}) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const joints = player.graph.joints;
  const [activeId, setActiveId] = useState(() => joints[0]?.id ?? "");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!joints.some((j) => j.id === activeId)) {
      setActiveId(joints[0]?.id ?? "");
    }
  }, [joints, activeId]);

  if (!joints.length) return null;
  const multi = joints.length > 1;
  const visibleJoints =
    multi && !showAll ? joints.filter((j) => j.id === activeId) : joints;

  return (
    <section
      className={`motion-hud${showAll ? " expanded" : ""}`}
      role="region"
      aria-label="Motion"
      data-testid="motion-hud"
    >
      <div className="motion-hud-main">
        {multi && !showAll && (
          <select
            className="motion-joint-select"
            aria-label="Motion joint"
            value={activeId}
            onChange={(e) => setActiveId(e.target.value)}
          >
            {joints.map((j) => (
              <option key={j.id} value={j.id}>
                {j.id.replaceAll("/", " / ").replaceAll("-", " ")}
              </option>
            ))}
          </select>
        )}
        <div className="motion-hud-rows">
          {visibleJoints.map((j) => (
            <JointRow
              key={j.id}
              player={player}
              jointId={j.id}
              onStart={onStart}
              compact={multi && !showAll}
            />
          ))}
        </div>
        <div className="motion-hud-actions">
          {multi && (
            <button
              type="button"
              className={`motion-icon-btn${showAll ? " active" : ""}`}
              aria-label={showAll ? "Single joint" : "All joints"}
              aria-pressed={showAll}
              title={showAll ? "Single joint" : `All ${joints.length} joints`}
              onClick={() => setShowAll((v) => !v)}
            >
              <Layers size={13} />
            </button>
          )}
          <button
            type="button"
            className="motion-icon-btn"
            aria-label="Reset motion"
            title="Reset motion"
            disabled={!state.active}
            onClick={() => player.reset()}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="motion-icon-btn"
            aria-label="Close motion"
            title="Close motion"
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>
      </div>
      {state.error && (
        <p className="inline-error motion-hud-error" role="alert">
          {state.error}
        </p>
      )}
    </section>
  );
}
