import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  callApp,
  connectionFile,
  startBridge,
} from "../electron/local-bridge.mjs";

test("normalized project identity has one bridge, which can reopen after closing", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cadkit-bridge-"));
  let bridge;
  t.after(async () => {
    await bridge?.close();
    await rm(directory, { recursive: true, force: true });
  });
  bridge = await startBridge(directory, "project", async () => ({
    project: "first",
  }));
  assert.equal(
    bridge.file,
    await connectionFile(directory, " project:PROJECT "),
  );
  await assert.rejects(
    startBridge(directory, "project:PROJECT", async () => ({
      project: "duplicate",
    })),
    /already open|EADDRINUSE/,
  );
  assert.deepEqual(await callApp(bridge.file, "get_state"), {
    project: "first",
  });
  await bridge.close();
  bridge = await startBridge(directory, "project:PROJECT", async () => ({
    project: "reopened",
  }));
  assert.deepEqual(await callApp(bridge.file, "get_state"), {
    project: "reopened",
  });
});

test("closing a bridge rejects pending calls without leaking them into another target", async (t) => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "cadkit-bridge-pending-"),
  );
  let bridge;
  let finish;
  t.after(async () => {
    finish?.({ stale: true });
    await bridge?.close();
    await rm(directory, { recursive: true, force: true });
  });
  let entered;
  const requested = new Promise((resolve) => {
    entered = resolve;
  });
  bridge = await startBridge(directory, "project:PROJECT", async () => {
    entered();
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const pending = callApp(bridge.file, "get_state");
  const rejected = assert.rejects(pending, /disconnected|ECONNRESET/);
  await requested;
  await bridge.close();
  await rejected;
  bridge = await startBridge(directory, "project:OTHER", async () => ({
    current: true,
  }));
  finish({ stale: true });
  assert.deepEqual(await callApp(bridge.file, "get_state"), { current: true });
});

test(
  "one-shot MCP commands keep a stable agent across isolated Linux temp directories",
  { skip: process.platform !== "linux" },
  async (t) => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-cli-"));
    const bridge = await startBridge(
      dir,
      "project",
      async (method, params, meta) => ({ method, params, meta }),
    );
    t.after(async () => {
      await bridge.close();
      await rm(dir, { recursive: true, force: true });
    });
    const run = async (thread, extra = []) => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          path.resolve("electron/mcp-client.mjs"),
          "--project-dir",
          dir,
          ...extra,
          "get_state",
          '{"summary":true}',
        ],
        {
          env: {
            ...process.env,
            TMPDIR: dir,
            T3CODE_THREAD_ID: thread,
            CADKIT_AGENT_NAME: "",
          },
        },
      );
      return JSON.parse(stdout);
    };
    const first = await run("private-thread-1");
    assert.deepEqual(first.params, { summary: true });
    assert.doesNotMatch(first.meta.author, /private-thread/);
    assert.deepEqual(await run("private-thread-1"), first);
    assert.notEqual(
      (await run("private-thread-2")).meta.author,
      first.meta.author,
    );
    assert.equal(
      (await run("private-thread-1", ["--agent", "Fit"])).meta.author,
      "Fit",
    );
  },
);
