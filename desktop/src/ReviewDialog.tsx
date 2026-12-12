import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";
const Comparison = lazy(() =>
  import("./Comparison").then((m) => ({ default: m.Comparison })),
);
import type { Rebuild, Review, Reading, Rule, Snapshot, Theme } from "./types";

const metrics = {
  min_gap: "Gap ≥",
  max_x: "X ≤",
  max_y: "Y ≤",
  max_z: "Z ≤",
  max_volume: "Volume ≤",
};
const fmt = (x?: number) =>
  x == null
    ? "—"
    : Number(x.toPrecision(6)).toLocaleString(undefined, {
        maximumFractionDigits: 6,
      });
const unit = (rule: Rule) => (rule.metric === "max_volume" ? "mm³" : "mm");
const threshold = (rule: Rule) =>
  rule.metric === "pitch"
    ? "Pitch " + fmt(rule.limit) + " ± " + fmt(rule.tolerance) + " mm"
    : metrics[rule.metric] + " " + fmt(rule.limit) + " " + unit(rule);
function Result({ item }: { item: Reading }) {
  return (
    <span className={"reading " + item.status} title={item.reason}>
      {item.status} ·{" "}
      {item.kind === "overlap"
        ? fmt(item.overlap_mm3) + " mm³ overlap"
        : fmt(item.value) + " " + unit(item.rule)}
    </span>
  );
}

type InputFile = {
  file: string;
  typed?: boolean;
  dimensions: {
    name: string;
    line?: number;
    value: number | string | boolean;
    type?: string;
    description?: string;
    unit?: string;
  }[];
};
type View = { id?: string; against?: string };
type Run = (fn: () => Promise<void>) => void;

function NewRule({
  scene,
  selected,
  run,
}: {
  scene: Snapshot;
  selected: string[];
  run: Run;
}) {
  const [metric, setMetric] = useState<Rule["metric"]>(
    selected.length === 2 ? "min_gap" : "max_x",
  );
  const [first, setFirst] = useState(selected[0] ?? scene.components[0].id);
  const [second, setSecond] = useState(selected[1] ?? "");
  const options = scene.components.map((c) => (
    <option value={c.id} key={c.id}>
      {c.id}
    </option>
  ));
  return (
    <form
      className="review-fields"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const ids = metric === "min_gap" ? [first, second] : [first];
        run(async () => {
          await window.cadkit.design("save_requirement", {
            revision: scene.revision,
            rule: {
              ids,
              name: data.get("name"),
              metric,
              limit: Number(data.get("limit")),
            },
          });
        });
      }}
    >
      <input
        required
        name="name"
        aria-label="Requirement name"
        maxLength={80}
        placeholder="Name"
      />
      <select
        aria-label="Component"
        value={first}
        onChange={(e) => setFirst(e.target.value)}
      >
        {options}
      </select>
      <select
        aria-label="Metric"
        value={metric}
        onChange={(e) => setMetric(e.target.value as Rule["metric"])}
      >
        {Object.entries(metrics).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      {metric === "min_gap" && (
        <select
          aria-label="Obstacle"
          required
          value={second}
          onChange={(e) => setSecond(e.target.value)}
        >
          <option value="">Obstacle</option>
          {options}
        </select>
      )}
      <input
        required
        name="limit"
        aria-label="Limit"
        type="number"
        min={0}
        step="any"
        placeholder={metric === "max_volume" ? "mm³" : "mm"}
      />
      <button className="primary-button">Save</button>
    </form>
  );
}

function Decisions({ data }: { data: Rebuild }) {
  if (data.status === "disabled" || data.status === "unavailable")
    return <small>Cache unavailable</small>;
  return (
    <details className="rebuild-decisions">
      <summary>
        {data.build.length} build · {data.resume.length} resume ·{" "}
        {data.reuse.length} reuse · {data.moved.length} moved
        {data.seconds != null && " · " + data.seconds.toFixed(2) + " s"}
      </summary>
      {[...data.build, ...data.resume, ...data.reuse].map((id) => {
        const decision = data.definitions[id];
        return (
          <div key={id}>
            {id} ·{" "}
            {decision.resume_at
              ? "Resume at " + decision.resume_at
              : decision.reason}
          </div>
        );
      })}
      {data.moved.map((id) => (
        <div key={"move-" + id}>{id} · moved</div>
      ))}
    </details>
  );
}

function NewProposal({
  scene,
  run,
  onView,
}: {
  scene: Snapshot;
  run: Run;
  onView: (v: View) => void;
}) {
  const [plan, setPlan] = useState<Rebuild>();
  const version = useRef(0);
  const [files, setFiles] = useState<InputFile[] | null>(null);
  const [file, setFile] = useState("");
  const [error, setError] = useState("");
  const variants = Object.entries(scene.project.variants ?? {});
  useEffect(() => {
    window.cadkit
      .design("design_inputs", { revision: scene.revision })
      .then(({ files }) => {
        setFiles(files);
        setFile(files[0]?.file ?? "");
      })
      .catch((e) => setError(String(e)));
  }, [scene.revision]);
  if (error) return <p role="alert">{error}</p>;
  if (!files) return <span>Loading…</span>;
  if (!files.length && !variants.length)
    return <p>No editable dimensions or variants.</p>;
  const input = files.find((f) => f.file === file);
  const dimensions = input?.dimensions;
  return (
    <form
      className="new-proposal"
      onChange={() => {
        version.current++;
        setPlan(undefined);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const preview =
          (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
          "plan";
        if (
          preview &&
          dimensions?.some(
            (d) =>
              !(
                form.elements.namedItem("param-" + d.name) as HTMLInputElement
              ).reportValidity(),
          )
        )
          return;
        const data = new FormData(form);
        const params = dimensions
          ? {
              file,
              values: Object.fromEntries(
                dimensions.flatMap((d) => {
                  const raw = data.get("param-" + d.name);
                  const value =
                    d.type === "bool"
                      ? raw === "true"
                      : d.type === "str"
                        ? raw
                        : Number(raw);
                  return value === d.value ? [] : [[d.name, value]];
                }),
              ),
            }
          : {
              selection: Object.fromEntries(
                variants.map(([key]) => [key, data.get("variant-" + key)]),
              ),
            };
        run(async () => {
          if (preview) {
            const token = ++version.current;
            const next = await window.cadkit.design("plan_design", {
              revision: scene.revision,
              ...params,
            });
            if (version.current === token) setPlan(next);
            return;
          }
          const result = await window.cadkit.design("propose_design", {
            revision: scene.revision,
            name: data.get("name"),
            ...params,
          });
          onView({ id: result.id });
        });
      }}
    >
      <div className="review-fields">
        <input
          required
          maxLength={80}
          name="name"
          aria-label="Proposal name"
          placeholder="Name"
        />
        <select
          aria-label="Source"
          value={file}
          onChange={(e) => setFile(e.target.value)}
        >
          {files.map((f) => (
            <option key={f.file}>{f.file}</option>
          ))}
          {!!variants.length && <option value="">Variants</option>}
        </select>
        {input?.typed && (
          <button value="plan" formNoValidate>
            Plan
          </button>
        )}
        <button className="primary-button">Build</button>
      </div>
      {plan && <Decisions data={plan} />}
      <div className="design-dimensions" key={file}>
        {dimensions
          ? dimensions.map((d) => (
              <label
                key={d.name}
                title={d.description || (d.line && file + ":" + d.line) || file}
              >
                {d.name}
                {d.unit && " (" + d.unit + ")"}
                {d.type === "bool" ? (
                  <select
                    name={"param-" + d.name}
                    defaultValue={String(d.value)}
                  >
                    <option value="true">True</option>
                    <option value="false">False</option>
                  </select>
                ) : (
                  <input
                    type={d.type === "str" ? "text" : "number"}
                    required={d.type !== "str"}
                    step={d.type === "int" ? "1" : "any"}
                    name={"param-" + d.name}
                    defaultValue={String(d.value)}
                  />
                )}
              </label>
            ))
          : variants.map(([key, v]) => (
              <label key={key}>
                {v.label}
                <select
                  name={"variant-" + key}
                  defaultValue={scene.project.variant_selection?.[key]}
                >
                  {v.options.map((opt) => (
                    <option key={opt}>{opt}</option>
                  ))}
                </select>
              </label>
            ))}
      </div>
    </form>
  );
}

export function ReviewDialog({
  scene,
  review,
  view,
  theme,
  selected,
  onClose,
  onView,
  onInspect,
}: {
  scene: Snapshot;
  review: Review;
  view: View;
  theme: Theme;
  selected: string[];
  onClose: () => void;
  onView: (v: View) => void;
  onInspect: (item: Reading) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [confirm, setConfirm] = useState("");
  const { revision, proposals, results } = review;
  const current = proposals.find((p) => p.id === view.id);
  const against = proposals.find((p) => p.id === view.against);
  const before = against?.results ?? results;
  const run: Run = async (fn) => {
    setBusy(true);
    setError("");
    setConfirm("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    setConfirm("");
    setError("");
  }, [view.id, view.against]);
  const remove = (name: string) =>
    run(async () => {
      await window.cadkit.design("remove_requirement", { revision, name });
    });
  const manufactured = scene.components.filter((c) => c.part);
  const volume =
    against?.volume_mm3 ??
    manufactured.reduce((sum, c) => sum + c.volume_mm3, 0);
  const materialTotals =
    against?.materials ??
    manufactured.reduce<Record<string, number>>((acc, c) => {
      acc[c.material] = (acc[c.material] ?? 0) + c.volume_mm3;
      return acc;
    }, {});
  return (
    <dialog
      ref={dialog}
      className="design-review"
      aria-label="Design review"
      onCancel={onClose}
    >
      <header>
        <button aria-pressed={!view.id} onClick={() => onView({})}>
          Requirements · {results.length}
        </button>
        <button
          aria-pressed={!!view.id}
          onClick={() =>
            onView({ id: current?.id ?? proposals[0]?.id ?? "new" })
          }
        >
          Proposals · {proposals.length}
        </button>
        <div className="review-spacer" />
        {busy && <RefreshCw size={14} className="spin" />}
        <button
          title="Recheck"
          aria-label="Recheck"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await window.cadkit.design("check_requirements", { revision });
            })
          }
        >
          <RefreshCw size={15} />
        </button>
        <button title="Close" aria-label="Close review" onClick={onClose}>
          <X size={17} />
        </button>
      </header>
      {(error || review.error) && <p role="alert">{error || review.error}</p>}
      <fieldset disabled={busy}>
        {!view.id ? (
          <div className="requirement-list">
            <NewRule scene={scene} selected={selected} run={run} />
            {!!proposals.length && (
              <p>Changing requirements clears proposals.</p>
            )}
            {results.map((item) => {
              const rule = item.rule;
              return (
                <div key={rule.name} className="requirement-row">
                  <button
                    className="inspect-rule"
                    title={rule.ids.join(" ↔ ")}
                    onClick={() => run(() => onInspect(item))}
                  >
                    <strong>{rule.name}</strong>
                    <small>
                      {rule.ids.join(" ↔ ")}{" "}
                      {rule.travel &&
                        "· Δ [" +
                          rule.travel.join(", ") +
                          "] · " +
                          ((rule.steps ?? 8) + 1) +
                          " samples"}
                    </small>
                  </button>
                  <span>{threshold(rule)}</span>
                  <div>
                    <Result item={item} />
                    {item.reason && <small>{item.reason}</small>}
                    {item.before && (
                      <small>
                        Before · {item.before.status} · {fmt(item.before.value)}
                      </small>
                    )}
                  </div>
                  {confirm === "remove-" + rule.name ? (
                    <button onClick={() => remove(rule.name)}>Remove</button>
                  ) : (
                    <button
                      aria-label={"Remove " + rule.name}
                      onClick={() => setConfirm("remove-" + rule.name)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <div className="review-tabs">
              {proposals.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={p.id === view.id}
                  onClick={() => onView({ id: p.id })}
                >
                  {p.name} <small>{p.author}</small>
                </button>
              ))}
              <button
                aria-pressed={!current}
                onClick={() => onView({ id: "new" })}
              >
                <Plus size={14} /> New
              </button>
            </div>
            {!current ? (
              <NewProposal scene={scene} run={run} onView={onView} />
            ) : (
              <>
                <div className="comparison-bar">
                  <select
                    aria-label="Compare against"
                    value={against?.id ?? ""}
                    onChange={(e) =>
                      onView({
                        id: current.id,
                        against: e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">Live</option>
                    {proposals
                      .filter((p) => p !== current)
                      .map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                  <button
                    aria-pressed={overlay}
                    onClick={() => setOverlay(!overlay)}
                  >
                    Overlay
                  </button>
                  <strong>{current.name}</strong>
                </div>
                <Suspense fallback={<div className="design-canvas" />}>
                  <Comparison
                    scene={scene}
                    left={against?.id}
                    right={current.id}
                    overlay={overlay}
                    theme={theme}
                  />
                </Suspense>
                <div className="comparison-data">
                  <div>
                    <span>Installed volume</span>
                    <span>{fmt(volume)} mm³</span>
                    <span>{fmt(current.volume_mm3)} mm³</span>
                  </div>
                  {[
                    ...new Set([
                      ...Object.keys(materialTotals),
                      ...Object.keys(current.materials),
                    ]),
                  ].map((m) => (
                    <div key={m}>
                      <span>{m}</span>
                      <span>{fmt(materialTotals[m] ?? 0)} mm³</span>
                      <span>{fmt(current.materials[m] ?? 0)} mm³</span>
                    </div>
                  ))}
                  {current.results.map((r, i) => (
                    <div key={r.rule.name}>
                      <span>
                        {r.rule.name} · {threshold(r.rule)}
                      </span>
                      <Result item={before[i]} />
                      <Result item={r} />
                    </div>
                  ))}
                  <div>
                    <span>Changes from live</span>
                    {[against, current].map((p, index) => (
                      <div key={index}>
                        {p && (
                          <>
                            <small>{p.file ?? "Variants"}</small>
                            {p.rebuild && <Decisions data={p.rebuild} />}
                            {p.changes.map((c) => (
                              <div key={c.name}>
                                {c.name} · {String(c.before)} →{" "}
                                {String(c.after)}
                              </div>
                            ))}
                            {[...p.modified, ...p.added, ...p.removed].map(
                              (id) => (
                                <small key={id}>
                                  {p.added.includes(id)
                                    ? "+ "
                                    : p.removed.includes(id)
                                      ? "− "
                                      : "Δ "}
                                  {id}
                                </small>
                              ),
                            )}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <footer>
                  <button
                    onClick={() =>
                      run(async () => {
                        await window.cadkit.design("discard_proposal", {
                          revision,
                          id: current.id,
                        });
                        onView({ id: against?.id ?? "new" });
                      })
                    }
                  >
                    Discard
                  </button>
                  {against && against.file && against.file === current.file && (
                    <button
                      onClick={() =>
                        run(async () => {
                          const next = await window.cadkit.design(
                            "propose_design",
                            {
                              revision,
                              name: (against.name + " + " + current.name).slice(
                                0,
                                80,
                              ),
                              combine: [against.id, current.id],
                            },
                          );
                          onView({ id: next.id });
                        })
                      }
                    >
                      Combine
                    </button>
                  )}
                  <div className="review-spacer" />
                  {confirm === current.id ? (
                    <>
                      <span>
                        {current.file
                          ? "Write " + current.file + "?"
                          : "Switch variants?"}{" "}
                        {current.results.some((r) => r.status !== "pass") &&
                          "Review failed or unverified checks."}
                      </span>
                      <button onClick={() => setConfirm("")}>Cancel</button>
                      <button
                        className="primary-button"
                        onClick={() =>
                          run(async () => {
                            await window.cadkit.design("apply_proposal", {
                              revision,
                              id: current.id,
                            });
                            onClose();
                          })
                        }
                      >
                        Confirm
                      </button>
                    </>
                  ) : (
                    <button
                      className="primary-button"
                      onClick={() => setConfirm(current.id)}
                    >
                      Apply
                    </button>
                  )}
                </footer>
              </>
            )}
          </>
        )}
      </fieldset>
    </dialog>
  );
}
