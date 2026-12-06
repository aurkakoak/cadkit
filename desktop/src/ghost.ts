import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  type Plane,
} from "three";
import { decodeInstancedFormat, isInstancedFormat } from "three-cad-viewer";
import type { DiffStatus, Snapshot, Theme } from "./types";

interface ShapeRecord {
  id?: string;
  loc?: [[number, number, number], [number, number, number, number]];
  parts?: ShapeRecord[];
  shape?: {
    vertices?: Float32Array | number[] | number[][];
    triangles?: Uint32Array | number[] | number[][];
    edges?: Float32Array | number[] | number[][];
  };
}

function toFloat32(
  data: Float32Array | number[] | number[][] | undefined,
): Float32Array | null {
  if (!data) return null;
  if (data instanceof Float32Array) return data.length ? data : null;
  if (!Array.isArray(data) || !data.length) return null;
  if (Array.isArray(data[0])) {
    const flat = (data as number[][]).flat();
    return flat.length ? new Float32Array(flat) : null;
  }
  return new Float32Array(data as number[]);
}

function toUint32(
  data: Uint32Array | number[] | number[][] | undefined,
): Uint32Array | null {
  if (!data) return null;
  if (data instanceof Uint32Array) return data.length ? data : null;
  if (!Array.isArray(data) || !data.length) return null;
  if (Array.isArray(data[0])) {
    const flat = (data as number[][]).flat();
    return flat.length ? new Uint32Array(flat) : null;
  }
  return new Uint32Array(data as number[]);
}

function matchTarget(
  nodeId: string | undefined,
  targets: Map<string, DiffStatus>,
): DiffStatus | null {
  if (!nodeId) return null;
  const direct = targets.get(nodeId);
  if (direct) return direct;
  for (const [id, status] of targets) {
    if (nodeId.startsWith(id + "/")) return status;
  }
  return null;
}

export function decodeBaselineShapes(shapes: Snapshot["shapes"]): ShapeRecord {
  const cloned = structuredClone(shapes);
  return (isInstancedFormat(cloned)
    ? decodeInstancedFormat(cloned)
    : cloned) as unknown as ShapeRecord;
}

export function buildGhostGroup(
  decodedShapes: ShapeRecord,
  targets: Map<string, DiffStatus>,
  theme: Theme,
  clippingPlanes: Plane[] = [],
  clipIntersection = false,
): Group {
  const root = new Group();
  root.name = "cadkit-ghost-overlay";
  if (!targets.size) return root;

  const palette =
    theme === "dark"
      ? {
          modifiedFill: 0xf59e0b,
          modifiedEdge: 0xfbbf24,
          removedFill: 0xf87171,
          removedEdge: 0xfca5a5,
        }
      : {
          modifiedFill: 0xd97706,
          modifiedEdge: 0xb45309,
          removedFill: 0xdc2626,
          removedEdge: 0xb91c1c,
        };

  const makeFillMaterial = (color: number) =>
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: theme === "dark" ? 0.14 : 0.16,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      clippingPlanes,
      clipIntersection,
    });

  const makeEdgeMaterial = (color: number) =>
    new LineBasicMaterial({
      color,
      transparent: true,
      opacity: theme === "dark" ? 0.72 : 0.78,
      depthWrite: false,
      clippingPlanes,
      clipIntersection,
    });

  const materials: {
    modified?: { fill: MeshBasicMaterial; edge: LineBasicMaterial };
    removed?: { fill: MeshBasicMaterial; edge: LineBasicMaterial };
  } = {};

  const getStyle = (status: DiffStatus) => {
    const key = status === "removed" ? "removed" : "modified";
    if (!materials[key]) {
      materials[key] =
        key === "removed"
          ? {
              fill: makeFillMaterial(palette.removedFill),
              edge: makeEdgeMaterial(palette.removedEdge),
            }
          : {
              fill: makeFillMaterial(palette.modifiedFill),
              edge: makeEdgeMaterial(palette.modifiedEdge),
            };
    }
    return materials[key]!;
  };

  const visit = (
    node: ShapeRecord,
    inherited: DiffStatus | null,
  ): Group | null => {
    const status = matchTarget(node.id, targets) ?? inherited;
    const group = new Group();
    if (node.loc && node.loc.length === 2) {
      group.position.set(...node.loc[0]);
      group.quaternion.set(...node.loc[1]);
    }
    let hasGeometry = false;

    if (status && node.shape) {
      const style = getStyle(status);
      const vertices = toFloat32(node.shape.vertices);
      const triangles = toUint32(node.shape.triangles);
      let solidGeometry: BufferGeometry | null = null;
      if (vertices && triangles) {
        solidGeometry = new BufferGeometry();
        solidGeometry.setAttribute(
          "position",
          new BufferAttribute(vertices, 3),
        );
        solidGeometry.setIndex(new BufferAttribute(triangles, 1));
        const mesh = new Mesh(solidGeometry, style.fill);
        mesh.renderOrder = 12;
        group.add(mesh);
        hasGeometry = true;
      }

      const rawEdges = toFloat32(node.shape.edges);
      if (rawEdges && rawEdges.length >= 6) {
        const edgeGeometry = new BufferGeometry();
        edgeGeometry.setAttribute("position", new BufferAttribute(rawEdges, 3));
        const lines = new LineSegments(edgeGeometry, style.edge);
        lines.renderOrder = 13;
        group.add(lines);
        hasGeometry = true;
      } else if (solidGeometry) {
        const edgeGeometry = new EdgesGeometry(solidGeometry, 24);
        const lines = new LineSegments(edgeGeometry, style.edge);
        lines.renderOrder = 13;
        group.add(lines);
        hasGeometry = true;
      }
    }

    if (node.parts?.length) {
      for (const child of node.parts) {
        const childGroup = visit(child, status);
        if (childGroup) {
          group.add(childGroup);
          hasGeometry = true;
        }
      }
    }

    return hasGeometry ? group : null;
  };

  const built = visit(decodedShapes, null);
  if (built) root.add(built);

  return root;
}

export function disposeGhostGroup(group: Group): void {
  const disposedMaterials = new Set<object>();
  group.removeFromParent();
  group.traverse((object) => {
    if (object instanceof Mesh || object instanceof LineSegments) {
      object.geometry.dispose();
      const mats = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const mat of mats) {
        if (!disposedMaterials.has(mat)) {
          disposedMaterials.add(mat);
          mat.dispose();
        }
      }
    }
  });
}
