"""Exercise the public design contract and private native cache boundary together."""

from dataclasses import dataclass
from hashlib import sha256
import json
import math
from pathlib import Path
from zipfile import ZipFile

import cadquery as cq
import pytest

import cadkit as ck
from cadkit.design.inputs import trial
from cadkit.desktop import Session
from cadkit.geometry_cache import GeometryCache
from cadkit.incremental import checkpoint

calls = []


@dataclass(frozen=True, kw_only=True)
class Size(ck.Dimensions):
    width: float = ck.input(24, gt=16, unit="mm")
    hole: float = ck.input(3, gt=0)
    position: int = ck.input(32)
    flip: bool = ck.input(False)
    material: str = ck.input("PLA")

    def validate(self):
        if self.hole > self.width / 3:
            raise ValueError("Hole too large")


def blank(width):
    calls.append(width)
    return cq.Solid.makeBox(width, 12, 5)


def fixture(*, base, lid, opaque=False, finalize=None):
    assembly = ck.Assembly("fixture")
    for label, size, x in (("base", base, 0), ("lid", lid, lid.position)):
        features = [
            ("datum", ck.Hole(2, 5, at=ck.Frame((4, 6, 0)), through=True)),
            ("mount", ck.Hole(size.hole, 5, at=ck.Frame((12, 6, 0)), through=True)),
        ]
        part = ck.Part(
            label,
            (lambda: blank(size.width)) if opaque else ck.recipe(blank, size.width),
            ck.FDM(size.material),
            features=dict(reversed(features) if size.flip else features),
            finalize=finalize,
        )
        assembly.fix(assembly.add(label, part), at=ck.Frame((x, 0, 0)))
        if label == "base":
            assembly.fix(assembly.add("repeat", part), at=ck.Frame((0, 18, 0)))
    return assembly.as_project()


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    source = tmp_path / "src"
    source.mkdir()
    (source / "project.py").write_text("# source")
    (source / "sizes.cadkit.json").write_text("{}")
    monkeypatch.chdir(source)
    monkeypatch.setattr("cadkit.geometry_cache._source_roots", lambda: [str(source)])
    calls.clear()
    return tmp_path / "cache"


def project(**options):
    return ck.design_project(
        lambda **dims: fixture(**dims, **options), "sizes.cadkit.json", base=Size(), lid=Size()
    )


def alternative(source, **values):
    binding = source._binding.describe()
    return trial(source, dict(file=binding["file"], sha=binding["sha"], values=values))


def prepare(root, model, *, preview=False):
    cache = GeometryCache(root, runtime="test")
    cache.prepare("project:PROJECT", model, read_only=preview)
    return Session(model, geometry_cache=cache)


def validate_against_clean(worker):
    actual = worker.scene()
    clean = Session(worker.project).scene()
    for a, b in zip(actual["components"], clean["components"], strict=True):
        assert a["id"] == b["id"]
        assert a["geometry_hash"] == b["geometry_hash"]
        assert a["volume_mm3"] == pytest.approx(b["volume_mm3"])
        assert a["metadata"] == b["metadata"]
    return actual


def snapshot(root):
    return {
        p: (p.stat().st_mtime_ns, sha256(p.read_bytes()).digest())
        for p in root.rglob("*")
        if p.is_file()
    }


def test_two_scopes_planning_and_isolated_feature_restart(workspace, monkeypatch):
    source = project()
    live = prepare(workspace, source)
    live.scene()
    assert len(calls) == 2
    assert live.geometry_cache.stats["checkpoints_saved"] == 4
    saved = snapshot(workspace)
    active = live.design_inputs(live.revision)["files"][0]
    assert active["typed"] and active["dimensions"][0]["limits"] == {"gt": 16}
    left = prepare(workspace, alternative(source, **{"base.hole": 4}), preview=True)
    right = prepare(workspace, alternative(source, **{"lid.position": 45}), preview=True)
    assert left.design_plan()["definitions"]["/fixture/base"]["resume_at"] == "mount"
    assert all(v["action"] == "reuse" for v in right.design_plan()["definitions"].values())
    assert len(calls) == 2
    applied = []
    original = ck.Hole.apply

    def track(self, body):
        applied.append(self.diameter)
        return original(self, body)

    monkeypatch.setattr(ck.Hole, "apply", track)
    left.scene()
    right.scene()
    assert applied == [4]
    assert len(calls) == 2
    assert left.geometry_cache.stats["checkpoints_used"] == 1
    assert right.geometry_cache.stats["hits"] == 2
    assert left.geometry_cache.stats["writes"] == 0
    assert snapshot(workspace) == saved
    assert Path("sizes.cadkit.json").read_text() == "{}"
    validate_against_clean(left)
    validate_against_clean(right)
    assert live.scene()["components"][0]["volume_mm3"] > left.scene()["components"][0]["volume_mm3"]


def test_accepted_edits_carry_unchanged_prefixes_across_reopens(workspace):
    prepare(workspace, project()).scene()

    def update(values):
        Path("sizes.cadkit.json").write_text(json.dumps(values))
        session = prepare(workspace, project())
        validate_against_clean(session)
        return session.geometry_cache.stats

    width = update({"lid.width": 25})
    assert width["hits"] == 1 and width["checkpoints_used"] == 0
    hole = update({"lid.width": 25, "base.hole": 4})
    assert hole["hits"] == 1 and hole["checkpoints_used"] == 1
    order = update({"lid.width": 25, "base.hole": 4, "base.flip": True})
    assert order["decisions"]["/fixture/base"]["resume_at"] == "mount"
    warm = prepare(workspace, project())
    warm.scene()
    assert warm.geometry_cache.stats["status"] == "warm"


@pytest.mark.parametrize("options", [{"opaque": True}, {"finalize": lambda x: x}])
def test_opaque_callbacks_rebuild(workspace, options):
    source = project(**options)
    prepare(workspace, source).scene()
    worker = prepare(workspace, alternative(source, **{"lid.width": 28}), preview=True)
    assert all(v["action"] == "build" for v in worker.design_plan()["definitions"].values())
    validate_against_clean(worker)
    assert worker.geometry_cache.stats["hits"] == 0


def test_declared_assets_variants_source_and_stale_review(workspace):
    asset = Path("supplier.txt")
    asset.write_text("a")
    variants = ck.Variants(project, dependencies=(str(asset),))
    source = variants.project()
    live = prepare(workspace, source)
    live.scene()
    candidate = alternative(source, **{"base.hole": 4})
    assert candidate.describe()["dependencies"] == [
        "supplier.txt",
        str(Path("sizes.cadkit.json").resolve()),
    ]
    asset.write_text("b")
    with pytest.raises(ValueError, match="sources changed"):
        live.verify_design(live.revision)
    changed = prepare(workspace, candidate, preview=True)
    assert all(v["action"] == "build" for v in changed.design_plan()["definitions"].values())
    changed.scene()
    assert changed.geometry_cache.stats["checkpoints_used"] == 0
    asset.write_text("a")
    Path("project.py").write_text("changed")
    code = prepare(workspace, candidate, preview=True)
    assert all(v["action"] == "build" for v in code.design_plan()["definitions"].values())
    code.geometry_cache.close()
    Path("sizes.cadkit.json").write_text('{"base.width":26}')
    with pytest.raises(ValueError, match="changed"):
        alternative(source, **{"base.width": 25})


def test_corrupt_prefix_falls_back_to_builder(workspace):
    source = project()
    live = prepare(workspace, source)
    live.scene()
    path = live.geometry_cache.path
    with ZipFile(path) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    files[sha256(checkpoint("/fixture/base", 1).encode()).hexdigest() + ".brep"] = b"bad"
    with ZipFile(path, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    worker = prepare(workspace, alternative(source, **{"base.hole": 4}), preview=True)
    validate_against_clean(worker)
    assert worker.geometry_cache.stats["corruptions"] == 1
    assert worker.geometry_cache.stats["decisions"]["/fixture/base"]["reason"] == "invalid checkpoint"


@pytest.mark.parametrize(
    "values",
    [
        {"x": 1},
        {"base.flip": 1},
        {"lid.position": 2.2},
        {"base.hole": 9},
        {"base.width": -1},
        {"lid.material": True},
    ],
)
def test_validation_precedes_build(workspace, values):
    with pytest.raises((TypeError, ValueError)):
        alternative(project(), **values)
    assert not calls
    assert not workspace.exists()


def test_reject_ambiguous_files_and_opaque_recipe_arguments(workspace):
    Path("sizes.cadkit.json").write_text('{"base.hole":2,"base.hole":3}')
    with pytest.raises(ValueError, match="Duplicate"):
        project()
    with pytest.raises(TypeError):
        ck.recipe(lambda: blank(3))
    with pytest.raises(TypeError):
        ck.recipe(blank, [1, 2])


def test_insert_entry_restarts_at_pocket_and_retains_blind_floor(workspace):
    @dataclass(frozen=True, kw_only=True)
    class Insert(ck.Dimensions):
        entry: float = ck.input(4.3, gt=4.1)

    def receiver(*, insert):
        pocket = ck.InsertPocket(4.1, 4, entry=ck.Counterbore(insert.entry, 0.6))
        body = ck.Part(
            "receiver",
            ck.recipe(blank, 24),
            ck.FDM("PETG"),
            features={"pilot": pocket.feature(at=ck.Frame((5, 6, 0)))},
        )
        assembly = ck.Assembly("holder")
        assembly.fix(assembly.add("receiver", body))
        return assembly.as_project()

    source = ck.design_project(receiver, "sizes.cadkit.json", insert=Insert())
    live = prepare(workspace, source)
    original = live.scene()["components"][0]["volume_mm3"]
    worker = prepare(workspace, alternative(source, **{"insert.entry": 4.5}), preview=True)
    assert worker.design_plan()["definitions"]["/holder/receiver"]["resume_at"] == "pilot"
    changed = worker.scene()["components"][0]["volume_mm3"]
    assert len(calls) == 1

    assert original - changed == pytest.approx(math.pi / 4 * (4.5**2 - 4.3**2) * 0.6)
    validate_against_clean(worker)


def test_cancelled_or_failed_feature_edit_never_replaces_parent(workspace):
    live = prepare(workspace, project())
    live.scene()
    saved = snapshot(workspace)
    cancelled = prepare(workspace, alternative(live.project, **{"base.hole": 4}), preview=True)
    cancelled.design_plan()
    cancelled.geometry_cache.close()
    assert saved == snapshot(workspace)
    Path("sizes.cadkit.json").write_text('{"base.width":36,"base.hole":11}')

    def fail(_):
        raise ValueError("finish failed")

    bad = prepare(workspace, project(finalize=fail))
    with pytest.raises(ValueError, match="finish failed"):
        bad.scene()
    assert saved == snapshot(workspace)
