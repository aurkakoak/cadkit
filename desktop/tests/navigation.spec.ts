import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const fixture = `
import cadquery as cq
import cadkit as ck
box = cq.Workplane('XY').box(16, 16, 16).val()
bottom = ck.Part('bottom-block', lambda: box, ck.FDM('PETG'), group='blocks')
top = ck.Part('top-block', lambda: box, ck.FDM('PETG'), group='blocks')
assembly = ck.Assembly('tower')
assembly.fix(assembly.add('bottom-block', bottom), at=ck.Frame((0, 0, 0)))
assembly.fix(assembly.add('top-block', top), at=ck.Frame((0, 0, 80)))
PROJECT = assembly.as_project()
`;

test("viewport cursor zoom, pan bindings, focus shortcuts, and surface pivot", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-nav-test-"));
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
    env: { ...process.env, CADKIT_USER_DATA: path.join(dir, "profile") },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const client = new Client({ name: "nav-test", version: "1" });
  const getState = async () => {
    const r = await client.callTool({ name: "get_state", arguments: {} });
    expect(r.isError, JSON.stringify(r)).not.toBe(true);
    return r.structuredContent as any;
  };
  const waitForTargetZ = async (min: number, max: number) => {
    await expect
      .poll(
        async () => {
          const z = (await getState()).camera.target[2];
          return z > min && z < max;
        },
        { timeout: 10000 },
      )
      .toBe(true);
    return (await getState()).camera;
  };

  try {
    await expect(page.getByText("Build up to date")).toBeVisible();
    await expect(page.locator(".viewport-host canvas")).toBeVisible();
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          path.resolve("electron/mcp.mjs"),
          "--project-dir",
          dir,
          "--project",
          "project:PROJECT",
        ],
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
      }),
    );

    const canvas = await page.locator(".viewport-host canvas").boundingBox();
    if (!canvas) throw new Error("No CAD canvas");
    const cx = canvas.x + canvas.width / 2;
    const cy = canvas.y + canvas.height / 2;

    // Switch to Front view so screen vertical aligns cleanly with world Z.
    await page.getByRole("button", { name: "Front", exact: true }).click();
    await page
      .getByRole("button", { name: "Fit visible objects", exact: true })
      .click();
    const initial = (await getState()).camera;
    expect(initial.target[2]).toBeGreaterThan(35);
    expect(initial.target[2]).toBeLessThan(45);

    // 1. Zoom to cursor: wheeling over the upper viewport shifts target upward in +Z.
    await page.mouse.move(cx, canvas.y + canvas.height * 0.2);
    await page.mouse.wheel(0, -240);
    await page.mouse.wheel(0, -240);
    const afterZoom = (await getState()).camera;
    expect(afterZoom.zoom).toBeGreaterThan(initial.zoom * 1.15);
    expect(afterZoom.target[2]).toBeGreaterThan(initial.target[2] + 3);

    // 2. Shift + left-drag pans along Z without rotating the camera.
    await page
      .getByRole("button", { name: "Fit visible objects", exact: true })
      .click();
    const beforeShiftPan = (await getState()).camera;
    await page.keyboard.down("Shift");
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(cx, cy + 90, { steps: 6 });
    await page.mouse.up({ button: "left" });
    await page.keyboard.up("Shift");
    const afterShiftPan = (await getState()).camera;
    expect(afterShiftPan.target[2]).toBeGreaterThan(
      beforeShiftPan.target[2] + 5,
    );
    for (let i = 0; i < 4; i++) {
      expect(afterShiftPan.quaternion[i]).toBeCloseTo(
        beforeShiftPan.quaternion[i],
        3,
      );
    }

    // 3. Middle-drag also pans along Z without rotating the camera.
    const beforeMidPan = (await getState()).camera;
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(cx, cy - 90, { steps: 6 });
    await page.mouse.up({ button: "middle" });
    const afterMidPan = (await getState()).camera;
    expect(afterMidPan.target[2]).toBeLessThan(beforeMidPan.target[2] - 5);
    for (let i = 0; i < 4; i++) {
      expect(afterMidPan.quaternion[i]).toBeCloseTo(
        beforeMidPan.quaternion[i],
        3,
      );
    }

    // 4. Focus selection via F key, Shift+F fit-all, toolbar button, and tree double-click.
    await page
      .getByRole("button", { name: "Select top-block", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Frame selection", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("f");
    const afterF = await waitForTargetZ(75, 85);
    expect(afterF.zoom).toBeGreaterThan(initial.zoom * 2);

    await page.keyboard.press("Shift+F");
    await waitForTargetZ(35, 45);

    await page
      .getByRole("button", { name: "Select bottom-block", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Frame selection", exact: true })
      .click();
    await waitForTargetZ(-5, 5);

    await page
      .getByRole("button", { name: "Select top-block", exact: true })
      .dblclick();
    await waitForTargetZ(75, 85);

    // 5. Alt-click and Middle-click set orbit pivot on clicked surface without changing selection or zoom.
    await page.keyboard.press("Shift+F");
    await waitForTargetZ(35, 45);
    await page
      .getByRole("button", { name: "Select bottom-block", exact: true })
      .click();
    const beforePivot = await getState();
    // In Front + Fit view, top-block is centered horizontally in the upper third.
    let pivotedTop = false;
    await page.keyboard.down("Alt");
    for (const frac of [0.16, 0.2, 0.24, 0.28, 0.32]) {
      await page.mouse.click(cx, canvas.y + canvas.height * frac);
      try {
        await expect
          .poll(async () => (await getState()).camera.target[2], {
            timeout: 2500,
          })
          .toBeGreaterThan(65);
        const afterPivot = await getState();
        expect(afterPivot.camera.zoom).toBeCloseTo(beforePivot.camera.zoom, 2);
        expect(afterPivot.selected).toEqual(beforePivot.selected);
        pivotedTop = true;
        break;
      } catch {
        // Try next vertical probe in case block sits slightly higher/lower.
      }
    }
    await page.keyboard.up("Alt");
    expect(pivotedTop).toBe(true);

    // Middle-click on bottom-block re-pivots back near z=0 without changing selection.
    await page.keyboard.press("Shift+F");
    await waitForTargetZ(35, 45);
    const beforeMidPivot = await getState();
    let pivotedBottom = false;
    for (const frac of [0.84, 0.8, 0.76, 0.72, 0.68]) {
      await page.mouse.click(cx, canvas.y + canvas.height * frac, {
        button: "middle",
      });
      try {
        await expect
          .poll(async () => (await getState()).camera.target[2], {
            timeout: 2500,
          })
          .toBeLessThan(15);
        const afterMidPivot = await getState();
        expect(afterMidPivot.camera.zoom).toBeCloseTo(
          beforeMidPivot.camera.zoom,
          2,
        );
        expect(afterMidPivot.selected).toEqual(beforeMidPivot.selected);
        pivotedBottom = true;
        break;
      } catch {
        // Try next vertical probe.
      }
    }
    expect(pivotedBottom).toBe(true);

    // 6. Viewport double-click on empty background fits all visible objects.
    await page.keyboard.press("f");
    await waitForTargetZ(-5, 5);
    await page.mouse.dblclick(canvas.x + 20, canvas.y + 20);
    await waitForTargetZ(35, 45);

    // 6. Shift-click multi-select / measure pair still works.
    await page
      .getByRole("button", { name: "Select top-block", exact: true })
      .click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("measurement-result")).toContainText(
      "64.000",
    );

    expect(errors).toEqual([]);
  } finally {
    await client.close().catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
