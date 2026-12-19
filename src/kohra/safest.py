"""Safest-route choice (feature "safest-route").

POST /routes/compare  {origin, destination, vehicle, depart_at?}
  -> {depart, safest: index, routes: [{route, route_id, via, distance_km, duration_min, fog_min,
      dense_km, fog_km, worst_band, path: [[lat, lon], ...]}]}

Amazon Location CalculateRoutes with MaxAlternatives (0-5 allowed; we ask for 2) gives up to
3 road routes. Each is forecast like /forecast for the same departure, then scored the way
Ride Mode drives it (kohra.here.forward: the hour you reach each point, safe speed in fog):
  dense_km   km under 200 m (bands 0-1) at the hour you get there
  fog_km     km under 500 m (bands 0-2)
  worst_band lowest band met (0 = under 50 m)
  fog_min    drive time with the fog slowdown
Safest = least dense km, then the better worst band, then less fog, then the shorter time.
Selecting a route in the page sends route: <index> with the usual /forecast body.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from . import geo, here, routes

FEATURE = "safest-route"
DRAW_POINTS = 400


def road_km(route, hi=False) -> dict:
    """km per named non-local road on the route."""
    km = {}
    for r in route.get("roads") or []:
        if r[2] == "local":
            continue
        name = ((r[4] or r[3]) if hi else r[3]) or r[5]
        if name:
            km[name] = km.get(name, 0) + (r[1] - r[0])
    return km


def vias(alts, hi=False) -> list:
    """A name for each route that tells it apart: the road it uses most that the others use least
    (all three Greater Noida -> Agra routes start on the Yamuna Expressway)."""
    kms = [road_km(r, hi) for r in alts]
    out = []
    for i, km in enumerate(kms):
        if not km:
            out.append(None)
            continue
        others = [k for j, k in enumerate(kms) if j != i]
        gain = {n: v - max((o.get(n, 0) for o in others), default=0) for n, v in km.items()}
        best = max(gain, key=gain.get)
        out.append(best if gain[best] >= 5 else max(km, key=km.get))
    return out


def score(result) -> dict:
    """Fog met by a trip leaving at the result's planned departure (else now)."""
    d = result.get("planned") or result["departures"][0]
    k0 = result["times"].index(d["time"])
    hours, left = here.forward(result, k0, 0.0, 0.0)
    pts = result["points"]
    dense = fog = 0.0
    worst = 4
    for j, p in enumerate(pts):
        a = (pts[j - 1]["km"] + p["km"]) / 2 if j else 0
        b = (p["km"] + pts[j + 1]["km"]) / 2 if j < len(pts) - 1 else p["km"]
        band = result["bands"][j][hours[j]]
        worst = min(worst, band)
        if band <= 1:
            dense += b - a
        if band <= here.FOG_MAX_BAND:
            fog += b - a
    return {"depart": d["time"], "dense_km": round(dense), "fog_km": round(fog), "worst_band": worst,
            "fog_min": round(left * 60), "risk": d["risk"]}


def rank_key(r):
    return (r["dense_km"], -r["worst_band"], r["fog_km"], r["fog_min"])


def _thin(path, n=DRAW_POINTS):
    step = max(1, len(path) // n)
    out = [[p[0], p[1]] for p in path[::step]]
    if out[-1] != [path[-1][0], path[-1][1]]:
        out.append([path[-1][0], path[-1][1]])
    return out


def compare(alts, forecaster) -> dict:
    """alts: geo.alternatives() output; forecaster(route) -> /forecast result for the departure."""
    with ThreadPoolExecutor(max_workers=len(alts)) as pool:
        results = list(pool.map(forecaster, alts))
    out = []
    names, names_hi = vias(alts), vias(alts, hi=True)
    for i, (r, res) in enumerate(zip(alts, results)):
        s = score(res)
        out.append({"route": r.get("alt", i), "route_id": r.get("route_id"), "via": names[i], "via_hi": names_hi[i],
                    "distance_km": r["distance_km"], "duration_min": r["duration_min"], **s, "path": _thin(r["path"])})
    best = min(range(len(out)), key=lambda i: rank_key(out[i]))
    for i, r in enumerate(out):
        r["safest"] = i == best
    return {"depart": out[0]["depart"], "safest": out[best]["route"], "routes": out}


def compare_trip(body) -> dict:
    import handlers
    from . import service

    t = handlers._trip_input(body)
    if t is None:
        raise ValueError("give origin and destination")
    alts = geo.alternatives(*t, cache=handlers._route_cache())
    depart_at = body.get("depart_at")
    return compare(alts, lambda r: service.route_forecast(trip=r, depart_at=depart_at, cache=handlers._cache()))


def for_model(out) -> dict:
    return {"depart": out["depart"][11:16], "safest_route": out["safest"],
            "routes": [{k: r[k] for k in ("route", "via", "distance_km", "dense_km", "fog_km", "fog_min")} for r in out["routes"]]}


def say(out, hi) -> str:
    rs = out["routes"]
    best = next(r for r in rs if r["safest"])
    via = (best.get("via_hi") if hi else None) or best.get("via")
    name_en = f"the route via {via}" if via else f"route {best['route'] + 1}"
    name_hi = f"{via} वाला रास्ता" if via else f"रास्ता {best['route'] + 1}"
    if len(rs) == 1:
        return "इस यात्रा के लिए एक ही सड़क रास्ता मिला।" if hi else "There is only one road route for this trip."
    others = [r for r in rs if not r["safest"]]
    o = min(others, key=rank_key)
    if best["dense_km"] == o["dense_km"] == 0 and best["fog_km"] == o["fog_km"] == 0:
        return (f"किसी भी रास्ते पर कोहरा नहीं दिख रहा; {name_hi} {best['fog_min']} मिनट का है।" if hi
                else f"No fog on any route at this time; {name_en} takes {best['fog_min']} minutes.")
    if best["dense_km"] == o["dense_km"]:
        if hi:
            return (f"सबसे सुरक्षित {name_hi} है: इस पर {best['fog_km']} किमी कोहरा है, दूसरे पर {o['fog_km']} किमी। "
                    f"इसमें कोहरे की धीमी रफ़्तार के साथ {best['fog_min']} मिनट लगेंगे।")
        return (f"Safest is {name_en}: {best['fog_km']} km of fog against {o['fog_km']} km on the next best. "
                f"It takes {best['fog_min']} minutes with the fog slowdown.")
    if hi:
        return (f"सबसे सुरक्षित {name_hi} है: {best['dense_km']} किमी घना कोहरा, दूसरे पर {o['dense_km']} किमी। "
                f"इसमें कोहरे की धीमी रफ़्तार के साथ {best['fog_min']} मिनट लगेंगे।")
    return (f"Safest is {name_en}: {best['dense_km']} km of dense fog against {o['dense_km']} km on the next best. "
            f"It takes {best['fog_min']} minutes with the fog slowdown.")


@routes.route("POST", "/routes/compare", feature=FEATURE)
def routes_compare(req):
    return compare_trip(req.body)
