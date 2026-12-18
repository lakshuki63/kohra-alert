"""Route registry for optional features.

A feature lives in src/kohra/<feature>.py and registers its API routes at import time:

    from kohra import routes

    @routes.route("POST", "/ask", feature="ask-kohra")
    def ask(req):
        return {"answer": ...}                  # 200 + JSON
        # or: return 201, {...}                 # any status
        # raise ValueError("bad input")        # 400 {"error": ...}

then adds ONE import line in src/handlers.py (the "Feature routes" block).

req is a Request: method, path, body (dict), query (dict), params (dict of {name}
path segments), event (the raw API Gateway event). Paths may use {name} segments,
e.g. "/ride/{ride_id}". Core routes in handlers.py win over registered ones.

The FEATURES env var switches features on: "*" (default) means all registered
features, otherwise a comma-separated list such as "ask-kohra,hill-mode".
A route registered without feature= is always on.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

_ROUTES: dict[tuple[str, str], tuple[re.Pattern, object, str | None]] = {}


@dataclass
class Request:
    method: str
    path: str
    body: dict = field(default_factory=dict)
    query: dict = field(default_factory=dict)
    params: dict = field(default_factory=dict)
    event: dict = field(default_factory=dict)


def _pattern(path: str) -> re.Pattern:
    if not path.startswith("/"):
        raise ValueError(f"route path must start with /: {path}")
    parts = [f"(?P<{p[1:-1]}>[^/]+)" if p.startswith("{") and p.endswith("}") else re.escape(p) for p in path.split("/")]
    return re.compile("/".join(parts) + r"\Z")


def register(method: str, path: str, fn, feature: str | None = None):
    """Add a route. Registering the same method+path twice is a bug, so it raises."""
    key = (method.upper(), path)
    if key in _ROUTES and _ROUTES[key][1] is not fn:
        raise ValueError(f"route already registered: {method.upper()} {path}")
    _ROUTES[key] = (_pattern(path), fn, feature)
    return fn


def route(method: str, path: str, feature: str | None = None):
    """Decorator form of register()."""
    return lambda fn: register(method, path, fn, feature)


def enabled(feature: str | None) -> bool:
    if feature is None:
        return True
    raw = os.environ.get("FEATURES", "*").strip()
    if raw == "*":
        return True
    return feature in {f.strip() for f in raw.split(",") if f.strip()}


def match(method: str, path: str):
    """(fn, params) for an enabled route, else None."""
    for (m, _), (pat, fn, feature) in _ROUTES.items():
        if m != method.upper():
            continue
        hit = pat.match(path)
        if hit and enabled(feature):
            return fn, hit.groupdict()
    return None


def known_path(path: str) -> bool:
    """True if any enabled route (any method) has this path; the dev server uses it."""
    return any(pat.match(path) and enabled(feature) for pat, _, feature in _ROUTES.values())


def features() -> list[str]:
    """Enabled feature names that registered at least one route."""
    return sorted({f for _, _, f in _ROUTES.values() if f and enabled(f)})


def dispatch(method: str, path: str, body: dict, event: dict):
    """(status, body) from a registered route, or None if no route matches."""
    hit = match(method, path)
    if not hit:
        return None
    fn, params = hit
    out = fn(Request(method.upper(), path, body, event.get("queryStringParameters") or {}, params, event))
    if isinstance(out, tuple):
        return out
    return 200, out


def _clear():
    """Tests only."""
    _ROUTES.clear()
