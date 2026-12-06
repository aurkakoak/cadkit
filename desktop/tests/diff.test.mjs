import assert from "node:assert/strict";
import test from "node:test";
import {
  diffScenes,
  formatComponentDiffTitle,
  serializeDiffForState,
} from "../src/diff.ts";

function component(overrides = {}) {
  const bounds = overrides.bounds ?? [
    [0, 0, 0],
    [10, 20, 30],
  ];
  return {
    id: "/root/body",
    name: "body",
    kind: "component",
    group: "main",
    part: "body",
    material: "PLA",
    color: "#cccccc",
    geometry: "native",
    geometry_hash: "0123456789abcdef",
    volume_mm3: 6000,
    bounds,
    size: [
      bounds[1][0] - bounds[0][0],
      bounds[1][1] - bounds[0][1],
      bounds[1][2] - bounds[0][2],
    ],
    ...overrides,
  };
}

function snapshot(revision, components, extra = {}) {
  return {
    revision,
    shapes: {},
    tree: {
      id: "/root",
      name: "root",
      kind: "assembly",
      description: "",
      children: components,
    },
    components,
    build_seconds: 0.2,
    mechanics: extra.mechanics ?? {
      joints: [],
      interfaces: [],
      fastenings: [],
      hardware_bom: [],
    },
    project: {
      name: "fixture",
      description: "",
      units: "mm",
      parts: [],
      parameters: extra.parameters ?? [],
    },
  };
}

test("diffScenes classifies added, removed, and geometry_hash modified components", () => {
  const before = snapshot("r1", [
    component({
      id: "/root/plate",
      name: "plate",
      geometry_hash: "aaaa000000000001",
    }),
    component({
      id: "/root/old",
      name: "old",
      geometry_hash: "bbbb000000000002",
    }),
    component({
      id: "/root/static",
      name: "static",
      geometry_hash: "cccc000000000003",
    }),
  ]);
  const after = snapshot("r2", [
    // Volume and bounds unchanged, only geometry_hash flipped (e.g. internal hole moved).
    component({
      id: "/root/plate",
      name: "plate",
      geometry_hash: "aaaa000000000099",
    }),
    component({
      id: "/root/static",
      name: "static",
      geometry_hash: "cccc000000000003",
    }),
    component({
      id: "/root/cap",
      name: "cap",
      geometry_hash: "dddd000000000004",
    }),
  ]);

  const diff = diffScenes(before, after);
  assert.equal(diff.totalChanged, 3);
  assert.equal(diff.summary, "1 modified, 1 added, 1 removed");
  assert.deepEqual(
    diff.added.map((c) => c.id),
    ["/root/cap"],
  );
  assert.deepEqual(
    diff.removed.map((c) => c.id),
    ["/root/old"],
  );
  assert.equal(diff.modified.length, 1);
  assert.deepEqual(diff.modified[0].reasons, ["geometry"]);
  assert.deepEqual(diff.changedIds, ["/root/plate", "/root/cap"]);
  assert.deepEqual(diff.ghostIds, ["/root/plate", "/root/old"]);
  assert.equal(formatComponentDiffTitle(diff.modified[0]), "Geometry changed");

  const stateDiff = serializeDiffForState(diff);
  assert.equal(stateDiff.summary, "1 modified, 1 added, 1 removed");
  assert.deepEqual(stateDiff.added, ["/root/cap"]);
  assert.deepEqual(stateDiff.removed, ["/root/old"]);
});

test("diffScenes ignores sub-tolerance floating-point noise and tracks moves, size, material, connections and parameters", () => {
  const before = snapshot(
    "r1",
    [
      component({
        id: "/root/a",
        name: "a",
        geometry_hash: undefined,
        bounds: [
          [0, 0, 0],
          [10, 10, 10],
        ],
        volume_mm3: 1000,
      }),
      component({
        id: "/root/b",
        name: "b",
        material: "PLA",
        bounds: [
          [0, 0, 0],
          [10, 10, 10],
        ],
        volume_mm3: 1000,
      }),
    ],
    {
      parameters: [{ name: "wall", value: 2.0, unit: "mm", description: "" }],
      mechanics: {
        joints: [],
        interfaces: [],
        fastenings: [
          {
            id: "lid_bolts",
            name: "lid_bolts",
            kind: "bolted",
            component_ids: ["/root/a", "/root/b"],
            sites: [],
            hardware: [{ size: "M5", length_mm: 16 }],
          },
        ],
        hardware_bom: [],
      },
    },
  );
  const after = snapshot(
    "r2",
    [
      component({
        id: "/root/a",
        name: "a",
        geometry_hash: undefined,
        bounds: [
          [0.001, 0, 0],
          [10.001, 10, 10],
        ],
        volume_mm3: 1000.002,
      }),
      component({
        id: "/root/b",
        name: "b",
        material: "PETG",
        geometry_hash: "ffffffffffffffff",
        bounds: [
          [5, 0, 0],
          [19, 10, 10],
        ],
        volume_mm3: 1400,
      }),
    ],
    {
      parameters: [{ name: "wall", value: 3.0, unit: "mm", description: "" }],
      mechanics: {
        joints: [],
        interfaces: [],
        fastenings: [
          {
            id: "lid_bolts",
            name: "lid_bolts",
            kind: "bolted",
            component_ids: ["/root/a", "/root/b"],
            sites: [],
            hardware: [{ size: "M4", length_mm: 12 }],
          },
        ],
        hardware_bom: [],
      },
    },
  );

  const diff = diffScenes(before, after);
  assert.equal(diff.byId["/root/a"], undefined);
  assert.equal(diff.byId["/root/b"], "modified");
  assert.equal(diff.modified[0].movedMm, 7);
  assert.equal(diff.modified[0].volumeDeltaMm3, 400);
  assert.deepEqual(diff.modified[0].sizeDeltaMm, [4, 0, 0]);
  assert.equal(diff.connections["fastening:lid_bolts"], "modified");
  assert.equal(diff.parameters.length, 1);
  assert.equal(diff.parameters[0].before, 2.0);
  assert.equal(diff.parameters[0].after, 3.0);
  assert.match(formatComponentDiffTitle(diff.modified[0]), /Moved 7\.0 mm/);
  assert.match(formatComponentDiffTitle(diff.modified[0]), /PLA → PETG/);
});
