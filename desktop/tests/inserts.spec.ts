import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, writeFile, stat, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { launchElectron } from "./electron";

test("inspect cold starts via MCP, try an entry and export a calibration strip", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-inserts-"));
  await writeFile(
    path.join(dir, "project.py"),
    `
import cadkit as ck
import cadquery as cq
pocket=ck.InsertPocket(4,6.7,insert_outer_diameter=4.6)
spec=ck.FastenerSpec("heat_set_insert","M3-0.5",length_mm=5.7)
feature=pocket.feature(insert=spec,pattern=ck.PointPattern(((-7,0),(7,0))))
block=ck.Part("base",lambda:cq.Workplane("XY").rect(30,16).extrude(8),ck.FDM("PETG"),features={"cover":feature})
design=ck.Assembly("fixture")
design.fix(design.add("base",block))
PROJECT=design.as_project()
`,
  );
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
    env: { ...process.env, CADKIT_USER_DATA: path.join(dir, "profile") },
  });
  const client = new Client({ name: "Insert check", version: "1" });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText("Build up to date")).toBeVisible();
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.resolve("electron/mcp.mjs"), "--project-dir", dir],
      }),
    );
    const call = async (name: string, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      return result.structuredContent as any;
    };
    const { revision } = await call("get_state");
    const report = await call("inspect_inserts", { revision });
    expect(report.counts.unverified).toBe(2);
    const { id, feature } = report.receivers[0];
    const trial = await call("inspect_inserts", {
      revision,
      id,
      feature,
      pilot_diameter: 4.01,
      pilot_length: 0.6,
      entry_diameter: 4.1,
      entry_depth: 0.8,
      native: true,
    });
    expect(trial.counts.fail).toBe(2);
    expect(trial.receivers[0].trial.fit.status).toBe("pass");
    await page.getByText("Heat-set inserts", { exact: true }).click();
    await page.getByLabel("Select insert receiver").click();
    const panel = page.locator(".insert-panel");
    await expect(panel.getByLabel("Trial entry Ø")).toHaveValue("4.1");
    await panel.getByRole("button", { name: "Check insert fit" }).click();
    await expect(panel.getByRole("img")).toContainText("Entry Ø4.1");
    await expect(panel.getByText(/Unverified/)).toHaveCount(2);
    await panel.getByLabel("Pilot Ø").fill("4.01");
    await panel.getByLabel("Pilot length").fill("0.6");
    await panel.getByLabel("Target gap Ø").fill("0.05");
    await panel.getByRole("button", { name: "Check insert fit" }).click();
    await expect(panel).toContainText("Pilot blocked");
    await expect(panel).toContainText("Starts · 0.09 mm");
    await expect(panel).toContainText("2 / 2");
    await panel.getByRole("button", { name: "Current" }).click();
    await expect(panel.getByRole("img")).toContainText("Entry Ø4");
    await panel.getByRole("button", { name: "Trial" }).click();
    await expect(panel.getByRole("img")).toContainText("Entry Ø4.1");
    await panel.getByText("Calibration strip").click();
    const output = path.join(dir, "coupon.stl");
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, output);
    await panel.getByText("Export STL…").click();
    await expect(panel.getByText("Saved")).toBeVisible();
    expect((await stat(output)).size).toBeGreaterThan(1000);
    await page.screenshot({ path: test.info().outputPath("insert-panel.png") });
    await panel.getByRole("button", { name: "Straight" }).click();
    await panel.getByRole("button", { name: "Check insert fit" }).click();
    await expect(panel.getByRole("img")).toContainText("Bore Ø4.1");
    await expect(panel).toContainText("0.6 → 0.5 mm");
    await panel.getByLabel("Printed bore Ø").fill("3.9");
    await expect(panel).not.toContainText("Starts");
    await panel.getByRole("button", { name: "Check insert fit" }).click();
    await expect(panel).toContainText("Try Ø4.16 × 0.6");
    expect((await call("get_state")).revision).toBe(revision);
  } finally {
    await client.close();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
