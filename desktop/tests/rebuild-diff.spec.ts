import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const INITIAL_PROJECT = `
import cadquery as cq
import cadkit as ck

base_shape = cq.Workplane('XY').box(20, 20, 10).val()
side_shape = cq.Workplane('XY').box(10, 10, 10).val()
old_shape = cq.Workplane('XY').box(8, 8, 8).val()

base_part = ck.Part('base', lambda: base_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
side_part = ck.Part('side', lambda: side_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
old_part = ck.Part('old', lambda: old_shape, ck.FDM('PLA', (0, 0, 0)), group='main')

assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('base', base_part))
assembly.fix(assembly.add('side', side_part), at=ck.Frame((25, 0, 0)))
assembly.fix(assembly.add('old', old_part), at=ck.Frame((-25, 0, 0)))
PROJECT = assembly.as_project()
`;

const UPDATED_PROJECT = `
import cadquery as cq
import cadkit as ck

# Modify base height, keep side untouched, remove old, add cap.
base_shape = cq.Workplane('XY').box(20, 20, 18).val()
side_shape = cq.Workplane('XY').box(10, 10, 10).val()
cap_shape = cq.Workplane('XY').box(16, 16, 4).val()

base_part = ck.Part('base', lambda: base_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
side_part = ck.Part('side', lambda: side_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
cap_part = ck.Part('cap', lambda: cap_shape, ck.FDM('PETG', (0, 0, 0)), group='main')

assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('base', base_part))
assembly.fix(assembly.add('side', side_part), at=ck.Frame((25, 0, 0)))
assembly.fix(assembly.add('cap', cap_part), at=ck.Frame((0, 0, 14)))
PROJECT = assembly.as_project()
`;

const THIRD_PROJECT = `
import cadquery as cq
import cadkit as ck

base_shape = cq.Workplane('XY').box(20, 20, 22).val()
side_shape = cq.Workplane('XY').box(10, 10, 10).val()
cap_shape = cq.Workplane('XY').box(16, 16, 4).val()

base_part = ck.Part('base', lambda: base_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
side_part = ck.Part('side', lambda: side_shape, ck.FDM('PLA', (0, 0, 0)), group='main')
cap_part = ck.Part('cap', lambda: cap_shape, ck.FDM('PETG', (0, 0, 0)), group='main')

assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('base', base_part))
assembly.fix(assembly.add('side', side_part), at=ck.Frame((25, 0, 0)))
assembly.fix(assembly.add('cap', cap_part), at=ck.Frame((0, 0, 18)))
PROJECT = assembly.as_project()
`;

test("automatic rebuild diff, Changed filter, instant Before/After, Ghost overlay, baseline Pin, and MCP compare", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-diff-test-"));
  const profile = path.join(dir, "profile");
  await mkdir(profile);
  const projectFile = path.join(dir, "project.py");
  await writeFile(projectFile, INITIAL_PROJECT);

  const app = await launchElectron({
    args: [
      path.resolve("."),
      "--project-dir",
      dir,
      "--project",
      "project:PROJECT",
      "--python",
      process.env.CADKIT_TEST_PYTHON ?? path.resolve("../.venv/bin/python"),
    ],
    env: { ...process.env, CADKIT_USER_DATA: profile },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const client = new Client({ name: "codex", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      path.resolve("electron/mcp.mjs"),
      "--project-dir",
      dir,
      "--project",
      "project:PROJECT",
    ],
  });
  const call = async (name: string, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent as any;
  };

  try {
    await expect(page.getByText("Build up to date")).toBeVisible();
    // Initial build has no baseline yet: diff bar and compare bar stay hidden.
    await expect(page.getByTestId("diff-filter-bar")).toHaveCount(0);
    await expect(page.getByTestId("compare-bar")).toHaveCount(0);

    await client.connect(transport);
    const state1 = await call("get_state");
    expect(state1.compare.available).toBe(false);
    expect(state1.diff).toBeNull();

    // Edit project.py on disk to trigger automatic live rebuild.
    const current = await call("wait_for_build");
    expect(current).toMatchObject({ ready: true, revision: state1.revision });
    const unchanged = await call("wait_for_build", {
      afterRevision: state1.revision,
      waitSeconds: 0,
    });
    expect(unchanged).toMatchObject({ ready: false, timedOut: true });
    const next = call("wait_for_build", { afterRevision: state1.revision });
    await writeFile(projectFile, UPDATED_PROJECT);
    const built = await next;
    expect(built.ready).toBe(true);
    expect(built.revision).not.toBe(state1.revision);
    await expect(page.getByTestId("diff-filter-bar")).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByTestId("compare-bar")).toBeVisible();
    await expect(page.getByTestId("diff-filter-toggle")).toContainText("3");

    // Tree marks added, modified, and lists removed component.
    await expect(
      page.locator('[data-node-id="/fixture/base"]'),
    ).toHaveAttribute("data-diff-status", "modified");
    await expect(page.locator('[data-node-id="/fixture/cap"]')).toHaveAttribute(
      "data-diff-status",
      "added",
    );
    await expect(page.getByTestId("diff-removed-list")).toContainText("Old");

    // Changed filter hides untouched 'side' component and reveals it when toggled off.
    await expect(page.locator('[data-node-id="/fixture/side"]')).toBeVisible();
    await page.getByTestId("diff-filter-toggle").click();
    await expect(page.locator('[data-node-id="/fixture/side"]')).toHaveCount(0);
    await expect(page.locator('[data-node-id="/fixture/base"]')).toBeVisible();
    await expect(page.locator('[data-node-id="/fixture/cap"]')).toBeVisible();
    await page.getByTestId("diff-filter-toggle").click();
    await expect(page.locator('[data-node-id="/fixture/side"]')).toBeVisible();

    // Instant Before <-> After toggle without rebuilding.
    const state2 = await call("get_state");
    expect(state2.revision).toBe(built.revision);
    expect(state2.diff.summary).toBe("1 modified, 1 added, 1 removed");
    expect(state2.compare.available).toBe(true);
    expect(state2.compare.mode).toBe("off");

    await page.getByTestId("compare-before").click();
    await expect(page.getByTestId("compare-before")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".viewport-heading")).toContainText("BEFORE");
    const stateBefore = await call("get_state");
    expect(stateBefore.compare.mode).toBe("before");
    expect(stateBefore.revision).toBe(state2.revision);

    // Ghost overlay mode renders previous modified/removed geometry over live build.
    await page.getByTestId("compare-ghost").click();
    await expect(page.getByTestId("compare-ghost")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".viewport-heading")).toContainText(
      "ASSEMBLY VIEW",
    );
    expect((await call("get_state")).compare.mode).toBe("ghost");

    // MCP compare tool switches modes and filters cleanly.
    const mcpCompare = await call("compare", {
      mode: "off",
      changedOnly: true,
      reason: "Focus changes",
    });
    expect(mcpCompare.compare.mode).toBe("off");
    expect(mcpCompare.compare.changedOnly).toBe(true);
    await expect(page.getByTestId("diff-filter-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Pin baseline and trigger another rebuild: baselineRevision stays pinned to state1.
    await page.getByTestId("compare-pin").click();
    await expect(page.getByTestId("compare-pin")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const fit = { track: "Lid", ids: ["/fixture/base", "/fixture/cap"] };
    const original = await call("probe_fit", {
      revision: state2.revision,
      ...fit,
    });
    expect(original.samples[0].pairs[0].gap_mm).toBeCloseTo(3);
    await writeFile(projectFile, THIRD_PROJECT);
    await expect
      .poll(async () => (await call("get_state")).revision, { timeout: 30000 })
      .not.toBe(state2.revision);
    const state3 = await call("get_state");
    expect(state3.compare.pinned).toBe(true);
    expect(state3.compare.baselineRevision).toBe(state1.revision);
    expect(state3.diff.removed).toContain("/fixture/old");

    const changed = await call("probe_fit", {
      revision: state3.revision,
      ...fit,
      show: true,
    });
    expect(changed.baselineRevision).toBe(state2.revision);
    const pair = changed.samples[0].pairs[0];
    expect(pair.gap_mm).toBeCloseTo(5);
    expect(pair.before.gap_mm).toBeCloseTo(3);
    await expect(page.getByTestId("fit-panel")).toContainText(
      "Before · Gap · 3 mm",
    );
    const failure = call("wait_for_build", { afterRevision: state3.revision });
    await writeFile(projectFile, 'raise ValueError("Expected failed build")');
    expect(await failure).toMatchObject({
      ready: false,
      timedOut: false,
      revision: state3.revision,
      status: { phase: "error" },
    });
    expect(errors).toEqual([]);
  } finally {
    await client.close().catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
