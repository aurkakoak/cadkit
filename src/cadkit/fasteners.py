"""Located, simplified catalogue hardware backed by cq_warehouse.

The local +Z axis is the insertion direction. A screw's origin is its under-head
seat, except a countersunk screw starts at its flush top plane and includes its
head in the length. A set screw starts at its drive-end
plane and points +Z. Nuts and washers start at local Z=0.
No host geometry is cut implicitly. Supplier-specific factories must describe
whether they provide catalogue geometry or only an envelope.
"""
from __future__ import annotations
from dataclasses import asdict, dataclass, field
from hashlib import sha256
import json
import math
import re
from typing import Callable
import cadquery as cq

PROVIDER_REVISION = "daa46507ecc429c0e2dce11d9d5ffd09b12a42af"
_CLASSES = {
    "socket_head_cap_screw": ("SocketHeadCapScrew", "iso4762"),
    "set_screw": ("SetScrew", "iso4026"),
    "hex_head_screw": ("HexHeadScrew", "iso4017"),
    "button_head_screw": ("ButtonHeadScrew", "iso7380_1"),
    "countersunk_screw": ("CounterSunkScrew", "iso10642"),
    "hex_nut": ("HexNut", "iso4032"),
    "plain_washer": ("PlainWasher", "iso7089"),
    "heat_set_insert": ("HeatSetNut", "McMaster-Carr"),
}


def vector(value, name="vector", *, unit=False):
    value = tuple(float(x) for x in value)
    if len(value) != 3 or not all(math.isfinite(x) for x in value):
        raise ValueError(f"{name} must have three finite coordinates")
    if unit:
        length = math.sqrt(sum(x*x for x in value))
        if length == 0:
            raise ValueError(f"{name} must be nonzero")
        value = tuple(x / length for x in value)
    return value


@dataclass(frozen=True)
class _InsertProfile:
    outer_diameter_mm: float
    pilot_diameter_mm: float
    pilot_length_mm: float

    def thread(self, size):
        match = re.fullmatch(r"M(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)", size)
        if not match:
            raise ValueError("Use an explicit metric insert thread, e.g. M3-0.5")
        return tuple(map(float, match.groups()))

    def validate(self, size, length):
        bore, pitch = self.thread(size)
        if not (0 < bore < self.pilot_diameter_mm < self.outer_diameter_mm < math.inf
                and 0 < pitch < math.inf):
            raise ValueError("Insert needs a positive pitch and thread OD < pilot OD < outer OD")
        if length is None or not 0 < self.pilot_length_mm < length < math.inf:
            raise ValueError("Pilot length must be positive and shorter than the insert")

    def build(self, size, length):
        bore, pitch = self.thread(size)
        shoulder = length - self.pilot_length_mm
        body = cq.Solid.makeCylinder(self.outer_diameter_mm/2, shoulder)
        pilot = cq.Solid.makeCylinder(self.pilot_diameter_mm/2, self.pilot_length_mm, (0, 0, shoulder))
        shape = body.fuse(pilot).cut(cq.Solid.makeCylinder(bore/2, length)).clean()
        shape.thread_diameter, shape.thread_pitch = bore, pitch
        return shape


@dataclass(frozen=True)
class FastenerSpec:
    """An immutable catalogue or supplier specification for simplified hardware.

    Args:
        kind: Supported fastener kind; see the catalogue table in the reference.
        size: Provider thread/size designation, such as `M3-0.5`.
        standard: Provider catalogue type; an empty string selects the kind's default.
        length_mm: Positive screw length; also explicitly supplied for insert
            engagement contracts. Nuts and washers normally omit it.
        manufacturer: Supplier identity for BOM aggregation.
        part_number: Supplier identifier for BOM aggregation.
        description: Human-readable notes; these do not change the stable spec ID.
        representation: `catalogue` for provider geometry or `envelope` for
            approximate supplier geometry.
        factory: Optional callable receiving this specification and returning a
            valid native Shape. Custom dimensions may be unavailable.
        insert_profile: Measured insert dimensions set by `heat_set`.

    Building never cuts host parts. Hardware has simplified geometry, not
    helical threads. Countersunk screws use their top plane as the insertion
    origin and their catalogue length includes the head.
    """
    kind: str
    size: str
    standard: str = ""
    length_mm: float | None = None
    manufacturer: str = ""
    part_number: str = ""
    description: str = ""
    representation: str = "catalogue"
    factory: Callable[["FastenerSpec"], cq.Shape] | None = field(default=None, repr=False, compare=False)
    insert_profile: _InsertProfile | None = field(default=None, kw_only=True)

    @classmethod
    def heat_set(cls, size, *, length_mm, outer_diameter_mm, pilot_diameter_mm,
                 pilot_length_mm, manufacturer="", part_number="", description=""):
        """Build a measured metric insert specification with a leading pilot.

        Use the maximum knurl diameter for outer_diameter_mm. The smaller
        cylindrical pilot occupies the last pilot_length_mm of total length,
        along +Z. The envelope omits teeth, helical threads and melt flow.
        """
        return cls("heat_set_insert", size, "measured", length_mm, manufacturer,
                   part_number, description, "envelope",
                   insert_profile=_InsertProfile(outer_diameter_mm, pilot_diameter_mm, pilot_length_mm))

    def __post_init__(self):
        if self.kind not in _CLASSES:
            raise ValueError(f"Unsupported fastener kind: {self.kind}")
        if self.representation not in {"catalogue", "envelope"}:
            raise ValueError("Hardware representation must be catalogue or envelope")
        if not self.size:
            raise ValueError("Fastener size is required")
        if self.insert_profile is not None:
            if (self.kind != "heat_set_insert" or self.factory is not None
                    or self.representation != "envelope"):
                raise ValueError("A measured insert profile requires an insert envelope without a factory")
            self.insert_profile.validate(self.size, self.length_mm)
        if self.kind.endswith("screw") and (self.length_mm is None or not math.isfinite(self.length_mm) or self.length_mm <= 0):
            raise ValueError("Screws require a positive length_mm")
        if not self.standard:
            object.__setattr__(self, "standard", _CLASSES[self.kind][1])

    @property
    def id(self):
        """Return a deterministic hardware identity derived from specification fields, excluding notes."""
        identity = self.describe(include_id=False)
        identity.pop("description")  # Notes do not create a different purchased item.
        return "hardware-" + sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()[:16]

    def describe(self, *, include_id=True):
        data = {"kind": self.kind, "size": self.size, "standard": self.standard,
                "length_mm": self.length_mm, "manufacturer": self.manufacturer,
                "part_number": self.part_number, "description": self.description,
                "representation": self.representation, "custom_factory": self.factory is not None,
                "provider": "cq_warehouse", "provider_revision": PROVIDER_REVISION, "simple": True,
                "geometry_adapter": "catalogue_plain_washer_annulus" if self.kind == "plain_washer" and self.factory is None else None}
        if self.insert_profile:
            data.update(insert_profile=asdict(self.insert_profile), provider="cadkit",
                        provider_revision=None, geometry_adapter="heat_set_envelope")
        if include_id:
            data["id"] = self.id
        return data

    def catalogue(self):
        """Return the provider object (including thread and head dimensions)."""
        if self.insert_profile:
            result = self.insert_profile.build(self.size, self.length_mm)
        elif self.factory is not None:
            result = self.factory(self)
        else:
            from ._vendor.cq_warehouse import fastener
            cls = getattr(fastener, _CLASSES[self.kind][0])
            kwargs = {"size": self.size, "fastener_type": self.standard}
            if self.kind != "plain_washer":
                kwargs["simple"] = True
            if self.kind.endswith("screw"):
                kwargs["length"] = self.length_mm
            result = cls(**kwargs)
        if self.kind == "plain_washer" and self.factory is None:
            # Upstream's revolved profile is invalid with CQ2.8/OCCT7.9. Use its
            # exact catalogue dimensions to make the same analytic annulus.
            d = result.washer_data
            result.wrapped = cq.Workplane("XY").circle(d["d2"] / 2).circle(d["d1"] / 2).extrude(d["h"]).val().wrapped
        if not isinstance(result, cq.Shape) or not result.isValid() or not result.Solids():
            raise ValueError(f"{self.id}: hardware provider did not return a valid solid")
        return result

    def dimensions(self):
        """Catalogue millimetres; unknown supplier values remain null."""
        item = self.catalogue()
        bb = item.BoundingBox()
        return {"thread_diameter_mm": getattr(item, "thread_diameter", None),
                "thread_pitch_mm": getattr(item, "thread_pitch", None),
                "thread_length_mm": getattr(item, "thread_length", None),
                "head_diameter_mm": getattr(item, "head_diameter", None),
                "head_height_mm": getattr(item, "head_height", None),
                "height_mm": bb.zmax - bb.zmin,
                "clearance_diameters_mm": getattr(item, "clearance_hole_diameters", None)}

    def clearance_diameter(self, fit="Normal"):
        """Read a clearance-hole diameter from the provider catalogue.

        Args:
            fit (str): Catalogue fit key, normally `Close`, `Normal`, or `Loose`.

        Returns:
            (float): Nominal clearance diameter in millimetres.

        Raises:
            ValueError: The requested key is absent from the provider's table.
        """
        diameters = self.catalogue().clearance_hole_diameters
        if fit not in diameters:
            raise ValueError(f"Unknown clearance fit {fit!r}; choose {tuple(diameters)}")
        return float(diameters[fit])

    def clearance_cutter(self, depth_mm, *, fit="Normal", allowance_mm=0):
        """Build an explicit cylinder along positive local Z.

        Args:
            depth_mm (float): Positive cutting depth in millimetres.
            fit (str): Provider clearance fit key.
            allowance_mm (float): Caller-chosen diametral allowance added to the
                catalogue diameter; the resulting diameter must stay positive.

        Returns:
            (cq.Shape): Native cutter with its bottom at the local origin.
        """
        if not math.isfinite(depth_mm) or depth_mm <= 0 or not math.isfinite(allowance_mm):
            raise ValueError("Cutter depth must be positive and allowance finite")
        diameter = self.clearance_diameter(fit) + allowance_mm
        if diameter <= 0:
            raise ValueError("Cutter diameter must be positive")
        return cq.Solid.makeCylinder(diameter / 2, depth_mm)

    def build(self):
        """Build native hardware in CadKit's insertion coordinates.

        Returns:
            (cq.Shape): Screw shaft along +Z and head along -Z, with its under-head
                seat at Z=0. A countersunk screw starts at its flush top plane,
                with the head and shaft inside its nominal length along +Z.
                A set screw starts at its drive-end plane; nuts and
                washers start at Z=0. No installed placement is applied.
        """
        model = cq.Shape.cast(self.catalogue().wrapped)
        return model.rotate((0, 0, 0), (1, 0, 0), 180) if self.kind.endswith("screw") else model


@dataclass(frozen=True)
class HardwareItem:
    """One named item in the hardware stack repeated at each FastenerSite.

    Args:
        name: Unique role within the fastening, such as `screw` or `washer`.
        spec: Reusable hardware specification.
        offset_mm: Translation along the site's insertion axis in millimetres.
    """
    name: str
    spec: FastenerSpec
    offset_mm: float = 0

    def __post_init__(self):
        if not self.name or not math.isfinite(self.offset_mm):
            raise ValueError("Hardware items require a name and finite offset")

    def describe(self):
        return {"name": self.name, "spec": self.spec.describe(), "offset_mm": self.offset_mm}


@dataclass(frozen=True)
class FastenerSite:
    """An installed fastening axis and optional rotational clocking datum.

    Args:
        name: Unique site name within the fastening.
        origin: Hardware reference seat in world millimetres.
        axis: Insertion direction; normalized on construction.
        x_axis: Optional local X direction perpendicular to the insertion axis,
            for deterministic clocking of hexagons or other nonround hardware.
    """
    name: str
    origin: tuple[float, float, float] = (0, 0, 0)
    axis: tuple[float, float, float] = (0, 0, 1)
    x_axis: tuple[float, float, float] | None = None

    def __post_init__(self):
        if not self.name:
            raise ValueError("Fastener sites require a name")
        object.__setattr__(self, "origin", vector(self.origin, "origin"))
        object.__setattr__(self, "axis", vector(self.axis, "axis", unit=True))
        if self.x_axis is not None:
            object.__setattr__(self, "x_axis", vector(self.x_axis, "x_axis", unit=True))
            if abs(sum(a*b for a,b in zip(self.axis,self.x_axis))) > 1e-9:
                raise ValueError("Fastener x_axis must be perpendicular to its insertion axis")

    def place(self, model, offset_mm=0):
        """Transform local hardware or a cutter into installed coordinates.

        Args:
            model (cq.Shape): Shape authored along local +Z.
            offset_mm (float): Additional translation along the insertion axis.

        Returns:
            (cq.Shape): Located native geometry.
        """
        if self.x_axis is not None:
            origin = tuple(p+a*offset_mm for p,a in zip(self.origin,self.axis))
            return model.moved(cq.Location(cq.Plane(origin,xDir=self.x_axis,normal=self.axis)))
        x, y, z = self.axis
        if z < -1 + 1e-12:
            model = model.rotate((0, 0, 0), (1, 0, 0), 180)
        elif z < 1 - 1e-12:
            model = model.rotate((0, 0, 0), (-y, x, 0), math.degrees(math.acos(z)))
        return model.translate(tuple(a + b * offset_mm for a, b in zip(self.origin, self.axis)))

    def describe(self):
        return {"name": self.name, "origin": self.origin, "axis": self.axis,
                **({"x_axis": self.x_axis} if self.x_axis is not None else {})}
