import { useEffect, useRef, useState } from "react";
import { Activity, Bot, ThumbsDown, ThumbsUp, X } from "lucide-react";
import type {
  AgentActivityEntry,
  AgentFocusState,
  FeedbackPromptState,
} from "./types";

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
  focus,
  feedbackPrompt,
  follow,
  hidden,
  recentVote,
  pendingNoteId,
  onFollow,
  onTakeOver,
  onVote,
  onSubmitNote,
  onDismissNote,
}: {
  presence: AgentPresenceState | null;
  focus: AgentFocusState | null;
  feedbackPrompt: FeedbackPromptState | null;
  follow: boolean;
  hidden: boolean;
  recentVote: "up" | "down" | null;
  pendingNoteId: number | null;
  onFollow: (enabled: boolean) => void;
  onTakeOver: () => void;
  onVote: (vote: "up" | "down") => void;
  onSubmitNote: (id: number, note: string) => void;
  onDismissNote: () => void;
}) {
  const [noteText, setNoteText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (pendingNoteId !== null) {
      setNoteText("");
      inputRef.current?.focus();
    }
  }, [pendingNoteId]);

  const showBar = Boolean(feedbackPrompt || presence || focus);
  if (hidden || (!showBar && pendingNoteId === null)) return null;

  const isPrompt = Boolean(feedbackPrompt);
  const author =
    feedbackPrompt?.author ?? presence?.author ?? focus?.author ?? "agent";
  const label =
    feedbackPrompt?.prompt ?? presence?.label ?? focus?.status ?? "";
  const detail = feedbackPrompt ? "" : (presence?.detail ?? "");
  const isActive = Boolean(
    feedbackPrompt || presence?.active || (!presence && focus),
  );
  const stepText =
    !feedbackPrompt && !presence && focus?.step != null && focus?.total != null
      ? `${focus.step}/${focus.total}`
      : null;

  return (
    <div
      className={`agent-presence-bar${isActive ? " active" : ""}${isPrompt ? " prompted" : ""}`}
      role="status"
      aria-live="polite"
      data-testid="agent-presence"
    >
      {showBar && (
        <div className="agent-presence-row">
          <span className="agent-presence-icon" aria-hidden="true">
            <Bot size={14} />
          </span>
          <span className="agent-presence-who">{author}</span>
          <span className="agent-presence-sep">·</span>
          <span className="agent-presence-act">{label}</span>
          {stepText && (
            <span className="agent-step-pill" data-testid="agent-focus-step">
              {stepText}
            </span>
          )}
          {detail && <span className="agent-presence-detail">{detail}</span>}
          <span className="agent-presence-spacer" />
          <div
            className="agent-feedback-group"
            role="group"
            aria-label="Feedback"
          >
            <button
              type="button"
              className={`feedback-btn up${recentVote === "up" ? " voted" : ""}`}
              aria-label="Approve"
              title="Approve"
              data-testid="feedback-up"
              onClick={() => onVote("up")}
            >
              <ThumbsUp size={13} />
            </button>
            <button
              type="button"
              className={`feedback-btn down${recentVote === "down" ? " voted" : ""}`}
              aria-label="Reject"
              title="Reject"
              data-testid="feedback-down"
              onClick={() => onVote("down")}
            >
              <ThumbsDown size={13} />
            </button>
          </div>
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
      )}
      {pendingNoteId !== null && (
        <form
          className="feedback-note-bar"
          data-testid="feedback-note-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitNote(pendingNoteId, noteText);
          }}
        >
          <input
            ref={inputRef}
            type="text"
            aria-label="Feedback note"
            placeholder="Note…"
            maxLength={500}
            value={noteText}
            onChange={(event) => setNoteText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                onDismissNote();
              }
            }}
          />
          <button type="submit" className="feedback-note-send">
            Send
          </button>
          <button
            type="button"
            className="feedback-note-dismiss"
            aria-label="Dismiss note"
            onClick={onDismissNote}
          >
            <X size={13} />
          </button>
        </form>
      )}
    </div>
  );
}

export function AgentHeaderControls({
  seen,
  follow,
  blockedUntil,
  entries,
  open,
  recentVote,
  onOpenChange,
  onFollow,
  onVote,
  onSelectEntry,
  onClearHistory,
}: {
  seen: boolean;
  follow: boolean;
  blockedUntil: number;
  entries: AgentActivityEntry[];
  open: boolean;
  recentVote: "up" | "down" | null;
  onOpenChange: (open: boolean) => void;
  onFollow: (enabled: boolean) => void;
  onVote: (vote: "up" | "down") => void;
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
      <div
        className="agent-feedback-group header"
        role="group"
        aria-label="Feedback"
      >
        <button
          type="button"
          className={`feedback-btn up${recentVote === "up" ? " voted" : ""}`}
          aria-label="Approve"
          title="Approve"
          data-testid="header-feedback-up"
          onClick={() => onVote("up")}
        >
          <ThumbsUp size={13} />
        </button>
        <button
          type="button"
          className={`feedback-btn down${recentVote === "down" ? " voted" : ""}`}
          aria-label="Reject"
          title="Reject"
          data-testid="header-feedback-down"
          onClick={() => onVote("down")}
        >
          <ThumbsDown size={13} />
        </button>
      </div>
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
