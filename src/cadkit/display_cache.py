"""Persist local tessellations together with their matching OCCT triangulation."""
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import tempfile
from zipfile import ZIP_STORED

import numpy as np

from .performance import measure

SETTINGS = {"deviation": 0.1, "angular_tolerance": 0.2}
_FIELDS = {"vertices", "triangles", "normals", "edges", "obj_vertices",
           "face_types", "edge_types", "triangles_per_face", "segments_per_edge"}


class DisplayCache:
    """Cache a meshed copy by exact *pre-mesh* BREP, independent of placement.

    OCCT installs triangulations on faces during tessellation. Replaying just
    the viewer arrays leaves a different native model (notably BoundingBox).
    Pair both representations or fall back to the original native body.
    """

    def __init__(self, root, runtime, budget):
        self.root = root / "display"
        self.runtime = runtime
        self.budget = budget
        self.read_only = False
        self.owners = {}
        self.pending = {}
        self.stats = {"hits": 0, "misses": 0, "writes": 0, "corruptions": 0,
                      "bytes_read": 0, "bytes_written": 0}

    def clear(self):
        self.owners.clear()
        self.pending.clear()

    def _path(self, record):
        from ocp_tessellate.defaults import get_default
        key = (1, self.runtime, record["sha256"], SETTINGS, get_default("render_edges"),
               os.getenv("NATIVE_TESSELLATOR"))
        return self.root / (sha256(repr(key).encode()).hexdigest() + ".mesh")

    def body(self, record, validate, fallback):
        """Use the same native checks for both representations."""
        with measure("display_read"):
            try:
                path = self._path(record)
                mesh, data = self._read(path)
                model = validate(data, record)
            except FileNotFoundError:
                mesh = None
            except Exception:
                self.stats["corruptions"] += 1
                mesh = None
        if mesh is None:
            model = fallback()
        # Regular placements share a TShape. The converter can also unwrap a
        # one-solid compound. Leave other conversions to the tessellator.
        owner = model, record, mesh
        self.owners[model.wrapped.TShape()] = owner
        if record["solids"] == 1 and model.ShapeType() == "Compound":
            self.owners[model.Solids()[0].wrapped.TShape()] = owner
        return model

    def _read(self, path):
        with path.open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            if size < 32 or size > self.budget:
                raise ValueError("Invalid display cache size")
            checksum, data = stream.read(32), stream.read(size - 32)
        digest = sha256(path.stem.encode())
        digest.update(data)
        if digest.digest() != checksum:
            raise ValueError("Display cache checksum mismatch")
        with np.load(BytesIO(data), allow_pickle=False) as archive:
            if (set(archive.files) != _FIELDS | {"brep"}
                    or any(f.compress_type != ZIP_STORED for f in archive.zip.infolist())):
                raise ValueError("Invalid display archive")
            mesh = dict(archive)
        brep = mesh.pop("brep")
        if (brep.dtype != np.uint8 or brep.ndim != 1
                or any(a.dtype.kind not in "iuf" for a in mesh.values())
                or mesh["vertices"].size % 3 or mesh["triangles"].size % 3
                or mesh["vertices"].size != mesh["normals"].size):
            raise ValueError("Invalid display data")
        if not self.read_only:
            os.utime(path, None)
        self.stats["bytes_read"] += size
        return mesh, brep.tobytes()

    def prepare(self, instances):
        """Seed the pinned converter's LRU without caching its scene graph."""
        from ocp_tessellate.defaults import get_default
        from ocp_tessellate.tessellator import tessellate
        for instance in instances:
            obj = instance["obj"]
            owner = self.owners.get(obj.TShape())
            if owner is None:
                continue
            model, record, mesh = owner
            key = tessellate.cache_key(obj, instance["cache_id"], quality=None,
                                       compute_edges=get_default("render_edges"), **SETTINGS)
            if key in tessellate.cache or key in self.pending:
                continue
            if mesh is not None:
                tessellate.cache[key] = mesh
                self.stats["hits"] += 1
            else:
                self.pending[key] = model, record
                self.stats["misses"] += 1
        self.owners.clear()

    def finish(self):
        if self.read_only or not self.pending:
            return
        from ocp_tessellate.tessellator import tessellate
        with measure("display_write"):
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
            for key, (model, record) in self.pending.items():
                mesh = tessellate.cache.get(key)
                if mesh is None or set(mesh) != _FIELDS:
                    continue  # Evicted or an unsupported representation.
                brep = BytesIO()
                if not model.exportBin(brep):
                    continue
                buffer = BytesIO()
                np.savez(buffer, brep=np.frombuffer(brep.getbuffer(), dtype=np.uint8), **mesh)
                data = buffer.getbuffer()
                size = len(data) + 32
                if self.stats["bytes_written"] + size > self.budget:
                    continue
                path = self._path(record)
                digest = sha256(path.stem.encode())
                digest.update(data)
                fd, name = tempfile.mkstemp(dir=self.root, prefix=".pending-", suffix=".mesh")
                try:
                    with os.fdopen(fd, "wb") as stream:
                        stream.write(digest.digest())
                        stream.write(data)
                    os.replace(name, path)
                    self.stats["bytes_written"] += size
                    self.stats["writes"] += 1
                finally:
                    Path(name).unlink(missing_ok=True)
            self.pending.clear()
