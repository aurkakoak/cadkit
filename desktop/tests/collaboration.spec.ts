import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

test("persistent set_focus milestones, mid-run thumbs-up/down MCP feedback, and user action steering", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-collab-test-"));
  const profile = path.join(dir, "profile");
  await mkdir(profile);
  const fixture = `
import cadquery as cq
import cadkit as ck
a = cq.Workplane('XY').box(12, 20, 30).val()
part = ck.Part('block', lambda: a, ck.FDM('PETG', (0, 0, 0)), group='blocks')
blocks = ck.Assembly('blocks')
blocks.fix(blocks.add('left', part))
blocks.fix(blocks.add('right', part), at=ck.Frame((20, 0, 0)))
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
    await client.connect(transport);
    const state = await call("get_state");
    const left = state.components[0].id;
    const right = state.components[1].id;

    // 1. set_focus pins persistent status + step/total milestone pill + 3D cursor.
    const focused = await call("set_focus", {
      status: "Resizing mounting holes",
      ids: [left],
      step: 2,
      total: 4,
      focus: true,
    });
    expect(focused.active).toBe(true);
    expect(focused.focusApplied).toBe(true);
    await expect(page.getByTestId("agent-presence")).toContainText(
      "Resizing mounting holes",
    );
    await expect(page.getByTestId("agent-cursor")).toBeVisible();
    // Wait past transient presence timeout (>4.2s) to confirm persistent focus remains visible.
    await page.waitForTimeout(4300);
    await expect(page.getByTestId("agent-presence")).toContainText(
      "Resizing mounting holes",
    );
    await expect(page.getByTestId("agent-focus-step")).toHaveText("2/4");
    await expect(page.getByTestId("agent-cursor")).toBeVisible();

    // 2. Passive mid-run Thumbs Down + optional quick note flows straight into get_state.user & feedback().
    await page.getByTestId("feedback-down").click();
    await expect(page.getByTestId("feedback-note-form")).toBeVisible();
    await page.getByLabel("Feedback note").fill("keep M5 on rear pair");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("feedback-note-form")).toHaveCount(0);

    const afterDown = await call("get_state");
    expect(afterDown.user.unreadFeedback).toHaveLength(1);
    expect(afterDown.user.unreadFeedback[0].vote).toBe("down");
    expect(afterDown.user.unreadFeedback[0].note).toBe("keep M5 on rear pair");
    expect(afterDown.user.unreadFeedback[0].focusStatus).toBe(
      "Resizing mounting holes",
    );

    const fbId = afterDown.user.unreadFeedback[0].id;
    const acked = await call("feedback", { ack: fbId });
    expect(acked.unread).toHaveLength(0);

    // 3. Active MCP feedback prompt with waitSeconds resolves immediately on Thumbs Up click.
    const waitingPromise = call("feedback", {
      prompt: "M4 clearance look ok?",
      ids: [right],
      waitSeconds: 15,
    });
    await expect(page.getByTestId("agent-presence")).toContainText(
      "M4 clearance look ok?",
    );
    await page.getByTestId("feedback-up").click();
    const waitResult = await waitingPromise;
    expect(waitResult.responded).toBe(true);
    expect(waitResult.response.vote).toBe("up");
    expect(waitResult.response.targetIds).toContain(right);

    // 4. User selection & 3D cutaway toggle are captured in get_state.user.recentActions.
    await page.locator(`[data-node-id="${right}"] .tree-label`).click();
    await page.getByTestId("clip-toggle").click();
    const afterActions = await call("get_state");
    const actionTypes = afterActions.user.recentActions.map((a: any) => a.type);
    expect(actionTypes).toContain("select");
    expect(actionTypes).toContain("clip");
    expect(actionTypes).toContain("feedback");

    // 5. Clearing focus removes the pinned status bar.
    await call("set_focus", { active: false });
    await page.waitForTimeout(4300);
    await expect(page.getByTestId("agent-presence")).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await client.close().catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
