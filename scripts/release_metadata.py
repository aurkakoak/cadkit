"""Validate versions and write a complete release asset checksum manifest."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parents[1]

_BUMP_RANK = {None: 0, "patch": 1, "minor": 2, "major": 3}
_BREAKING_HEADER = re.compile(r"^[a-zA-Z]+(?:\([^)]+\))?!:")
_BREAKING_FOOTER = re.compile(r"(?m)^BREAKING[ -]CHANGE:")
_FEAT_HEADER = re.compile(r"^feat(?:\([^)]+\))?:")
_PATCH_HEADER = re.compile(r"^(?:fix|perf|revert)(?:\([^)]+\))?:")


def detect_bump(messages: list[str]) -> str | None:
    """Return the highest semver bump implied by Conventional Commit messages."""
    best: str | None = None
    for message in messages:
        text = message.strip()
        if not text:
            continue
        subject = text.splitlines()[0]
        if _BREAKING_HEADER.match(subject) or _BREAKING_FOOTER.search(text):
            bump: str | None = "major"
        elif _FEAT_HEADER.match(subject):
            bump = "minor"
        elif _PATCH_HEADER.match(subject):
            bump = "patch"
        else:
            bump = None
        if _BUMP_RANK[bump] > _BUMP_RANK[best]:
            best = bump
    return best


def detect_git_bump(repo: Path | None = None, head: str = "HEAD") -> str | None:
    """Inspect commit messages since the latest vX.Y.Z tag reachable from head."""
    cwd = repo or ROOT
    tag = subprocess.run(
        ["git", "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", head],
        cwd=cwd,
        capture_output=True,
        text=True,
    )
    rev_range = f"{tag.stdout.strip()}..{head}" if tag.returncode == 0 and tag.stdout.strip() else head
    log = subprocess.run(
        ["git", "log", "--format=%B%x1e", rev_range],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    )
    messages = [entry for entry in log.stdout.split("\x1e") if entry.strip()]
    return detect_bump(messages)


def version() -> str:
    python = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
    desktop = json.loads((ROOT / "desktop/package.json").read_text())["version"]
    if python != desktop:
        raise ValueError(f"Version mismatch: Python {python}, desktop {desktop}")
    if not re.fullmatch(r"\d+\.\d+\.\d+", python):
        raise ValueError("Release versions must use MAJOR.MINOR.PATCH")
    return python


def bump_version(current: str, part: str) -> str:
    major, minor, patch = (int(piece) for piece in current.split("."))
    if part == "major":
        return f"{major + 1}.0.0"
    if part == "minor":
        return f"{major}.{minor + 1}.0"
    if part == "patch":
        return f"{major}.{minor}.{patch + 1}"
    raise ValueError(f"Unsupported bump kind: {part}")


def set_version(new_version: str) -> str:
    if not re.fullmatch(r"\d+\.\d+\.\d+", new_version):
        raise ValueError("Release versions must use MAJOR.MINOR.PATCH")
    pyproject = ROOT / "pyproject.toml"
    text = pyproject.read_text()
    updated, count = re.subn(
        r'(?m)^version\s*=\s*"[^"]+"',
        f'version = "{new_version}"',
        text,
        count=1,
    )
    if count != 1:
        raise ValueError("Could not update version in pyproject.toml")
    pyproject.write_text(updated)

    package_path = ROOT / "desktop/package.json"
    package = json.loads(package_path.read_text())
    package["version"] = new_version
    package_path.write_text(json.dumps(package, indent=2) + "\n")
    return new_version


def prepare_assets(directory: Path, release_version: str) -> None:
    expected = [f"CadKit-{release_version}-macos-arm64.{extension}" for extension in ("dmg", "zip")]
    expected += [f"CadKit-{release_version}-linux-{arch}.tar.gz" for arch in ("arm64", "x64")]
    expected += [f"cadkit_py-{release_version}-py3-none-any.whl",
                 f"cadkit_py-{release_version}.tar.gz", f"cadkit-skill-{release_version}.zip"]
    missing = [name for name in expected if not (directory / name).is_file()]
    if missing:
        raise ValueError(f"Release incomplete; missing assets: {', '.join(missing)}")
    lines = []
    for name in sorted(expected):
        with (directory / name).open('rb') as asset:
            lines.append(f"{hashlib.file_digest(asset, 'sha256').hexdigest()}  {name}\n")
    (directory / "SHA256SUMS").write_text("".join(lines))


def skill_archive(directory: Path, release_version: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(directory / f"cadkit-skill-{release_version}.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for source in sorted((ROOT / "skill").rglob("*")):
            if (source.is_file() and "__pycache__" not in source.relative_to(ROOT / "skill").parts
                    and source.suffix not in (".pyc", ".pyo")):
                archive.write(source, Path("cadkit") / source.relative_to(ROOT / "skill"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag")
    parser.add_argument("--detect-bump", action="store_true")
    parser.add_argument("--bump", choices=("auto", "patch", "minor", "major"))
    parser.add_argument("--set", dest="set_version")
    parser.add_argument("--checksums", type=Path)
    parser.add_argument("--skill", type=Path)
    args = parser.parse_args()
    if args.bump and args.set_version:
        parser.error("Use either --bump or --set, not both")
    if args.detect_bump:
        print(detect_git_bump() or "none")
        return
    current = version()
    if args.bump == "auto":
        detected = detect_git_bump()
        if detected is None:
            print("none")
            return
        current = set_version(bump_version(current, detected))
    elif args.bump:
        current = set_version(bump_version(current, args.bump))
    elif args.set_version:
        current = set_version(args.set_version)
    if args.tag and args.tag != f"v{current}":
        parser.error(f"Tag must be v{current}, got {args.tag}")
    if args.skill:
        skill_archive(args.skill, current)
    if args.checksums:
        prepare_assets(args.checksums, current)
    print(current)


if __name__ == "__main__":
    main()
