import { test, expect } from "@playwright/test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { launchElectron } from "./electron";
import { connectionFile, callApp } from "../electron/local-bridge.mjs";
import { guideCamera } from "../src/guides";
import type { AssemblyGuide } from "../src/types";

test("guide cameras follow nested assembly frames", () => {
  const guide = {
    frame: { origin: [100, 20, 0], x: [0, 1, 0], z: [0, 0, 1] },
  } as AssemblyGuide;
  const pose = guideCamera(guide, { view: "right" } as any, {
    position: [10, 0, 0],
    quaternion: [0, 0, 0, 1],
    target: [0, 0, 0],
    zoom: 2,
  });
  expect(pose.position[0]).toBeCloseTo(0);
  expect(pose.position[1]).toBeCloseTo(10);
  expect(pose.zoom).toBe(2);
});

test("guides navigate, reveal, restore visibility and export a PDF without rebuilding", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cadkit-guide-"));
  await writeFile(
    path.join(directory, "project.py"),
    `
import cadkit as ck
import cadquery as cq
from pathlib import Path
def body():
    with Path(__file__).with_name('builds.txt').open('a') as f: f.write('build\\n')
    return cq.Workplane('XY').box(30,20,6).val()
p=ck.Part('block',body,ck.FDM('PLA'))
a=ck.Assembly('fixture')
a.fix(a.add('base',p))
a.fix(a.add('top',p),at=ck.Frame((0,0,9)))
a.guide(ck.AssemblyGuide('Fixture guide',(
    ck.GuideStep('base','Place base','Put the base down.',add=('base',)),
    ck.GuideStep('top','Fit top','Seat the top.',add=('top',),checks=('Check alignment.',)),
),preparation=('Prepare both parts.',),tools=('Calipers',)))
PROJECT=a.as_project()
`,
  );
  const app = await launchElectron({
    args: [
      path.resolve("."),
      "--project-dir",
      directory,
      "--project",
      "project:PROJECT",
      "--python",
      process.env.CADKIT_TEST_PYTHON ?? path.resolve("../.venv/bin/python"),
    ],
    env: { ...process.env, CADKIT_USER_DATA: path.join(directory, "profile") },
  });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await expect(
      page.getByText("Build up to date", { exact: true }),
    ).toBeVisible();
    const connection = await connectionFile(directory, "project:PROJECT");
    const before = await callApp(connection, "get_state");
    const builds = await readFile(path.join(directory, "builds.txt"), "utf8");
    expect(before.guides[0].steps).toHaveLength(2);
    await callApp(connection, "visibility", {
      revision: before.revision,
      action: "hide",
      ids: ["/fixture/top"],
    });
    await page.getByRole("button", { name: "Guides", exact: true }).click();
    await expect(page.getByText("Prepare both parts.")).toBeVisible();
    await page.getByRole("button", { name: "Next assembly step" }).click();
    await expect(page.locator('[data-guide-step="base"]')).toBeVisible();
    await expect(page.getByText("1 visible", { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await callApp(connection, "get_state")).guide.step)
      .toBe("base");
    await page.getByRole("button", { name: "Next assembly step" }).click();
    await expect(page.getByText("Check alignment.")).toBeVisible();
    await expect(page.getByText("2 visible", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Replay assembly step" }).click();
    await page.getByRole("button", { name: "Previous assembly step" }).click();
    await expect(page.getByText("1 visible", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Play assembly guide" }).click();
    await page.getByRole("button", { name: "Pause assembly guide" }).click();
    await callApp(connection, "show_guide", {
      revision: before.revision,
      guide: "/fixture",
      step: "top",
    });
    await expect(page.locator('[data-guide-step="top"]')).toBeVisible();
    await page.screenshot({ path: "test-results/guide-desktop.png" });
    await app.evaluate(({ dialog, shell }, folder) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folder],
      });
      shell.showItemInFolder = () => {};
    }, directory);
    await page
      .getByRole("button", { name: "Export printable assembly guide" })
      .click();
    const exportFolder =
      "guide-fixture-" +
      createHash("sha256").update("/fixture").digest("hex").slice(0, 8);
    const pdfPath = path.join(directory, exportFolder, "guide.pdf");
    await expect
      .poll(async () =>
        readFile(pdfPath)
          .then((b) => b.subarray(0, 4).toString())
          .catch(() => ""),
      )
      .toBe("%PDF");
    const manifest = JSON.parse(
      await readFile(path.join(directory, exportFolder, "guide.json"), "utf8"),
    );
    expect(manifest.revision).toBe(before.revision);
    await callApp(connection, "close_guide");
    await expect(page.getByText("1 visible", { exact: true })).toBeVisible();
    expect((await callApp(connection, "get_state")).hidden).toEqual([
      "/fixture/top",
    ]);
    expect(await readFile(path.join(directory, "builds.txt"), "utf8")).toBe(
      builds,
    );
    await callApp(connection, "show_guide", {
      revision: before.revision,
      guide: "/fixture",
      step: "top",
    });
    const source = path.join(directory, "project.py");
    await writeFile(
      source,
      (await readFile(source, "utf8")) + "\n# Rebuild while viewing a guide.\n",
    );
    await expect
      .poll(async () =>
        callApp(connection, "get_state")
          .then((s) => s.revision)
          .catch(() => before.revision),
      )
      .not.toBe(before.revision);
    await expect(page.getByText("Prepare both parts.")).toBeVisible();
    await page.getByRole("button", { name: "Next assembly step" }).click();
    await expect(page.getByText("1 visible", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
