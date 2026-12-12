import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import cadkit
from cadkit.performance import Timings, measure


def test_collectors_restore_outer_scope_after_failure():
    outer, inner = Timings(), Timings()
    with outer.collect():
        with measure("assembly"):
            with pytest.raises(ValueError), inner.collect(), measure("geometry", "broken"):
                raise ValueError("failed build")
            with measure("geometry", "good"):
                pass
    with measure("outside"):
        pass
    assert set(outer.describe()["stages_seconds"]) == {"assembly", "geometry"}
    assert inner.describe()["operations"][0]["name"] == "broken"
    assert outer.describe()["operations"][0]["name"] == "good"


def test_worker_reports_startup_serialization_and_memory_without_polluting_protocol(tmp_path):
    pytest.importorskip("ocp_tessellate")
    (tmp_path / "project.py").write_text("""
import cadquery as cq
import cadkit as ck
part = ck.Part('block', lambda: cq.Workplane('XY').box(1, 2, 3), ck.FDM('PETG'),
               features={'hole': ck.Hole(.2, 1, at=ck.Frame((0, 0, 0)))})
assembly = ck.Assembly('fixture')
assembly.fix(assembly.add('block', part))
PROJECT = assembly.as_project()
""")
    result = subprocess.run(
        [sys.executable, "-m", "cadkit.desktop", "--project", "project:PROJECT"],
        cwd=tmp_path, input='{"id":1,"method":"scene"}\n', text=True,
        capture_output=True, timeout=60,
        env={**os.environ, "CADKIT_OCCT_THREADS": "1",
             "CADKIT_GEOMETRY_CACHE_DIR": str(tmp_path / "geometry-cache"),
             "PYTHONPATH": str(Path(cadkit.__file__).parents[1])},
    )
    assert result.returncode == 0, result.stderr
    lines = result.stdout.splitlines(keepends=True)
    messages = [json.loads(line) for line in lines]
    ready = next(m for m in messages if m.get("event") == "ready")
    assert ready["occt_threads"] == 1
    metrics = next(m for m in messages if m.get("event") == "performance")
    assert metrics["serialize_seconds"] >= 0
    assert metrics["response_bytes"] == len(lines[-1].encode("utf-8"))
    assert metrics["peak_rss_bytes"] is None or metrics["peak_rss_bytes"] > 0
    scene = messages[-1]["result"]
    stages = scene["performance"]["stages_seconds"]
    assert stages["project_load"] > 0
    assert stages["assembly"] >= stages["geometry"] >= stages["feature"] > 0
    output = tmp_path / "benchmark.json"
    benchmark = Path(__file__).resolve().parents[1] / "scripts" / "benchmark_desktop.py"
    measured = subprocess.run(
        [sys.executable, str(benchmark), "--python", sys.executable,
         "--project-dir", str(tmp_path), "--runs", "1", "--threads", "1",
         "--fingerprint", "--output", str(output)],
        capture_output=True, text=True, timeout=60,
        env={**os.environ, "PYTHONPATH": str(Path(cadkit.__file__).parents[1])},
    )
    assert measured.returncode == 0, measured.stderr
    report = json.loads(output.read_text())
    run, = report["runs"]
    assert run["component_count"] == run["unique_native_shapes"] == 1
    assert run["occt_threads"] == 1
    assert run["assembly_threads"] == 1
    assert run["worker_seconds"] > run["stages_seconds"]["scene"]
    assert report["median_worker_seconds"] == run["worker_seconds"]
    assert report["median_seconds_by_cache"] == {"disabled": run["worker_seconds"]}
    assert set(run["fingerprints"]) == {"components", "display"}
    assert all(len(bytes.fromhex(value)) == 32 for value in run["fingerprints"].values())


@pytest.mark.parametrize("value", ["0", "-1", "two"])
def test_worker_rejects_invalid_thread_settings(monkeypatch, value):
    from cadkit.desktop import configure_threads
    monkeypatch.setenv("CADKIT_OCCT_THREADS", value)
    with pytest.raises(ValueError, match="positive integer"):
        configure_threads()


def test_assembly_pool_restores_kernel_even_after_a_failed_build(monkeypatch):
    from cadkit.desktop import _assembly_pool
    calls = []
    monkeypatch.setattr("cadquery.occ_impl.shapes.setThreads", calls.append)
    monkeypatch.delenv("CADKIT_OCCT_THREADS", raising=False)
    with pytest.raises(ValueError), _assembly_pool(10) as count:
        assert count == 2
        raise ValueError("builder failed")
    assert calls == [2, 10]
    monkeypatch.setenv("CADKIT_OCCT_THREADS", "8")
    with _assembly_pool(8) as count:
        assert count == 8
    assert calls == [2, 10]


def test_benchmark_repeats_cold_and_warm_workers_in_independent_caches(tmp_path):
    pytest.importorskip("ocp_tessellate")
    (tmp_path / "project.py").write_text("""
import cadquery as cq
import cadkit as ck
part = ck.Part('shaft', lambda: cq.Solid.makeCylinder(1, 4), ck.FDM('PETG'))
a = ck.Assembly('fixture')
a.fix(a.add(part))
PROJECT = a.as_project()
""")
    benchmark = Path(__file__).resolve().parents[1] / "scripts" / "benchmark_desktop.py"
    measured = subprocess.run(
        [sys.executable, str(benchmark), "--project-dir", str(tmp_path),
         "--fresh-caches", "2", "--runs", "2", "--threads", "1", "--fingerprint"],
        capture_output=True, text=True, timeout=120,
        env={**os.environ, "PYTHONPATH": str(Path(cadkit.__file__).parents[1])},
    )
    assert measured.returncode == 0, measured.stderr
    report = json.loads(measured.stdout)
    runs = report["runs"]
    assert [r["batch"] for r in runs] == [1, 1, 2, 2]
    assert [r["geometry_cache"]["status"] for r in runs] == ["cold", "warm"] * 2
    assert [r["display_cache"]["hits"] for r in runs] == [0, 1, 0, 1]
    assert all(r["fingerprints"] == runs[0]["fingerprints"] for r in runs)
    for status, group in (("cold", runs[::2]), ("warm", runs[1::2])):
        assert report["median_seconds_by_cache"][status] == sum(r["worker_seconds"] for r in group) / 2
