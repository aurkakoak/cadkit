import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

test("concurrent MCP clients, feedback routing and sampled native fit review", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-multi-test-"));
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

  const connect = async () => {
    const client = new Client({ name: "cad", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.resolve("electron/mcp.mjs"), "--project-dir", dir],
      }),
    );
    return client;
  };
  const call = async (client: Client, name: string, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent as any;
  };
  const clients: Client[] = [];
  try {
    await expect(page.getByText("Build up to date")).toBeVisible();
    clients.push(await connect(), await connect());
    const [a, b] = clients;
    const state = await call(a, "get_state", { query: "BLOCKS" });
    const { revision } = state;
    expect(state.matchCount).toEqual(2);
    expect(state).not.toHaveProperty("tree");
    const [left, right] = state.components.map((c: any) => c.id);
    const second = await call(b, "get_state", { summary: true });
    expect(second.agent.author).toBe("cad 2");
    expect(second.agents).toHaveLength(2);
    await expect(
      page.getByRole("button", { name: "2 recent agents" }),
    ).toBeVisible();
    await expect(page.getByTestId("agent-presence")).toHaveCount(0);
    await call(a, "set_focus", {
      ids: [left],
      status: "Mount",
      step: 1,
      total: 3,
    });
    await call(b, "set_focus", { ids: [left], status: "Review" });
    const cursors = page.getByTestId("agent-cursor");
    await expect(cursors).toHaveCount(2);
    const labels = page.locator(".agent-cursor-pill");
    await expect(labels.first()).toBeVisible();
    await expect(labels.last()).toBeVisible();
    await expect
      .poll(async () =>
        labels.evaluateAll((nodes) => {
          const [a, b] = nodes.map((n) => n.getBoundingClientRect());
          return a.bottom <= b.top || b.bottom <= a.top;
        }),
      )
      .toBe(true);
    await call(a, "set_focus", { active: false });
    await expect(cursors).toHaveCount(1);
    await expect(cursors).toContainText("cad 2");
    // Independent agents sharing one MCP connection can also name themselves.
    await call(a, "set_focus", {
      agent: "Fit",
      status: "Travel",
      ids: [right],
    });
    await expect(cursors).toHaveCount(2);
    expect(
      (await call(a, "get_state", { summary: true })).agent.focus,
    ).toBeNull();
    await page.getByTestId("agent-activity-toggle").click();
    const activity = page.getByTestId("agent-activity-popover");
    await expect(activity).toContainText("Mount (1/3)");
    const followOne = activity.getByRole("button", {
      name: "Follow cad 2 only",
    });
    await followOne.click();
    await expect(followOne).toHaveAttribute("aria-pressed", "true");
    const before = await call(a, "get_state");
    expect(before.agent).toMatchObject({
      follow: false,
      followAuthor: "cad 2",
    });
    expect((await call(a, "camera", { preset: "top" })).cameraApplied).toBe(
      false,
    );
    expect((await call(b, "get_state")).camera.quaternion).toEqual(
      before.camera.quaternion,
    );
    expect((await call(b, "get_state", { summary: true })).agent.follow).toBe(
      true,
    );
    await call(b, "camera", { preset: "top" });
    expect((await call(a, "get_state")).camera.quaternion).not.toEqual(
      before.camera.quaternion,
    );
    await call(b, "camera", { pose: before.camera });
    await call(b, "set_focus", { status: "Review", ids: [left] });
    await followOne.click();
    await expect(followOne).toHaveAttribute("aria-pressed", "false");
    expect((await call(a, "get_state", { summary: true })).agent.follow).toBe(
      true,
    );
    await page
      .getByRole("button", { name: "Dismiss Fit", exact: true })
      .click();
    await expect(cursors).toHaveCount(1);
    await expect(cursors).toContainText("cad 2");
    await page.getByTestId("agent-activity-toggle").click();

    const pending = call(a, "feedback", {
      prompt: "Keep mount?",
      ids: [left],
      waitSeconds: 45,
    });
    const bar = page.getByTestId("agent-presence");
    await expect(bar).toContainText("Keep mount?");
    await call(b, "inspect", { ids: [right] });
    await call(b, "feedback", { prompt: "Check fit?", ids: [right] });
    await expect(bar).toContainText("Check fit?");
    await bar
      .getByRole("button", { name: "Reject · cad 2", exact: true })
      .click();
    await expect(page.getByTestId("feedback-note-form")).toBeVisible();
    await page.getByLabel("Feedback note").fill("Check bearing");
    await bar
      .getByRole("button", { name: "Approve · cad", exact: true })
      .click();
    const answer = await pending;
    await expect(page.getByLabel("Feedback note")).toHaveValue("Check bearing");
    await expect(page.getByTestId("feedback-note-form")).toContainText("cad 2");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    expect(answer.response.targetIds).toEqual([left]);
    expect(answer.unread).toEqual([]);
    await call(a, "feedback", { ack: answer.response.id });
    const unread = (await call(b, "feedback")).unread;
    expect(unread).toMatchObject([
      {
        author: "cad 2",
        vote: "down",
        note: "Check bearing",
        targetIds: [right],
      },
    ]);

    const probe = {
      revision,
      ids: [left, right],
      travel: [40, 0, 0],
      steps: 10,
    };
    const result = await call(a, "probe_fit", probe);
    expect(result.worst).toBe(5);
    expect(result.samples[5].pairs[0].overlap_mm3).toBeCloseTo(7200);
    const panel = page.getByTestId("fit-panel");
    await expect(panel).toHaveCount(0);
    await call(a, "probe_fit", { ...probe, show: true });
    await expect(panel).toContainText("Overlap");
    await page.screenshot({ path: test.info().outputPath("multi-fit.png") });
    await panel.getByRole("button", { name: /^Sample 1 ·/ }).click();
    await expect(panel).toContainText("Gap · 8 mm");
    const after = await call(a, "get_state");
    expect(after.fitProbe.index).toBe(0);
    expect(after.selected).toEqual(state.selected);
    expect(
      after.user.recentActions.some((v: any) => v.type === "fit_sample"),
    ).toBe(true);
    await call(a, "clear_fit_probe");
    await expect(panel).toHaveCount(0);
    const wait = call(b, "feedback", { prompt: "Approve?", waitSeconds: 30 });
    await expect(bar).toContainText("Approve?");
    await page.keyboard.press("Escape");
    expect((await wait).cancelled).toBe(true);
    await call(a, "inspect", { ids: [left] });
    await expect(bar).toHaveCount(0);
    await expect(cursors).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(clients.map((c) => c.close()));
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
