import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  describeAction,
  isQuietMethod,
  isReadOnlyMethod,
  normalizeAuthor,
  resolveActivityTarget,
  summarizeResult,
} from "../electron/agent-activity.mjs";
import { validateCommand } from "../electron/control-schema.mjs";
import { callApp, startBridge } from "../electron/local-bridge.mjs";

const sampleSnapshot = {
  tree: {
    id: "/root",
    name: "root",
    kind: "assembly",
    children: [
      {
        id: "/root/pair",
        name: "pair",
        kind: "assembly",
        children: [
          { id: "/root/pair/left", name: "left", kind: "component" },
          { id: "/root/pair/right", name: "right", kind: "component" },
        ],
      },
    ],
  },
  components: [
    {
      id: "/root/pair/left",
      name: "left",
      part: "housing",
      bounds: [
        [0, 0, 0],
        [10, 10, 10],
      ],
    },
    {
      id: "/root/pair/right",
      name: "right",
      part: "lid",
      bounds: [
        [20, 0, 0],
        [30, 10, 10],
      ],
    },
  ],
  mechanics: {
    joints: [
      {
        id: "hinge",
        name: "hinge",
        component_ids: ["/root/pair/left", "/root/pair/right"],
        origin: [15, 5, 10],
      },
    ],
    interfaces: [],
    fastenings: [],
  },
};

test("normalizeAuthor strips prefixes, control characters and falls back cleanly", () => {
  assert.equal(normalizeAuthor("ai:claude"), "claude");
  assert.equal(normalizeAuthor("  codex\ncli  "), "codex cli");
  assert.equal(normalizeAuthor(""), "agent");
  assert.equal(normalizeAuthor(undefined), "agent");
});

test("read-only and quiet classifications match view mutation semantics", () => {
  assert.equal(isQuietMethod("get_state"), true);
  assert.equal(isQuietMethod("screenshot"), true);
  assert.equal(isQuietMethod("inspect"), false);

  assert.equal(isReadOnlyMethod("get_state"), true);
  assert.equal(isReadOnlyMethod("inspect"), true);
  assert.equal(isReadOnlyMethod("camera", {}), true);
  assert.equal(isReadOnlyMethod("camera", { preset: "top" }), false);
  assert.equal(isReadOnlyMethod("measure", { show: false }), true);
  assert.equal(isReadOnlyMethod("measure", { show: true }), false);
  assert.equal(isReadOnlyMethod("measure", {}), false);
  assert.equal(isReadOnlyMethod("section_view", { show: false }), true);
  assert.equal(isReadOnlyMethod("section_view", { show: true }), false);
  assert.equal(isReadOnlyMethod("clip", {}), true);
  assert.equal(isReadOnlyMethod("clip", { mode: "cutaway" }), false);
  assert.equal(isReadOnlyMethod("clip", { enabled: false }), false);
  assert.equal(isReadOnlyMethod("compare", {}), true);
  assert.equal(isReadOnlyMethod("compare", { mode: "ghost" }), false);
  assert.equal(isReadOnlyMethod("compare", { changedOnly: true }), false);
  assert.equal(isReadOnlyMethod("feedback", {}), true);
  assert.equal(isReadOnlyMethod("feedback", { ack: 2 }), true);
  assert.equal(isReadOnlyMethod("feedback", { prompt: "Looks ok?" }), false);
  assert.equal(isReadOnlyMethod("set_focus", { status: "Editing" }), false);
  assert.equal(isReadOnlyMethod("select", { ids: ["/root/pair/left"] }), false);
});

test("describeAction prefers optional reason and falls back to terse labels", () => {
  assert.equal(
    describeAction("measure", { ids: ["/root/pair/left", "/root/pair/right"] }),
    "Measure left, right",
  );
  assert.equal(describeAction("clip", { mode: "cutaway" }), "3D cutaway");
  assert.equal(describeAction("clip", { enabled: false }), "Clear cutaway");
  assert.equal(
    describeAction("clip", { x: { enabled: true, offset: 0 } }),
    "Clip X",
  );
  assert.equal(describeAction("compare", { mode: "before" }), "Before");
  assert.equal(describeAction("compare", { mode: "ghost" }), "Ghost");
  assert.equal(describeAction("compare", { mode: "off" }), "After");
  assert.equal(
    describeAction("compare", { changedOnly: true }),
    "Filter changed",
  );
  assert.equal(describeAction("compare", { pin: true }), "Pin baseline");
  assert.equal(
    describeAction("set_focus", {
      status: "Resizing holes",
      step: 2,
      total: 4,
    }),
    "Resizing holes (2/4)",
  );
  assert.equal(describeAction("set_focus", { active: false }), "Clear focus");
  assert.equal(
    describeAction("feedback", { prompt: "Clearance ok?" }),
    "Clearance ok?",
  );
  assert.equal(
    summarizeResult("feedback", { response: { vote: "up", note: "" } }),
    "👍",
  );
  assert.equal(
    summarizeResult("feedback", {
      response: { vote: "down", note: "too thin" },
    }),
    "👎 too thin",
  );
  assert.equal(
    describeAction(
      "measure",
      { ids: ["/root/pair/left", "/root/pair/right"] },
      "Check lid gap",
    ),
    "Check lid gap",
  );
  assert.equal(describeAction("camera", { preset: "front" }), "Camera front");
  assert.equal(
    describeAction("visibility", { action: "isolate", ids: ["/root/pair"] }),
    "Isolate pair",
  );
});

test("resolveActivityTarget computes 3D anchors for assemblies, measurements and joints", () => {
  assert.deepEqual(
    resolveActivityTarget(sampleSnapshot, "highlight", { ids: ["/root/pair"] }),
    {
      targetIds: ["/root/pair/left", "/root/pair/right"],
      point: [15, 5, 5],
    },
  );
  assert.deepEqual(
    resolveActivityTarget(
      sampleSnapshot,
      "measure",
      { ids: ["/root/pair/left", "/root/pair/right"] },
      {
        points: [
          [10, 4, 2],
          [20, 6, 8],
        ],
      },
    ),
    {
      targetIds: ["/root/pair/left", "/root/pair/right"],
      point: [15, 5, 5],
    },
  );
  assert.deepEqual(
    resolveActivityTarget(sampleSnapshot, "inspect_connection", {
      kind: "joint",
      id: "hinge",
    }),
    {
      targetIds: ["/root/pair/left", "/root/pair/right"],
      point: [15, 5, 10],
    },
  );
  assert.equal(summarizeResult("measure", { minimum_mm: 5 }), "5.000 mm");
});

test("control-schema accepts optional reason without relaxing existing refinements", () => {
  assert.equal(
    validateCommand("inspect", {
      ids: ["/root/pair/left"],
      reason: "Check boss",
    }).reason,
    "Check boss",
  );
  assert.throws(() =>
    validateCommand("select", { revision: "r1", ids: ["a"], part: "housing" }),
  );
  assert.throws(() => validateCommand("set_focus", { active: true }));
  assert.throws(() =>
    validateCommand("set_focus", { status: "Step", step: 5, total: 3 }),
  );
  assert.equal(
    validateCommand("set_focus", {
      status: "Edit base",
      step: 1,
      total: 3,
      ids: ["/root/pair/left"],
    }).step,
    1,
  );
  assert.equal(
    validateCommand("feedback", { prompt: "Looks ok?", waitSeconds: 15 })
      .waitSeconds,
    15,
  );
});

test("local-bridge forwards caller author metadata", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cadkit-author-"));
  let bridge;
  t.after(async () => {
    await bridge?.close();
    await rm(directory, { recursive: true, force: true });
  });
  let receivedMeta;
  bridge = await startBridge(
    directory,
    "project:PROJECT",
    async (_m, _p, meta) => {
      receivedMeta = meta;
      return { ok: true };
    },
  );
  await callApp(bridge.file, "get_state", {}, { author: "claude" });
  assert.deepEqual(receivedMeta, { author: "claude" });
});
