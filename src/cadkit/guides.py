"""Declarative assembly instructions shared by the desktop and print exporter.

Authors describe assembly operations, not animation timelines. Paths are relative
to the assembly owning the guide. CadKit resolves them for every installed copy.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from urllib.parse import quote


def _strings(value, label):
    if isinstance(value, str):
        raise TypeError(f"{label} must be a sequence of strings")
    result = tuple(value)
    if any(not isinstance(s, str) or not s.strip() for s in result):
        raise ValueError(f"{label} requires nonempty strings")
    return result


@dataclass(frozen=True)
class GuideStep:
    """One ordered operation. ``add`` names leaf instances; ``fasten`` names
    fastening records (including attachments). ``focus`` selects installed
    leaves for a detail view; omitted focus shows the cumulative assembly.
    ``view`` is a standard camera direction in the owning assembly's frame.
    No motion path is implied or collision-validated by the presentation.
    """

    id: str
    title: str
    instruction: str
    add: tuple[str, ...] = ()
    fasten: tuple[str, ...] = ()
    focus: tuple[str, ...] = ()
    checks: tuple[str, ...] = ()
    view: str = "iso"

    def __post_init__(self):
        from .design.frames import name
        name(self.id)
        if not self.title.strip() or not self.instruction.strip():
            raise ValueError("Guide steps require a title and instruction")
        for key in ("add", "fasten", "focus", "checks"):
            object.__setattr__(self, key, _strings(getattr(self, key), key))
        if self.view not in {"iso", "front", "rear", "left", "right", "top", "bottom"}:
            raise ValueError("Unknown guide view")


@dataclass(frozen=True)
class AssemblyGuide:
    """Instructions attached with ``assembly.guide(AssemblyGuide(...))``.

    Every leaf in the owning assembly must appear once in ``initial`` or a
    step's ``add``. Initial leaves are supplied preassembled. Preparation and
    tools can include unmodeled consumables, measurements and prerequisites.
    Guides on nested assemblies are discovered automatically by the project.
    """

    title: str
    steps: tuple[GuideStep, ...]
    preparation: tuple[str, ...] = ()
    tools: tuple[str, ...] = ()
    initial: tuple[str, ...] = ()

    def __post_init__(self):
        object.__setattr__(self, "steps", tuple(self.steps))
        if not self.title.strip() or not self.steps:
            raise ValueError("An assembly guide needs a title and steps")
        if any(not isinstance(s, GuideStep) for s in self.steps):
            raise TypeError("Use GuideStep records")
        if len({s.id for s in self.steps}) != len(self.steps):
            raise ValueError("Duplicate guide step ID")
        for key in ("preparation", "tools", "initial"):
            object.__setattr__(self, key, _strings(getattr(self, key), key))

    def describe(self):
        return asdict(self)


def resolve_guides(resolution):
    """Resolve and validate guides without constructing any geometry."""
    from .mechanics import hardware_bom

    if not any(a._guide is not None for a, _, _ in resolution.assemblies.values()):
        return []
    fastenings = {f.name: f for f in resolution.fastenings()}
    root = "/" + quote(resolution.definition.name, safe="")
    result = []
    for prefix, (assembly, world, _) in resolution.assemblies.items():
        guide = assembly._guide
        if guide is None:
            continue
        scope = root + ("/" + "/".join(quote(p, safe="") for p in prefix.split("/")) if prefix else "")
        paths = {
            p[len(prefix) + 1:] if prefix else p: resolution._id(p)
            for p in resolution.leaves if not prefix or p.startswith(prefix + "/")
        }

        def refs(names):
            if len(set(names)) != len(names):
                raise ValueError(f"{scope}: duplicate guide component")
            unknown = set(names) - paths.keys()
            if unknown:
                raise ValueError(f"{scope}: unknown guide component(s): {', '.join(sorted(unknown))}")
            return [paths[p] for p in names]

        installed = refs(guide.initial)
        done, hardware, steps = set(), [], []
        for step in guide.steps:
            added = refs(step.add)
            if set(added) & set(installed):
                raise ValueError(f"{scope}/{step.id}: component added more than once")
            installed.extend(added)
            focus = refs(step.focus)
            if set(focus) - set(installed):
                raise ValueError(f"{scope}/{step.id}: focus refers to components not yet installed")
            records, new_hardware = [], []
            for name in step.fasten:
                key = f"{prefix}/{name}" if prefix else name
                if key not in fastenings:
                    raise ValueError(f"{scope}/{step.id}: unknown fastening {name!r}")
                if key in done:
                    raise ValueError(f"{scope}/{step.id}: fastening used more than once: {name}")
                record = fastenings[key]
                if set(record.components) - set(installed):
                    raise ValueError(f"{scope}/{step.id}: fastening requires uninstalled components: {name}")
                done.add(key)
                records.append(record)
                new_hardware.extend(
                    f"{root}/Hardware/{quote(key, safe='')}/{quote(site.name, safe='')}/{quote(item.name, safe='')}"
                    for site in record.sites for item in record.hardware
                )
            hardware.extend(new_hardware)
            # A detail shows only explicitly selected leaves and their completed
            # fastenings. This keeps shells from obscuring bench operations.
            visible_parts = focus or installed
            visible_hardware = [
                f"{root}/Hardware/{quote(key, safe='')}/{quote(site.name, safe='')}/{quote(item.name, safe='')}"
                for key in fastenings if key in done
                and set(fastenings[key].components) <= set(visible_parts)
                for site in fastenings[key].sites for item in fastenings[key].hardware
            ]
            steps.append({**asdict(step), "add": added, "focus": focus,
                          "fasten": [r.name for r in records],
                          "installed": [*installed, *hardware],
                          "visible": [*visible_parts, *visible_hardware],
                          "active": [*added, *new_hardware],
                          "hardware": hardware_bom(records)})
        missing = set(paths.values()) - set(installed)
        if missing:
            raise ValueError(f"{scope}: guide omits components: {', '.join(sorted(missing))}")
        owned_fastenings = {key for key in fastenings if not prefix or key.startswith(prefix + "/")}
        if owned_fastenings - done:
            raise ValueError(f"{scope}: guide omits fastenings: {', '.join(sorted(owned_fastenings - done))}")
        # Column-major transform, matching the desktop motion graph convention.
        from .design.frames import Frame
        frame = Frame.from_location(world)
        result.append({"schema_version": 1, "id": scope, "title": guide.title,
                       "preparation": list(guide.preparation), "tools": list(guide.tools),
                       "initial": refs(guide.initial), "steps": steps,
                       "frame": frame.describe()})
    return result
