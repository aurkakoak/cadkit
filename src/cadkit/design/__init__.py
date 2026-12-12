"""Physical design definitions, also exported directly by cadkit.

Native geometry is CadQuery. Parts own features; assemblies place their instances.
Features own manufacturing intent; local ports own composition and motion.
"""
from .attachments import CaptiveNutFastening, SetScrew
from .frames import Frame, PolarPattern, PointPattern
from .parts import Part, Feature, FDM, LaserCut
from .mounts import InsertMount, InsertPocket, Counterbore, ThreadedMount, InsertBoss, MountFeature
from .manufacturing import (Hole, CounterboredHole, CountersunkHole, TappedHole,
                            BearingSeat, Slot, NutPocket, DBore, SealGroove, Boss)
from .assembly import Assembly, AssemblyPose, Instance, ComponentRef
from .purchased import Purchased
from .motion import Rigid, Revolute, Slider
from .dimensions import Dimensions, input
from ..fits import Countersink

__all__ = ["CaptiveNutFastening", "SetScrew", "Frame", "PolarPattern", "Part", "Feature", "FDM", "LaserCut", "InsertMount",
           "Countersink",
           "InsertPocket", "Counterbore", "Assembly", "AssemblyPose", "Purchased",
           "PointPattern", "Rigid", "Revolute", "Slider", "ThreadedMount", "InsertBoss",
           "Hole", "CounterboredHole", "CountersunkHole", "TappedHole", "BearingSeat",
           "Slot", "NutPocket", "DBore", "SealGroove", "Boss", "Instance", "ComponentRef", "MountFeature", "Dimensions", "input"]

from .inputs import design_project
from .recipe import recipe
__all__ += ["design_project", "recipe"]
