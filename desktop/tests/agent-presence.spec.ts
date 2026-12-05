import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

test("live agent presence, 3D cursor, Follow toggle, Take over, and screenshot hygiene", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-presence-test-"));
  const profile = path.join(dir, "profile");
  await mkdir(profile);
  const fixture = `
import cadquery as cq
import cadkit as ck
a = cq.Workplane('XY').box(10, 20, 30).val()
part = ck.Part('block', lambda: a, ck.FDM('PETG', (90,0,0)), group='blocks')
blocks = ck.Assembly('blocks')
blocks.fix(blocks.add('left', part))
blocks.fix(blocks.add('right', ck.Purchased('reference', lambda: a)), at=ck.Frame((15, 0, 0)))
assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('blocks', blocks))
PROJECT = assembly.as_project(quantities={'block': 2})
`;
  await writeFile(path.join(dir, "project.py"), fixture);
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

  const client = new Client({ name: "claude", version: "1.0.0" });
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
    // Solo sessions stay clean: no agent UI until an agent connects.
    await expect(page.getByTestId("agent-follow-toggle")).toHaveCount(0);
    await expect(page.getByTestId("agent-presence")).toHaveCount(0);
    await expect(page.getByTestId("agent-cursor")).toHaveCount(0);

    await client.connect(transport);
    const state = await call("get_state");
    const revision = state.revision;
    const left = state.components[0].id;
    const right = state.components[1].id;

    // Quiet get_state reveals header controls without flashing the presence bar.
    await expect(page.getByTestId("agent-follow-toggle")).toBeVisible();
    await expect(page.getByTestId("agent-presence")).toHaveCount(0);

    // Inspect with custom reason shows agent identity + intent on both bar and 3D cursor.
    await call("inspect", { ids: [left], reason: "Check left block" });
    await expect(page.getByTestId("agent-presence")).toContainText("claude");
    await expect(page.getByTestId("agent-presence")).toContainText(
      "Check left block",
    );
    await expect(page.getByTestId("agent-cursor")).toBeVisible();
    await expect(page.getByTestId("agent-cursor")).toContainText("claude");
    await expect(page.getByTestId("agent-cursor")).toContainText(
      "Check left block",
    );

    // Measure enriches activity detail and stays clickable in the Activity popover.
    await call("measure", { revision, ids: [left, right] });
    await expect(page.getByTestId("agent-presence")).toContainText("5.000 mm");
    await page.getByTestId("agent-activity-toggle").click();
    await expect(page.getByTestId("agent-activity-popover")).toContainText(
      "Measure left, right",
    );
    await expect(page.getByTestId("agent-activity-popover")).toContainText(
      "5.000 mm",
    );
    await page.getByTestId("agent-activity-toggle").click();

    // Screenshot hides transient cursor/presence during capture and succeeds cleanly.
    const shot = await client.callTool({
      name: "screenshot",
      arguments: { target: "viewport" },
    });
    expect(shot.isError).not.toBe(true);
    expect((shot.content as any[])[0].mimeType).toBe("image/png");

    // 3D cutaway / clip works over MCP and syncs with the viewport toolbar controls.
    const cut = await call("clip", {
      mode: "cutaway",
      reason: "Open 3D cutaway",
    });
    expect(cut.clip.enabled).toBe(true);
    expect(cut.clip.mode).toBe("cutaway");
    expect(cut.clip.x.enabled).toBe(true);
    expect(cut.clip.y.enabled).toBe(true);
    await expect(page.getByTestId("clip-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("clip-panel")).toBeVisible();
    await call("clip", { enabled: false, reason: "Clear cutaway" });
    await expect(page.getByTestId("clip-panel")).toHaveCount(0);
    await expect(page.getByTestId("clip-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Follow off: camera commands do not move the user's viewport.
    const beforeCamera = (await call("get_state")).camera;
    await page.getByTestId("agent-follow-toggle").click();
    await expect(page.getByTestId("agent-follow-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const blockedCam = await call("camera", { preset: "top" });
    expect(blockedCam.cameraApplied).toBe(false);
    expect(blockedCam.followDisabled).toBe(true);
    expect((await call("get_state")).camera.quaternion).toEqual(
      beforeCamera.quaternion,
    );

    // Follow back on: camera moves again.
    await page.getByTestId("agent-follow-toggle").click();
    await expect(page.getByTestId("agent-follow-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await call("camera", { preset: "top" });
    expect((await call("get_state")).camera.quaternion).not.toEqual(
      beforeCamera.quaternion,
    );

    // Trigger presence and press Escape to Take over: blocks mutating calls, allows reads.
    await call("highlight", {
      revision,
      ids: [right],
      reason: "Review right block",
    });
    await expect(page.getByTestId("agent-presence")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("agent-presence")).toHaveCount(0);
    await expect(page.getByTestId("agent-cursor")).toHaveCount(0);

    const refused = await client.callTool({
      name: "select",
      arguments: { revision, ids: [right] },
    });
    expect(refused.isError).toBe(true);
    expect((refused.content as any[])[0].text).toMatch(/User took over/i);

    // Read-only calls still answer during Take over cooldown.
    const readStillWorks = await call("inspect", { ids: [right] });
    expect(readStillWorks.components).toHaveLength(1);

    expect(errors).toEqual([]);
  } finally {
    await client.close().catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
