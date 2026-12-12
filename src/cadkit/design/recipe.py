"""Pure, explicitly parameterized builders for local geometry."""

from dataclasses import dataclass, fields, is_dataclass
from functools import lru_cache
import inspect
import math

_MEMOIZED = type(lru_cache()(lambda: None))


def _freeze(value, *, builtin=False):
    # Include the exact class and all fields, including compare=False fields.
    # Never infer dependencies from repr(), __hash__ or a builder read trace.
    if value is None or type(value) in (str, bool, int):
        return value
    if type(value) is float and math.isfinite(value):
        return value
    if type(value) is tuple:
        return ["tuple", [_freeze(v, builtin=builtin) for v in value]]
    cls = type(value)
    if builtin and not cls.__module__.startswith("cadkit."):
        raise TypeError("Unsupported custom feature input")
    if is_dataclass(cls) and cls.__dataclass_params__.frozen:
        return [
            cls.__module__,
            cls.__qualname__,
            [[f.name, _freeze(getattr(value, f.name), builtin=builtin)] for f in fields(value)],
        ]
    raise TypeError("Recipe inputs must be finite scalars, tuples or frozen dataclasses")


@dataclass(frozen=True)
class _Recipe:
    function: object
    args: tuple
    kwargs: tuple

    def __call__(self):
        return self.function(*self.args, **dict(self.kwargs))

    def signature(self):
        fn = inspect.unwrap(self.function)
        return [
            fn.__module__,
            fn.__qualname__,
            _freeze(self.args),
            _freeze(self.kwargs),
            _freeze(fn.__defaults__),
            _freeze(tuple((fn.__kwdefaults__ or {}).items())),
        ]


def recipe(function, /, *args, **kwargs):
    """Bind a deterministic local body builder and all its design inputs.

    Use a module-level function, optionally memoized with functools.lru_cache.
    It must depend only on its arguments, fixed source and declared assets.
    Never read other editable inputs through globals, files or closures.
    """
    fn = inspect.unwrap(function)
    if (
        not inspect.isfunction(fn)
        or fn.__closure__
        or "<" in fn.__qualname__
        or not fn.__module__
        or (function is not fn and (type(function) is not _MEMOIZED or function.__wrapped__ is not fn))
    ):
        raise TypeError("A recipe requires a named module-level function")
    inspect.signature(fn).bind(*args, **kwargs)
    result = _Recipe(function, args, tuple(kwargs.items()))
    result.signature()
    return result
