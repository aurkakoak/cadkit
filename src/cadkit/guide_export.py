"""Portable, paginated assembly guides with native hidden-line SVG drawings."""
from __future__ import annotations

from html import escape
import json
from pathlib import Path
import re

import cadquery as cq
from cadquery.occ_impl.exporters.svg import getSVG

from .design.frames import Frame
from .geometry import Mesh
from .mechanics import component_index

VIEWS = {"iso": (1, -1, 1), "front": (0, -1, 0), "rear": (0, 1, 0),
         "left": (-1, 0, 0), "right": (1, 0, 0), "top": (0, 0, 1), "bottom": (0, 0, -1)}


def hardware_label(spec):
    size = spec["size"]
    if spec["length_mm"] is not None:
        size += f" × {spec['length_mm']:g} mm"
    return f"{size} · {spec['kind'].replace('_', ' ')} · {spec['standard']}"


def export_guide(project, guide_id, output_dir, *, assembly=None, revision=None):
    guides = project.guide_descriptions() if hasattr(project, "guide_descriptions") else []
    matches = [g for g in guides if g["id"] == guide_id]
    if len(matches) != 1:
        raise ValueError(f"Unknown assembly guide: {guide_id}")
    guide = matches[0]
    assembly = assembly if assembly is not None else project.get_assembly()
    index = component_index(assembly)
    used = set().union(*(s["visible"] for s in guide["steps"]))
    if used - index.keys():
        raise ValueError("Guide references components absent from this assembly")
    meshes = [index[i].name for i in used if isinstance(index[i].model, Mesh)]
    if meshes:
        raise ValueError("Guide line drawings require native geometry: " + ", ".join(meshes))
    directory = Path(output_dir).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    inverse = Frame(**guide["frame"]).location.inverse
    models = {i: index[i].model.moved(inverse) for i in used}

    def svg(ids, view, width=800):
        if not ids:
            return ""
        normal = cq.Vector(*VIEWS[view]).normalized()
        up = cq.Vector(0, 1, 0) if view in {"top", "bottom"} else cq.Vector(0, 0, 1)
        # OCCT's automatic projection basis can roll an isometric drawing.
        # Project in an explicit screen frame so printed views match the UI.
        screen = cq.Plane((0, 0, 0), xDir=up.cross(normal).normalized(), normal=normal).location.inverse
        drawing = getSVG(cq.Compound.makeCompound([models[i].moved(screen) for i in ids]), {
            "width": width, "height": None, "marginLeft": width * .05, "marginTop": width * .04,
            "projectionDir": (0, 0, 1), "showAxes": False, "showHidden": False,
        })
        # Self-contained HTML and standalone SVG use the same vector paths.
        drawing = drawing[drawing.index("<svg"):]
        height = re.search(r'height="([\d.]+)"', drawing).group(1)
        # CadQuery emits a fixed pixel viewport. A viewBox is essential when
        # CSS scales the page and the smaller incoming-part illustrations.
        return drawing.replace("<svg", f'<svg viewBox="0 0 {width} {height}"', 1)

    def items(values):
        return "<ul>" + "".join(f"<li>{escape(v)}</li>" for v in values) + "</ul>" if values else ""

    title = escape(guide["title"])
    pages = [f'<section class="page cover"><div class="eyebrow">ASSEMBLY GUIDE</div><h1>{title}</h1>'
             f'<p>{len(guide["steps"])} steps · {escape(project.name)} · mm</p>'
             '<h2>Before assembly</h2>' + items(guide["preparation"]) +
             '<h2>Tools</h2>' + items(guide["tools"]) +
             '<p class="note">Illustrations show installed positions or selected details. '
             'They do not certify insertion paths or physical fit. Hardware lists include preinstalled inserts. '
             'Drawings are not to scale.</p></section>']
    manifest = {**guide, "revision": revision, "project": project.name,
                "variant_selection": getattr(project, "variant_selection", {}),
                "drawing_method": "native-hidden-line", "drawings": []}
    for number, step in enumerate(guide["steps"], 1):
        drawing = svg(step["visible"], step["view"])
        filename = f"{number:02d}-{step['id']}.svg"
        (directory / filename).write_text(drawing, encoding="utf-8")
        manifest["drawings"].append({"step": step["id"], "file": filename,
                                     "components": step["visible"]})
        # Individually framed incoming parts remain identifiable even inside a
        # closed shell. Hardware quantities come from the fastening definitions.
        tray = "".join(
            '<figure>' + svg([i], "iso", 180) + f'<figcaption>{escape(index[i].name.replace("_", " "))}</figcaption></figure>'
            for i in step["add"]
        )
        hardware = items([f"{row['quantity']} × {hardware_label(row['spec'])}" for row in step["hardware"]])
        pages.append(
            f'<section class="page"><header><span>{title}</span><span>{number} / {len(guide["steps"])}</span></header>'
            f'<h1>{number:02d} &nbsp; {escape(step["title"])}</h1>'
            f'<p class="instruction">{escape(step["instruction"])}</p>'
            f'<div class="drawing">{drawing}</div><p class="caption">{escape(step["view"])} · '
            f'{"Detail" if step["focus"] else "Assembly"} · Not to scale</p>'
            f'<div class="tray">{tray}</div>{hardware}'
            + ('<h2>Check</h2>' + items(step["checks"]) if step["checks"] else '') + '</section>'
        )
    html = ('<!doctype html><html lang="en"><meta charset="utf-8">'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">'
            '<title>') + title + '</title><style>' + """
      *{box-sizing:border-box}body{font:14px/1.45 system-ui,sans-serif;color:#161b20;margin:0;background:#e8eaec}
      .page{width:210mm;min-height:297mm;margin:16px auto;padding:14mm;background:white;break-after:page}
      .page:last-child{break-after:auto}header{display:flex;justify-content:space-between;border-bottom:1px solid #ccd1d5;padding-bottom:6px;font-size:12px}
      h1{font-size:25px;line-height:1.2;margin:18px 0 12px}h2{font-size:14px;margin:16px 0 6px}
      p{margin:8px 0}.instruction{white-space:pre-line}li{margin:4px 0}ul{padding-left:20px}
      .cover h1{font-size:38px;margin-top:28px}.cover{padding-top:25mm}.eyebrow{font-size:12px;letter-spacing:2px}
      .note,.caption{font-size:11px;color:#59616b}.drawing svg{width:100%;height:auto;max-height:105mm;display:block}
      .tray{display:flex;gap:10px;flex-wrap:wrap;margin:8px 0}figure{margin:0;flex:0 1 130px;text-align:center}
      figure svg{width:100%;height:72px}figcaption{font-size:11px}.print{position:fixed;right:20px;top:20px;padding:10px 18px}
      @page{size:A4;margin:0}@media print{body{background:white}.page{margin:0;min-height:297mm}.print{display:none}}
    """ + '</style><button class="print" onclick="window.print()">Print</button>' + "".join(pages) + '</html>'
    (directory / "index.html").write_text(html, encoding="utf-8")
    (directory / "guide.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return {"directory": str(directory), "html": str(directory / "index.html"),
            "manifest": str(directory / "guide.json"), "steps": len(guide["steps"])}
