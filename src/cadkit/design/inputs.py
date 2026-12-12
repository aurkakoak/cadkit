"""Explicit, scoped bindings for design trials and their reviewed values."""

from contextvars import ContextVar
from copy import copy
from dataclasses import dataclass, replace
from hashlib import sha256
import json
from pathlib import Path

from .dimensions import Dimensions, _input_fields

_overlay = ContextVar("cadkit_design_overlay", default=None)


def _unique(items):
    values = dict(items)
    if len(values) != len(items):
        raise ValueError("Duplicate design input")
    return values


@dataclass(frozen=True)
class _Binding:
    path: Path
    sha: str
    values: dict
    dimensions: list
    factory: object
    scopes: dict

    def describe(self):
        return dict(
            file=self.path.relative_to(Path.cwd().resolve()).as_posix(),
            sha=self.sha,
            typed=True,
            dimensions=self.dimensions,
            values=self.values,
        )


def design_project(factory, file, /, **scopes):
    """Build a Project with named Dimensions instances and a JSON override file.

    The factory receives one keyword argument per scope. The existing
    *.cadkit.json file contains a flat object keyed by scope.field. Use a
    module-relative path to keep CLI, exports and desktop builds in sync.
    """
    from .assembly import Project

    path = Path(file).absolute()
    if path.resolve() != path or not path.name.endswith(".cadkit.json") or not path.is_file():
        raise ValueError("Expected an existing, local *.cadkit.json file")
    if path.stat().st_size > 512000:
        raise ValueError("Design input file too large")
    source = path.read_bytes()
    digest = sha256(source).hexdigest()
    values = json.loads(source.decode("utf-8"), object_pairs_hook=_unique)
    if not isinstance(values, dict) or not scopes:
        raise ValueError("Expected scoped Dimensions and a design input object")
    overlay = _overlay.get()
    if overlay is not None and overlay["path"] == path:
        if digest != overlay["sha"]:
            raise ValueError("Design inputs changed. Rebuild before comparing.")
        values.update(overlay["values"])
    bound, dimensions = {}, []
    pending = set(values)
    for name, default in scopes.items():
        if not name.isidentifier() or not isinstance(default, Dimensions):
            raise ValueError("Design scopes must name Dimensions instances")
        changes = {}
        members = _input_fields(type(default))
        for field, _, annotation in members:
            key = f"{name}.{field.name}"
            if key in values:
                value = values[key]
                changes[field.name] = (
                    float(value) if annotation is float and type(value) is int else value
                )
                pending.remove(key)
        instance = bound[name] = replace(default, **changes)
        for field, spec, annotation in members:
            value = getattr(instance, field.name)
            if type(value) is int and abs(value) > 2**53 - 1:
                raise ValueError("Design integer exceeds desktop precision")
            dimensions.append(
                dict(
                    name=f"{name}.{field.name}",
                    value=value,
                    type=annotation.__name__,
                    unit=spec.unit,
                    description=spec.description,
                    limits=dict(spec.limits),
                )
            )
    if pending:
        raise ValueError(f"Unknown design input: {min(pending)}")
    project = factory(**bound)
    if not isinstance(project, Project) or hasattr(project, "_binding"):
        raise ValueError("Design factory must return an unbound Assembly project")
    project = copy(project)
    project._binding = _Binding(path, digest, values, dimensions, factory, scopes)
    return project


def trial(project, request):
    binding = getattr(project, "_binding", None)
    if not binding or request["file"] != binding.describe()["file"]:
        raise ValueError("Unknown design input file")
    values = request["values"]
    if not isinstance(values, dict) or not 1 <= len(values) <= 32:
        raise ValueError("Change 1–32 design inputs")
    token = _overlay.set(dict(path=binding.path, sha=request["sha"], values=values))
    try:
        if hasattr(project, "_variants"):
            result = project._variants.project(**project.variant_selection)
        else:
            result = design_project(binding.factory, binding.path, **binding.scopes)
    finally:
        _overlay.reset(token)
    selected = getattr(result, "_binding", None)
    if (
        not selected
        or selected.path != binding.path
        or selected.sha != request["sha"]
        or selected.values != {**binding.values, **values}
    ):
        raise ValueError("Trial did not bind the selected inputs")
    return result
