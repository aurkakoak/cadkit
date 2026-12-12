import { useEffect, useRef, useState } from "react";
import { Activity, Bot, Camera, ThumbsDown, ThumbsUp, X } from "lucide-react";
import type { AgentActivityEntry, AgentState } from "./types";

export function livePresence(agents: AgentState[]) {
  return agents
    .filter((a) => a.prompt || a.activity || a.focus)
    .map((agent) => {
      const { prompt, activity, focus, author } = agent;
      const step =
        !prompt && !activity && focus?.step && focus.total
          ? `${focus.step}/${focus.total}`
          : null;
      const label = prompt?.prompt ?? activity?.label ?? focus?.status ?? "";
      return {
        agent,
        author,
        label,
        step,
        active: !!prompt || !activity || activity.phase === "start",
        detail: prompt ? "" : activity?.detail,
        anchor: prompt
          ? prompt.point
          : activity
            ? activity.point
            : (focus?.point ?? null),
      };
    });
}

type Vote = "up" | "down";
interface FeedbackProps {
  recentVote: { author: string; vote: Vote } | null;
  onVote: (agent: AgentState, vote: Vote) => void;
}

function FeedbackButtons({
  agent,
  recentVote,
  onVote,
  header = false,
}: FeedbackProps & { agent: AgentState; header?: boolean }) {
  return (
    <div
      className={`agent-feedback-group${header ? " header" : ""}`}
      role="group"
      aria-label={`Feedback for ${agent.author}`}
    >
      {(["up", "down"] as const).map((vote) => {
        const title = `${vote === "up" ? "Approve" : "Reject"} · ${agent.author}`;
        return (
          <button
            key={vote}
            type="button"
            className={`feedback-btn ${vote}${recentVote?.author === agent.author && recentVote.vote === vote ? " voted" : ""}`}
            aria-label={title}
            title={title}
            data-testid={`${header ? "header-" : ""}feedback-${vote}`}
            onClick={() => onVote(agent, vote)}
          >
            {vote === "up" ? <ThumbsUp size={13} /> : <ThumbsDown size={13} />}
          </button>
        );
      })}
    </div>
  );
}

const formatTime = (time: number) =>
  new Date(time).toLocaleTimeString("en-GB", { hour12: false });

export function AgentPresenceBar({
  presence,
  follow,
  followAuthor,
  hidden,
  recentVote,
  pendingNote,
  onFollow,
  onTakeOver,
  onVote,
  onSubmitNote,
  onDismissNote,
}: FeedbackProps & {
  presence: ReturnType<typeof livePresence>;
  follow: boolean;
  followAuthor: string | null;
  hidden: boolean;
  pendingNote?: { id: number; author: string };
  onFollow: (enabled: boolean, author?: string | null) => void;
  onTakeOver: () => void;
  onSubmitNote: (id: number, note: string) => void;
  onDismissNote: (id: number) => void;
}) {
  const pendingNoteId = pendingNote?.id ?? null;
  const [noteText, setNoteText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (pendingNoteId !== null) {
      setNoteText("");
      inputRef.current?.focus();
    }
  }, [pendingNoteId]);

  if (hidden || (!presence.length && pendingNoteId === null)) return null;
  return (
    <div
      className="agent-presence-bar"
      role="status"
      aria-live="polite"
      data-testid="agent-presence"
    >
      {presence.length > 0 && (
        <div className="agent-presence-content">
          <div className="agent-presence-list">
            {presence.map(({ agent, author, label, step, active, detail }) => (
              <div
                key={author}
                data-agent={author}
                data-agent-color={agent.colorIndex}
                className={`agent-presence-row${active ? " active" : ""}${agent.prompt ? " prompted" : ""}`}
              >
                <span className="agent-presence-icon" aria-hidden="true">
                  <Bot size={14} />
                </span>
                <span className="agent-presence-who" title={author}>
                  {author}
                </span>
                <span className="agent-presence-sep">·</span>
                <span className="agent-presence-act" title={label}>
                  {label}
                </span>
                {step && (
                  <span
                    className="agent-step-pill"
                    data-testid="agent-focus-step"
                  >
                    {step}
                  </span>
                )}
                {detail && (
                  <span className="agent-presence-detail" title={detail}>
                    {detail}
                  </span>
                )}
                <span className="agent-presence-spacer" />
                <FeedbackButtons
                  agent={agent}
                  recentVote={recentVote}
                  onVote={onVote}
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            className={`agent-follow-pill${follow ? " on" : ""}`}
            aria-pressed={follow}
            title={
              followAuthor
                ? `Following ${followAuthor} only`
                : "Follow agent camera"
            }
            onClick={() => onFollow(!follow)}
          >
            <span className="agent-dot" />
            <span className="agent-follow-name">
              {followAuthor ?? "Follow"}
            </span>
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
      {pendingNote && (
        <form
          className="feedback-note-bar"
          data-testid="feedback-note-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitNote(pendingNote.id, noteText);
          }}
        >
          <span className="agent-presence-who" title={pendingNote.author}>
            {pendingNote.author}
          </span>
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
                onDismissNote(pendingNote.id);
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
            onClick={() => onDismissNote(pendingNote.id)}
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
  agents,
  follow,
  followAuthor,
  blockedUntil,
  entries,
  open,
  recentVote,
  onOpenChange,
  onFollow,
  onVote,
  onSelectEntry,
  onClearHistory,
  onDismissAgent,
}: FeedbackProps & {
  seen: boolean;
  agents: AgentState[];
  follow: boolean;
  followAuthor: string | null;
  blockedUntil: number;
  entries: AgentActivityEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFollow: (enabled: boolean, author?: string | null) => void;
  onSelectEntry: (entry: AgentActivityEntry) => void;
  onClearHistory: () => void;
  onDismissAgent: (author: string) => void;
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
      {agents.length === 1 && (
        <FeedbackButtons
          agent={agents[0]}
          header
          onVote={onVote}
          recentVote={recentVote}
        />
      )}
      {agents.length > 1 && (
        <button
          className="agent-roster-toggle"
          type="button"
          onClick={() => onOpenChange(!open)}
          title={agents.map((a) => a.author).join(", ")}
          aria-label={`${agents.length} recent agents`}
          aria-expanded={open}
        >
          <Bot size={14} /> {agents.length}
        </button>
      )}
      <button
        type="button"
        className={`agent-follow-pill${follow ? " on" : ""}${blocked ? " paused" : ""}`}
        aria-pressed={follow}
        aria-label={
          blocked
            ? `Agent paused ${blockedSeconds}s`
            : followAuthor
              ? `Following ${followAuthor} only`
              : "Follow agent"
        }
        title={
          blocked
            ? `Agent paused (${blockedSeconds}s remaining)`
            : followAuthor
              ? `Following ${followAuthor} only`
              : "Follow agent camera"
        }
        data-testid="agent-follow-toggle"
        onClick={() => onFollow(!follow)}
      >
        <span className="agent-dot" />
        <span className="agent-follow-name">
          {blocked ? `Paused ${blockedSeconds}s` : (followAuthor ?? "Follow")}
        </span>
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
          {agents.length > 0 && (
            <div className="agent-roster">
              {agents.map((agent) => (
                <div
                  key={agent.author}
                  className="agent-roster-row"
                  data-agent-color={agent.colorIndex}
                >
                  <span className="agent-presence-who" title={agent.author}>
                    {agent.author}
                  </span>
                  <span className="agent-presence-act">
                    {agent.prompt?.prompt ??
                      agent.activity?.label ??
                      agent.focus?.status ??
                      "Recent"}
                  </span>
                  <span className="agent-presence-spacer" />
                  <FeedbackButtons
                    agent={agent}
                    header
                    onVote={onVote}
                    recentVote={recentVote}
                  />
                  {(agents.length > 1 || followAuthor) && (
                    <button
                      type="button"
                      className="agent-camera"
                      aria-pressed={followAuthor === agent.author}
                      aria-label={`Follow ${agent.author} only`}
                      title={
                        followAuthor === agent.author
                          ? "Follow all agents"
                          : `Follow ${agent.author} only`
                      }
                      onClick={() =>
                        onFollow(
                          true,
                          followAuthor === agent.author ? null : agent.author,
                        )
                      }
                    >
                      <Camera size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Dismiss ${agent.author}`}
                    title={`Dismiss ${agent.author}`}
                    onClick={() => onDismissAgent(agent.author)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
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
