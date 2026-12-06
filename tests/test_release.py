"""Release invariants and installer behavior without network or a real install."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import os
from pathlib import Path
import py_compile
import subprocess
import sys
import tarfile
import zipfile

import pytest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("release_metadata", ROOT / "scripts/release_metadata.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


def test_incomplete_release_is_never_checksummed(tmp_path):
    (tmp_path / "CadKit-0.2.0-macos-arm64.zip").write_bytes(b"installer")
    with pytest.raises(ValueError, match="Release incomplete"):
        release.prepare_assets(tmp_path, "0.2.0")
    assert not (tmp_path / "SHA256SUMS").exists()


def test_all_installer_checksums_cover_actual_content(tmp_path):
    names = [f"CadKit-0.2.0-macos-arm64.{extension}" for extension in ("dmg", "zip")]
    names += [f"CadKit-0.2.0-linux-{arch}.tar.gz" for arch in ("arm64", "x64")]
    names += ["cadkit_py-0.2.0-py3-none-any.whl",
              "cadkit_py-0.2.0.tar.gz", "cadkit-skill-0.2.0.zip"]
    for name in names:
        (tmp_path / name).write_bytes(name.encode())
    release.prepare_assets(tmp_path, "0.2.0")
    lines = (tmp_path / "SHA256SUMS").read_text().splitlines()
    assert len(lines) == len(names)
    for line in lines:
        digest, name = line.split("  ")
        assert digest == hashlib.sha256((tmp_path / name).read_bytes()).hexdigest()


def test_bump_and_set_version_updates_both_manifests(tmp_path, monkeypatch):
    (tmp_path / "desktop").mkdir()
    (tmp_path / "pyproject.toml").write_text('[project]\nname = "cadkit-py"\nversion = "0.8.1"\n')
    (tmp_path / "desktop/package.json").write_text('{"name": "@cadkit/desktop", "version": "0.8.1"}\n')
    monkeypatch.setattr(release, "ROOT", tmp_path)
    assert release.bump_version("0.8.1", "patch") == "0.8.2"
    assert release.bump_version("0.8.1", "minor") == "0.9.0"
    assert release.bump_version("0.8.1", "major") == "1.0.0"
    assert release.set_version("0.9.0") == "0.9.0"
    assert release.version() == "0.9.0"


def test_detect_bump_from_conventional_commits():
    assert release.detect_bump(["chore: tidy workflows", "docs: update readme"]) is None
    assert release.detect_bump(["chore(release): v0.8.2", "ci: shard tests"]) is None
    assert release.detect_bump(["Plain non-conventional commit"]) is None
    assert release.detect_bump(["fix: resolve pan offset"]) == "patch"
    assert release.detect_bump(["perf(viewer): cache meshes"]) == "patch"
    assert release.detect_bump(["revert: restore old shortcut"]) == "patch"
    assert release.detect_bump(["fix: minor bug", "feat(ui): add context panel"]) == "minor"
    assert release.detect_bump(["feat!: drop legacy api"]) == "major"
    assert release.detect_bump(["feat: ok", "fix(core): change\n\nBREAKING CHANGE: removed foo"]) == "major"


def test_detect_git_bump_scans_commits_since_latest_tag(tmp_path):
    git = lambda *args: subprocess.run(
        ["git", *args],
        cwd=tmp_path,
        check=True,
        capture_output=True,
        text=True,
        env={
            **os.environ,
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.com",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.com",
        },
    )
    git("init")
    (tmp_path / "a.txt").write_text("1")
    git("add", "a.txt")
    git("commit", "-m", "feat: initial")
    git("tag", "v0.1.0")
    assert release.detect_git_bump(tmp_path) is None
    (tmp_path / "a.txt").write_text("2")
    git("add", "a.txt")
    git("commit", "-m", "docs: add guide")
    assert release.detect_git_bump(tmp_path) is None
    (tmp_path / "a.txt").write_text("3")
    git("add", "a.txt")
    git("commit", "-m", "fix(desktop): prevent camera clip")
    assert release.detect_git_bump(tmp_path) == "patch"
    (tmp_path / "a.txt").write_text("4")
    git("add", "a.txt")
    git("commit", "-m", "feat: add measure hud")
    assert release.detect_git_bump(tmp_path) == "minor"


def test_release_tag_must_match_packages():
    result = subprocess.run([sys.executable, str(ROOT / "scripts/release_metadata.py"),
                             "--tag", "v999.0.0"], capture_output=True, text=True)
    assert result.returncode != 0
    assert "Tag must be" in result.stderr


def test_skill_archive_keeps_example_sources_without_interpreter_caches(tmp_path, monkeypatch):
    root = tmp_path / "source"
    example = root / "skill/references/examples/model.py"
    example.parent.mkdir(parents=True)
    example.write_text("DIMENSION = 10\n")
    (root / "skill/SKILL.md").write_text("# Skill\n")
    py_compile.compile(str(example), doraise=True)
    monkeypatch.setattr(release, "ROOT", root)
    output = tmp_path / "dist"
    release.skill_archive(output, "0.3.0")
    with zipfile.ZipFile(output / "cadkit-skill-0.3.0.zip") as archive:
        assert set(archive.namelist()) == {
            "cadkit/SKILL.md", "cadkit/references/examples/model.py",
        }


@pytest.fixture
def mac_installer(tmp_path):
    if os.name == "nt":
        pytest.skip("The macOS installer requires POSIX tools")
    tools = tmp_path / "bin"
    tools.mkdir()
    archive = tmp_path / "archive"
    archive.write_bytes(b"downloaded-release-fixture")
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    checksums = tmp_path / "checksums"
    checksums.write_text(f"{digest}  CadKit-0.2.0-macos-arm64.zip\n")
    fake = {
        "shasum": f"#!{sys.executable}\nimport hashlib, pathlib, sys\np = pathlib.Path(sys.argv[-1]); print(hashlib.sha256(p.read_bytes()).hexdigest(), ' ', p)\n",
        "uname": '#!/bin/sh\nif [ "$1" = -s ]; then echo "${TEST_OS:-Darwin}"; else echo arm64; fi\n',
        "curl": '''#!/bin/sh
output=
url=
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) output=$2; shift ;;
    https://*) url=$1 ;;
  esac
  shift
done
case "$url" in
  */releases/latest) printf '{\\n  "tag_name": "v0.2.0"\\n}\\n' ;;
  */SHA256SUMS) cp "$TEST_CHECKSUMS" "$output" ;;
  *.zip|*.tar.gz) cp "$TEST_ARCHIVE" "$output" ;;
  *) exit 22 ;;
esac
''',
        "ditto": '''#!/bin/sh
if [ "$1" = -x ]; then
  mkdir -p "$4/CadKit.app/Contents/MacOS"
  printf '#!/bin/sh\\nexit 0\\n' > "$4/CadKit.app/Contents/MacOS/CadKit"
  chmod +x "$4/CadKit.app/Contents/MacOS/CadKit"
else
  cp -R "$1" "$2"
fi
''',
    }
    for name, contents in fake.items():
        target = tools / name
        target.write_text(contents)
        target.chmod(0o755)
    env = {**os.environ, "PATH": str(tools) + os.pathsep + os.environ["PATH"],
           "CADKIT_INSTALL_DIR": str(tmp_path / "Applications with spaces"),
           "HOME": str(tmp_path / "home"), "XDG_DATA_HOME": str(tmp_path / "data"),
           "CADKIT_BIN_DIR": str(tmp_path / "launchers"),
           "TEST_ARCHIVE": str(archive), "TEST_CHECKSUMS": str(checksums)}
    env.pop("CADKIT_VERSION", None)
    env.pop("CADKIT_REPOSITORY", None)
    return env, checksums


def run_installer(env):
    # stdin invocation exercises the published curl | sh installation mode.
    return subprocess.run(["sh"], input=(ROOT / "scripts/install.sh").read_text(),
                          env=env, capture_output=True, text=True)


def test_mac_installer_downloads_checks_and_replaces(mac_installer):
    env, _ = mac_installer
    destination = Path(env["CADKIT_INSTALL_DIR"]) / "CadKit.app"
    destination.mkdir(parents=True)
    (destination / "old-build").write_text("old")
    result = run_installer(env)
    assert result.returncode == 0, result.stderr
    assert (destination / "Contents/MacOS/CadKit").is_file()
    assert not (destination / "old-build").exists()
    assert not list(destination.parent.glob(".cadkit-install.*"))


def test_bad_checksum_preserves_existing_app(mac_installer):
    env, checksums = mac_installer
    checksums.write_text("0" * 64 + "  CadKit-0.2.0-macos-arm64.zip\n")
    destination = Path(env["CADKIT_INSTALL_DIR"]) / "CadKit.app"
    destination.mkdir(parents=True)
    old = destination / "old-build"
    old.write_text("keep me")
    result = run_installer(env)
    assert result.returncode != 0
    assert "Checksum verification failed" in result.stderr
    assert old.read_text() == "keep me"


def test_unsupported_os_is_explicit(mac_installer):
    env, _ = mac_installer
    result = run_installer({**env, "TEST_OS": "FreeBSD"})
    assert result.returncode != 0
    assert "This installer supports macOS and Linux" in result.stderr
    assert not Path(env["CADKIT_INSTALL_DIR"]).exists()


def test_untrusted_version_is_rejected(mac_installer):
    env, _ = mac_installer
    result = run_installer({**env, "CADKIT_VERSION": "../../invalid"})
    assert result.returncode != 0
    assert "Invalid release version" in result.stderr


def test_linux_archive_install_and_launcher(mac_installer, tmp_path):
    env, checksums = mac_installer
    archive_path = Path(env["TEST_ARCHIVE"])
    with tarfile.open(archive_path, "w:gz") as archive:
        content = b"#!/bin/sh\nexit 0\n"
        executable = tarfile.TarInfo("CadKit-0.2.0-linux-arm64/cadkit-desktop")
        executable.mode, executable.size = 0o755, len(content)
        archive.addfile(executable, io.BytesIO(content))
    digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
    checksums.write_text(f"{digest}  CadKit-0.2.0-linux-arm64.tar.gz\n")
    result = run_installer({**env, "TEST_OS": "Linux"})
    assert result.returncode == 0, result.stderr
    binary = Path(env["CADKIT_INSTALL_DIR"]) / "cadkit-desktop"
    launcher = Path(env["CADKIT_BIN_DIR"]) / "cadkit-desktop"
    assert binary.is_file() and os.access(binary, os.X_OK)
    assert launcher.is_symlink() and launcher.resolve() == binary.resolve()
    desktop = Path(env["XDG_DATA_HOME"]) / "applications/cadkit.desktop"
    assert f'Exec="{binary}"' in desktop.read_text()
    assert not list(binary.parent.parent.glob(".cadkit-install.*"))


def test_linux_refuses_unrelated_directory(mac_installer):
    env, _ = mac_installer
    destination = Path(env["CADKIT_INSTALL_DIR"])
    destination.mkdir()
    marker = destination / "user-document"
    marker.write_text("keep")
    result = run_installer({**env, "TEST_OS": "Linux"})
    assert result.returncode != 0
    assert "not a CadKit installation" in result.stderr
    assert marker.read_text() == "keep"
