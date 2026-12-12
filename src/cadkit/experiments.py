"""Discover editable Python literals and load one experimental module in memory."""

import ast
import hashlib
import importlib.abc
import importlib.machinery
import math
from pathlib import Path
import sys


def dimensions(source):
    """Offsets are UTF-8 bytes. Only isolated module-level literals qualify."""
    lines = source.splitlines(keepends=True)
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line))
    tree = ast.parse(source.decode("utf8"))
    records = {}
    for node in tree.body:
        if isinstance(node, ast.AnnAssign):
            target = node.target
        elif isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
        else:
            continue
        if not isinstance(target, ast.Name) or not target.id.isupper() or target.id.startswith("_"):
            continue
        value = node.value
        name = target.id
        if name in records:
            records[name] = None
            continue
        records[name] = None
        if not isinstance(value, (ast.Constant, ast.UnaryOp)) or value.lineno != value.end_lineno:
            continue
        try:
            number = ast.literal_eval(value)
        except (ValueError, TypeError):
            continue
        if type(number) not in (int, float) or abs(number) > 1e12 or not math.isfinite(number):
            continue
        start = starts[value.lineno - 1]
        records[name] = dict(
            name=name,
            line=value.lineno,
            value=number,
            start=start + value.col_offset,
            end=start + value.end_col_offset,
        )
    return [v for v in records.values() if v]


def inputs():
    root = Path.cwd().resolve()
    files = {}
    for name, module in tuple(sys.modules.items()):
        if name == "cadkit" or name.startswith("cadkit."):
            continue
        filename = getattr(module, "__file__", None)
        if not filename or not filename.endswith(".py"):
            continue
        file = Path(filename).resolve()
        if not file.is_relative_to(root) or file in files:
            continue
        relative = file.relative_to(root)
        if any(
            part.startswith(".") or part in ("build", "dist", "node_modules")
            for part in relative.parts
        ):
            continue
        try:
            if file.stat().st_size > 2_000_000:
                continue
            source = file.read_bytes()
            params = [
                p
                for p in dimensions(source)
                if type(vars(module).get(p["name"])) in (int, float)
                and vars(module)[p["name"]] == p["value"]
            ]
        except (OSError, SyntaxError, UnicodeError):
            continue
        if params:
            files[file] = {
                "file": relative.as_posix(),
                "sha": hashlib.sha256(source).hexdigest(),
                "dimensions": params,
            }
    return list(files.values())


class Experiment(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Bypass .pyc and never write experimental code to project or cache."""

    def __init__(self, file, sha, edits):
        self.file = (Path.cwd() / file).resolve()
        if not self.file.is_relative_to(Path.cwd()) or self.file.suffix != ".py":
            raise ValueError("Expected a project module")
        source = self.file.read_bytes()
        if hashlib.sha256(source).hexdigest() != sha:
            raise ValueError("Project changed. Rebuild before comparing.")
        allowed = {(p["start"], p["end"]) for p in dimensions(source)}
        for start, end, replacement in sorted(edits, reverse=True):
            if (start, end) not in allowed or type(ast.literal_eval(replacement)) not in (
                int,
                float,
            ):
                raise ValueError("Expected a numeric design input")
            allowed.remove((start, end))
            source = source[:start] + replacement.encode("ascii") + source[end:]
        self.code = compile(source, str(self.file), "exec")
        self.loaded = False

    def find_spec(self, fullname, path, target=None):
        spec = importlib.machinery.PathFinder.find_spec(fullname, path)
        if spec and spec.origin and Path(spec.origin).resolve() == self.file:
            spec.loader = self
            return spec
        return None

    def exec_module(self, module):
        exec(self.code, vars(module))
        self.loaded = True
