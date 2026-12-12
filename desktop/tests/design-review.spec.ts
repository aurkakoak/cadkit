import { test, expect } from "@playwright/test";
import { launchElectron } from "./electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { BoxGeometry, Group, Mesh } from "three";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { fitOverlay } from "../src/FitPanel";

test("fit preview copies solids without the wide-line edge mesh", () => {
  const solid = new Mesh(new BoxGeometry());
  const edges = new LineSegments2();
  const part = new Group().add(solid, edges);
  const pair = {
    id: "rail",
    kind: "contact" as const,
    gap_mm: 0,
    overlap_mm3: 0,
    bounds: null,
    points: null,
  };
  const overlay = fitOverlay(
    {
      revision: "r",
      author: "Fit",
      ids: ["slide", "rail"],
      envelope_ids: [],
      samples: [{ offset: [3, 0, 0], pairs: [pair] }],
      index: 0,
      worst: 0,
    },
    { slide: part },
    new Set(),
  );
  try {
    expect(overlay.group.children).toHaveLength(1);
    const ghost = overlay.group.children[0] as Mesh;
    expect(ghost.geometry).toBe(solid.geometry);
    expect(ghost.position.x).toBe(3);
    expect(solid.position.x).toBe(0);
  } finally {
    overlay.dispose();
    solid.geometry.dispose();
    solid.material.dispose();
    edges.geometry.dispose();
    edges.material.dispose();
  }
});

test("geometry instructions, saved requirements and independent agent proposals", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-review-"));
  const file = path.join(dir, "project.py");
  const source = `
import cadquery as cq
import cadkit as ck
WIDTH = 12  # preserve comments
DEPTH = 20
holes = ck.Hole(2, 30, ck.Frame((0,0,-15)), ck.PointPattern(((0,-5),(0,5))), through=True)
part = ck.Part('block', lambda: cq.Workplane('XY').box(WIDTH, DEPTH, 30).val(), ck.FDM('PETG'), features={"mount":holes})
assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('left', part))
assembly.fix(assembly.add('right', part), at=ck.Frame((20, 0, 0)))
PROJECT = assembly.as_project()
`;
  await writeFile(file, source);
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
  page.on("pageerror", (e) => errors.push(e.message));
  const clients = ["Fit", "Weight"].map(
    (name) => new Client({ name, version: "1" }),
  );
  const call = async (name: string, args = {}, index = 0) => {
    const result = await clients[index].callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent as any;
  };
  try {
    await expect(page.getByText("Build up to date")).toBeVisible();
    await Promise.all(
      clients.map((c) =>
        c.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [path.resolve("electron/mcp.mjs"), "--project-dir", dir],
          }),
        ),
      ),
    );
    expect((await call("wait_for_build", { waitSeconds: 30 })).ready).toBe(
      true,
    );
    const { revision, components } = await call("get_state");
    const ids = components.map((c: any) => c.id);
    const id = ids[0];
    const faces = await call("query_geometry", {
      id,
      revision,
      kind: "face",
      geometry: "PLANE",
    });
    expect(faces.total).toBe(6);
    await call("camera", { preset: "front", fit: true });
    await page.getByLabel("Selection mode").selectOption("face");
    const canvas = await page.locator(".viewport-host canvas").boundingBox();
    if (!canvas) throw new Error("No canvas");
    for (const ratio of [0.37, 0.32, 0.25, 0.42]) {
      await page.mouse.click(
        canvas.x + canvas.width * ratio,
        canvas.y + canvas.height * 0.5,
      );
      try {
        await expect(page.getByLabel("Geometry selection")).toBeVisible({
          timeout: 1400,
        });
        break;
      } catch {}
    }
    await expect(page.getByLabel("Geometry selection")).toContainText("plane");
    await page
      .getByLabel("Geometry instruction")
      .fill("Extend to the shoulder");
    await page.getByLabel("Share with agents").click();
    const picked = await call("get_state", { summary: true });
    expect(picked.geometrySelection.entities[0].point).toHaveLength(3);
    expect(picked.user.recentActions.at(-1)).toMatchObject({
      type: "geometry_instruction",
      text: "Extend to the shoulder",
    });
    const pair = await call("select_geometry", {
      revision,
      targets: [
        { id, kind: "face", near: [6, 0, 0] },
        { id: ids[1], kind: "face", near: [14, 0, 0] },
      ],
      show: true,
    });
    expect(pair.offset_along_normal_mm).toBeCloseTo(8);
    expect(pair.entities[0]).not.toHaveProperty("outline");
    await expect(page.getByLabel("Geometry selection")).toContainText(
      "Gap 8 mm",
    );
    await call("probe_fit", {
      revision,
      ids,
      show: true,
      travel: [2, 0, 0],
      steps: 2,
    });
    await page.getByRole("button", { name: "Save check" }).click();
    await page.getByLabel("Requirement name").fill("Travel");
    await page.getByLabel("Minimum gap").fill("5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Requirement saved")).toBeVisible();
    const saved = await call("save_requirement", {
      revision,
      rule: { name: "Stock", metric: "max_y", limit: 18, ids: [id] },
    });
    expect(saved.results.map((r: any) => r.status)).toEqual(["pass", "fail"]);
    expect(saved.results[0].rule.travel).toEqual([2, 0, 0]);
    const cylinders = await call("query_geometry", {
      revision,
      id,
      kind: "face",
      geometry: "CYLINDER",
    });
    expect(cylinders.entities).toHaveLength(2);
    await call("select_geometry", {
      revision,
      targets: cylinders.entities.map((e: any) => e.ref),
      show: true,
    });
    await page.getByRole("button", { name: "Save pitch" }).click();
    await page.getByLabel("Pitch name").fill("Mounts");
    await page.getByLabel("Pitch tolerance").fill("0.1");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByLabel("Pitch name")).not.toBeVisible();
    const inputs = await call("design_inputs", { revision });
    expect(inputs.files[0].file).toBe("project.py");
    const [a, b] = await Promise.all([
      call("propose_design", {
        revision,
        name: "Wider",
        file: "project.py",
        values: { WIDTH: 16 },
      }),
      call(
        "propose_design",
        {
          revision,
          name: "Lighter",
          file: "project.py",
          values: { DEPTH: 15 },
        },
        1,
      ),
    ]);
    expect(a.results[0].status).toBe("fail");
    expect(b.results[1].status).toBe("pass");
    expect(b.volume_mm3).toBeCloseTo((12 * 15 - 2 * Math.PI) * 30 * 2);
    expect(b.results[2]).toMatchObject({
      status: "pass",
      rule: { metric: "pitch", tolerance: 0.1 },
    });
    expect(await readFile(file, "utf8")).toBe(source);
    expect((await call("get_state")).revision).toBe(revision);
    await call("compare_proposals", { revision, id: b.id, against: a.id });
    const review = page.getByRole("dialog", { name: "Design review" });
    await expect(review.locator("canvas")).toBeVisible();
    await expect(review).toContainText("Lighter");
    if (process.env.CADKIT_REVIEW_IMAGE)
      await page.screenshot({ path: process.env.CADKIT_REVIEW_IMAGE });
    await review.getByRole("button", { name: "Overlay" }).click();
    await expect(review.locator(".overlay canvas")).toBeVisible();
    await review.getByRole("button", { name: "Combine" }).click();
    await expect(review.locator(".comparison-bar strong")).toContainText(
      "Wider + Lighter",
    );
    await review
      .getByRole("button", { name: "Lighter Weight", exact: true })
      .click();
    await review.getByRole("button", { name: "Apply", exact: true }).click();
    await review.getByRole("button", { name: "Confirm" }).click();
    await expect(review).not.toBeVisible();
    const next = await call("wait_for_build", {
      afterRevision: revision,
      waitSeconds: 30,
    });
    expect(next.ready).toBe(true);
    expect(await readFile(file, "utf8")).toBe(
      source.replace("DEPTH = 20", "DEPTH = 15"),
    );
    const after = await call("get_state");
    expect(after.review.proposals).toHaveLength(0);
    expect(after.review.results[1]).toMatchObject({
      status: "pass",
      before: { status: "fail" },
    });
    expect(after.geometrySelection).toBeNull();
    const removed = await call("remove_requirement", {
      revision: next.revision,
      name: "Travel",
    });
    expect(removed.results).toHaveLength(2);
    await page.getByLabel("Design review", { exact: true }).click();
    await review.getByRole("button", { name: /^Mounts/ }).click();
    await expect(page.getByLabel("Geometry selection")).toContainText(
      "Pitch 10 mm",
    );
    await expect(review).not.toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(clients.map((c) => c.close()));
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("desktop variant proposals preserve live geometry and reload external requirements", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-review-variant-"));
  const source = `
import cadquery as cq
import cadkit as ck
def make():
    assembly=ck.Assembly("fixture")
    size=assembly.variant("size",ck.Variant(("long","short"),default="long",label="Length"))
    block=ck.Part("block", lambda: cq.Workplane("XY").box(30 if size=="long" else 12,10,10),ck.FDM("PLA"))
    assembly.fix(assembly.add("block",block))
    return assembly.as_project()
PROJECT = ck.Variants(make).project()
`;
  await writeFile(path.join(dir, "project.py"), source);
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
  try {
    const page = await app.firstWindow();
    const live = page.getByLabel("Variant Length");
    await expect(live).toHaveValue("long");
    await page.getByRole("button", { name: "Design review" }).click();
    const dialog = page.getByRole("dialog", { name: "Design review" });
    await dialog.getByLabel("Requirement name").fill("Bed");
    await dialog.getByLabel("Limit").fill("18");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.locator(".reading.fail")).toContainText("30 mm");
    const file = path.join(dir, "cadkit-requirements", "project--PROJECT.json");
    const doc = JSON.parse(await readFile(file, "utf8"));
    doc.rules[0].limit = 20;
    await writeFile(file, JSON.stringify(doc));
    await expect(dialog).toContainText("X ≤ 20 mm");
    await dialog.getByRole("button", { name: /Proposals/ }).click();
    await dialog.getByLabel("Proposal name").fill("Short");
    await dialog.getByLabel("Length").selectOption("short");
    await dialog.getByRole("button", { name: "Build", exact: true }).click();
    await expect(dialog.locator(".reading.pass")).toContainText("12 mm");
    await expect(live).toHaveValue("long");
    await dialog.getByRole("button", { name: "Apply" }).click();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(live).toHaveValue("short");
    expect(await readFile(path.join(dir, "project.py"), "utf8")).toBe(source);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("typed concurrent proposals plan, checkpoint, compare and apply independently", async () => {
  test.setTimeout(120000);
  const dir = await mkdtemp(path.join(os.tmpdir(), "cadkit-typed-"));
  const file = "sizes.cadkit.json";
  const source = `
from dataclasses import dataclass
import cadkit as ck
import cadquery as cq

@dataclass(frozen=True,kw_only=True)
class Sizes(ck.Dimensions):
    diameter: float = ck.input(3.0,gt=0,unit="mm")
    offset: int = ck.input(20,gt=0,unit="mm")
    enabled: bool = ck.input(True)
    material: str = ck.input("PLA")

def block():
    return cq.Solid.makeBox(10,10,5)

def make(*,left,right):
    a = ck.Assembly("fixture")
    for key,d,x in [("left",left,0),("right",right,right.offset)]:
        holes = {"pilot":ck.Hole(d.diameter,5,ck.Frame((5,5,0)),through=True)} if d.enabled else {}
        p = ck.Part(key,ck.recipe(block),ck.FDM(d.material),features=holes)
        a.fix(a.add(key,p),at=ck.Frame((x,0,0)))
    return a.as_project()
PROJECT = ck.design_project(make,"sizes.cadkit.json",left=Sizes(),right=Sizes())
`;
  await writeFile(path.join(dir, file), "{}\n");
  await writeFile(path.join(dir, "project.py"), source);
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
  const clients = ["Pilot", "Layout"].map(
    (name) => new Client({ name, version: "1" }),
  );
  const call = async (name: string, args = {}, index = 0) => {
    const result = await clients[index].callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent as any;
  };
  try {
    const page = await app.firstWindow();
    await expect(page.getByText("Build up to date")).toBeVisible({
      timeout: 30000,
    });
    await Promise.all(
      clients.map((c) =>
        c.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [path.resolve("electron/mcp.mjs"), "--project-dir", dir],
          }),
        ),
      ),
    );
    const { revision } = await call("get_state");
    const { files } = await call("design_inputs", { revision });
    expect(files[0]).toMatchObject({ file, typed: true });
    expect(files[0].dimensions[0]).toMatchObject({
      name: "left.diameter",
      type: "float",
      unit: "mm",
      limits: { gt: 0 },
    });
    const pilot = { revision, file, values: { "left.diameter": 4 } };
    const plan = await call("plan_design", pilot);
    expect(plan.resume).toEqual(["/fixture/left"]);
    expect(plan.reuse).toEqual(["/fixture/right"]);
    expect((await call("get_state")).review.proposals).toHaveLength(0);
    const [a, b] = await Promise.all([
      call("propose_design", { ...pilot, name: "Larger" }),
      call(
        "propose_design",
        { revision, file, name: "Spread", values: { "right.offset": 27 } },
        1,
      ),
    ]);
    expect(a.rebuild.resume).toEqual(plan.resume);
    expect(a.rebuild.definitions["/fixture/left"].resume_at).toBe("pilot");
    expect(b.rebuild.reuse).toHaveLength(2);
    expect(b.rebuild.moved).toEqual(["/fixture/right"]);
    expect(await readFile(path.join(dir, file), "utf8")).toBe("{}\n");
    await call("compare_proposals", { revision, id: a.id, against: b.id });
    const dialog = page.getByRole("dialog", { name: "Design review" });
    await expect(dialog).toContainText("1 resume");
    await dialog.getByRole("button", { name: "Combine" }).click();
    await expect(dialog.locator(".comparison-bar strong")).toContainText(
      "Spread + Larger",
      { timeout: 30000 },
    );
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    expect(
      (
        await call("wait_for_build", {
          afterRevision: revision,
          waitSeconds: 30,
        })
      ).ready,
    ).toBe(true);
    expect(JSON.parse(await readFile(path.join(dir, file), "utf8"))).toEqual({
      "left.diameter": 4,
      "right.offset": 27,
    });
    expect(await readFile(path.join(dir, "project.py"), "utf8")).toBe(source);
    expect((await call("get_state")).review.proposals).toHaveLength(0);
    await page.getByLabel("Design review", { exact: true }).click();
    await dialog.getByRole("button", { name: /^Proposals/ }).click();
    await dialog.getByLabel("left.diameter (mm)").fill("3.5");
    await dialog.getByRole("button", { name: "Plan", exact: true }).click();
    await expect(dialog.locator(".rebuild-decisions")).toContainText(
      "1 resume",
    );
    await dialog.getByLabel("left.material").fill("PETG");
    await expect(dialog.locator(".rebuild-decisions")).toHaveCount(0);
    await dialog.getByLabel("right.enabled").selectOption("false");
    await dialog.getByLabel("Proposal name").fill("Solid");
    await dialog.getByRole("button", { name: "Build", exact: true }).click();
    await expect(dialog.locator(".comparison-bar strong")).toHaveText("Solid");
    await expect(dialog).toContainText("true → false");
    expect(JSON.parse(await readFile(path.join(dir, file), "utf8"))).toEqual({
      "left.diameter": 4,
      "right.offset": 27,
    });
  } finally {
    await Promise.all(clients.map((c) => c.close()));
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
