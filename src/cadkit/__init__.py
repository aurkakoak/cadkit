"""Tools for building, inspecting, and fabricating CadQuery projects."""

from importlib import metadata as _metadata
from pathlib import Path as _Path
import tomllib as _tomllib

try:
    __version__ = _metadata.version("cadkit-py")
except _metadata.PackageNotFoundError:
    __version__ = _tomllib.loads(
        (_Path(__file__).resolve().parents[2] / "pyproject.toml").read_text()
    )["project"]["version"]
from .design import *
from .design import __all__ as _design_exports
from .design.assembly import Project
from ._project import Parameter, Check

from .mechanics import Joint, Interface, Fastening, AccessEnvelope
from .fasteners import FastenerSpec, HardwareItem, FastenerSite
from .inserts import insert_coupon

__all__ = [*_design_exports, "Project", "Parameter", "Check", "Joint", "Interface",
           "Fastening", "AccessEnvelope", "FastenerSpec", "HardwareItem", "FastenerSite", "insert_coupon"]

from .variants import Variant, Variants
__all__ += ["Variant", "Variants"]
from .guides import AssemblyGuide, GuideStep
__all__ += ["AssemblyGuide", "GuideStep"]
