import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function atomicReplace(file, data, mode = 0o644) {
  const temp = file + "." + randomUUID() + ".tmp";
  writeFileSync(temp, data, { flag: "wx", mode });
  try {
    renameSync(temp, file);
  } catch (err) {
    unlinkSync(temp);
    throw err;
  }
}

export function summarizeScene(scene, baseline) {
  const before = new Map(baseline.components.map((c) => [c.id, c]));
  const added = [],
    modified = [],
    materials = new Map();
  let volume = 0;
  for (const c of scene.components) {
    const prev = before.get(c.id);
    if (!prev) added.push(c.id);
    else if (
      prev.geometry_hash !== c.geometry_hash ||
      prev.material !== c.material ||
      prev.part !== c.part
    )
      modified.push(c.id);
    before.delete(c.id);
    if (c.part) {
      volume += c.volume_mm3;
      materials.set(
        c.material,
        (materials.get(c.material) ?? 0) + c.volume_mm3,
      );
    }
  }
  return {
    added,
    modified,
    removed: [...before.keys()],
    volume_mm3: volume,
    volume_delta_mm3:
      volume -
      baseline.components.reduce(
        (sum, c) => sum + (c.part ? c.volume_mm3 : 0),
        0,
      ),
    materials: Object.fromEntries(materials),
  };
}

// Keep the actual previous build on a recheck. Never compare different limits
// simply because they use the same label.
function withHistory(readings, previous, newBuild) {
  return readings.map((reading) => {
    const prior = previous.find(
      (p) => JSON.stringify(p.rule) === JSON.stringify(reading.rule),
    );
    const before =
      prior && newBuild
        ? { value: prior.value, status: prior.status }
        : prior?.before;
    return before ? { ...reading, before } : reading;
  });
}

function impact(definitions, frames, live) {
  const grouped = { build: [], reuse: [], resume: [], moved: [] };
  for (const [id, decision] of Object.entries(definitions))
    grouped[decision.action].push(id);
  for (const c of live.components) {
    const before = c.metadata?.design_frame;
    if (
      before &&
      frames[c.id] &&
      JSON.stringify(before) !== JSON.stringify(frames[c.id])
    )
      grouped.moved.push(c.id);
  }
  return { ...grouped, definitions };
}

function prepare(files, file, values) {
  const input = files.find((f) => f.file === file);
  if (!input) throw new Error("Choose a file from design_inputs");
  const edits = [],
    changes = [];
  for (const [name, value] of Object.entries(values)) {
    const param = input.dimensions.find((p) => p.name === name);
    if (!param) throw new Error("Unknown design input: " + name);
    if (
      typeof value !== typeof param.value ||
      (param.type === "int" && !Number.isSafeInteger(value)) ||
      (typeof value === "number" && !Number.isFinite(value))
    )
      throw new Error("Invalid design input type: " + name);
    if (value === param.value) continue;
    edits.push([param.start, param.end, String(value)]);
    changes.push({ name, before: param.value, after: value, line: param.line });
  }
  if (!edits.length || edits.length > 32)
    throw new Error("Change 1–32 inputs in one module");
  if (input.typed) {
    const changed = Object.fromEntries(changes.map((c) => [c.name, c.after]));
    const experiment = { typed: true, file, sha: input.sha, values: changed };
    if (Buffer.byteLength(JSON.stringify(experiment)) > 64000)
      throw new Error("Design edits too large");
    return { experiment, changes };
  }
  edits.sort((a, b) => b[0] - a[0]);
  return { experiment: { file, sha: input.sha, edits }, changes };
}

// The renderer reviews the exact edits compiled by the experimental worker.
// No Python text, path or byte ranges from an MCP client reach the write.
function applyEdits(root, { file, sha, edits, typed, values }) {
  const target = path.resolve(root, file);
  if (
    !target.startsWith(root + path.sep) ||
    !target.endsWith(typed ? ".cadkit.json" : ".py") ||
    realpathSync(target) !== target
  )
    throw new Error("Expected a project source file");
  const stat = statSync(target);
  let bytes = readFileSync(target);
  if (hash(bytes) !== sha)
    throw new Error("Source changed. Rebuild before applying.");
  if (typed) {
    const next =
      JSON.stringify(
        { ...JSON.parse(bytes.toString("utf8")), ...values },
        null,
        2,
      ) + "\n";
    if (Buffer.byteLength(next) > 512000)
      throw new Error("Design input file too large");
    atomicReplace(target, next, stat.mode);
    return;
  }
  for (const [start, end, literal] of edits)
    bytes = Buffer.concat([
      bytes.subarray(0, start),
      Buffer.from(literal),
      bytes.subarray(end),
    ]);
  atomicReplace(target, bytes, stat.mode);
}

export class DesignReview {
  trials = new Map();
  workers = new Set();
  results = [];
  error = null;
  epoch = 0;
  constructor({ target, check, change, build, variants }) {
    Object.assign(this, { target, check, change, build, variants });
    this.folder = path.join(target.projectDir, "cadkit-requirements");
    this.file = path.join(
      this.folder,
      target.reference.replace(":", "--") + ".json",
    );
  }

  get state() {
    return {
      revision: this.scene?.revision,
      results: this.results,
      error: this.error,
      proposals: [...this.trials.values()].map((t) => t.summary),
    };
  }

  read() {
    if (!existsSync(this.folder)) return { rules: [], raw: null };
    if (realpathSync(this.folder) !== this.folder)
      throw new Error("Expected a local requirements folder");
    if (!existsSync(this.file)) return { rules: [], raw: null };
    const stat = lstatSync(this.file);
    if (!stat.isFile() || stat.size > 512000)
      throw new Error("Invalid requirements file");
    const raw = readFileSync(this.file, "utf8");
    const doc = JSON.parse(raw);
    if (doc?.version !== 1 || !Array.isArray(doc.rules))
      throw new Error("Expected requirements version 1");
    return { rules: doc.rules, raw };
  }

  changed() {
    try {
      return !!this.error || this.raw !== this.read().raw;
    } catch {
      return true;
    }
  }

  close() {
    this.epoch++;
    for (const worker of this.workers) worker.close();
    this.workers.clear();
    this.trials.clear();
  }

  activate(scene, worker) {
    const previous = this.results;
    this.close();
    this.scene = scene;
    this.worker = worker;
    this.files = null;
    this.error = null;
    this.results = [];
    this.raw = undefined;
    return this.refresh(previous, true);
  }

  async refresh(previous = this.results, newBuild = false) {
    const epoch = ++this.epoch;
    const { revision } = this.scene;
    let readings = [],
      error = null,
      raw;
    try {
      const doc = this.read();
      raw = doc.raw;
      if (doc.rules.length)
        readings = (
          await this.worker.call("check_requirements", {
            revision,
            rules: doc.rules,
          })
        ).results;
    } catch (e) {
      error = e.message;
    }
    if (epoch !== this.epoch) return;
    this.check(revision);
    if (this.raw !== raw || error) this.trials.clear();
    this.raw = raw;
    this.error = error;
    this.results = withHistory(readings, previous, newBuild);
    this.change(this.state);
    return this.state;
  }

  unchanged(revision, raw = this.raw) {
    this.check(revision);
    if (this.error) throw new Error(this.error);
    if (this.raw !== raw || this.read().raw !== raw)
      throw new Error("Requirements changed. Refresh the review.");
  }

  async edit(revision, { rule, name, replace }) {
    this.unchanged(revision);
    const { rules, raw } = this.read();
    const index = rules.findIndex((r) => r.name === (rule?.name ?? name));
    if (rule) {
      if (index >= 0 && !replace) throw new Error("Requirement already exists");
      for (const id of rule.ids)
        if (!this.scene.components.some((c) => c.id === id))
          throw new Error("Unknown component: " + id);
      if (index >= 0) rules[index] = rule;
      else rules.push(rule);
    } else {
      if (index < 0) throw new Error("Unknown requirement");
      rules.splice(index, 1);
    }
    const { results } = await this.worker.call("check_requirements", {
      revision,
      rules,
    });
    this.unchanged(revision, raw);
    const next = JSON.stringify({ version: 1, rules }, null, 2) + "\n";
    if (Buffer.byteLength(next) > 512000)
      throw new Error("Requirements file too large");
    mkdirSync(this.folder, { recursive: true });
    atomicReplace(this.file, next);
    this.epoch++;
    this.raw = next;
    this.results = withHistory(results, this.results, false);
    this.trials.clear();
    this.change(this.state);
    return this.state;
  }

  async inputs(revision) {
    if (!this.files) {
      const { files } = await this.worker.call("design_inputs", { revision });
      this.check(revision);
      this.files = files;
    }
    return {
      revision,
      files: this.files.map(({ file, dimensions, typed }) => ({
        typed,
        file,
        dimensions: dimensions.map(({ start, end, ...parameter }) => parameter),
      })),
      variants: this.scene.project.variants ?? {},
    };
  }

  async propose(
    { revision, name, file, values, selection, combine },
    author,
    planOnly = false,
  ) {
    this.unchanged(revision);
    const raw = this.raw;
    if (this.workers.size >= 2 || this.trials.size + this.workers.size >= 6)
      throw new Error(
        "Limit of two concurrent builds and six proposals. Discard a proposal first.",
      );
    if (combine) {
      if (file || selection || values)
        throw new Error("Choose proposals or new design inputs");
      values = {};
      for (const id of combine) {
        const trial = this.get(id);
        if (!trial.experiment || (file && file !== trial.experiment.file))
          throw new Error("Combine dimension proposals from one module");
        file = trial.experiment.file;
        for (const change of trial.summary.changes) {
          if (
            Object.hasOwn(values, change.name) &&
            values[change.name] !== change.after
          )
            throw new Error("Conflicting input: " + change.name);
          values[change.name] = change.after;
        }
      }
    }
    let experiment, changes;
    const current = this.scene.project.variant_selection ?? {};
    if (selection && !file && !values) {
      changes = Object.entries(selection)
        .filter(([key, after]) => current[key] !== after)
        .map(([key, after]) => {
          if (!this.scene.project.variants?.[key]?.options?.includes(after))
            throw new Error("Invalid variant: " + key);
          return { name: key, before: current[key], after };
        });
      if (!changes.length) throw new Error("Choose a different variant");
    } else if (file && values && !selection) {
      await this.inputs(revision);
      ({ experiment, changes } = prepare(this.files, file, values));
    } else throw new Error("Choose file and values, selection, or combine");
    if (planOnly && !experiment?.typed)
      throw new Error("Choose a typed file from design_inputs");
    if (experiment?.typed)
      await this.worker.call("verify_design", { revision });
    this.unchanged(revision, raw);
    if (this.workers.size >= 2 || this.trials.size + this.workers.size >= 6)
      throw new Error("Proposal build limit reached");
    const worker = this.build(
      { ...current, ...selection },
      experiment ?? { variant: true },
    );
    this.workers.add(worker);
    const ensureActive = () => {
      this.unchanged(revision, raw);
      if (!this.workers.has(worker)) throw new Error("Proposal expired");
    };
    try {
      if (planOnly) {
        const { definitions, frames } = await worker.call("design_plan");
        await this.worker.call("verify_design", { revision });
        ensureActive();
        return {
          revision,
          file,
          changes,
          ...impact(definitions, frames, this.scene),
        };
      }
      const scene = await worker.call("scene");
      const rules = this.results.map((r) => r.rule);
      const { results } = rules.length
        ? await worker.call("check_requirements", {
            revision: scene.revision,
            rules,
          })
        : { results: [] };
      let rebuild;
      if (experiment?.typed) {
        await this.worker.call("verify_design", { revision });
        const cache = scene.performance?.geometry_cache;
        const frames = Object.fromEntries(
          scene.components.map((c) => [c.id, c.metadata?.design_frame]),
        );
        rebuild = {
          status: cache?.status ?? "disabled",
          seconds: scene.performance?.worker_seconds,
          ...impact(cache?.decisions ?? {}, frames, this.scene),
        };
      }
      ensureActive();
      const summary = {
        rebuild,
        id: randomUUID(),
        name,
        revision,
        author,
        file,
        changes,
        results: withHistory(results, this.results, true),
        ...summarizeScene(scene, this.scene),
      };
      this.trials.set(summary.id, { summary, scene, selection, experiment });
      this.change(this.state);
      return summary;
    } finally {
      this.workers.delete(worker);
      worker.close();
    }
  }

  get(id) {
    const trial = this.trials.get(id);
    if (!trial) throw new Error("Proposal expired or discarded");
    return trial;
  }

  discard(id, author) {
    const { summary } = this.get(id);
    if (author && summary.author !== author)
      throw new Error("Discard only your own proposal");
    this.trials.delete(id);
    this.change(this.state);
    return this.state;
  }

  apply(revision, id) {
    this.unchanged(revision);
    const trial = this.get(id);
    if (trial.selection) return this.variants(trial.selection);
    const commit = () => {
      this.unchanged(revision);
      this.get(id);
      applyEdits(this.target.projectDir, trial.experiment);
      this.close();
      this.change(this.state);
    };
    if (trial.experiment.typed)
      return this.worker.call("verify_design", { revision }).then(commit);
    commit();
  }
}
