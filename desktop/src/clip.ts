import { Plane, Vector3 } from "three";
import type { Viewer } from "three-cad-viewer";
import type { ClipCommand, ClipState, Component, Vector } from "./types";

export type AxisKey = "x" | "y" | "z";
export const AXES: readonly AxisKey[] = ["x", "y", "z"];

export interface SceneBounds {
  min: Vector;
  max: Vector;
  center: Vector;
}

export function sceneBounds(components: Component[]): SceneBounds {
  const min: Vector = [Infinity, Infinity, Infinity];
  const max: Vector = [-Infinity, -Infinity, -Infinity];
  for (const c of components) {
    for (const pt of c.bounds ?? []) {
      for (let i = 0; i < 3; i++) {
        if (pt[i] < min[i]) min[i] = pt[i];
        if (pt[i] > max[i]) max[i] = pt[i];
      }
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) {
    return {
      min: [-50, -50, -50],
      max: [50, 50, 50],
      center: [0, 0, 0],
    };
  }
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    min,
    max,
    center: [
      round((min[0] + max[0]) / 2),
      round((min[1] + max[1]) / 2),
      round((min[2] + max[2]) / 2),
    ],
  };
}

export function defaultClipState(
  bounds: SceneBounds,
  mode: "slice" | "cutaway" = "cutaway",
  enabled = false,
): ClipState {
  const [cx, cy, cz] = bounds.center;
  if (mode === "cutaway") {
    return {
      enabled,
      mode: "cutaway",
      caps: true,
      // Front-right 90-degree corner cutaway facing the default isometric view (+X, -Y)
      x: { enabled: true, offset: cx, flip: false },
      y: { enabled: true, offset: cy, flip: true },
      z: { enabled: false, offset: cz, flip: false },
    };
  }
  return {
    enabled,
    mode: "slice",
    caps: true,
    x: { enabled: false, offset: cx, flip: false },
    y: { enabled: true, offset: cy, flip: true },
    z: { enabled: false, offset: cz, flip: false },
  };
}

export function mergeClipCommand(
  current: ClipState,
  command: ClipCommand,
  bounds: SceneBounds,
): ClipState {
  const hasAxisChange =
    command.x !== undefined ||
    command.y !== undefined ||
    command.z !== undefined;
  const switchingMode =
    command.mode !== undefined && command.mode !== current.mode;
  let base = current;

  // Switching modes without explicit axis specs resets to that mode's natural defaults.
  if (switchingMode && !hasAxisChange) {
    base = {
      ...defaultClipState(bounds, command.mode, current.enabled),
      caps: command.caps ?? current.caps,
    };
  } else if (!current.enabled && command.enabled === true && !hasAxisChange) {
    const anyAxis = current.x.enabled || current.y.enabled || current.z.enabled;
    if (!anyAxis) {
      base = {
        ...defaultClipState(bounds, command.mode ?? current.mode, true),
        caps: command.caps ?? current.caps,
      };
    }
  }

  const next: ClipState = {
    enabled:
      command.enabled !== undefined
        ? command.enabled
        : hasAxisChange ||
            command.mode !== undefined ||
            command.caps !== undefined
          ? true
          : base.enabled,
    mode: command.mode ?? base.mode,
    caps: command.caps ?? base.caps,
    x: { ...base.x, ...(command.x ?? {}) },
    y: { ...base.y, ...(command.y ?? {}) },
    z: { ...base.z, ...(command.z ?? {}) },
  };
  return next;
}

export function hasActiveClipPlanes(clip: ClipState): boolean {
  return clip.enabled && (clip.x.enabled || clip.y.enabled || clip.z.enabled);
}

export function activeThreeClipPlanes(clip: ClipState | undefined): Plane[] {
  if (!clip || !hasActiveClipPlanes(clip)) return [];
  const planes: Plane[] = [];
  AXES.forEach((key, idx) => {
    const plane = clip[key];
    if (!plane.enabled) return;
    const [ax, ay, az] = AXIS_VECTORS[idx];
    const sign = plane.flip ? 1 : -1;
    const normal = new Vector3(ax * sign, ay * sign, az * sign);
    const constant = plane.flip ? -plane.offset : plane.offset;
    planes.push(new Plane(normal, constant));
  });
  return planes;
}

export function isPointVisibleInClip(point: Vector3, clip: ClipState): boolean {
  if (!hasActiveClipPlanes(clip)) return true;
  const activeAxes = AXES.filter((axis) => clip[axis].enabled);
  const kept = (axis: AxisKey) => {
    const idx = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    const plane = clip[axis];
    const coord = point.getComponent(idx);
    return plane.flip
      ? coord >= plane.offset - 1e-4
      : coord <= plane.offset + 1e-4;
  };
  return clip.mode === "cutaway"
    ? activeAxes.some(kept)
    : activeAxes.every(kept);
}

const AXIS_VECTORS: readonly [Vector, Vector, Vector] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

export function applyClipToViewer(viewer: Viewer, clip: ClipState): void {
  if (!viewer.ready) return;
  let clipping;
  try {
    clipping = viewer.clipping;
  } catch {
    return;
  }
  if (!clipping) return;

  const active = hasActiveClipPlanes(clip);
  if (!active) {
    viewer.setLocalClipping(false);
    clipping.setVisible(false);
    if (clipping.planeHelpers) clipping.planeHelpers.visible = false;
    viewer.update(true);
    return;
  }

  const center = clipping.center ?? [0, 0, 0];
  const far = Math.max(clipping.distance || 500, 500) * 4;
  const isCutaway = clip.mode === "cutaway";

  viewer.setClipIntersection(isCutaway, false);
  viewer.setClipObjectColorCaps(clip.caps, false);

  AXES.forEach((key, idx) => {
    const plane = clip[key];
    const [ax, ay, az] = AXIS_VECTORS[idx];
    if (plane.enabled) {
      const sign = plane.flip ? 1 : -1;
      clipping.setNormal(
        idx as 0 | 1 | 2,
        new Vector3(ax * sign, ay * sign, az * sign),
      );
      const value = plane.flip
        ? center[idx] - plane.offset
        : plane.offset - center[idx];
      clipping.setConstant(idx as 0 | 1 | 2, value);
    } else {
      clipping.setNormal(idx as 0 | 1 | 2, new Vector3(-ax, -ay, -az));
      // Slice (union): inactive plane keeps everything (+far).
      // Cutaway (intersection): inactive plane must not block active planes (-far).
      clipping.setConstant(idx as 0 | 1 | 2, isCutaway ? -far : far);
    }
  });

  if (clipping.planeHelpers) clipping.planeHelpers.visible = false;
  clipping.setVisible(true);
  viewer.setLocalClipping(true);
  viewer.update(true);
}
