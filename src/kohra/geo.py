"""Real roads and place search with Amazon Location Service (geo-places, geo-routes).

The Lambda signs these calls with its IAM role: no API key. Network calls live in
suggest/get_place/calculate; build_path and sample_path are pure and unit-tested.
"""
from __future__ import annotations

import hashlib
import json
import math

from .route import MAX_ROUTE_KM, haversine_km

# Our vehicle names → Amazon Location travel modes.
VEHICLES = {"bike": "Scooter", "car": "Car", "truck": "Truck"}
INDIA_CENTER = [78.9, 22.5]  # lon, lat
MAX_PATH_POINTS = 1500  # enough to draw the road and snap GPS to it
ROUTE_TTL_S = 6 * 3600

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


def _call(fn, **kw):
    try:
        return fn(**kw)
    except Exception as e:  # botocore errors; keep the import lazy
        code = getattr(e, "response", {}).get("Error", {}).get("Code", "")
        if code in ("ValidationException", "ResourceNotFoundException"):
            raise NoRoute("no road route found between these places") from e
        raise MapsError(f"Amazon Location failed: {e!r}") from e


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
def calculate(origin, destination, vehicle: str):
    """Raw CalculateRoutes response. origin/destination are [lat, lon]."""
    return _call(
        _client("geo-routes").calculate_routes,
        Origin=[origin[1], origin[0]],
        Destination=[destination[1], destination[0]],
        TravelMode=VEHICLES[vehicle],
        LegGeometryFormat="Simple",
        SpanAdditionalFeatures=["Distance", "Duration", "TypicalDuration", "SpeedLimit"],
    )


def build_path(response):
    """Route response → [[lat, lon, km, seconds, limit_kmh], ...] at every road vertex.

    Each span (a stretch with one speed limit) has a travel time; it is spread over
    the span's vertices by distance. TypicalDuration (no live traffic) is preferred
    because departures can be up to 18 hours away.
    """
    routes = response.get("Routes") or []
    if not routes:
        raise NoRoute("no road route found between these places")
    path, km, secs = [], 0.0, 0.0
    for leg in routes[0].get("Legs", []):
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


def route_key(origin, destination, vehicle) -> str:
    raw = json.dumps([[round(origin[0], 3), round(origin[1], 3)], [round(destination[0], 3), round(destination[1], 3)], vehicle])
    return hashlib.sha1(raw.encode()).hexdigest()


def route(origin, destination, vehicle: str, cache=None, calculator=None):
    """Road path for a trip, cached for ROUTE_TTL_S. Returns {"path", "distance_km", "duration_min", "vehicle"}."""
    if vehicle not in VEHICLES:
        raise ValueError(f"vehicle must be one of {', '.join(VEHICLES)}")
    key = route_key(origin, destination, vehicle)
    if cache is not None:
        hit = cache.get(key)
        if hit is not None:
            return hit
    if haversine_km(origin, destination) < 1:
        raise ValueError("origin and destination are the same place")
    path = thin(build_path((calculator or calculate)(origin, destination, vehicle)))
    out = {
        "path": path,
        "distance_km": round(path[-1][2], 1),
        "duration_min": int(math.ceil(path[-1][3] / 60)),
        "vehicle": vehicle,
    }
    if cache is not None:
        cache.put(key, out)
    return out
