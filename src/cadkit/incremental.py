"""Local geometry decisions shared by the planner and the native worker."""

from hashlib import sha256
import json

from .design.frames import Frame
from .design.parts import Part, apply_features, definition_body
from .design.purchased import Purchased
from .design.recipe import _Recipe, _freeze
from .fasteners import FastenerSpec


def _digest(obj):
    return sha256(json.dumps(obj, allow_nan=False, separators=(",", ":")).encode()).hexdigest()


def signature(part):
    """Only audited built-ins downstream of an explicit recipe may be skipped."""
    try:
        if type(part) is FastenerSpec and part.factory is None:
            return dict(blank=_digest(_freeze(part, builtin=True)), features=[], finish=None)
        if (
            type(part) not in (Part, Purchased)
            or type(part.body) is not _Recipe
            or getattr(part, "finalize", None) is not None
        ):
            return None
        features = []
        for name, feature in part.features.items():
            if type(feature).__module__ not in ("cadkit.design.manufacturing", "cadkit.design.mounts"):
                return None
            features.append([name, _digest(_freeze(feature, builtin=True))])
        finish = _digest(
            [
                type(part).__name__,
                part.name,
                _freeze(getattr(part, "manufacture", None), builtin=True),
                getattr(part, "expected_solids", None),
            ]
        )
        return dict(blank=_digest(part.body.signature()), features=features, finish=finish)
    except (TypeError, ValueError, RecursionError):
        return None


def checkpoint(key, index):
    return f"prefix:{index}:{key}"


def prefix(recipe, index):
    return _digest([recipe["blank"], recipe["features"][:index]])


def decide(cache, key, recipe):
    record = cache.previous.get(key) if cache else None
    if not record:
        return "build", "uncached", 0
    if not cache.cross_revision:
        return "reuse", "same revision", 0
    if not recipe:
        return "build", "undeclared builder or operation", 0
    old = record.get("recipe")
    if old == recipe:
        return "reuse", "unchanged recipe", 0
    if not isinstance(old, dict) or old.get("blank") != recipe["blank"]:
        return "build", "body inputs", 0
    reason = "finishing or feature order"
    for i, feature in enumerate(recipe["features"]):
        previous = old.get("features", [])
        if not isinstance(previous, list) or i >= len(previous) or previous[i] != feature:
            reason = "feature " + feature[0]
            break
    for i in reversed(range(len(recipe["features"]))):
        saved = cache.previous.get(checkpoint(key, i))
        if saved and saved.get("prefix") == prefix(recipe, i):
            return "resume", reason, i
    return "build", reason, 0


def plan(project, cache):
    resolution = project._definition._resolve(pose=project._default_pose)
    definitions, frames, owners = {}, {}, {}

    def add(key, part):
        action, reason, index = decide(cache, key, signature(part))
        definitions[key] = dict(action=action, reason=reason)
        if action == "resume":
            definitions[key]["resume_at"] = list(part.features)[index]

    for path, (instance, location) in resolution.leaves.items():
        key = resolution._id(path)
        frames[key] = Frame.from_location(location).describe()
        if id(instance.part) not in owners:
            owners[id(instance.part)] = key
            add(key, instance.part)
    for fastening in resolution.fastenings():
        for item in fastening.hardware:
            key = "hardware:" + item.spec.id
            if key not in definitions:
                add(key, item.spec)
    return dict(definitions=definitions, frames=frames)


def retain(cache, key, recipe, count):
    # Carry valid intermediate records forward even on a finished-body hit.
    if cache.read_only:
        return
    for i in range(count):
        name = checkpoint(key, i)
        record = cache.previous.get(name)
        if record and record.get("prefix") == prefix(recipe, i):
            cache.records[name] = record


def build_features(cache, key, part, recipe, decision):
    action, reason, start = decision
    features = list(part.features.items())
    body = None
    restored = False
    if action == "resume":
        name = checkpoint(key, start)
        try:
            record = cache.previous[name]
            body = cache._checked_body(cache._read(name, record), record)
        except Exception:
            cache.stats["corruptions"] += 1
            reason = "invalid checkpoint"
            start = 0
        else:
            restored = True
            retain(cache, key, recipe, start + 1)
            cache.stats["checkpoints_used"] += 1
            cache.stats["decisions"][key] = dict(
                action="resume", reason=reason, resume_at=features[start][0]
            )
    if body is None:
        body = definition_body(part.body())
        cache.stats["decisions"][key] = dict(action="build", reason=reason)
    for i in range(start, len(features)):
        name, feature = features[i]
        if not cache.read_only and not (restored and i == start):
            marker = checkpoint(key, i)
            cache._store(marker, body, prefix=prefix(recipe, i))
        body = apply_features(part.name, body, {name: feature})
    return part._finish(body) if type(part) is Part else body
