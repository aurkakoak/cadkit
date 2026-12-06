import type {
  Component,
  ComponentDiff,
  ComponentDiffReason,
  ConnectionKind,
  DiffStatus,
  Mechanics,
  ParameterDiff,
  SceneDiff,
  Snapshot,
  Vector,
} from "./types";

const EPS_MM = 1e-2;
const EPS_VOL = 1e-2;

function centerOf(bounds: [number[], number[]]): Vector {
  return [
    (bounds[0][0] + bounds[1][0]) / 2,
    (bounds[0][1] + bounds[1][1]) / 2,
    (bounds[0][2] + bounds[1][2]) / 2,
  ];
}

function sizeOf(component: Component): Vector {
  if (component.size?.length === 3) {
    return [component.size[0], component.size[1], component.size[2]];
  }
  const [lo, hi] = component.bounds;
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}

function distance3(a: Vector, b: Vector): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function connectionSignature(item: Record<string, unknown>): string {
  return JSON.stringify({
    name: item.name,
    kind: item.kind,
    component_ids: item.component_ids,
    origin: item.origin,
    axis: item.axis,
    sites: item.sites,
    hardware: item.hardware,
    nominal_clearance_mm: item.nominal_clearance_mm,
    minimum_clearance_mm: item.minimum_clearance_mm,
  });
}

function diffConnections(
  before: Mechanics | undefined,
  after: Mechanics | undefined,
): Record<string, DiffStatus> {
  const result: Record<string, DiffStatus> = {};
  const groups: [ConnectionKind, "joints" | "interfaces" | "fastenings"][] = [
    ["joint", "joints"],
    ["interface", "interfaces"],
    ["fastening", "fastenings"],
  ];
  for (const [kind, field] of groups) {
    const prev = new Map(
      (before?.[field] ?? []).map((item) => [
        item.id,
        item as unknown as Record<string, unknown>,
      ]),
    );
    const next = new Map(
      (after?.[field] ?? []).map((item) => [
        item.id,
        item as unknown as Record<string, unknown>,
      ]),
    );
    for (const [id, item] of next) {
      const old = prev.get(id);
      if (!old) {
        result[`${kind}:${id}`] = "added";
      } else if (connectionSignature(old) !== connectionSignature(item)) {
        result[`${kind}:${id}`] = "modified";
      }
    }
    for (const id of prev.keys()) {
      if (!next.has(id)) {
        result[`${kind}:${id}`] = "removed";
      }
    }
  }
  return result;
}

function diffParameters(
  before: Snapshot["project"]["parameters"] | undefined,
  after: Snapshot["project"]["parameters"] | undefined,
): ParameterDiff[] {
  const prev = new Map((before ?? []).map((p) => [p.name, p]));
  const next = new Map((after ?? []).map((p) => [p.name, p]));
  const changes: ParameterDiff[] = [];
  for (const [name, param] of next) {
    const old = prev.get(name);
    if (!old) {
      changes.push({
        name,
        before: undefined,
        after: param.value,
        unit: param.unit,
      });
    } else if (JSON.stringify(old.value) !== JSON.stringify(param.value)) {
      changes.push({
        name,
        before: old.value,
        after: param.value,
        unit: param.unit || old.unit,
      });
    }
  }
  for (const [name, old] of prev) {
    if (!next.has(name)) {
      changes.push({
        name,
        before: old.value,
        after: undefined,
        unit: old.unit,
      });
    }
  }
  return changes;
}

export function diffScenes(before: Snapshot, after: Snapshot): SceneDiff {
  const prevById = new Map(before.components.map((c) => [c.id, c]));
  const nextById = new Map(after.components.map((c) => [c.id, c]));

  const added: Component[] = [];
  const removed: Component[] = [];
  const modified: ComponentDiff[] = [];
  const byId: Record<string, DiffStatus> = {};
  const modifiedById: Record<string, ComponentDiff> = {};

  for (const [id, next] of nextById) {
    const prev = prevById.get(id);
    if (!prev) {
      added.push(next);
      byId[id] = "added";
      continue;
    }

    const movedMm = distance3(centerOf(prev.bounds), centerOf(next.bounds));
    const prevSize = sizeOf(prev);
    const nextSize = sizeOf(next);
    const sizeDeltaMm: Vector = [
      round(nextSize[0] - prevSize[0], 3),
      round(nextSize[1] - prevSize[1], 3),
      round(nextSize[2] - prevSize[2], 3),
    ];
    const volumeDeltaMm3 = round(next.volume_mm3 - prev.volume_mm3, 2);
    const sizeChanged = sizeDeltaMm.some((delta) => Math.abs(delta) > EPS_MM);
    const moved = movedMm > EPS_MM;
    const volumeChanged = Math.abs(volumeDeltaMm3) > EPS_VOL;
    const hashChanged =
      Boolean(prev.geometry_hash && next.geometry_hash) &&
      prev.geometry_hash !== next.geometry_hash;

    const reasons: ComponentDiffReason[] = [];
    if (moved) reasons.push("moved");
    if (sizeChanged) reasons.push("size");
    if (hashChanged || volumeChanged) reasons.push("geometry");
    if (prev.material !== next.material) reasons.push("material");
    if (prev.part !== next.part) reasons.push("part");
    if (prev.color !== next.color) reasons.push("color");

    if (reasons.length > 0) {
      const entry: ComponentDiff = {
        id,
        name: next.name,
        reasons,
        volumeDeltaMm3,
        movedMm: round(movedMm, 2),
        sizeDeltaMm,
        beforeMaterial: prev.material,
        afterMaterial: next.material,
      };
      modified.push(entry);
      byId[id] = "modified";
      modifiedById[id] = entry;
    }
  }

  for (const [id, prev] of prevById) {
    if (!nextById.has(id)) {
      removed.push(prev);
      byId[id] = "removed";
    }
  }

  const connections = diffConnections(before.mechanics, after.mechanics);
  const parameters = diffParameters(
    before.project?.parameters,
    after.project?.parameters,
  );

  const changedIds = [...modified.map((c) => c.id), ...added.map((c) => c.id)];
  const ghostIds = [...modified.map((c) => c.id), ...removed.map((c) => c.id)];
  const totalChanged = added.length + modified.length + removed.length;

  const parts: string[] = [];
  if (modified.length) parts.push(`${modified.length} modified`);
  if (added.length) parts.push(`${added.length} added`);
  if (removed.length) parts.push(`${removed.length} removed`);
  const connectionCount = Object.keys(connections).length;
  if (!parts.length && connectionCount) {
    parts.push(
      `${connectionCount} ${connectionCount === 1 ? "connection" : "connections"}`,
    );
  }
  if (!parts.length && parameters.length) {
    parts.push(
      `${parameters.length} ${parameters.length === 1 ? "parameter" : "parameters"}`,
    );
  }
  const summary = parts.length ? parts.join(", ") : "No changes";

  return {
    baselineRevision: before.revision,
    currentRevision: after.revision,
    added,
    removed,
    modified,
    byId,
    modifiedById,
    connections,
    parameters,
    changedIds,
    ghostIds,
    totalChanged,
    summary,
  };
}

export function formatComponentDiffTitle(entry: ComponentDiff): string {
  const details: string[] = [];
  if (entry.reasons.includes("moved")) {
    details.push(`Moved ${entry.movedMm.toFixed(1)} mm`);
  }
  if (entry.reasons.includes("size")) {
    const axes = ["X", "Y", "Z"]
      .map((axis, i) => {
        const d = entry.sizeDeltaMm[i];
        if (Math.abs(d) <= EPS_MM) return null;
        return `${axis}${d > 0 ? "+" : ""}${d.toFixed(1)}`;
      })
      .filter(Boolean)
      .join(" ");
    if (axes) details.push(`Size ${axes} mm`);
  }
  if (Math.abs(entry.volumeDeltaMm3) > EPS_VOL) {
    const sign = entry.volumeDeltaMm3 > 0 ? "+" : "";
    details.push(`Vol ${sign}${entry.volumeDeltaMm3.toFixed(0)} mm³`);
  } else if (
    entry.reasons.includes("geometry") &&
    !entry.reasons.includes("moved") &&
    !entry.reasons.includes("size")
  ) {
    details.push("Geometry changed");
  }
  if (entry.reasons.includes("material")) {
    details.push(`${entry.beforeMaterial} → ${entry.afterMaterial}`);
  }
  if (entry.reasons.includes("part")) {
    details.push("Part changed");
  }
  if (entry.reasons.includes("color") && !details.length) {
    details.push("Color changed");
  }
  return details.join(" · ") || "Modified";
}

export function serializeDiffForState(diff: SceneDiff | null) {
  if (!diff) return null;
  return {
    baselineRevision: diff.baselineRevision,
    currentRevision: diff.currentRevision,
    summary: diff.summary,
    totalChanged: diff.totalChanged,
    added: diff.added.map((c) => c.id),
    removed: diff.removed.map((c) => c.id),
    modified: diff.modified.map((m) => ({
      id: m.id,
      reasons: m.reasons,
      volumeDeltaMm3: m.volumeDeltaMm3,
      movedMm: m.movedMm,
    })),
    connections: diff.connections,
    parameters: diff.parameters,
  };
}
