import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
} from "electron";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { writeFileSync, readFileSync, renameSync, mkdirSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import chokidar from "chokidar";
import { startBridge } from "./local-bridge.mjs";
import { validateCommand } from "./control-schema.mjs";
import {
  describeAction,
  isQuietMethod,
  isReadOnlyMethod,
  resolveActivityTarget,
  summarizeResult,
} from "./agent-activity.mjs";
import { AgentSession, readAgentState } from "./agent-session.mjs";
import { DesignReview } from "./design-review.mjs";
import { BuildCache } from "./build-cache.mjs";
import { Renderer } from "./renderer.mjs";
import { Slicer } from "./slicer.mjs";
import { argument, packagedMcpOptions, resolveRuntime } from "./runtime.mjs";
import {
  ProjectLibrary,
  normalizeReference,
  projectIdentity,
} from "./projects.mjs";

const desktop = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const framework = path.resolve(desktop, "..");
if (process.env.CADKIT_USER_DATA)
  app.setPath("userData", process.env.CADKIT_USER_DATA);
const smokeTest = process.argv.includes("--smoke-test");
const smokeOutput = argument(process.argv, "--smoke-output");
const startupPython = argument(process.argv, "--python");
const runtimeOptions = {
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  userData: app.getPath("userData"),
  framework,
};
const library = new ProjectLibrary(runtimeOptions);
let window, active;
let transitions = Promise.resolve();
const rendererRequests = new Map();
let rendererSequence = 0;
const homeStatus = { phase: "idle", message: "Open a project to begin" };
const AGENT_TAKE_OVER_MS = 10_000;

function assertSession(session) {
  if (!session || active !== session || session.closed)
    throw new Error("Project session changed. Open the current project again.");
}
function requireSession() {
  assertSession(active);
  return active;
}
function isCurrentRevision(session, revision) {
  return (
    session === active &&
    !session.closed &&
    !!session.snapshot &&
    session.snapshot.revision === revision &&
    session.snapshot.source_generation === session.cache.generation
  );
}
function checkRevision(session, revision) {
  assertSession(session);
  if (!isCurrentRevision(session, revision))
    throw new Error("Stale build revision. Read get_state again.");
}
function send(event) {
  if (window && !window.isDestroyed())
    window.webContents.send("cadkit:event", event);
}
function publish(session, event) {
  if (active !== session || session.closed) return;
  if (event.type === "status") {
    session.status = event;
    if (event.phase === "error")
      for (const check of session.buildWaiters) check();
  }
  send({ ...event, sessionId: session.sessionId });
}
function rejectControls(message, session) {
  for (const [id, pending] of rendererRequests) {
    if (session && pending.session !== session) continue;
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
    rendererRequests.delete(id);
  }
}
function control(session, method, params = {}) {
  assertSession(session);
  if (!window || window.isDestroyed())
    throw new Error("CadKit window is unavailable");
  return new Promise((resolve, reject) => {
    const id = ++rendererSequence;
    const timer = setTimeout(() => {
      rendererRequests.delete(id);
      reject(new Error("CadKit view did not respond"));
    }, 30000);
    rendererRequests.set(id, { resolve, reject, timer, session });
    window.webContents.send("cadkit:control", {
      id,
      method,
      params,
      sessionId: session.sessionId,
    });
  });
}
ipcMain.on("cadkit:control-result", (event, response) => {
  if (
    event.sender !== window?.webContents ||
    !response ||
    typeof response.id !== "number"
  )
    return;
  const pending = rendererRequests.get(response.id);
  if (!pending) return;
  rendererRequests.delete(response.id);
  clearTimeout(pending.timer);
  if (active !== pending.session || pending.session.closed) {
    pending.reject(new Error("Project session changed"));
  } else if (response.error) pending.reject(new Error(String(response.error)));
  else pending.resolve(response.result);
});
// A successful worker build can precede the viewport by several seconds.
// Wake readers only after the matching activation has actually rendered.
function waitForBuild(session, { afterRevision, waitSeconds }) {
  return new Promise((resolve) => {
    const check = (timedOut = false) => {
      const { snapshot, status, target, runtime } = session;
      const revision = snapshot?.revision ?? null;
      const ready =
        status.phase === "ready" &&
        revision !== null &&
        revision !== afterRevision &&
        revision === session.displayedRevision &&
        snapshot.source_generation === session.cache.generation;
      if (!ready && !session.closed && status.phase !== "error" && !timedOut)
        return;
      clearTimeout(timer);
      session.buildWaiters.delete(check);
      resolve({
        ready,
        timedOut: !ready && timedOut,
        status,
        revision,
        projectDir: target.projectDir,
        reference: target.reference,
        python: runtime.python,
      });
    };
    const timer = setTimeout(() => check(true), waitSeconds * 1000);
    session.buildWaiters.add(check);
    check();
  });
}
function dispatch(session, method, params, meta) {
  const run = async () => {
    assertSession(session);
    const result = await executeTool(session, method, params, meta);
    assertSession(session);
    if (params?.revision && method !== "set_variants")
      checkRevision(session, params.revision);
    return result;
  };
  // Waiting for a vote must never hold the model queue, including against
  // another call from the same client to clear its prompt.
  if (
    method === "feedback" ||
    method === "wait_for_build" ||
    method === "propose_design" ||
    method === "plan_design"
  )
    return run();
  const result = session.commandQueue.then(run);
  session.commandQueue = result.catch(() => {});
  return result;
}

function recordUserAction(session, action) {
  if (!session || session.closed || !action || typeof action !== "object")
    return;
  const type = String(action.type ?? "")
    .trim()
    .slice(0, 40);
  if (!type) return;
  const entry = { ...action, type, time: Date.now() };
  session.userActions.push(entry);
  if (session.userActions.length > 30) {
    session.userActions.splice(0, session.userActions.length - 30);
  }
}

async function executeTool(session, method, raw, meta) {
  assertSession(session);
  const { snapshot, agents } = session;
  const now = Date.now();
  if (meta && now < agents.blockedUntil && !isReadOnlyMethod(method, raw)) {
    const secs = Math.max(1, Math.ceil((agents.blockedUntil - now) / 1000));
    throw new Error(`User took over; retry in ${secs}s.`);
  }
  if (
    !snapshot &&
    !(method === "get_state" && (raw?.summary || raw?.query)) &&
    ![
      "wait_for_build",
      "slicer_settings",
      "slice_status",
      "cancel_slice",
      "open_in_slicer",
    ].includes(method)
  )
    throw new Error(`Build a project first: ${session.status.message}`);
  const { reason, agent, ...params } = validateCommand(method, raw);
  if (params.revision) checkRevision(session, params.revision);
  // Renderer-initiated measurement, checks and slicer actions are user work.
  if (!meta) return runTool(session, method, params);
  const client = agents.touch(agent ? { author: agent } : meta);
  const author = client.author;
  if (
    method === "feedback" ||
    method === "set_focus" ||
    isQuietMethod(method) ||
    now < agents.blockedUntil
  )
    return runTool(session, method, params, client);
  const id = ++agents.activityId;
  const label = describeAction(method, params, reason);
  const report = (phase, detail = "", result = null) => {
    agents.activity(client, {
      id,
      phase,
      author,
      method,
      label,
      detail,
      time: Date.now(),
      ...resolveActivityTarget(session.snapshot, method, params, result),
    });
  };
  report("start");
  try {
    const result = await runTool(session, method, params, client);
    report("done", summarizeResult(method, result), result);
    return result;
  } catch (error) {
    report("error", String(error?.message ?? error));
    throw error;
  }
}

async function runTool(session, method, params, client) {
  const { agents } = session;
  const author = client?.author;
  assertSession(session);
  const { snapshot, current, status, mechanicalReport, slicer } = session;
  const { projectDir, reference } = session.target;
  if (method === "wait_for_build") return waitForBuild(session, params);
  if (method === "set_variants") {
    const next = await setVariants(session, params.selection);
    return {
      revision: next.revision,
      selection: next.project.variant_selection,
      cached: next.cached,
    };
  }
  if (
    (method === "set_focus" && params.active) ||
    (method === "feedback" && params.prompt)
  ) {
    // Validate the complete request before replacing a working focus or prompt.
    const ids = new Set(params.ids);
    const visit = (node) => {
      ids.delete(node.id);
      if (ids.size) node.children?.forEach(visit);
    };
    if (ids.size) visit(snapshot.tree);
    if (ids.size)
      throw new Error(`Unknown component or assembly: ${[...ids][0]}`);
  }
  if (method === "set_focus") {
    if (params.active === false) {
      agents.setFocus(client, null);
      return { active: false, focus: null };
    }
    const target = resolveActivityTarget(snapshot, "set_focus", params);
    const nextFocus = {
      author,
      ids: params.ids ?? [],
      status: params.status,
      targetIds: target.targetIds,
      point: target.point,
      step: params.step ?? null,
      total: params.total ?? null,
      updatedAt: Date.now(),
    };
    agents.setFocus(client, nextFocus);
    let focusApplied = false;
    if (params.focus && target.targetIds.length && agents.follows(client)) {
      await control(session, "focus_ids", { ids: target.targetIds });
      focusApplied = true;
    }
    return {
      active: true,
      focus: nextFocus,
      focusApplied,
      followDisabled: Boolean(params.focus && !agents.follows(client)),
    };
  }
  if (method === "feedback") {
    const result = await agents.feedback(client, params, snapshot);
    return {
      ...result,
      unread: agents.unread(client),
      recentActions: session.userActions.slice(-20),
    };
  }
  if (method === "get_state") {
    const compact = params.summary || params.query;
    const { ui, snapshot, status, mechanicalReport } = await readAgentState(
      session,
      () => control(session, "get_state"),
      () => waitForBuild(session, { waitSeconds: 5 }),
    );
    const common = {
      status,
      projectDir,
      reference,
      revision: snapshot?.revision ?? null,
      geometrySelection: ui.geometrySelection ?? null,
      review: session.review.state,
      agent: {
        author,
        follow: agents.follows(client),
        followAuthor: agents.followAuthor,
        blockedUntil:
          agents.blockedUntil > Date.now() ? agents.blockedUntil : 0,
        focus: client.focus,
        feedbackPrompt: client.prompt,
      },
      agents: agents.roster,
      user: {
        unreadFeedback: agents.unread(client),
        recentFeedback: agents.votes
          .filter((v) => v.author === author)
          .slice(-10),
        recentActions: session.userActions.slice(-20),
        userAnnotations: (ui.annotations ?? []).filter(
          (a) => a.author === "user",
        ),
      },
    };
    if (compact) {
      const summary = {
        ...common,
        python: session.runtime.python,
        selected: ui.selected ?? [],
        selectedPart: ui.selectedPart?.name ?? null,
        selectedConnection: ui.selectedConnection ?? null,
      };
      if (!params.query) return summary;
      const query = params.query.toLowerCase();
      const matches = (snapshot?.components ?? []).filter(
        (c) =>
          c.id.toLowerCase().includes(query) ||
          c.part?.toLowerCase().includes(query),
      );
      return {
        ...summary,
        matchCount: matches.length,
        components: matches.slice(0, 100).map(({ id, part }) => ({ id, part })),
      };
    }
    return {
      ...ui,
      project: snapshot.project,
      tree: snapshot.tree,
      components: snapshot.components,
      mechanics: snapshot.mechanics,
      guides: snapshot.guides ?? [],
      performance: snapshot.performance,
      mechanicalReport,
      ...common,
    };
  }
  if (method === "mechanical_report") {
    const worker = current;
    const result = await worker.call("mechanical_report", params);
    checkRevision(session, params.revision);
    session.mechanicalReport = result;
    await control(session, "show_mechanical_report", result);
    return result;
  }
  if (method === "inspect_connection") {
    const collection =
      snapshot.mechanics[
        params.kind === "interface" ? "interfaces" : params.kind + "s"
      ];
    const connection = collection.find(
      (item) => (item.id ?? item.name) === params.id,
    );
    if (!connection) throw new Error(`Unknown ${params.kind}: ${params.id}`);
    const componentIds = [
      ...connection.component_ids,
      ...(connection.hardware_ids ?? []),
    ];
    const findings =
      mechanicalReport?.findings?.filter(
        (f) =>
          (f.concept === params.kind && f.entity === params.id) ||
          (f.concept === "assembly" &&
            f.component_ids.some((id) => componentIds.includes(id))),
      ) ?? [];
    const direct = findings.filter(
      (f) => f.concept === params.kind && f.entity === params.id,
    );
    return {
      revision: snapshot.revision,
      kind: params.kind,
      connection,
      components: snapshot.components.filter((c) =>
        componentIds.includes(c.id),
      ),
      findings,
      validation_scope: mechanicalReport?.scope ?? null,
      validation_status: findings.some((f) => f.status === "fail")
        ? "fail"
        : !direct.length
          ? "not_checked"
          : findings.some((f) => f.status === "unverified")
            ? "incomplete"
            : "pass",
    };
  }
  if (method === "query_geometry" || method === "inspect_inserts")
    return current.call(method, params);
  if (method === "select_geometry") {
    const { show, ...request } = params;
    const result = await current.call(method, request);
    checkRevision(session, params.revision);
    if (show) {
      if (client && agents.blockedUntil > Date.now())
        throw new Error("User took over");
      await control(session, "show_geometry", result);
    }
    if (!client) return result;
    return {
      ...result,
      entities: result.entities.map(({ outline, ...entity }) => entity),
    };
  }
  if (method === "check_requirements") return session.review.refresh();
  if (method === "save_requirement" || method === "remove_requirement")
    return session.review.edit(params.revision, params);
  if (method === "design_inputs") return session.review.inputs(params.revision);
  if (method === "propose_design" || method === "plan_design")
    return session.review.propose(
      params,
      author ?? "You",
      method === "plan_design",
    );
  if (method === "discard_proposal")
    return session.review.discard(params.id, author);
  if (method === "compare_proposals") {
    const proposal = session.review.get(params.id).summary;
    const against = params.against
      ? session.review.get(params.against).summary
      : undefined;
    if (params.against === params.id)
      throw new Error("Choose distinct proposals");
    await control(session, "show_proposals", params);
    return { proposal, against };
  }
  if (method === "probe_fit") {
    const { show, track, ...request } = params;
    const result = await current.call("probe_fit", request);
    checkRevision(session, params.revision);
    if (track) agents.trackProbe(client, track, result);
    if (show) {
      if (client && agents.blockedUntil > Date.now())
        throw new Error("User took over");
      await control(session, "show_fit_probe", {
        ...result,
        author: author ?? "You",
      });
    }
    return result;
  }
  if (method === "section_view") {
    const ui = await control(session, "get_state");
    if (ui.presentation?.pose !== "installed")
      throw new Error(
        "Return to the installed pose before generating a 2D view",
      );
    const nodes = new Map();
    const collect = (node) => {
      const leaves =
        node.kind === "component" ? [node.id] : node.children.flatMap(collect);
      nodes.set(node.id, leaves);
      return leaves;
    };
    collect(snapshot.tree);
    const ids = [
      ...new Set(
        params.ids.flatMap((id) => {
          if (!nodes.has(id))
            throw new Error(`Unknown component or assembly: ${id}`);
          return nodes.get(id);
        }),
      ),
    ];
    const { show, ...request } = params;
    const result = await current.call("section_view", { ...request, ids });
    checkRevision(session, params.revision);
    if (show) await control(session, "show_section_view", result);
    return result;
  }
  if (method === "measure") {
    const ui = await control(session, "get_state");
    if (ui.hardwareView?.previewProgress > 0)
      throw new Error(
        "Restore installed hardware (previewProgress=0) before measuring native geometry",
      );
    const result = await current.call("measure", {
      revision: params.revision,
      ids: params.ids,
    });
    if (params.show) {
      checkRevision(session, params.revision);
      await control(session, "show_measurement", result);
    }
    return result;
  }
  if (method === "screenshot") {
    const state = await control(session, "get_state");
    const rect = params.target === "viewport" ? state.viewport : undefined;
    if (params.target === "viewport" && !rect)
      throw new Error("Viewport is not ready");
    await control(session, "set_capture_mode", { capturing: true });
    let image;
    try {
      image = await window.webContents.capturePage(rect);
    } finally {
      await control(session, "set_capture_mode", { capturing: false }).catch(
        () => {},
      );
    }
    if (image.isEmpty()) throw new Error("CadKit window could not be captured");
    if (image.getSize().width > params.max_width)
      image = image.resize({ width: params.max_width });
    return { data: image.toPNG().toString("base64"), mimeType: "image/png" };
  }
  if (
    method === "camera" &&
    !agents.follows(client) &&
    !isReadOnlyMethod("camera", params)
  ) {
    const ui = await control(session, "get_state");
    return { ...ui, cameraApplied: false, followDisabled: true };
  }
  if (method === "present_review" && !agents.follows(client) && params.focus) {
    const ui = await control(session, method, {
      ...params,
      focus: false,
      author,
    });
    return { ...ui, focusApplied: false, followDisabled: true };
  }
  if (method === "present_review" || method === "annotate") {
    return control(session, method, { ...params, author });
  }
  if (
    method === "select_connection" &&
    !agents.follows(client) &&
    params.focus
  ) {
    const ui = await control(session, method, { ...params, focus: false });
    return { ...ui, focusApplied: false, followDisabled: true };
  }
  if (method === "slicer_settings") return slicer.settings();
  if (method === "slice_parts" || method === "prepare_parts") {
    for (const name of params.parts) {
      const part = snapshot.project.parts.find((p) => p.name === name);
      if (!part) throw new Error(`Unknown Part: ${name}`);
      if (part.design?.manufacture?.process === "laser-cut")
        throw new Error(
          `${name} is laser-cut; select printed parts for slicing`,
        );
    }
    if (status.phase !== "ready")
      throw new Error(
        "Wait for a successful current build before exporting or slicing",
      );
    return slicer.start(params, method === "slice_parts" ? "slice" : "prepare");
  }
  if (method === "slice_status") return slicer.list(params.id);
  if (method === "cancel_slice") return slicer.cancel(params.id);
  if (method === "open_in_slicer") return slicer.open(params.id);
  return control(session, method, params);
}

class Worker {
  constructor(session, selection = {}, experiment) {
    const { python, projectDir, reference, workerEnv } = session.runtime;
    this.sequence = 0;
    this.pending = new Map();
    this.log = "";
    this.closed = false;
    this.started = performance.now();
    this.performance = {};
    this.process = spawn(
      python,
      [
        "-u",
        "-m",
        "cadkit.desktop",
        "--project",
        reference,
        ...Object.entries(selection).flatMap(([key, value]) => [
          "--variant",
          `${key}=${value}`,
        ]),
      ],
      {
        cwd: projectDir,
        env: {
          ...workerEnv,
          CADKIT_EXPERIMENT: experiment ? JSON.stringify(experiment) : "",
          CADKIT_GEOMETRY_CACHE_DIR:
            workerEnv.CADKIT_GEOMETRY_CACHE_DIR ??
            path.join(app.getPath("userData"), "cache", "geometry"),
        },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    this.process.stderr.on("data", (data) => {
      this.log = (this.log + data).slice(-12000);
    });
    const lines = createInterface({ input: this.process.stdout });
    lines.on("line", (line) => {
      let response;
      const parseStarted = performance.now();
      try {
        response = JSON.parse(line);
      } catch {
        this.fail(new Error("Invalid response from CAD worker"));
        return;
      }
      const parseSeconds = (performance.now() - parseStarted) / 1000;
      if (response.event === "ready") {
        this.performance.worker_ready_seconds =
          (performance.now() - this.started) / 1000;
        this.performance.occt_threads = response.occt_threads;
        return;
      }
      if (response.event === "performance") {
        this.performance.serialize_seconds = response.serialize_seconds;
        this.performance.response_bytes = response.response_bytes;
        this.performance.peak_rss_bytes = response.peak_rss_bytes;
        return;
      }
      if (response.event === "inputs") {
        if (active === session && !session.closed) {
          for (const file of response.paths) session.inputs.add(file);
          session.watcher?.add(response.paths);
          // Source directories detect new/shadowing modules. Keep them out of
          // declared inputs so non-Python build outputs remain ignored.
          session.watcher?.add(response.source_roots ?? []);
        }
        return;
      }
      if (response.event === "progress") {
        if (active === session && session.candidate === this)
          publish(session, {
            type: "status",
            phase: "building",
            message: response.message,
          });
        return;
      }
      const request = this.pending.get(response.id);
      if (!request) return;
      clearTimeout(request.timer);
      this.pending.delete(response.id);
      if (response.error) request.reject(new Error(response.error));
      else {
        if (request.method === "scene") {
          this.nativeRevision = response.result.revision;
          response.result.performance = {
            ...response.result.performance,
            ...this.performance,
            worker_seconds: (performance.now() - this.started) / 1000,
            parse_seconds: parseSeconds,
          };
        }
        const result = response.result;
        request.resolve(
          request.revision && result?.revision
            ? { ...result, revision: request.revision }
            : result,
        );
      }
      if (this.retired && !this.pending.size) this.close();
    });
    this.process.on("error", (error) =>
      this.fail(new Error(`Cannot start ${python}: ${error.message}`)),
    );
    this.process.on("exit", (code, signal) => {
      this.closed = true;
      this.fail(
        new Error(
          `CAD worker stopped (${signal ?? code}). ${this.log.trim().slice(-3000)}`,
        ),
      );
    });
    this.process.stdin.on("error", (error) => this.fail(error));
  }
  fail(error) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }
  call(method, params = {}) {
    if (this.closed)
      return Promise.reject(
        new Error("CAD worker is unavailable. Rebuild the project."),
      );
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("CAD operation timed out after five minutes"));
        if (this.retired && !this.pending.size) this.close();
      }, 300000);
      this.pending.set(id, {
        resolve,
        reject,
        timer,
        method,
        revision: params.revision,
      });
      if (params.revision)
        params = { ...params, revision: this.nativeRevision };
      this.process.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  retire() {
    this.retired = true;
    if (!this.pending.size) this.close();
  }
  close() {
    this.closed = true;
    this.fail(new Error("Build was replaced"));
    this.process.kill();
  }
}

function savedVariants() {
  try {
    return JSON.parse(
      readFileSync(path.join(app.getPath("userData"), "variants.json"), "utf8"),
    );
  } catch {
    return {};
  }
}
function saveVariants(session) {
  try {
    const directory = app.getPath("userData");
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "variants.json");
    writeFileSync(
      file + ".tmp",
      JSON.stringify({ ...savedVariants(), [session.id]: session.selection }),
    );
    renameSync(file + ".tmp", file);
  } catch (error) {
    console.error("Could not save variant selection", error);
  }
}
function createBuildCache(session) {
  return new BuildCache({
    create: (selection, { background } = {}) => {
      assertSession(session);
      const worker = new Worker(session, selection);
      if (!background) session.candidate = worker;
      return worker;
    },
    busy: (selection, cached) =>
      publish(session, {
        type: "status",
        phase: "building",
        message: cached ? "Switching…" : "Starting CadQuery…",
      }),
    failed: (error) => {
      session.selection = {
        ...(session.snapshot?.project.variant_selection ?? {}),
      };
      publish(session, {
        type: "status",
        phase: "error",
        message: error.message,
      });
    },
    activate: async (entry, cached) => {
      assertSession(session);
      session.current = entry.worker;
      session.candidate = undefined;
      session.activationStarted = performance.now();
      // A cached build gets a new activation revision: old A requests cannot
      // become current again after A → B → A.
      const next = {
        ...entry.scene,
        revision: randomUUID(),
        geometry_revision: entry.scene.revision,
        source_generation: session.cache.generation,
        cached,
        performance: { ...entry.scene.performance },
      };
      session.snapshot = next;
      await session.review.activate(next, entry.worker);
      checkRevision(session, next.revision);
      session.agents.reset(next);
      session.selection = { ...(next.project.variant_selection ?? {}) };
      saveVariants(session);
      session.mechanicalReport = null;
      const dependencies = next.project.dependencies ?? [];
      session.watcher?.add(
        dependencies.map((file) =>
          path.resolve(session.target.projectDir, file),
        ),
      );
      publish(session, {
        type: "scene",
        scene: entry.sent ? { ...next, shapes: undefined } : next,
      });
      entry.sent = true;
      publish(session, {
        type: "status",
        phase: "ready",
        message: cached
          ? "Cached"
          : `Built in ${next.build_seconds.toFixed(1)}s`,
      });
      void library
        .rename(session.id, next.project.name)
        .then(() => publishLauncher())
        .catch(console.error);
      return next;
    },
  });
}
function rebuild(session = requireSession(), { invalidate = false } = {}) {
  assertSession(session);
  if (invalidate) {
    session.cache.invalidate();
    if (!session.snapshot) session.selection = {};
  }
  const task = session.cache.select(session.selection);
  session.building = task;
  task.then(
    () => {
      if (session.building === task) session.building = undefined;
    },
    () => {
      if (session.building === task) session.building = undefined;
    },
  );
  return task;
}
function setVariants(session, values) {
  assertSession(session);
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new Error("Expected variant choices");
  const choices = session.snapshot?.project.variants ?? {};
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(choices, key) || !choices[key].options.includes(value))
      throw new Error(`Unknown variant option: ${key}=${value}`);
  }
  session.selection = { ...session.selection, ...values };
  return rebuild(session);
}

async function launcherState() {
  const recents = await library.list();
  return {
    active: active
      ? { ...active.target, id: active.id, sessionId: active.sessionId }
      : null,
    recents,
  };
}
function updateMenu(state) {
  const open = () => send({ type: "open-project" });
  const act = (operation) => {
    void operation().catch((error) =>
      dialog.showErrorBox("CadKit", error.message),
    );
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      {
        label: "File",
        submenu: [
          {
            label: "Home",
            accelerator: "CmdOrCtrl+Shift+H",
            click: () => act(() => transition(closeProject)),
          },
          { label: "Open Project…", accelerator: "CmdOrCtrl+O", click: open },
          {
            label: "Open Recent",
            submenu: state.recents.length
              ? state.recents.slice(0, 15).map((recent) => ({
                  label: `${recent.name} — ${recent.reference}`,
                  click: () => act(() => openRecent(recent.id)),
                }))
              : [{ label: "No recent projects", enabled: false }],
          },
          { type: "separator" },
          { role: process.platform === "darwin" ? "close" : "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}
async function publishLauncher() {
  const state = await launcherState();
  updateMenu(state);
  send({ type: "launcher", state });
  return state;
}
function transition(operation) {
  const result = transitions.then(operation);
  transitions = result.catch(() => {});
  return result;
}
async function stopSession(session = active) {
  if (!session) return;
  if (active === session) active = undefined;
  session.closed = true;
  session.queued = false;
  clearTimeout(session.debounce);
  session.agents.close();
  for (const check of session.buildWaiters) check();
  rejectControls("Project session changed", session);
  session.cache?.close();
  session.review?.close();
  session.slicer?.close();
  session.renderer?.close();
  const stopped = await Promise.allSettled([
    session.watcher?.close(),
    session.bridge?.close(),
  ]);
  const failed = stopped.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}
async function closeProject() {
  try {
    await stopSession();
  } finally {
    await publishLauncher();
  }
  return launcherState();
}
function checkedString(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 16384 ||
    value.includes("\0")
  )
    throw new Error(`Invalid ${label}`);
  return value.trim();
}
function checkedId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/.test(value))
    throw new Error("Invalid project ID");
  return value;
}
async function checkedTarget(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid project target");
  const projectDir = await realpath(
    checkedString(value.projectDir, "project folder"),
  );
  if (!(await stat(projectDir)).isDirectory())
    throw new Error("Choose a project folder");
  const reference = normalizeReference(
    checkedString(value.reference, "project reference"),
  );
  const python =
    value.python === ""
      ? undefined
      : value.python === undefined
        ? startupPython
        : checkedString(value.python, "Python executable");
  if (value.replaceRecentId !== undefined) checkedId(value.replaceRecentId);
  return { projectDir, reference, python };
}
async function activate(value) {
  const target = await checkedTarget(value);
  const id = await projectIdentity(target);
  if (active?.id === id && active.target.python === target.python) {
    await library.remember(target, { replaceRecentId: value.replaceRecentId });
    if (active.status.phase === "error") void rebuild(active).catch(() => {});
    window?.focus();
    return publishLauncher();
  }
  const runtime = resolveRuntime({
    ...runtimeOptions,
    argv: [
      "--project-dir",
      target.projectDir,
      "--project",
      target.reference,
      ...(target.python ? ["--python", target.python] : []),
    ],
  });
  const session = {
    id,
    sessionId: randomUUID(),
    target,
    runtime,
    status: { phase: "idle", message: "Ready to build" },
    selection: savedVariants()[id] ?? {},
    inputs: new Set(),
    snapshot: null,
    mechanicalReport: null,
    current: undefined,
    candidate: undefined,
    building: undefined,
    queued: false,
    closed: false,
    commandQueue: Promise.resolve(),
    buildWaiters: new Set(),
    agents: new AgentSession((event) => publish(session, event)),
    userActions: [],
    watcher: undefined,
    bridge: undefined,
    slicer: undefined,
    debounce: undefined,
  };
  // Reserve the new bridge before closing a different project. A project that
  // is already open in another app cannot displace this window's working session.
  if (active?.id === id) await stopSession();
  try {
    session.bridge = await startBridge(
      target.projectDir,
      target.reference,
      (method, params, meta) => dispatch(session, method, params, meta),
    );
    await stopSession();
    active = session;
    session.cache = createBuildCache(session);
    session.review = new DesignReview({
      target,
      check: (revision) => checkRevision(session, revision),
      change: (review) => {
        session.snapshot.review = review;
        publish(session, { type: "review", review });
      },
      build: (selection, experiment) =>
        new Worker({ runtime: session.runtime }, selection, experiment),
      variants: async (selection) => {
        await setVariants(session, selection);
      },
    });
    await library.remember(target, { replaceRecentId: value.replaceRecentId });
    session.slicer = new Slicer({
      userData: app.getPath("userData"),
      projectDir: runtime.projectDir,
      python: runtime.python,
      env: { ...runtime.workerEnv },
      publish: (event) => publish(session, event),
      exportParts: async (revision, names, output_dir, validation_override) => {
        checkRevision(session, revision);
        if (session.status.phase !== "ready")
          throw new Error(
            "Wait for a successful current build before exporting",
          );
        const result = await session.current.call("export_parts", {
          revision,
          names,
          output_dir,
          validation_override,
        });
        checkRevision(session, revision);
        return result;
      },
    });
    session.renderer = new Renderer({
      userData: app.getPath("userData"),
      projectDir: runtime.projectDir,
      python: runtime.python,
      env: { ...runtime.workerEnv },
      publish: (event) => publish(session, event),
      exportAssets: async (params) => {
        checkRevision(session, params.revision);
        if (session.status.phase !== "ready")
          throw new Error("Wait for the current build");
        const result = await session.current.call("render_assets", params);
        checkRevision(session, params.revision);
        return result;
      },
    });
    session.watcher = chokidar.watch(
      app.isPackaged
        ? [target.projectDir]
        : [target.projectDir, path.join(framework, "src")],
      {
        ignored: (file, stats) => {
          const userdata = app.getPath("userData");
          if (file === userdata || file.startsWith(userdata + path.sep))
            return true;
          if (
            /(?:^|[/\\])(?:\.git|\.cadkit|\.venv|node_modules|__pycache__|build|dist)(?:[/\\]|$)/.test(
              file,
            )
          )
            return true;
          if (file === session.review.file) return false;
          const declared = [
            ...session.inputs,
            ...(session.snapshot?.project.dependencies ?? []),
          ];
          const input = declared.some(
            (p) =>
              file === path.resolve(target.projectDir, p) ||
              file.startsWith(path.resolve(target.projectDir, p) + path.sep),
          );
          return Boolean(stats?.isFile() && !file.endsWith(".py") && !input);
        },
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
      },
    );
    session.watcher.on("all", (_event, file) => {
      if (active !== session || session.closed) return;
      if (file === session.review.file) {
        if (session.status.phase === "ready" && session.review.changed())
          void dispatch(session, "check_requirements", {
            revision: session.snapshot.revision,
          }).catch(() => {});
        return;
      }
      // Creating an export folder is not a source edit. Files added/removed
      // inside a directory still produce their own filtered watcher events.
      if (_event === "addDir" || _event === "unlinkDir") return;
      session.cache.invalidate();
      publish(session, {
        type: "status",
        phase: "building",
        message: "Source changed…",
      });
      clearTimeout(session.debounce);
      session.debounce = setTimeout(() => {
        if (active === session) void rebuild(session).catch(() => {});
      }, 500);
    });
    session.watcher.on("error", (error) =>
      publish(session, {
        type: "status",
        phase: "error",
        message: `File watcher: ${error.message}`,
      }),
    );
    const state = await publishLauncher();
    void rebuild(session).catch(() => {});
    return state;
  } catch (error) {
    await stopSession(session).catch(() => {});
    await publishLauncher();
    throw error;
  }
}
async function chooseDirectory(title, properties = ["openDirectory"]) {
  const selected = await dialog.showOpenDialog(window, { title, properties });
  return selected.canceled ? null : selected.filePaths[0];
}
async function locateProject(id) {
  checkedId(id);
  const recent = (await library.list()).find((entry) => entry.id === id);
  if (!recent) throw new Error("Unknown recent project");
  const directory = await chooseDirectory(`Locate ${recent.name}`);
  if (!directory) return null;
  const choice = await library.inspect(directory);
  if (!choice.suggestedPython && recent.python) {
    // An environment inside a relocated project may have moved too. Prefer a
    // newly discovered environment; retain external interpreters still present.
    const available =
      !path.isAbsolute(recent.python) ||
      (await stat(recent.python).then(
        (entry) => entry.isFile(),
        () => false,
      ));
    if (available) choice.suggestedPython = recent.python;
  }
  return { ...choice, replaceRecentId: id };
}
async function openRecent(id) {
  const recent = (await library.list()).find((entry) => entry.id === id);
  if (!recent) throw new Error("Unknown recent project");
  if (recent.missing) {
    const choice = await locateProject(id);
    if (choice) send({ type: "open-project", choice });
    return;
  }
  return transition(() => activate(recent));
}
function handle(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    if (event.sender !== window?.webContents)
      throw new Error("Unknown CadKit window");
    return callback(...args);
  });
}
handle("cadkit:launcher-state", launcherState);
handle("cadkit:choose-project", async () => {
  const directory = await chooseDirectory("Open a CadKit project folder");
  return directory ? library.inspect(directory) : null;
});
handle("cadkit:open-project", (target) => transition(() => activate(target)));
handle("cadkit:close-project", () => transition(closeProject));
handle("cadkit:agent-follow", (enabled, author) =>
  requireSession().agents.setFollow(enabled, author),
);
handle("cadkit:agent-take-over", () => {
  const session = requireSession();
  session.agents.blockedUntil = Date.now() + AGENT_TAKE_OVER_MS;
  session.agents.reset();
  recordUserAction(session, { type: "take_over" });
  return session.agents.setFollow(false);
});
handle("cadkit:agent-dismiss", (author) => {
  const session = requireSession();
  session.agents.dismiss(author);
  recordUserAction(session, { type: "dismiss_agent", author });
});
handle("cadkit:user-feedback", (payload) => {
  const session = requireSession();
  if (!payload || typeof payload !== "object")
    throw new Error("Invalid feedback payload");
  const vote =
    payload.vote === "up" || payload.vote === "down" ? payload.vote : null;
  if (!vote) throw new Error("Feedback vote must be 'up' or 'down'");
  const note =
    typeof payload.note === "string" ? payload.note.trim().slice(0, 500) : "";
  const targetIds = Array.isArray(payload.targetIds)
    ? payload.targetIds.filter((id) => typeof id === "string").slice(0, 50)
    : [];
  const entry = session.agents.vote({
    author: payload.author,
    promptId: payload.promptId,
    vote,
    note,
    targetIds,
    connection:
      payload.connection && typeof payload.connection === "object"
        ? {
            kind: String(payload.connection.kind ?? ""),
            id: String(payload.connection.id ?? ""),
          }
        : null,
    revision:
      typeof payload.revision === "string"
        ? payload.revision
        : (session.snapshot?.revision ?? null),
  });
  recordUserAction(session, {
    type: "feedback",
    author: entry.author,
    vote,
    note,
    targetIds: entry.targetIds,
  });
  publish(session, { type: "user-feedback", entry });
  return entry;
});
handle("cadkit:user-feedback-note", ({ id, note } = {}) => {
  const session = requireSession();
  const item = session.agents.votes.find((entry) => entry.id === id);
  if (!item) return null;
  const clean = typeof note === "string" ? note.trim().slice(0, 500) : "";
  if (item.note !== clean) item.acknowledged = false;
  item.note = clean;
  publish(session, { type: "user-feedback", entry: item });
  return item;
});
handle("cadkit:user-action", (action) => {
  const session = active;
  if (!session || session.closed) return;
  recordUserAction(session, action);
});
handle("cadkit:create-project", async (template) => {
  if (!["starter", "bracket"].includes(template))
    throw new Error("Unknown project template");
  const directory = await chooseDirectory(
    "Choose a folder for the new project",
    ["openDirectory", "createDirectory"],
  );
  if (!directory) return null;
  return transition(async () =>
    activate(await library.create(directory, template)),
  );
});
handle("cadkit:pin-project", async (id, pinned) => {
  if (typeof pinned !== "boolean") throw new Error("Invalid pin preference");
  await library.pin(checkedId(id), pinned);
  return publishLauncher();
});
handle("cadkit:remove-project", async (id) => {
  await library.remove(checkedId(id));
  return publishLauncher();
});
handle("cadkit:locate-project", locateProject);
handle("cadkit:pick-project-python", async () => {
  const selected = await dialog.showOpenDialog(window, {
    title: "Choose a Python executable",
    properties: ["openFile"],
  });
  return selected.canceled ? null : selected.filePaths[0];
});
handle("cadkit:save-project-preview", async (params) => {
  const session = requireSession();
  if (
    !params ||
    typeof params !== "object" ||
    typeof params.revision !== "string" ||
    (params.manual !== undefined && typeof params.manual !== "boolean")
  )
    throw new Error("Invalid project preview request");
  // Automatic thumbnails race edits and are superseded by the next build.
  // Still surface stale captures when the user explicitly asks to save one.
  const canSave = () => {
    if (
      session.status.phase === "ready" &&
      isCurrentRevision(session, params.revision)
    )
      return true;
    if (params.manual)
      throw new Error("The project changed during preview capture");
    return false;
  };
  if (!canSave()) return;
  const ui = await control(session, "get_state");
  if (!canSave()) return;
  if (ui.revision !== params.revision)
    throw new Error("The viewport is not ready for this revision");
  const rect = ui.viewport;
  if (
    !rect ||
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width < 1 ||
    rect.height < 1
  )
    throw new Error("Viewport is not ready");
  let image;
  try {
    image = await window.webContents.capturePage({
      x: Math.floor(rect.x),
      y: Math.floor(rect.y),
      width: Math.floor(rect.width),
      height: Math.floor(rect.height),
    });
  } catch (error) {
    // The compositor can disappear while a background thumbnail is in flight.
    if (!params.manual && (!window || window.isDestroyed() || !canSave()))
      return;
    throw error;
  }
  if (!canSave()) return;
  if (image.isEmpty())
    throw new Error("Viewport preview could not be captured");
  if (image.getSize().width > 640) image = image.resize({ width: 640 });
  await library.writePreview(session.id, image.toPNG(), {
    manual: params.manual === true,
  });
  await publishLauncher();
});
handle("cadkit:load", async () => {
  const session = active;
  if (!session)
    return {
      scene: null,
      status: homeStatus,
      projectDir: null,
      reference: null,
      launcher: await launcherState(),
    };
  if (!session.snapshot) await (session.building ?? rebuild(session));
  assertSession(session);
  const launcher = await launcherState();
  assertSession(session);
  return {
    scene: session.snapshot,
    status: session.status,
    agents: session.agents.roster,
    agentControl: session.agents.control,
    projectDir: session.target.projectDir,
    reference: session.target.reference,
    launcher,
  };
});
handle("cadkit:rebuild", () => rebuild(requireSession(), { invalidate: true }));
handle("cadkit:set-variants", async (values) => {
  const next = await setVariants(requireSession(), values);
  return { revision: next.revision, cached: next.cached };
});
handle("cadkit:warm-variants", (revision) => {
  const session = requireSession();
  checkRevision(session, revision);
  if (session.status.phase === "ready") return session.cache.prewarm();
});
handle("cadkit:viewport-ready", ({ revision, ...metrics }) => {
  const session = requireSession();
  if (session.snapshot?.revision !== revision) return;
  const keys = [
    "clone_seconds",
    "decode_seconds",
    "render_seconds",
    "viewport_seconds",
  ];
  if (keys.some((key) => !Number.isFinite(metrics[key]) || metrics[key] < 0))
    throw new Error("Invalid viewport timings");
  session.displayedRevision = revision;
  for (const check of session.buildWaiters) check();
  session.snapshot.performance = {
    ...session.snapshot.performance,
    ...Object.fromEntries(keys.map((key) => [key, metrics[key]])),
    viewport_cached: Boolean(metrics.viewport_cached),
    activation_seconds: (performance.now() - session.activationStarted) / 1000,
  };
});
handle("cadkit:open-link", (value) => {
  const url = new URL(checkedString(value, "link"));
  if (!["https:", "http:"].includes(url.protocol))
    throw new Error("Only web links are supported");
  return shell.openExternal(url.href);
});
handle("cadkit:slicer-settings", () => requireSession().slicer.settings());
handle("cadkit:slicer-save", async (values) => {
  const session = requireSession();
  if (!values || typeof values !== "object")
    throw new Error("Invalid slicer settings");
  const { kind, price, currency, bed } = values;
  const result = await session.slicer.save({ kind, price, currency, bed });
  assertSession(session);
  return result;
});
handle("cadkit:slicer-pick", async (key) => {
  const session = requireSession();
  if (
    !["executable", "profile", "machine", "process", "filament"].includes(key)
  )
    throw new Error("Unknown slicer setting");
  const selected = await dialog.showOpenDialog(window, {
    title: `Slicer · ${key}`,
    properties: ["openFile"],
    ...(key === "executable"
      ? {}
      : {
          filters: [
            {
              name: "Slicer profile",
              extensions: key === "profile" ? ["ini"] : ["json"],
            },
          ],
        }),
  });
  assertSession(session);
  return selected.canceled
    ? session.slicer.settings()
    : session.slicer.save({ [key]: selected.filePaths[0] });
});
handle("cadkit:slicer-action", (method, params) => {
  if (
    ![
      "slice_parts",
      "prepare_parts",
      "slice_status",
      "cancel_slice",
      "open_in_slicer",
    ].includes(method)
  )
    throw new Error("Unknown slicer operation");
  return dispatch(requireSession(), method, params);
});
handle("cadkit:slicer-reveal", (id) =>
  shell.openPath(
    requireSession().slicer.list(checkedString(id, "slice ID")).directory,
  ),
);
handle("cadkit:mcp-config", () => {
  const session = requireSession();
  clipboard.writeText(
    JSON.stringify(
      {
        mcpServers: {
          cadkit: app.isPackaged
            ? {
                command: process.execPath,
                ...packagedMcpOptions(session.target),
              }
            : {
                command: process.env.npm_node_execpath ?? "node",
                args: [
                  path.join(desktop, "electron/mcp.mjs"),
                  "--project-dir",
                  session.target.projectDir,
                  "--project",
                  session.target.reference,
                ],
              },
        },
      },
      null,
      2,
    ),
  );
  return { copied: true };
});
handle("cadkit:mechanical-report", (params) =>
  dispatch(requireSession(), "mechanical_report", params),
);
handle("cadkit:design", async (method, params) => {
  const session = requireSession();
  checkRevision(session, params.revision);
  if (method === "proposal_scene") return session.review.get(params.id).scene;
  if (method === "export_insert_coupon") {
    const selected = await dialog.showSaveDialog(window, {
      title: "Export insert coupon",
      defaultPath: path.join(session.target.projectDir, "insert-coupon.stl"),
      filters: [{ name: "STL", extensions: ["stl"] }],
    });
    if (selected.canceled) return null;
    checkRevision(session, params.revision);
    if (session.status.phase !== "ready")
      throw new Error("Wait for the current build");
    return session.current.call(method, {
      ...params,
      output: selected.filePath,
    });
  }
  if (method === "apply_proposal") {
    if (session.status.phase !== "ready")
      throw new Error("Wait for the current build");
    const { summary } = session.review.get(params.id);
    await session.review.apply(params.revision, params.id);
    recordUserAction(session, {
      type: "apply_proposal",
      id: summary.id,
      name: summary.name,
      author: summary.author,
    });
    return;
  }
  if (
    ![
      "inspect_inserts",
      "select_geometry",
      "probe_fit",
      "check_requirements",
      "save_requirement",
      "remove_requirement",
      "design_inputs",
      "plan_design",
      "propose_design",
      "discard_proposal",
    ].includes(method)
  )
    throw new Error("Unknown design action");
  return dispatch(session, method, params);
});
handle("cadkit:measure", (params) =>
  dispatch(requireSession(), "measure", { ...params, show: false }),
);
handle("cadkit:export", async (name, validation_override) => {
  const session = requireSession();
  if (
    !session.current ||
    typeof name !== "string" ||
    !session.snapshot.project.parts.some((part) => part.name === name)
  )
    throw new Error("Unknown part");
  if (
    validation_override !== undefined &&
    (typeof validation_override !== "string" ||
      validation_override.trim().length < 3 ||
      validation_override.length > 1000)
  )
    throw new Error("Invalid validation override");
  if (session.status.phase !== "ready")
    throw new Error("Wait for a successful current build before exporting");
  const revision = session.snapshot.revision;
  const selected = await dialog.showOpenDialog(window, {
    title: `Export ${name} · choose a destination folder`,
    defaultPath: path.join(session.target.projectDir, "build"),
    properties: ["openDirectory", "createDirectory"],
  });
  if (selected.canceled) return null;
  checkRevision(session, revision);
  if (session.status.phase !== "ready")
    throw new Error("The model changed while choosing an export destination");
  const result = await session.current.call("export_part", {
    name,
    output_dir: path.join(selected.filePaths[0], name),
    validation_override,
  });
  checkRevision(session, revision);
  await shell.openPath(result.directory);
  return result;
});

handle("cadkit:export-guide", async (revision, guideId) => {
  const session = requireSession();
  checkRevision(session, revision);
  if (session.status.phase !== "ready" || !session.current)
    throw new Error("Wait for a successful current build before exporting");
  if (!session.snapshot.guides?.some((g) => g.id === guideId))
    throw new Error("Unknown assembly guide");
  const selected = await dialog.showOpenDialog(window, {
    title: "Export guide",
    defaultPath: path.join(session.target.projectDir, "build"),
    properties: ["openDirectory", "createDirectory"],
  });
  if (selected.canceled) return null;
  checkRevision(session, revision);
  if (session.status.phase !== "ready")
    throw new Error("The model changed while choosing an export destination");
  const result = await session.current.call("export_guide", {
    revision,
    document_revision: revision,
    guide_id: guideId,
    output_dir: path.join(
      selected.filePaths[0],
      "guide-" +
        guideId.split("/").filter(Boolean).join("-") +
        "-" +
        createHash("sha256").update(guideId).digest("hex").slice(0, 8),
    ),
  });
  checkRevision(session, revision);
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      javascript: false,
    },
  });
  try {
    await printWindow.loadFile(result.html);
    const pdf = await printWindow.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: "A4",
    });
    checkRevision(session, revision);
    const pdfPath = path.join(result.directory, "guide.pdf");
    writeFileSync(pdfPath, pdf);
    shell.showItemInFolder(pdfPath);
    return { ...result, pdf: pdfPath };
  } finally {
    printWindow.destroy();
  }
});

app
  .whenReady()
  .then(async () => {
    window = new BrowserWindow({
      show: !smokeTest,
      width: 1500,
      height: 980,
      minWidth: 1050,
      minHeight: 680,
      title: "CadKit",
      backgroundColor: "#15191d",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(desktop, "electron/preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    window.webContents.on("did-start-loading", () =>
      rejectControls("CadKit view reloaded"),
    );
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    const initial = resolveRuntime(runtimeOptions);
    if (initial) {
      const explicitPython = argument(process.argv, "--python");
      await transition(() =>
        activate({
          projectDir: initial.projectDir,
          reference: initial.reference,
          python: explicitPython,
        }),
      );
    } else await publishLauncher();
    await window.loadFile(path.join(desktop, "dist/index.html"));
    if (!smokeTest) return;
    const session = requireSession();
    const scene =
      session.snapshot ?? (await (session.building ?? rebuild(session)));
    const deadline = Date.now() + 60000;
    let ui;
    do {
      ui = await control(session, "get_state");
      if (ui.revision === scene.revision) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    if (ui.revision !== scene.revision)
      throw new Error("Packaged renderer did not load the CAD scene");
    if (!smokeOutput) throw new Error("--smoke-test requires --smoke-output");
    writeFileSync(
      smokeOutput,
      JSON.stringify({
        packaged: app.isPackaged,
        projectDir: session.target.projectDir,
        python: session.runtime.python,
        components: scene.components.length,
        workerRevision: scene.revision,
        rendererRevision: ui.revision,
      }),
    );
    app.quit();
  })
  .catch((error) => {
    if (smokeTest) {
      if (smokeOutput)
        writeFileSync(smokeOutput, JSON.stringify({ error: error.message }));
      active?.current?.close();
      active?.candidate?.close();
      app.exit(1);
      return;
    }
    // Keep Home usable even if an explicit CLI project cannot be opened.
    dialog.showErrorBox("CadKit could not open the project", error.message);
    void stopSession().finally(async () => {
      await publishLauncher();
      if (window && !window.isDestroyed())
        await window.loadFile(path.join(desktop, "dist/index.html"));
    });
  });
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  void stopSession().catch(() => {});
  rejectControls("CadKit closed");
});

handle("cadkit:render-action", async (action, params = {}) => {
  const session = requireSession();
  const renderer = session.renderer;
  if (action === "settings") return renderer.settings();
  if (action === "pick") {
    const selected = await dialog.showOpenDialog(window, {
      properties: ["openFile"],
    });
    assertSession(session);
    return selected.canceled
      ? renderer.settings()
      : renderer.save(selected.filePaths[0]);
  }
  if (action === "start") {
    checkRevision(session, params.revision);
    return renderer.start(params);
  }
  if (action === "list") return renderer.list();
  if (action === "cancel")
    return renderer.cancel(checkedString(params.id, "render ID"));
  if (action === "preview")
    return renderer.preview(checkedString(params.id, "render ID"));
  if (action === "folder")
    return shell.openPath(
      renderer.list(checkedString(params.id, "render ID")).directory,
    );
  if (action === "open") {
    const job = renderer.list(checkedString(params.id, "render ID"));
    if (job.phase !== "complete") throw new Error("Render is not complete");
    return shell.openPath(job.output);
  }
  throw new Error("Unknown render action");
});
