import { useState } from "react";
import type { Rule } from "./types";
import { X } from "lucide-react";
import {
  Box3,
  Box3Helper,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import type { FitReading, FitProbe } from "./types";

const colors = { gap: "#269f84", contact: "#dc9828", overlap: "#e35855" };
const leaf = (id: string) => id.split("/").at(-1);
const number = (value: number) => Number(value.toPrecision(4));
function reading(pair: FitReading) {
  if (pair.kind === "contact") return "Contact";
  if (pair.kind === "overlap")
    return `Overlap · ${number(pair.overlap_mm3)} mm³`;
  return `Gap · ${number(pair.gap_mm)} mm`;
}

export function FitPanel({
  probe,
  onSample,
  onSave,
}: {
  onSave: (rule: Rule) => Promise<void>;
  probe: FitProbe;
  onSample: (index: number | null) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const sample = probe.samples[probe.index];
  const pair = sample.pairs[0];
  const moving = probe.samples.length > 1;
  const envelopes = [
    ...new Set([...probe.envelope_ids, ...(probe.baselineEnvelopeIds ?? [])]),
  ];
  return (
    <section
      className="fit-panel"
      data-testid="fit-panel"
      aria-label="Fit probe"
    >
      <div className="fit-heading">
        <strong title={probe.ids[0]}>{leaf(probe.ids[0])}</strong>
        <span>↔</span>
        <strong title={pair.id}>{leaf(pair.id)}</strong>
        <button
          type="button"
          aria-label="Close fit probe"
          onClick={() => onSample(null)}
        >
          <X size={14} />
        </button>
      </div>
      <div className="fit-reading" aria-live="polite">
        <span style={{ background: colors[pair.kind] }} />
        {reading(pair)}
        {moving && (
          <span title="World offset (mm)">
            Δ [{sample.offset.map(number).join(", ")}] mm
          </span>
        )}
      </div>
      {pair.before && (
        <div className="fit-before" title={probe.baselineRevision}>
          Before · {reading(pair.before)}
        </div>
      )}
      {moving && (
        <div
          className="fit-samples"
          role="group"
          aria-label="Sampled positions"
        >
          {probe.samples.map(({ pairs, offset }, i) => {
            const label = `Sample ${i + 1} · [${offset.map(number).join(", ")}] mm · ${reading(pairs[0])} · ${pairs[0].id}`;
            return (
              <button
                key={i}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={probe.index === i}
                onClick={() => onSample(i)}
                style={{ color: colors[pairs[0].kind] }}
              />
            );
          })}
        </div>
      )}
      <div className="fit-footer">
        <span>
          {probe.author}
          {probe.track && ` · ${probe.track}`}
        </span>
        {!!envelopes.length && (
          <span title={envelopes.join(", ")}>Envelope · unverified</span>
        )}
        {moving && (
          <button
            type="button"
            title="Largest overlap or smallest gap"
            onClick={() => onSample(probe.worst)}
          >
            Worst · {probe.worst + 1}/{probe.samples.length}
          </button>
        )}
      </div>
      {!saving ? (
        <button className="quiet-button" onClick={() => setSaving(true)}>
          Save check
        </button>
      ) : (
        <form
          className="review-fields"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            try {
              await onSave({
                name: String(form.get("name")),
                ids: probe.ids,
                metric: "min_gap",
                limit: Number(form.get("limit")),
                ...(moving
                  ? {
                      travel: probe.samples.at(-1)!.offset,
                      steps: probe.samples.length - 1,
                    }
                  : {}),
              });
              setSaving(false);
              setError("");
            } catch (err) {
              setError(String(err));
            }
          }}
        >
          <input
            name="name"
            required
            maxLength={80}
            placeholder="Name"
            aria-label="Requirement name"
            defaultValue={probe.track}
          />
          ≥{" "}
          <input
            type="number"
            name="limit"
            min={0}
            step="any"
            required
            aria-label="Minimum gap"
            defaultValue={Number(
              probe.samples[probe.worst].pairs[0].gap_mm.toFixed(7),
            )}
          />{" "}
          mm
          <button className="primary-button">Save</button>
        </form>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}

// The preview borrows the live meshes. Only the marker and ghost materials
// belong to this overlay. Never transform or dispose an installed shape.
export function fitOverlay(
  probe: FitProbe,
  groups: Record<string, Group>,
  hidden: Set<string>,
) {
  const { offset, pairs } = probe.samples[probe.index];
  const { kind, bounds, points, id } = pairs[0];
  const group = new Group();
  const color = colors[kind];
  const ghost = new MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.28,
    depthTest: false,
    depthWrite: false,
  });
  const moving = probe.ids[0];
  if (!hidden.has(moving) && !hidden.has(id)) {
    const source = groups[moving];
    source?.updateWorldMatrix(true, true);
    source?.traverse((object) => {
      const mesh = object as Mesh;
      // Wide edges extend Mesh, but their shader expands a template quad.
      // Copying it with a solid material leaves a stray patch in the preview.
      if (!mesh.isMesh || "isLineSegments2" in mesh) return;
      const copy = new Mesh(mesh.geometry, ghost);
      copy.applyMatrix4(mesh.matrixWorld);
      copy.position.add(new Vector3(...offset));
      copy.renderOrder = 22;
      group.add(copy);
    });
    if (bounds) {
      const box = new Box3Helper(
        new Box3(new Vector3(...bounds[0]), new Vector3(...bounds[1])),
        color,
      );
      (box.material as LineBasicMaterial).depthTest = false;
      group.add(box);
    } else if (points) {
      const ends = points.map((p) => new Vector3(...p));
      group.add(
        new Line(
          new BufferGeometry().setFromPoints(ends),
          new LineBasicMaterial({ color, depthTest: false }),
        ),
      );
      for (const point of ends) {
        const dot = new Mesh(
          new SphereGeometry(0.6, 12, 8),
          new MeshBasicMaterial({ color, depthTest: false }),
        );
        dot.position.copy(point);
        group.add(dot);
      }
    }
  }
  return {
    group,
    dispose() {
      group.removeFromParent();
      for (const child of group.children as (Mesh | Line)[]) {
        if (child.material === ghost) continue;
        child.geometry.dispose();
        for (const material of [child.material].flat()) material.dispose();
      }
      ghost.dispose();
    },
  };
}
