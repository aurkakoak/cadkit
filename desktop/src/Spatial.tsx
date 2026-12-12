import { useState } from "react";
import { ArrowUp, X } from "lucide-react";
import { BufferGeometry, Group, Line, LineBasicMaterial, Vector3 } from "three";
import type { GeometrySelection, Rule, Vector } from "./types";

import { compactSelection } from "./selection";
export function spatialOverlay(
  selection: GeometrySelection,
  hidden: Set<string>,
) {
  const group = new Group();
  function draw(points: Vector[], color: string) {
    const line = new Line(
      new BufferGeometry().setFromPoints(points.map((p) => new Vector3(...p))),
      new LineBasicMaterial({
        color,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    );
    line.renderOrder = 30;
    group.add(line);
  }
  selection.entities.forEach(({ ref, outline }, i) => {
    if (!hidden.has(ref.id))
      outline.forEach((line) => draw(line, i === 0 ? "#1bc8c0" : "#ff9a39"));
  });
  if (
    selection.points &&
    selection.entities.every((e) => !hidden.has(e.ref.id))
  )
    draw(selection.points, "#f67c68");
  return {
    group,
    dispose() {
      group.removeFromParent();
      for (const line of group.children as Line<
        BufferGeometry,
        LineBasicMaterial
      >[]) {
        line.geometry.dispose();
        line.material.dispose();
      }
    },
  };
}

const fmt = (value: number) => Number(value.toPrecision(5));

export function SpatialPanel({
  selection,
  close,
  onSave,
}: {
  selection: GeometrySelection;
  close: () => void;
  onSave: (rule: Rule) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const sites = selection.entities.map((e) =>
    e.feature_matches?.length === 1 ? e.feature_matches[0] : null,
  );
  const pitch = selection.axis_distance_mm;
  const hasSites =
    pitch != null &&
    sites.every(Boolean) &&
    (selection.entities[0].ref.id !== selection.entities[1].ref.id ||
      sites[0]?.name !== sites[1]?.name ||
      sites[0]?.site !== sites[1]?.site);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <section
      className="fit-panel spatial-panel"
      aria-label="Geometry selection"
    >
      <div className="fit-heading">
        <strong>Selection</strong>
        <span>
          {selection.entities.length === 1 && "Shift + click to pair"}
        </span>
        <button aria-label="Clear geometry" onClick={close}>
          <X size={14} />
        </button>
      </div>
      {selection.entities.map(
        (
          {
            ref,
            type,
            area_mm2,
            length_mm,
            radius_mm,
            normal,
            source,
            feature_matches,
          },
          i,
        ) => (
          <div key={i} className="entity-row">
            <div title={ref.id}>
              <strong>
                {ref.id.split("/").at(-1)} · {type.toLowerCase()} {ref.kind}{" "}
                {ref.index}
              </strong>
              {radius_mm != null && <span>Ø {fmt(radius_mm * 2)} mm</span>}
              {area_mm2 != null && <span>{fmt(area_mm2)} mm²</span>}
              {length_mm != null && <span>{fmt(length_mm)} mm</span>}
            </div>
            <div>
              {normal && <span>n [{normal.map(fmt).join(", ")}]</span>}
              {feature_matches?.map((site) => (
                <span key={site.name + site.site} title="Geometric match">
                  {site.name} [{site.site}]
                </span>
              ))}
              {source && (
                <span title={source.file}>
                  {source.file.split(/[\\/]/).at(-1)}:{source.line}
                </span>
              )}
            </div>
          </div>
        ),
      )}
      {selection.minimum_mm != null && (
        <div className="fit-heading">
          <strong>Gap {fmt(selection.minimum_mm)} mm</strong>
          {selection.axis_distance_mm != null && (
            <span>Pitch {fmt(selection.axis_distance_mm)} mm</span>
          )}
          {selection.offset_along_normal_mm != null && (
            <span>Offset {fmt(selection.offset_along_normal_mm)} mm</span>
          )}
        </div>
      )}
      {hasSites &&
        (!saving ? (
          <button className="quiet-button" onClick={() => setSaving(true)}>
            Save pitch
          </button>
        ) : (
          <form
            className="review-fields"
            onSubmit={async (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              try {
                await onSave({
                  name: String(data.get("name")),
                  metric: "pitch",
                  ids: selection.entities.map((e) => e.ref.id),
                  limit: pitch,
                  tolerance: Number(data.get("tolerance")),
                  sites: sites.map((s) => ({ name: s!.name, site: s!.site })),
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
              aria-label="Pitch name"
              placeholder="Name"
            />
            ±{" "}
            <input
              name="tolerance"
              aria-label="Pitch tolerance"
              type="number"
              required
              min="0"
              step="any"
              defaultValue={0}
            />{" "}
            mm
            <button className="primary-button">Save</button>
          </form>
        ))}
      {error && <div role="alert">{error}</div>}
      <form
        className="review-fields"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!note.trim()) return;
          await window.cadkit.recordUserAction({
            type: "geometry_instruction",
            text: note.trim(),
            selection: compactSelection(selection),
          });
          setNote("");
          setSent(true);
        }}
      >
        <input
          aria-label="Geometry instruction"
          maxLength={500}
          placeholder={sent ? "Shared with agents" : "Instruction for agents"}
          value={note}
          onChange={(e) => {
            setSent(false);
            setNote(e.target.value);
          }}
        />
        <button
          title="Share with agents"
          aria-label="Share with agents"
          disabled={!note.trim()}
        >
          <ArrowUp size={15} />
        </button>
      </form>
    </section>
  );
}
