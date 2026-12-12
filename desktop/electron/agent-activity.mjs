// Pure helpers for live agent identity, action narration, and 3D cursor anchors.

const QUIET_METHODS = new Set([
  "get_state",
  "wait_for_build",
  "screenshot",
  "slicer_settings",
  "slice_status",
]);

export function normalizeAuthor(value) {
  const clean = String(value ?? "")
    .replace(/^ai:/i, "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 40);
  return clean || "agent";
}

export function isQuietMethod(method) {
  return QUIET_METHODS.has(method);
}

export function isReadOnlyMethod(method, params = {}) {
  if (
    [
      "get_state",
      "wait_for_build",
      "inspect",
      "inspect_connection",
      "inspect_inserts",
      "query_geometry",
      "design_inputs",
      "plan_design",
      "check_requirements",
      "mechanical_report",
      "screenshot",
      "slicer_settings",
      "slice_status",
    ].includes(method)
  )
    return true;
  if (method === "camera") {
    const p = params ?? {};
    return (
      p.preset === undefined &&
      p.fit === undefined &&
      p.zoom === undefined &&
      p.pose === undefined
    );
  }
  if (method === "clip") {
    const p = params ?? {};
    return (
      p.enabled === undefined &&
      p.mode === undefined &&
      p.caps === undefined &&
      p.x === undefined &&
      p.y === undefined &&
      p.z === undefined
    );
  }
  if (method === "compare") {
    const p = params ?? {};
    return (
      p.mode === undefined && p.pin === undefined && p.changedOnly === undefined
    );
  }
  if (method === "feedback") {
    const p = params ?? {};
    return p.prompt === undefined && p.clearPrompt === undefined;
  }
  if (method === "probe_fit" || method === "select_geometry")
    return params.show !== true;
  if (method === "measure" || method === "section_view") {
    return params?.show === false;
  }
  return false;
}

export function isCameraMethod(method, params = {}) {
  if (method === "camera") return !isReadOnlyMethod("camera", params);
  if (method === "present_review") return params?.focus !== false;
  if (method === "select_connection") return params?.focus === true;
  if (method === "set_focus") return params?.focus === true;
  return false;
}

function shortName(id) {
  const leaf = String(id ?? "")
    .split("/")
    .filter(Boolean)
    .pop();
  return leaf || String(id ?? "");
}

function listNames(ids, max = 2) {
  const names = [...new Set((ids ?? []).map(shortName).filter(Boolean))];
  if (!names.length) return "";
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

export function describeAction(method, params = {}, reason) {
  const custom = typeof reason === "string" ? reason.trim() : "";
  if (custom) return custom.slice(0, 80);
  switch (method) {
    case "inspect_inserts":
      return params.id
        ? "Check inserts · " + shortName(params.id)
        : "Check inserts";
    case "inspect":
      if (params.part) return `Inspect ${params.part}`;
      if (params.ids?.length) return `Inspect ${listNames(params.ids)}`;
      return "Inspect selection";
    case "select":
      if (params.part) return `Select ${params.part}`;
      if (params.ids?.length) return `Select ${listNames(params.ids)}`;
      return "Clear selection";
    case "visibility": {
      const verb =
        params.action === "hide"
          ? "Hide"
          : params.action === "isolate"
            ? "Isolate"
            : "Show";
      return params.ids?.length
        ? `${verb} ${listNames(params.ids)}`
        : `${verb} all`;
    }
    case "highlight":
      return params.ids?.length
        ? `Highlight ${listNames(params.ids)}`
        : "Clear highlight";
    case "camera":
      if (params.preset) return `Camera ${params.preset}`;
      if (params.fit) return "Fit view";
      if (params.pose) return "Camera pose";
      if (params.zoom !== undefined) return "Zoom";
      return "Camera";
    case "select_geometry":
      return "Inspect geometry";
    case "query_geometry":
      return "Find " + params.kind + "s";
    case "plan_design":
      return "Plan rebuild";
    case "design_inputs":
      return "Design inputs";
    case "check_requirements":
      return "Check requirements";
    case "save_requirement":
      return "Save " + params.rule.name;
    case "remove_requirement":
      return "Remove " + params.name;
    case "propose_design":
      return "Build " + params.name;
    case "compare_proposals":
      return "Compare proposals";
    case "discard_proposal":
      return "Discard proposal";
    case "probe_fit":
      return `Fit ${listNames(params.ids)}`;
    case "measure":
      return params.ids?.length
        ? `Measure ${listNames(params.ids)}`
        : "Measure";
    case "annotate":
      return params.target ? `Note ${shortName(params.target)}` : "Note";
    case "clear_annotations":
      return params.id ? `Clear note ${params.id}` : "Clear notes";
    case "present_review": {
      const targets = (params.notes ?? []).map((n) => n.target).filter(Boolean);
      return targets.length ? `Review ${listNames(targets)}` : "Review";
    }
    case "section_view":
      return `${params.mode === "projection" ? "Projection" : "Section"} ${params.plane ?? "XY"}`;
    case "clear_section_view":
      return "Close section";
    case "clip": {
      if (params.enabled === false) return "Clear cutaway";
      if (params.mode === "cutaway") return "3D cutaway";
      const axes = ["x", "y", "z"]
        .filter((k) => params[k]?.enabled !== false && params[k] !== undefined)
        .map((k) => k.toUpperCase());
      if (axes.length) return `Clip ${axes.join(", ")}`;
      return params.mode === "slice" ? "3D slice" : "3D cutaway";
    }
    case "compare": {
      if (params.mode === "before") return "Before";
      if (params.mode === "ghost") return "Ghost";
      if (params.mode === "off") return "After";
      if (params.changedOnly === true) return "Filter changed";
      if (params.changedOnly === false) return "Show all";
      if (params.pin === true) return "Pin baseline";
      if (params.pin === false) return "Unpin baseline";
      return "Compare";
    }
    case "set_focus": {
      if (params.active === false) return "Clear focus";
      const text = params.status || "Focus";
      if (params.step != null && params.total != null) {
        return `${text} (${params.step}/${params.total})`.slice(0, 80);
      }
      return text.slice(0, 80);
    }
    case "feedback": {
      if (params.prompt) return params.prompt.slice(0, 80);
      if (params.clearPrompt) return "Clear prompt";
      if (params.ack !== undefined) return "Ack feedback";
      return "Feedback";
    }
    case "set_variants": {
      const pairs = Object.entries(params.selection ?? {}).map(
        ([k, v]) => `${k}=${v}`,
      );
      return pairs.length
        ? `Variant ${pairs.slice(0, 2).join(", ")}`
        : "Variants";
    }
    case "mechanical_report":
      return params.parts?.length
        ? `Check ${listNames(params.parts)}`
        : "Mechanical check";
    case "inspect_connection":
      return `Inspect ${params.id ?? params.kind ?? "connection"}`;
    case "select_connection":
      return `Select ${params.id ?? params.kind ?? "connection"}`;
    case "set_hardware_view":
      return params.mode ? `Hardware ${params.mode}` : "Hardware preview";
    case "show_guide":
      return params.step
        ? `Guide ${params.guide} · ${params.step}`
        : `Guide ${params.guide ?? ""}`.trim();
    case "close_guide":
      return "Close guide";
    case "slice_parts":
      return `Slice ${listNames(params.parts)}`;
    case "prepare_parts":
      return `Prepare ${listNames(params.parts)}`;
    case "cancel_slice":
      return "Cancel slice";
    case "open_in_slicer":
      return "Open slicer";
    default:
      return method.replace(/_/g, " ");
  }
}

function collectNodes(node, map = new Map()) {
  if (!node) return map;
  const leaves =
    node.kind === "component"
      ? [node.id]
      : (node.children ?? []).flatMap((child) => collectNodes(child, map));
  map.set(node.id, leaves);
  return leaves;
}

function expandIds(snapshot, ids = []) {
  if (!snapshot?.tree || !ids?.length) return [];
  const map = new Map();
  collectNodes(snapshot.tree, map);
  return [...new Set(ids.flatMap((id) => map.get(id) ?? []))];
}

function findConnection(snapshot, kind, id) {
  const mechanics = snapshot?.mechanics;
  if (!mechanics || !kind || !id) return null;
  const key = kind === "interface" ? "interfaces" : `${kind}s`;
  return (
    (mechanics[key] ?? []).find((item) => (item.id ?? item.name) === id) ?? null
  );
}

export function centerOfComponents(snapshot, componentIds) {
  const list = (snapshot?.components ?? []).filter((c) =>
    componentIds.includes(c.id),
  );
  if (!list.length) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of list) {
    for (const bound of c.bounds ?? []) {
      for (let i = 0; i < 3; i++) {
        if (bound[i] < min[i]) min[i] = bound[i];
        if (bound[i] > max[i]) max[i] = bound[i];
      }
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

export function resolveActivityTarget(
  snapshot,
  method,
  params = {},
  result = null,
) {
  if (!snapshot) return { targetIds: [], point: null };

  if (method === "inspect_inserts") {
    const row =
      result?.receivers?.find((r) => r.fit.status === "fail") ??
      result?.receivers?.[0];
    const targetIds = row ? [row.id] : params.id ? [params.id] : [];
    return {
      targetIds,
      point:
        row?.sites?.find((site) => site.status === "fail")?.origin ??
        row?.sites?.[0]?.origin ??
        centerOfComponents(snapshot, targetIds),
    };
  }
  if (method === "query_geometry" || method === "select_geometry") {
    const targetIds = expandIds(
      snapshot,
      params.targets?.map((t) => t.id) ?? [params.id],
    );
    const item = result?.entities?.at(-1);
    return {
      targetIds,
      point:
        item?.point ?? item?.center ?? centerOfComponents(snapshot, targetIds),
    };
  }
  if (method === "probe_fit") {
    const pair = result?.samples[result.worst].pairs[0];
    const targetIds = expandIds(
      snapshot,
      pair ? [params.ids[0], pair.id] : params.ids,
    );
    const ends = pair?.bounds ?? pair?.points;
    return {
      targetIds,
      point: ends
        ? ends[0].map((v, i) => (v + ends[1][i]) / 2)
        : centerOfComponents(snapshot, targetIds),
    };
  }

  if (method === "measure") {
    const targetIds = expandIds(snapshot, params.ids ?? []);
    const pts = result?.points;
    if (Array.isArray(pts) && pts.length === 2) {
      const point = [
        (pts[0][0] + pts[1][0]) / 2,
        (pts[0][1] + pts[1][1]) / 2,
        (pts[0][2] + pts[1][2]) / 2,
      ];
      return { targetIds, point };
    }
    return { targetIds, point: centerOfComponents(snapshot, targetIds) };
  }

  if (method === "annotate") {
    const targetIds = params.target ? expandIds(snapshot, [params.target]) : [];
    const point =
      params.space !== "screen" && Array.isArray(params.point)
        ? params.point
        : centerOfComponents(snapshot, targetIds);
    return { targetIds, point };
  }

  if (method === "present_review") {
    const targetIds = expandIds(
      snapshot,
      (params.notes ?? []).map((n) => n.target).filter(Boolean),
    );
    return { targetIds, point: centerOfComponents(snapshot, targetIds) };
  }

  if (method === "inspect_connection" || method === "select_connection") {
    const conn = findConnection(snapshot, params.kind, params.id);
    const targetIds = conn ? [...(conn.component_ids ?? [])] : [];
    const point =
      conn?.origin ??
      conn?.sites?.[0]?.origin ??
      centerOfComponents(snapshot, targetIds);
    return { targetIds, point };
  }

  if (method === "camera") {
    const target = params.pose?.target ?? result?.camera?.target ?? null;
    return { targetIds: [], point: Array.isArray(target) ? target : null };
  }

  if (method === "clip") {
    const c = result?.clip;
    if (c?.enabled) {
      return {
        targetIds: [],
        point: [c.x.offset, c.y.offset, c.z.offset],
      };
    }
    return { targetIds: [], point: null };
  }

  if (
    method === "inspect" ||
    method === "select" ||
    method === "visibility" ||
    method === "highlight" ||
    method === "section_view" ||
    method === "set_focus" ||
    method === "feedback"
  ) {
    let targetIds = [];
    if (params.ids?.length) targetIds = expandIds(snapshot, params.ids);
    else if (params.part)
      targetIds = (snapshot.components ?? [])
        .filter((c) => c.part === params.part)
        .map((c) => c.id);
    else if (method === "inspect" && result?.components?.length)
      targetIds = result.components.map((c) => c.id);
    return { targetIds, point: centerOfComponents(snapshot, targetIds) };
  }

  if (
    method === "mechanical_report" ||
    method === "slice_parts" ||
    method === "prepare_parts"
  ) {
    const partSet = new Set(params.parts ?? []);
    const targetIds = partSet.size
      ? (snapshot.components ?? [])
          .filter((c) => c.part && partSet.has(c.part))
          .map((c) => c.id)
      : [];
    return { targetIds, point: centerOfComponents(snapshot, targetIds) };
  }

  return { targetIds: [], point: null };
}

export function summarizeResult(method, result) {
  if (!result || typeof result !== "object") return "";
  if (method === "feedback" && result.response?.vote) {
    const icon = result.response.vote === "up" ? "👍" : "👎";
    return result.response.note ? `${icon} ${result.response.note}` : icon;
  }
  if (method === "probe_fit") {
    const pair = result.samples[result.worst].pairs[0];
    return pair.kind === "overlap"
      ? `${pair.overlap_mm3.toPrecision(4)} mm³`
      : pair.kind === "contact"
        ? "Contact"
        : `${pair.gap_mm.toPrecision(4)} mm`;
  }
  if (method === "measure" && typeof result.minimum_mm === "number")
    return `${result.minimum_mm.toFixed(3)} mm`;
  if (method === "mechanical_report" && result.status) {
    const fails = (result.findings ?? []).filter(
      (f) => f.status === "fail",
    ).length;
    return fails ? `${fails} fail` : result.status;
  }
  if (result.followDisabled) return "Follow off";
  return "";
}
