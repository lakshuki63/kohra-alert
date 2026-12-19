"""Real roads and place search with Amazon Location Service (geo-places, geo-routes).

The Lambda signs these calls with its IAM role: no API key. Network calls live in
suggest/get_place/calculate; build_path and sample_path are pure and unit-tested.
"""
from __future__ import annotations

import hashlib
import json
import math
import threading
import time

from .route import MAX_ROUTE_KM, haversine_km

# Our vehicle names → Amazon Location travel modes.
VEHICLES = {"bike": "Scooter", "car": "Car", "truck": "Truck"}
INDIA_CENTER = [78.9, 22.5]  # lon, lat
MAX_PATH_POINTS = 1500  # enough to draw the road and snap GPS to it
ROUTE_TTL_S = 24 * 3600  # roads do not change in a day; Amazon Location is the paid part

_clients = {}


class MapsError(RuntimeError):
    """Amazon Location failed (not the user's fault)."""


class NoRoute(ValueError):
    """No road route between the two places."""


def _client(name):
    if name not in _clients:
        import boto3

        _clients[name] = boto3.client(name)
    return _clients[name]


# ---------- every Amazon Location call: counted, and place lookups cached ----------
# Routes are cached as packed routes (route()/alternatives(), 24 h); place lookups here, by operation.
PLACE_TTL_S = {"suggest": 7 * 86400, "get_place": 30 * 86400, "search_nearby": 3600}
_lock = threading.Lock()
calls = {"live": 0, "cached": 0}
long_cache = False  # True during a replay request: its place lookups are cached 30 days
place_store = None  # set by handlers: factory(ttl_s) -> cache with get(key)/put(key, data); None = memory only
_memory: dict = {}


def reset_calls():
    with _lock:
        calls["live"] = calls["cached"] = 0


def _count(kind):
    with _lock:
        calls[kind] += 1


def _rounded(v):
    if isinstance(v, float):
        return round(v, 3)
    if isinstance(v, (list, tuple)):
        return [_rounded(x) for x in v]
    if isinstance(v, dict):
        return {k: _rounded(x) for k, x in sorted(v.items())}
    return v


def place_key(op, kw) -> str:
    return hashlib.sha1(f"{op}|{json.dumps(_rounded(kw), sort_keys=True, ensure_ascii=False)}".encode()).hexdigest()


def _call(fn, **kw):
    op = getattr(fn, "__name__", "")
    ttl = PLACE_TTL_S.get(op)
    if ttl and long_cache:
        ttl = 30 * 86400
    if ttl:
        key = place_key(op, kw)
        hit = _memory.get(key)
        if hit and hit[0] > time.time():
            _count("cached")
            return hit[1]
        store = place_store(ttl) if place_store else None
        if store is not None:
            try:
                got = store.get(key)
            except Exception as e:  # a cache failure must not stop the answer
                print(f"place cache read failed: {e!r}")
                got = None
            if got is not None:
                _count("cached")
                _memory[key] = (time.time() + min(ttl, 3600), got)
                return got
    _count("live")
    try:
        out = fn(**kw)
    except Exception as e:  # botocore errors; keep the import lazy
        code = getattr(e, "response", {}).get("Error", {}).get("Code", "")
        if code in ("ValidationException", "ResourceNotFoundException"):
            raise NoRoute("no road route found between these places") from e
        raise MapsError(f"Amazon Location failed: {e!r}") from e
    if ttl:
        out = {k: v for k, v in out.items() if k != "ResponseMetadata"}
        if len(_memory) > 500:
            _memory.clear()
        _memory[key] = (time.time() + min(ttl, 3600), out)
        if store is not None:
            try:
                store.put(key, out)
            except Exception as e:
                print(f"place cache write failed: {e!r}")
    return out


def in_india(lat, lon) -> bool:
    return 5 <= lat <= 38 and 67 <= lon <= 98


# ---------- places ----------
def _place(item):
    place = item.get("Place") or item
    pos = place.get("Position")
    out = {"label": item.get("Title") or place.get("Address", {}).get("Label", ""), "place_id": place.get("PlaceId")}
    if pos:
        out["lat"], out["lon"] = round(pos[1], 5), round(pos[0], 5)
    return out


def suggest(query: str, near=None, limit: int = 6):
    """Autocomplete inside India, biased to `near` ([lat, lon]) if given."""
    bias = [near[1], near[0]] if near else INDIA_CENTER
    r = _call(
        _client("geo-places").suggest,
        QueryText=query,
        BiasPosition=bias,
        Filter={"IncludeCountries": ["IND"]},
        MaxResults=limit,
        AdditionalFeatures=["Core"],
    )
    return [_place(i) for i in r.get("ResultItems", []) if i.get("SuggestResultItemType") == "Place"]


def get_place(place_id: str):
    r = _call(_client("geo-places").get_place, PlaceId=place_id)
    return {"label": r.get("Title", ""), "place_id": place_id, "lat": round(r["Position"][1], 5), "lon": round(r["Position"][0], 5)}


# ---------- routes ----------
# Span features checked live (ap-southeast-2, Dec 2026, Greater Noida -> Agra): RoadAttributes gives
# "Motorway"/"ControlledAccessHighway" on the Yamuna Expressway, RouteNumbers "NH-530B", Names in en/hi.
SPAN_FEATURES = ["Distance", "Duration", "TypicalDuration", "SpeedLimit", "RoadAttributes", "RouteNumbers", "Names", "FunctionalClassification"]
MAX_ALTERNATIVES = 2  # CalculateRoutes allows 0-5; 3 routes in all is enough to choose from


def calculate(origin, destination, vehicle: str, alternatives: int = 0):
    """Raw CalculateRoutes response. origin/destination are [lat, lon]."""
    kw = {"MaxAlternatives": alternatives} if alternatives else {}
    return _call(
        _client("geo-routes").calculate_routes,
        Origin=[origin[1], origin[0]],
        Destination=[destination[1], destination[0]],
        TravelMode=VEHICLES[vehicle],
        LegGeometryFormat="Simple",
        SpanAdditionalFeatures=SPAN_FEATURES,
        **kw,
    )


def road_class(span) -> str:
    """expressway | national_highway | state_highway | local, from one route span."""
    attrs = set(span.get("RoadAttributes") or [])
    if attrs & {"Motorway", "ControlledAccessHighway"}:
        return "expressway"
    refs = [str(r.get("Value") or "").upper().replace(" ", "") for r in span.get("RouteNumbers") or []]
    if any(r.startswith("NH") for r in refs):
        return "national_highway"
    if any(r.startswith("SH") for r in refs):
        return "state_highway"
    return "local"


def _span_name(span, lang="en"):
    for n in span.get("Names") or []:
        if n.get("Language") == lang and n.get("Value"):
            return n["Value"]
    return None


def _span_ref(span):
    refs = [r.get("Value") for r in span.get("RouteNumbers") or [] if r.get("Value")]
    return refs[0] if refs else None


def build_path(response, index: int = 0, roads: list | None = None):
    """Route response → [[lat, lon, km, seconds, limit_kmh], ...] at every road vertex.

    Each span (a stretch with one speed limit) has a travel time; it is spread over
    the span's vertices by distance. TypicalDuration (no live traffic) is preferred
    because departures can be up to 18 hours away.
    """
    routes = response.get("Routes") or []
    if len(routes) <= index:
        raise NoRoute("no road route found between these places")
    path, km, secs = [], 0.0, 0.0
    for leg in routes[index].get("Legs", []):
        line = (leg.get("Geometry") or {}).get("LineString") or []
        if not line:
            continue
        details = leg.get("VehicleLegDetails") or leg.get("FerryLegDetails") or leg.get("PedestrianLegDetails") or {}
        spans = sorted(details.get("Spans") or [], key=lambda s: s.get("GeometryOffset", 0))
        # cumulative distance at each vertex of this leg
        cum = [0.0]
        for a, b in zip(line, line[1:]):
            cum.append(cum[-1] + haversine_km((a[1], a[0]), (b[1], b[0])))
        times = [0.0] * len(line)
        limits = [0] * len(line)
        if spans:
            bounds = [s.get("GeometryOffset", 0) for s in spans] + [len(line) - 1]
            for s, start, end in zip(spans, bounds, bounds[1:]):
                dur = float(s.get("TypicalDuration") or s.get("Duration") or 0)
                lim = int((s.get("SpeedLimit") or {}).get("MaxSpeed") or 0)
                span_km = cum[end] - cum[start]
                t0 = times[start]
                for v in range(start, end + 1):
                    f = (cum[v] - cum[start]) / span_km if span_km > 0 else 1.0
                    times[v] = t0 + dur * f
                    if v < end or limits[v] == 0:
                        limits[v] = lim
                if roads is not None and end > start:
                    _add_road(roads, km + cum[start], km + cum[end], s, lim)
        else:  # no spans: fall back to the leg's own summary speed
            total = float((details.get("Summary") or {}).get("Overview", {}).get("Duration") or 0)
            times = [total * c / cum[-1] if cum[-1] else 0.0 for c in cum]
        skip_first = 1 if path else 0  # legs share their joining vertex
        for v in range(skip_first, len(line)):
            path.append([round(line[v][1], 5), round(line[v][0], 5), round(km + cum[v], 3), round(secs + times[v], 1), limits[v]])
        km += cum[-1]
        secs += times[-1]
    if len(path) < 2:
        raise NoRoute("no road route found between these places")
    if km > MAX_ROUTE_KM:
        raise ValueError(f"route is too long: {MAX_ROUTE_KM} km at most")
    return path


def _add_road(roads, a_km, b_km, span, limit):
    """Appends [from_km, to_km, class, name, name_hi, ref, limit_kmh], merging a span into the last
    row when the road is the same."""
    row = [round(a_km, 2), round(b_km, 2), road_class(span), _span_name(span), _span_name(span, "hi"), _span_ref(span), limit or None]
    if roads and roads[-1][2:] == row[2:] and abs(roads[-1][1] - row[0]) < 0.05:
        roads[-1][1] = row[1]
    else:
        roads.append(row)


def road_at(roads, km):
    """The roads row at this km, or None (old cached routes have no roads)."""
    for r in roads or []:
        if r[0] <= km <= r[1]:
            return {"from_km": r[0], "to_km": r[1], "class": r[2], "name": r[3], "name_hi": r[4], "ref": r[5], "limit_kmh": r[6]}
    return None


def thin(path, max_points: int = MAX_PATH_POINTS):
    """Drop vertices closer than total/max_points to the last kept one. Keeps both ends."""
    if len(path) <= max_points:
        return path
    gap = path[-1][2] / max_points
    out = [path[0]]
    for p in path[1:-1]:
        if p[2] - out[-1][2] >= gap:
            out.append(p)
    out.append(path[-1])
    return out


def step_for(total_km: float) -> float:
    """~10 km between scored points, but at most ~40 points so scoring stays fast."""
    return max(10.0, total_km / 40)


def sample_path(path, step_km: float | None = None):
    """Points every ~step_km along the road with real ETAs.

    Returns [{"lat", "lon", "km", "eta_h", "limit_kmh"}], endpoints included.
    """
    total = path[-1][2]
    step = step_km or step_for(total)
    n = max(1, round(total / step))
    targets = [total * k / n for k in range(n + 1)]
    out, j = [], 0
    for target in targets:
        while j < len(path) - 2 and path[j + 1][2] < target:
            j += 1
        a, b = path[j], path[j + 1]
        f = (target - a[2]) / (b[2] - a[2]) if b[2] > a[2] else 0.0
        f = min(1.0, max(0.0, f))
        out.append(
            {
                "lat": round(a[0] + (b[0] - a[0]) * f, 4),
                "lon": round(a[1] + (b[1] - a[1]) * f, 4),
                "km": round(target, 1),
                "eta_h": round((a[3] + (b[3] - a[3]) * f) / 3600, 3),
                "limit_kmh": a[4] or b[4] or None,
            }
        )
    return out


ROUTE_VERSION = "v2"  # v2: routes carry `roads` (class, name, limit per stretch); v1 cache rows are ignored


def route_key(origin, destination, vehicle, alt: int = 0) -> str:
    raw = json.dumps([[round(origin[0], 3), round(origin[1], 3)], [round(destination[0], 3), round(destination[1], 3)], vehicle])
    raw = f"{ROUTE_VERSION}|{raw}" + (f"|alt{alt}" if alt else "")
    return hashlib.sha1(raw.encode()).hexdigest()


def _pack(response, index, vehicle, key):
    roads = []
    path = thin(build_path(response, index, roads))
    return {"path": path, "roads": roads, "distance_km": round(path[-1][2], 1),
            "duration_min": int(math.ceil(path[-1][3] / 60)), "vehicle": vehicle, "route_id": key}


def route(origin, destination, vehicle: str, cache=None, calculator=None, alt: int = 0):
    """Road path for a trip, cached for ROUTE_TTL_S.

    Returns {"path", "roads", "distance_km", "duration_min", "vehicle", "route_id"}. alt > 0 picks one
    of the alternatives() (computed, and cached, on the way)."""
    if vehicle not in VEHICLES:
        raise ValueError(f"vehicle must be one of {', '.join(VEHICLES)}")
    if not alt and cache is not None:
        hit = cache.get(route_key(origin, destination, vehicle))
        if hit is not None:
            return hit
    # One CalculateRoutes call gives the usual road and its alternatives, all cached: the road
    # comparison then costs no second call.
    opts = alternatives(origin, destination, vehicle, cache, calculator)
    if alt >= len(opts):
        raise ValueError("that route choice is no longer available: check the routes again")
    return opts[alt]


def alternatives(origin, destination, vehicle: str, cache=None, calculator=None) -> list:
    """Up to 1 + MAX_ALTERNATIVES road routes (the first is the usual one), each cached like route()."""
    if vehicle not in VEHICLES:
        raise ValueError(f"vehicle must be one of {', '.join(VEHICLES)}")
    keys = [route_key(origin, destination, vehicle, i) for i in range(1 + MAX_ALTERNATIVES)]
    head = "ALT" + keys[0]
    if cache is not None:
        n = cache.get(head)
        if n is not None:
            hits = [cache.get(k) for k in keys[: n["n"]]]
            if all(h is not None for h in hits):
                return hits
    if haversine_km(origin, destination) < 1:
        raise ValueError("origin and destination are the same place")
    calc = calculator or calculate
    response = calc(origin, destination, vehicle, alternatives=MAX_ALTERNATIVES)
    out = []
    for i in range(min(len(response.get("Routes") or []), 1 + MAX_ALTERNATIVES)):
        try:
            out.append(_pack(response, i, vehicle, keys[i]))
        except (NoRoute, ValueError):
            continue
    if not out:
        raise NoRoute("no road route found between these places")
    for i, r in enumerate(out):
        r["route_id"] = keys[i]
        r["alt"] = i
    if cache is not None:
        for k, r in zip(keys, out):
            cache.put(k, r)
        cache.put(head, {"n": len(out)})
    return out
