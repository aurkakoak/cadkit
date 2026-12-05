import { useEffect, useRef, useState } from "react";
import { Activity, Bot, X } from "lucide-react";
import type { AgentActivityEntry } from "./types";

export interface AgentPresenceState {
  id: number;
  author: string;
  label: string;
  detail: string;
  active: boolean;
}

const formatTime = (time: number) =>
  new Date(time).toLocaleTimeString("en-GB", { hour12: false });

export function AgentPresenceBar({
  presence,
  follow,
  hidden,
  onFollow,
  onTakeOver,
}: {
  presence: AgentPresenceState | null;
  follow: boolean;
  hidden: boolean;
  onFollow: (enabled: boolean) => void;
  onTakeOver: () => void;
}) {
  if (!presence || hidden) return null;
  return (
    <div
      className={`agent-presence-bar${presence.active ? " active" : ""}`}
      role="status"
      aria-live="polite"
      data-testid="agent-presence"
    >
      <span className="agent-presence-icon" aria-hidden="true">
        <Bot size={14} />
      </span>
      <span className="agent-presence-who">{presence.author}</span>
      <span className="agent-presence-sep">·</span>
      <span className="agent-presence-act">{presence.label}</span>
      {presence.detail && (
        <span className="agent-presence-detail">{presence.detail}</span>
      )}
      <span className="agent-presence-spacer" />
      <button
        type="button"
        className={`agent-follow-pill${follow ? " on" : ""}`}
        aria-pressed={follow}
        title="Follow agent camera"
        onClick={() => onFollow(!follow)}
      >
        <span className="agent-dot" />
        Follow
      </button>
      <button
        type="button"
        className="agent-takeover-button"
        title="Pause agent control for 10s (Esc)"
        onClick={onTakeOver}
      >
        Take over <kbd>Esc</kbd>
      </button>
    </div>
  );
}

export function AgentHeaderControls({
  seen,
  follow,
  blockedUntil,
  entries,
  open,
  onOpenChange,
  onFollow,
  onSelectEntry,
  onClearHistory,
}: {
  seen: boolean;
  follow: boolean;
  blockedUntil: number;
  entries: AgentActivityEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFollow: (enabled: boolean) => void;
  onSelectEntry: (entry: AgentActivityEntry) => void;
  onClearHistory: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const blocked = blockedUntil > now;
  const blockedSeconds = blocked
    ? Math.max(1, Math.ceil((blockedUntil - now) / 1000))
    : 0;

  useEffect(() => {
    if (!blocked) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [blocked, blockedUntil]);

  useEffect(() => {
    setNow(Date.now());
  }, [blockedUntil]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open, onOpenChange]);

  if (!seen) return null;
  const ordered = [...entries].reverse();

  return (
    <div className="agent-header-controls" ref={wrapRef}>
      <button
        type="button"
        className={`agent-follow-pill${follow ? " on" : ""}${blocked ? " paused" : ""}`}
        aria-pressed={follow}
        aria-label={
          blocked ? `Agent paused ${blockedSeconds}s` : "Follow agent"
        }
        title={
          blocked
            ? `Agent paused (${blockedSeconds}s remaining)`
            : "Follow agent camera"
        }
        data-testid="agent-follow-toggle"
        onClick={() => onFollow(!follow)}
      >
        <span className="agent-dot" />
        {blocked ? `Paused ${blockedSeconds}s` : "Follow"}
      </button>
      <button
        type="button"
        className={`icon-button agent-activity-button${open ? " active" : ""}`}
        aria-label="Agent activity"
        aria-expanded={open}
        title="Agent activity"
        data-testid="agent-activity-toggle"
        onClick={() => onOpenChange(!open)}
      >
        <Activity size={16} />
        {entries.length > 0 && (
          <span className="agent-activity-count">{entries.length}</span>
        )}
      </button>
      {open && (
        <div
          className="agent-activity-popover"
          role="dialog"
          aria-label="Agent activity"
          data-testid="agent-activity-popover"
        >
          <div className="agent-activity-header">
            <span>ACTIVITY</span>
            <div className="agent-activity-actions">
              {entries.length > 0 && (
                <button type="button" onClick={onClearHistory}>
                  Clear
                </button>
              )}
              <button
                type="button"
                aria-label="Close activity"
                onClick={() => onOpenChange(false)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <div className="agent-activity-list">
            {ordered.length === 0 ? (
              <div className="agent-activity-empty">No activity</div>
            ) : (
              ordered.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`agent-activity-row${entry.phase === "error" ? " error" : ""}${entry.phase === "start" ? " running" : ""}`}
                  disabled={!entry.targetIds.length}
                  onClick={() => {
                    if (entry.targetIds.length) {
                      onSelectEntry(entry);
                      onOpenChange(false);
                    }
                  }}
                >
                  <span className="agent-activity-time">
                    {formatTime(entry.time)}
                  </span>
                  <span className="agent-activity-who">{entry.author}</span>
                  <span className="agent-activity-label">
                    {entry.label}
                    {entry.detail && (
                      <span className="agent-activity-detail">
                        {" "}
                        · {entry.detail}
                      </span>
                    )}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
