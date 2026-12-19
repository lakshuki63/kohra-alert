"""Pull-over plan: where to wait out dense fog, and when it should clear (feature "pull-over").

POST /pullover  {origin, destination, vehicle, depart_at}   (the /forecast trip body)
  -> {depart, fog: {from_km, to_km, band, arrive} | null,
      clear: "YYYY-MM-DDTHH:00" | null, clears_in_forecast: bool, forecast_end,
      wait_at_start: bool, stops: [{name, kind, lat, lon, km, distance_m, arrive, wait_min}],
      stops_error: bool}

For the trip leaving at depart_at it finds the first stretch where visibility may drop
under 200 m (bands 0-1) at the hour the driver gets there, then:
  * clear: the first forecast hour, from the arrival hour on, at which every point of
    that stretch is back above 200 m. A forecast, never a promise: the page says "should".
  * stops: 1-3 safe places to wait BEFORE the stretch (fuel station, dhaba or restaurant,
    toll plaza) within STOP_RADIUS_M of the road, found with Amazon Location
    SearchNearby (the same call Rider Guard uses), one per search point 8-40 km before it.

Pure helpers (dense_stretch, clear_hour, at_km, search_kms, pick) are unit-tested in
tests/test_pullover.py; the copilot calls plan() for its find_safe_stop tool.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

from . import geo, routes
from .route import eta_hours

FEATURE = "pull-over"
DENSE_BAND = 1          # band index: 0 = under 50 m, 1 = 50-200 m
SEARCH_BEFORE_KM = (8, 20, 40)   # look for a stop this far before the fog
MIN_KM_FROM_START = 3   # a stop closer than this to the start: just wait where you are
MAX_STOPS = 3
STOP_RADIUS_M = 2500
STOP_CATEGORIES = ["petrol-gasoline_station", "restaurant", "tollbooth"]
KIND_RANK = {"fuel": 0, "dhaba": 1, "toll": 2}  # lit, staffed, toilets, 24 h: a pump first
DHABA_WORDS = ("dhaba", "dhabha", "dhaaba", "ढाबा")
# Listed as petrol stations but they sell cooking-gas cylinders (LPG dealers): no forecourt to wait on
LPG_WORDS = ("indane", "bharatgas", "bharat gas", "hp gas", "gas agency", "gas service", "lpg")


# ---------- pure helpers ----------
def depart_index(result: dict) -> int:
    """Index into result["times"] of the trip's departure (planned, else leaving now)."""
    d = result.get("planned") or (result["departures"][0] if result.get("departures") else None)
    if d is None:
        raise ValueError("no departures in the forecast")
    return result["times"].index(d["time"])


def _hour_at(result, p, k0):
    n = len(result["times"])
    return min(n - 1, k0 + int(round(eta_hours(result["points"][p], result.get("speed_kmh") or 60))))


def dense_stretch(result: dict, k0: int):
    """First run of points under 200 m at the hour the driver reaches them, or None.

    {from_i, to_i, from_km, to_km, band (worst), hour (index the driver reaches from_i)}
    """
    pts, bands = result["points"], result["bands"]
    run = None
    for p in range(len(pts)):
        b = bands[p][_hour_at(result, p, k0)]
        if b <= DENSE_BAND:
            if run is None:
                run = {"from_i": p, "to_i": p, "band": b, "hour": _hour_at(result, p, k0)}
            else:
                run["to_i"], run["band"] = p, min(run["band"], b)
        elif run is not None:
            break
    if run is None:
        return None
    # each point stands for the road halfway to its neighbours
    i, j = run["from_i"], run["to_i"]
    run["from_km"] = pts[i]["km"] if i == 0 else (pts[i - 1]["km"] + pts[i]["km"]) / 2
    run["to_km"] = pts[j]["km"] if j == len(pts) - 1 else (pts[j]["km"] + pts[j + 1]["km"]) / 2
    return run


def clear_hour(result: dict, stretch: dict):
    """First hour index, from the arrival hour on, when the whole stretch is above 200 m.

    Leaving the stop at hour k, each point is reached at k + its drive time from the
    stretch start. None if it does not clear within the forecast.
    """
    pts, bands, n = result["points"], result["bands"], len(result["times"])
    speed = result.get("speed_kmh") or 60
    t0 = eta_hours(pts[stretch["from_i"]], speed)
    span = range(stretch["from_i"], stretch["to_i"] + 1)
    for k in range(stretch["hour"], n):
        hours = [k + int(round(eta_hours(pts[p], speed) - t0)) for p in span]
        if all(h < n for h in hours) and all(bands[p][h] > DENSE_BAND for p, h in zip(span, hours)):
            return k
        if any(h >= n for h in hours):
            return None
    return None


def at_km(points: list, km: float) -> dict:
    """{lat, lon, km, eta_h} on the route at this km (linear between scored points)."""
    for a, b in zip(points, points[1:]):
        if a["km"] <= km <= b["km"]:
            f = (km - a["km"]) / (b["km"] - a["km"]) if b["km"] > a["km"] else 0.0
            out = {k: a[k] + (b[k] - a[k]) * f for k in ("lat", "lon", "km")}
            out["eta_h"] = a.get("eta_h", 0) + (b.get("eta_h", 0) - a.get("eta_h", 0)) * f
            return {"lat": round(out["lat"], 5), "lon": round(out["lon"], 5), "km": round(out["km"], 1), "eta_h": round(out["eta_h"], 3)}
    p = points[0] if km < points[0]["km"] else points[-1]
    return {"lat": p["lat"], "lon": p["lon"], "km": p["km"], "eta_h": p.get("eta_h", 0)}


def search_kms(from_km: float) -> list:
    """Route km to search around for a stop, nearest the fog first; none if the fog is at the start."""
    return [round(from_km - d, 1) for d in SEARCH_BEFORE_KM if from_km - d >= MIN_KM_FROM_START]


def kind(item: dict):
    cats = item.get("categories") or []
    name = (item.get("name") or "").lower()
    if "petrol-gasoline_station" in cats:
        return None if any(w in name for w in LPG_WORDS) else "fuel"
    if "tollbooth" in cats or "toll" in name:
        return "toll"
    if "restaurant" in cats or any(w in name for w in DHABA_WORDS):
        return "dhaba"
    return None


def pick(found: list) -> list:
    """Best place per search point, at most MAX_STOPS, no place twice.

    found: [(target {lat, lon, km, eta_h}, [SearchNearby items])], nearest the fog first.
    Within a point: fuel before dhaba before toll, then the closest to the road.
    """
    out, seen = [], set()
    for target, items in found:
        best = None
        for it in items:
            k = kind(it)
            if k is None or not it.get("name") or it.get("lat") is None:
                continue
            key = (it["name"].lower(), round(it["lat"], 3), round(it["lon"], 3))
            if key in seen:
                continue
            score = (KIND_RANK[k], it.get("distance_m") or 0)
            if best is None or score < best[0]:
                best = (score, key, {"name": it["name"], "kind": k, "lat": it["lat"], "lon": it["lon"],
                                     "distance_m": it.get("distance_m"), "km": target["km"], "eta_h": target["eta_h"]})
        if best:
            seen.add(best[1])
            out.append(best[2])
        if len(out) >= MAX_STOPS:
            break
    return out


def _iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M")


def plan(result: dict, finder=None) -> dict:
    """The pull-over plan for a /forecast result (its planned departure, else leaving now)."""
    k0 = depart_index(result)
    times = result["times"]
    depart = datetime.fromisoformat(times[k0])
    out = {"depart": times[k0], "fog": None, "clear": None, "clears_in_forecast": False,
           "forecast_end": times[-1], "wait_at_start": False, "stops": [], "stops_error": False}
    s = dense_stretch(result, k0)
    if s is None:
        return out
    pts = result["points"]
    arrive = depart + timedelta(hours=at_km(pts, s["from_km"])["eta_h"])
    out["fog"] = {"from_km": round(s["from_km"]), "to_km": round(s["to_km"]), "band": s["band"], "arrive": _iso(arrive)}
    k = clear_hour(result, s)
    if k is not None:
        out["clear"], out["clears_in_forecast"] = times[k], True
    kms = search_kms(s["from_km"])
    if not kms:
        out["wait_at_start"] = True
        return out
    targets = [at_km(pts, km) for km in kms]
    find = finder or search_places
    found, failed = [], False

    def one(t):
        try:
            return t, find(t["lat"], t["lon"])
        except Exception as e:  # one failed search loses that stop only
            print(f"pull-over search failed: {e!r}")
            return t, None

    with ThreadPoolExecutor(max_workers=len(targets)) as pool:
        for t, items in pool.map(one, targets):
            if items is None:
                failed = True
            else:
                found.append((t, items))
    stops = pick(found)
    clear_at = datetime.fromisoformat(out["clear"]) if out["clear"] else None
    for st in stops:
        at = depart + timedelta(hours=st.pop("eta_h"))
        st["arrive"] = _iso(at)
        st["wait_min"] = max(0, round((clear_at - at).total_seconds() / 60)) if clear_at else None
    out["stops"], out["stops_error"] = stops, failed and not stops
    return out


# ---------- network ----------
def search_places(lat, lon):
    """Fuel stations, restaurants and toll plazas within STOP_RADIUS_M (Amazon Location SearchNearby)."""
    r = geo._call(
        geo._client("geo-places").search_nearby,
        QueryPosition=[lon, lat],
        QueryRadius=STOP_RADIUS_M,
        MaxResults=10,
        Filter={"IncludeCategories": STOP_CATEGORIES, "IncludeCountries": ["IND"]},
    )
    out = []
    for it in r.get("ResultItems", []):
        pos = it.get("Position") or [None, None]
        out.append({
            "name": it.get("Title", ""),
            "lat": round(pos[1], 5) if pos[1] is not None else None,
            "lon": round(pos[0], 5) if pos[0] is not None else None,
            "distance_m": it.get("Distance"),
            "categories": [c.get("Id") for c in it.get("Categories") or []],
        })
    return out


def plan_for_trip(body: dict, finder=None, now=None) -> dict:
    """Forecast the trip in body (as /forecast does, through the same caches), then plan()."""
    import handlers  # lazy: handlers imports this module

    from . import service

    trip = handlers._trip(body)
    if trip is None:
        raise ValueError("give origin and destination")
    result = service.route_forecast(trip=trip, depart_at=body.get("depart_at"), now=now, cache=handlers._cache())
    return plan(result, finder)


@routes.route("POST", "/pullover", feature=FEATURE)
def pullover(req):
    return plan_for_trip(req.body)
