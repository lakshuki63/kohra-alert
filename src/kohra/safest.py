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
One fog measure everywhere: fog_km, km where visibility may drop under 500 m. A road is starred
safest only if it is clearly better (15 % fewer fog km than every other, or a better worst band);
otherwise "all roads have similar fog; take the fastest". Each road gets a distinct label.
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
    """One fog measure everywhere: km where visibility may drop under 500 m (fog_km)."""
    return (r["fog_km"], -r["worst_band"], r["fog_min"])


CLEARLY = 0.85  # the safest road needs at least 15 % fewer fog km than every other, or a better worst band


def clearly_better(best, others) -> bool:
    if not others:
        return False
    if all(best["worst_band"] > o["worst_band"] for o in others):
        return True
    return all(o["fog_km"] > 0 and best["fog_km"] <= CLEARLY * o["fog_km"] for o in others)


NOTE = {"shorter": ("छोटा", "shorter"), "fewer_fog": ("कम कोहरा", "less fog"), "faster": ("तेज़", "faster"), "longer": ("लंबा", "longer")}


def hi_names(route) -> dict:
    """English road name -> its Hindi name, where the map has one."""
    return {(r[3] or r[5]): (r[4] or r[3] or r[5]) for r in route.get("roads") or [] if r[3] or r[5]}


def labels(alts, out):
    """A distinct label per road: its most distinctive road name; where two still share one, a second
    distinctive road, else a note (shorter / less fog / faster / longer)."""
    kms = [road_km(r) for r in alts]
    for i, r in enumerate(out):
        r["label"], r["label_hi"] = r["via"], r["via_hi"]
    for _ in range(2):
        groups = {}
        for i, r in enumerate(out):
            groups.setdefault(r["label"], []).append(i)
        for name, idx in groups.items():
            if len(idx) < 2 or name is None:
                continue
            for i in idx:  # another road this one uses and the others in the group don't
                gain = {n: v - max(kms[j].get(n, 0) for j in idx if j != i) for n, v in kms[i].items() if n != name}
                if gain:
                    n = max(gain, key=gain.get)
                    if gain[n] >= 2 and n not in [out[j]["label"] for j in range(len(out))]:
                        out[i]["label"] = n
                        out[i]["label_hi"] = hi_names(alts[i]).get(n, n)
    groups = {}
    for i, r in enumerate(out):
        groups.setdefault(r["label"], []).append(i)
    for name, idx in groups.items():
        if len(idx) < 2:
            continue
        used = set()
        rest = sorted(idx, key=lambda i: out[i]["distance_km"])
        for i in rest:
            others = [out[j] for j in idx if j != i]
            r = out[i]
            for note, ok in (("shorter", all(r["distance_km"] < o["distance_km"] - 0.5 for o in others)),
                             ("fewer_fog", all(r["fog_km"] < o["fog_km"] for o in others)),
                             ("faster", all(r["fog_min"] < o["fog_min"] for o in others)),
                             ("longer", True)):
                if ok and note not in used:
                    used.add(note)
                    r["note"] = note
                    break
    for r in out:
        base_en = f"via {r['label']}" if r["label"] else f"Route {r['route'] + 1}"
        base_hi = f"{r['label_hi'] or r['label']} से" if r["label"] else f"रास्ता {r['route'] + 1}"
        if r.get("note"):
            base_en += f", {NOTE[r['note']][1]}"
            base_hi += f", {NOTE[r['note']][0]}"
        r["label"], r["label_hi"] = base_en, base_hi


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
    labels(alts, out)
    best = min(range(len(out)), key=lambda i: rank_key(out[i]))
    fastest = min(range(len(out)), key=lambda i: out[i]["fog_min"])
    clear = clearly_better(out[best], [r for i, r in enumerate(out) if i != best])
    for i, r in enumerate(out):
        r["safest"] = clear and i == best
        r["fastest"] = i == fastest
    return {"depart": out[0]["depart"], "safest": out[best]["route"] if clear else None,
            "similar": not clear, "fastest": out[fastest]["route"], "measure": "fog_km: km where visibility may drop under 500 m",
            "routes": out}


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
    return {"depart": out["depart"][11:16], "safest_route": out["safest"], "similar_fog": out["similar"],
            "routes": [{k: r[k] for k in ("route", "label", "distance_km", "fog_km", "fog_min")} for r in out["routes"]]}


def say(out, hi) -> str:
    rs = out["routes"]
    if len(rs) == 1:
        return "इस यात्रा के लिए एक ही सड़क रास्ता मिला।" if hi else "There is only one road route for this trip."
    name = lambda r: r["label_hi"] if hi else r["label"]  # noqa: E731
    fast = next(r for r in rs if r["fastest"])
    if all(r["fog_km"] == 0 for r in rs):
        return (f"किसी भी रास्ते पर कोहरा नहीं दिख रहा; सबसे तेज़ {name(fast)} है, {here.dur(fast['fog_min'], True)}।" if hi
                else f"No fog on any road at this time; the fastest is {name(fast)}, {here.dur(fast['fog_min'])}.")
    if out["similar"]:
        return (f"सभी रास्तों पर कोहरा लगभग बराबर है; सबसे तेज़ लें: {name(fast)}, कोहरे की धीमी रफ़्तार के साथ {here.dur(fast['fog_min'], True)}।" if hi
                else f"All roads have similar fog; take the fastest: {name(fast)}, {here.dur(fast['fog_min'])} with the fog slowdown.")
    best = next(r for r in rs if r["safest"])
    o = min((r for r in rs if not r["safest"]), key=rank_key)
    if hi:
        return (f"सबसे सुरक्षित {name(best)} है: {best['fog_km']} किमी पर दृश्यता 500 मीटर से कम हो सकती है, अगले पर {o['fog_km']} किमी। "
                f"कोहरे की धीमी रफ़्तार के साथ {here.dur(best['fog_min'], True)}।")
    return (f"Safest is {name(best)}: {best['fog_km']} km where visibility may drop under 500 m, against {o['fog_km']} km on the next best. "
            f"It takes {here.dur(best['fog_min'])} with the fog slowdown.")


@routes.route("POST", "/routes/compare", feature=FEATURE)
def routes_compare(req):
    return compare_trip(req.body)
