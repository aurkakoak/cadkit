import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import os from "node:os";
import { DesignReview } from "../electron/design-review.mjs";
import { validateCommand } from "../electron/control-schema.mjs";

const revision = "a";
const components = [
  {
    id: "/base",
    geometry_hash: "v1",
    part: "base",
    material: "PETG",
    volume_mm3: 51,
  },
];
const scene = {
  revision,
  components,
  project: {
    variant_selection: { model: "A" },
    variants: { model: { options: ["A", "B"] } },
  },
};
const source = "WIDTH = 12\n";
const rule = { ids: ["/base"], name: "Width", metric: "max_x", limit: 20 };
const trial = {
  revision,
  file: "fixture.py",
  name: "Compact",
  values: { WIDTH: 10 },
};

async function setup(t) {
  const projectDir = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "review-test-")),
  );
  t.after(() => rmSync(projectDir, { force: true, recursive: true }));
  const file = path.join(projectDir, "fixture.py");
  writeFileSync(file, source);
  const snapshot = { revision };
  const worker = {
    call: async (method, { rules }) =>
      method === "design_inputs"
        ? {
            files: [
              {
                file: "fixture.py",
                sha: createHash("sha256").update(source).digest("hex"),
                dimensions: [
                  { name: "WIDTH", value: 12, start: 8, end: 10, line: 1 },
                ],
              },
            ],
          }
        : {
            results: rules.map((rule) => ({ rule, status: "pass", value: 12 })),
          },
  };
  const review = new DesignReview({
    target: { projectDir, reference: "fixture:PROJECT" },
    check: (rev) => {
      if (rev !== snapshot.revision) throw new Error("Stale");
    },
    change: () => {},
    build: () => ({
      call: async (method, params) =>
        method === "scene" ? scene : worker.call(method, params),
      close() {},
    }),
    variants: (selection) => {
      snapshot.selection = selection;
    },
  });
  await review.activate(scene, worker);
  return { review, file, snapshot, worker };
}

test("proposal edits are confined to a reviewed numeric input on the original source", async (t) => {
  const { review, file } = await setup(t);
  assert.throws(() =>
    validateCommand("propose_design", { ...trial, values: { WIDTH: "1+2" } }),
  );
  await assert.rejects(
    review.propose({ ...trial, file: "../other.py" }, "A"),
    /Choose a file/,
  );
  const a = await review.propose(trial, "A");
  assert.equal(readFileSync(file, "utf8"), source);
  assert.throws(() => review.discard(a.id, "B"), /own proposal/);
  const b = await review.propose({ ...trial, values: { WIDTH: 15 } }, "B");
  await assert.rejects(
    review.propose({ revision, name: "Both", combine: [a.id, b.id] }, "A"),
    /Conflicting input/,
  );
  writeFileSync(file, "# local edit\n" + source);
  assert.throws(() => review.apply(revision, a.id), /Source changed/);
  assert.equal(readFileSync(file, "utf8"), "# local edit\n" + source);
  assert.throws(
    () => validateCommand("apply_proposal", { id: a.id, revision }),
    /Unknown operation/,
  );
});

test("stale and failed alternatives retire workers and leave live selection alone", async (t) => {
  const { review, snapshot } = await setup(t);
  let closed = 0;
  const build = review.build;
  review.build = () => ({
    call: async () => {
      throw new Error("build failed");
    },
    close() {
      closed++;
    },
  });
  await assert.rejects(review.propose(trial, "A"), /build failed/);
  review.build = () => ({
    call: async () => {
      snapshot.revision = "b";
      return scene;
    },
    close() {
      closed++;
    },
  });
  await assert.rejects(review.propose(trial, "A"), /Stale/);
  assert.equal(closed, 2);
  assert.deepEqual(review.state.proposals, []);
  snapshot.revision = revision;
  review.build = build;
  const a = await review.propose(
    { revision, name: "B", selection: { model: "B" } },
    "A",
  );
  assert.equal(snapshot.selection, undefined);
  review.apply(revision, a.id);
  assert.deepEqual(snapshot.selection, { model: "B" });
});

test("requirements survive reactivation, reject concurrent edits and isolate malformed documents", async (t) => {
  const { review, worker, snapshot } = await setup(t);
  await review.edit(revision, { rule });
  await assert.rejects(review.edit(revision, { rule }), /already exists/);
  const proposal = await review.propose(trial, "A");
  assert.equal(proposal.results[0].rule.name, "Width");
  assert.equal(proposal.results[0].before.value, 12);
  assert.equal(proposal.volume_delta_mm3, 0);
  snapshot.revision = "b";
  await review.activate({ ...scene, revision: "b" }, worker);
  assert.equal(review.state.results[0].before.status, "pass");
  review.results[0].value = 9;
  await review.refresh();
  assert.equal(review.state.results[0].before.value, 12);
  assert.throws(() => review.get(proposal.id), /expired/);
  writeFileSync(review.file, "{}");
  await assert.rejects(review.edit("b", { name: "Width" }), /version/);
  await review.refresh();
  assert.match(review.state.error, /version/);
  assert.equal(readFileSync(review.file, "utf8"), "{}");
  assert.deepEqual(review.state.results, []);
  const raw = JSON.stringify({ version: 1, rules: [rule] });
  writeFileSync(review.file, raw);
  await review.refresh();
  worker.call = async () => {
    writeFileSync(review.file, raw + " ");
    return { results: [] };
  };
  await assert.rejects(
    review.edit("b", { name: "Width" }),
    /Requirements changed/,
  );
  assert.equal(readFileSync(review.file, "utf8"), raw + " ");
});

test("closing a review prevents a late worker from publishing a proposal", async (t) => {
  const { review } = await setup(t);
  let deliver;
  const pending = new Promise((resolve) => {
    deliver = resolve;
  });
  review.build = () => ({ call: () => pending, close() {} });
  const proposal = review.propose(
    { revision, name: "Option B", selection: { model: "B" } },
    "Layout",
  );
  review.close();
  deliver(scene);
  await assert.rejects(proposal, /expired/);
  assert.deepEqual(review.state.proposals, []);
});
