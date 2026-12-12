import {
  describeAction,
  normalizeAuthor,
  resolveActivityTarget,
} from "./agent-activity.mjs";

const RECENT_MS = 60_000;
const RESULT_MS = 4_000;

// A worker can activate a new build while the renderer answers get_state.
// Match the reply to the live snapshot after IPC. If the view still lags,
// give it one chance to catch up without mixing revisions or retrying errors.
export async function readAgentState(session, readView, waitForViewport) {
  let ui = session.snapshot ? await readView() : {};
  if (session.snapshot && ui.revision !== session.snapshot.revision) {
    await waitForViewport();
    ui = await readView();
  }
  const { snapshot, status, mechanicalReport } = session;
  if (snapshot && ui.revision !== snapshot.revision)
    throw new Error("View is rebuilding; retry get_state");
  return { ui, snapshot, status, mechanicalReport };
}

// One project owns the clock, so renderer reloads and multiple MCP transports
// agree on which calls are visible. Never send transport identifiers to the UI.
export class AgentSession {
  clients = new Map();
  votes = [];
  sequence = 0;
  activityId = 0;
  follow = true;
  followAuthor = null;
  blockedUntil = 0;

  constructor(publish) {
    this.publish = publish;
  }

  get control() {
    return {
      follow: this.follow,
      followAuthor: this.followAuthor,
      blockedUntil: this.blockedUntil,
    };
  }

  follows(client) {
    return (
      this.follow && (!this.followAuthor || this.followAuthor === client.author)
    );
  }

  setFollow(enabled, author = null) {
    if (author !== null && !this.roster.some((c) => c.author === author))
      throw new Error("Agent no longer active");
    const previous = this.followAuthor;
    this.follow = Boolean(enabled);
    this.followAuthor = this.follow ? author : null;
    if (previous !== this.followAuthor) this.update();
    this.publish({ type: "agent-control", ...this.control });
    return this.control;
  }

  touch({ author, instance }) {
    const name = normalizeAuthor(author);
    const key = instance ? `client:${instance}` : `name:${name}`;
    let client = this.clients.get(key);
    if (!client) {
      // A generic host may start a new stdio process per command. Reclaim
      // dormant identities without reassigning an outstanding vote or prompt.
      if (this.clients.size >= 64) {
        const retained = new Set(this.votes.map((v) => v.author));
        for (const [id, old] of this.clients) {
          if (
            !old.focus &&
            !old.prompt &&
            !old.activity &&
            old.author !== this.followAuthor &&
            !old.studies?.size &&
            !retained.has(old.author) &&
            old.lastSeen + RECENT_MS <= Date.now()
          )
            this.clients.delete(id);
        }
      }
      const used = new Set([...this.clients.values()].map((c) => c.author));
      let label = name;
      for (let i = 2; used.has(label); i++) label = `${name} ${i}`;
      client = {
        author: label,
        colorIndex: this.clients.size % 5,
        focus: null,
        prompt: null,
        activity: null,
      };
      this.clients.set(key, client);
    }
    const now = Date.now();
    const alreadyVisible =
      client.lastSeen + RECENT_MS > now ||
      client.focus ||
      client.activity ||
      client.prompt;
    client.lastSeen = now;
    // Quiet polls extend the lease without re-rendering the whole viewport.
    if (!alreadyVisible) this.update();
    return client;
  }

  get roster() {
    const recent = Date.now() - RECENT_MS;
    return [...this.clients.values()]
      .filter(
        (c) =>
          c.lastSeen > recent ||
          c.focus ||
          c.prompt ||
          c.activity ||
          c.author === this.followAuthor,
      )
      .map(({ author, colorIndex, focus, prompt, activity }) => ({
        author,
        colorIndex,
        focus,
        prompt,
        activity,
      }));
  }

  update() {
    clearTimeout(this.timer);
    const agents = this.roster;
    this.publish({ type: "agents", agents });
    const now = Date.now();
    let expiry = Infinity;
    for (const c of this.clients.values()) {
      if (c.activity?.phase === "start") continue;
      if (c.activity) expiry = Math.min(expiry, c.activity.time + RESULT_MS);
      else if (!c.focus && !c.prompt && c.lastSeen + RECENT_MS > now)
        expiry = Math.min(expiry, c.lastSeen + RECENT_MS);
    }
    if (Number.isFinite(expiry)) {
      this.timer = setTimeout(() => {
        for (const c of this.clients.values()) {
          if (
            c.activity &&
            c.activity.phase !== "start" &&
            c.activity.time + RESULT_MS <= Date.now()
          )
            c.activity = null;
        }
        this.update();
      }, expiry - now);
    }
  }

  activity(client, entry) {
    this.publish({ type: "agent-activity", ...entry });
    // A late completion after Take over or a rebuild belongs only in history.
    if (entry.phase !== "start" && client.activity?.id !== entry.id) return;
    client.activity = entry;
    this.update();
  }

  // Record milestones in Activity without a transient result that would
  // cover the pinned status or prompt the user is trying to answer.
  milestone(method, params, { author, targetIds, point }) {
    this.publish({
      type: "agent-activity",
      phase: "done",
      id: ++this.activityId,
      author,
      method,
      targetIds,
      point,
      time: Date.now(),
      label: describeAction(method, params),
      detail: "",
    });
  }

  // Compare like for like. The limiting obstacle can change after an edit,
  // so pair by component ID at each offset, never by the sorted pair index.
  trackProbe(client, name, result) {
    const studies = (client.studies ??= new Map());
    const key = JSON.stringify([
      result.ids,
      result.samples.map((s) => s.offset),
    ]);
    const baseline = studies.get(name);
    if (baseline && baseline.key !== key)
      throw new Error(
        "Fit probe IDs or offsets changed. Choose a new tracking name.",
      );
    if (!baseline) {
      if (studies.size === 8) studies.delete(studies.keys().next().value);
      studies.set(name, {
        key,
        revision: result.revision,
        envelopes: result.envelope_ids,
        samples: result.samples.map(
          (s) =>
            new Map(
              s.pairs.map(({ id, kind, gap_mm, overlap_mm3 }) => [
                id,
                { kind, gap_mm, overlap_mm3 },
              ]),
            ),
        ),
      });
    } else if (baseline.revision !== result.revision) {
      result.samples.forEach((s, index) => {
        for (const pair of s.pairs)
          pair.before = baseline.samples[index].get(pair.id);
      });
    }
    result.track = name;
    result.baselineRevision = baseline?.revision ?? result.revision;
    result.baselineEnvelopeIds = baseline?.envelopes ?? result.envelope_ids;
  }

  setFocus(client, focus) {
    client.activity = null;
    client.focus = focus;
    if (focus) this.milestone("set_focus", focus, focus);
    this.update();
  }

  finishPrompt(client, response = null) {
    client.prompt = null;
    client.waiter?.(response);
    client.waiter = null;
  }

  dismiss(author) {
    const client = [...this.clients.values()].find((c) => c.author === author);
    if (!client) return;
    if (author === this.followAuthor) this.setFollow(false);
    this.finishPrompt(client);
    client.lastSeen = -Infinity;
    this.setFocus(client, null);
  }

  unread(client) {
    return this.votes.filter(
      (v) => v.author === client.author && !v.acknowledged,
    );
  }

  async feedback(client, params, snapshot) {
    if (params.ack !== undefined) {
      for (const vote of this.unread(client))
        if (vote.id <= params.ack) vote.acknowledged = true;
    }
    if (params.prompt || params.clearPrompt) {
      this.finishPrompt(client);
      client.activity = null;
      if (params.prompt) {
        client.prompt = {
          id: ++this.sequence,
          author: client.author,
          prompt: params.prompt,
          ...resolveActivityTarget(snapshot, "feedback", params),
          createdAt: Date.now(),
        };
        this.milestone("feedback", params, client.prompt);
      }
      this.update();
    }
    if (!params.prompt)
      return {
        recent: this.votes.filter((v) => v.author === client.author).slice(-10),
        prompt: client.prompt,
      };
    if (!params.waitSeconds) return { prompted: true, prompt: client.prompt };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        client.waiter = null;
        resolve({ responded: false, timedOut: true, prompt: client.prompt });
      }, params.waitSeconds * 1000);
      client.waiter = (response) => {
        clearTimeout(timer);
        resolve(
          response
            ? { responded: true, response }
            : { responded: false, cancelled: true },
        );
      };
    });
  }

  vote({ author, promptId, ...payload }) {
    const client = [...this.clients.values()].find((c) => c.author === author);
    const prompt = client?.prompt;
    if (!client || (prompt?.id ?? null) !== promptId)
      throw new Error("Feedback target changed");
    const entry = {
      ...payload,
      id: ++this.sequence,
      author,
      promptId,
      promptText: prompt?.prompt ?? null,
      focusStatus: client.focus?.status ?? null,
      targetIds: prompt?.targetIds.length
        ? prompt.targetIds
        : payload.targetIds.length
          ? payload.targetIds
          : (client.activity?.targetIds ?? client.focus?.targetIds ?? []),
      acknowledged: Boolean(client.waiter),
      time: Date.now(),
    };
    this.votes.push(entry);
    if (this.votes.length > 50) this.votes.shift();
    this.finishPrompt(client, entry);
    this.update();
    return entry;
  }

  // Votes refer to a specific view. Milestones can span multiple revisions,
  // but their old world coordinates cannot.
  reset(snapshot = null) {
    for (const c of this.clients.values()) {
      c.activity = null;
      this.finishPrompt(c);
      if (!snapshot) c.focus = null;
      else if (c.focus) {
        const target = resolveActivityTarget(snapshot, "set_focus", {
          ids: c.focus.ids,
        });
        c.focus = { ...c.focus, ...target };
      }
    }
    this.update();
  }

  close() {
    clearTimeout(this.timer);
    for (const client of this.clients.values()) this.finishPrompt(client);
  }
}
