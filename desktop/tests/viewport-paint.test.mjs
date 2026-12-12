import assert from "node:assert/strict";
import test from "node:test";
import { batchPaints } from "../src/viewportPaint.ts";

test("a synchronous batch paints final state once and preserves update flags", async () => {
  const frames = [];
  const viewer = {
    ready: true,
    zoom: 1,
    update(marker, notify) {
      frames.push([this.zoom, marker, notify]);
    },
  };
  const stop = batchPaints(viewer, assert.fail);
  viewer.update(true, false);
  viewer.zoom = 2;
  viewer.update(false);
  viewer.zoom = 3;
  viewer.update(false, false);
  assert.deepEqual(frames, []);
  await Promise.resolve();
  assert.deepEqual(frames, [[3, true, true]]);
  viewer.update(false, false);
  await Promise.resolve();
  assert.deepEqual(frames[1], [3, false, false]);
  viewer.update(true);
  stop();
  await Promise.resolve();
  assert.equal(frames.length, 2);
});

test("an inactive viewer cannot paint and a failed paint can be retried", async () => {
  let paints = 0;
  const errors = [];
  const viewer = {
    ready: false,
    update() {
      if (++paints === 1) throw new Error("lost context");
    },
  };
  batchPaints(viewer, (message) => errors.push(message));
  viewer.update(true);
  viewer.ready = true;
  await Promise.resolve();
  assert.equal(paints, 0);
  viewer.update(true);
  await Promise.resolve();
  assert.match(errors[0], /lost context/);
  viewer.update(true);
  await Promise.resolve();
  assert.equal(paints, 2);
});
