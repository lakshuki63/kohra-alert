"""Co-pilot "here" tools: answers about where the driver is NOW (feature "copilot-here").

In Ride Mode the browser sends, with every /ask, context.here:
  {lat, lon, km, speed_kmh, heading, route_id, at}
km is the distance driven along the route (ride.js snaps GPS to the road), `at` the ride clock
(a demo ride replays a later departure, so its clock is not now). Without `here` the tools
answer for the start of the trip.

Tools (Bedrock tool use, and the same tools picked by intent() when no model is used):
  fog_ahead()        the next fog zone from the current km: start, end, length, minutes to reach
                     and to cross at the safe speed, and when it should clear
  nearby(kind)       fuel|food|rest|toilet|hospital|police|ev: Amazon Location SearchNearby around
                     points AHEAD on the route (default 40 km), projected to route km, nearest 3
  weather_here()     temperature, feels-like (wind chill at riding speed on a bike), dense-fog
                     probability this hour, PM2.5 band
  road_here()        road class, name and speed limit at the current km (route spans)
  can_stop_here()    a FIXED rule from the road class, never the model
  eta()              arrival time with the fog slowdown
  emergency()        nearest hospital and police within 20 km ahead or behind; the page shows 112

The fog maths mirrors web/ride-core.js forward()/zones() (moderate fog or worse is a zone; under
50 m the plan is a 15 km/h crawl), so the voice and the ride screen agree. Pure parts are tested in
tests/test_here.py.
"""
from __future__ import annotations

import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

from . import geo, routes
from .route import haversine_km

FEATURE = "copilot-here"
FOG_MAX_BAND = 2       # ride-core FOG_ZONE_MAX_BAND: moderate (200-500 m) or worse
STOP_KMH = 15          # ride-core STOP_KMH: planned crawl under 50 m
LOOK_AHEAD_KM = 40
SEARCH_STEP_KM = 8
SEARCH_RADIUS_M = 5000
MAX_OFF_ROAD_M = 1500
EMERGENCY_KM = 20
MOVING_KMH = 5

# Amazon Location category ids, each checked live with SearchNearby in ap-southeast-2 (Dec 2026).
# There is no toilet category (public_toilet, restroom, toilets are rejected): fuel stations and
# restaurants are where highway toilets are, and the answer says so.
KINDS = {
    "fuel": ["petrol-gasoline_station"],
    "food": ["restaurant", "fast_food", "tea_house"],
    "rest": ["petrol-gasoline_station", "tollbooth", "restaurant"],
    "toilet": ["petrol-gasoline_station", "restaurant"],
    "hospital": ["hospital"],
    "police": ["police_station", "police_box"],
    "ev": ["ev_charging_station"],
}
KIND_WORD = {
    "fuel": ("fuel station", "पेट्रोल पंप"), "food": ("place to eat", "खाने की जगह"),
    "rest": ("safe place to stop", "रुकने की सुरक्षित जगह"), "toilet": ("fuel station or dhaba with a toilet", "शौचालय वाला पेट्रोल पंप या ढाबा"),
    "hospital": ("hospital", "अस्पताल"), "police": ("police station", "पुलिस थाना"), "ev": ("EV charger", "EV चार्जर"),
}
EXIT_RE = re.compile(r"\bexit\b|\bramp\b|interchange|एग्ज़िट|निकास", re.I)
LPG_WORDS = ("indane", "bharatgas", "bharat gas", "hp gas", "gas agency", "gas service", "lpg")
BAND_KEYS = ["very_dense", "dense", "moderate", "shallow", "clear"]
BAND_EN = {"very_dense": "under 50 m", "dense": "50 to 200 m", "moderate": "200 to 500 m"}
BAND_HI = {"very_dense": "50 मीटर से कम", "dense": "50 से 200 मीटर", "moderate": "200 से 500 मीटर"}



def dur(minutes, hi=False) -> str:
    """One duration format everywhere: "45 min", "2 h 32 min" (Hindi "2 घंटे 32 मिनट"); never "259 minutes"."""
    m = max(0, int(round(minutes)))
    h, m = divmod(m, 60)
    if hi:
        return f"{h} घंटे {m} मिनट" if h and m else f"{h} घंटे" if h else f"{m} मिनट"
    return f"{h} h {m} min" if h and m else f"{h} h" if h else f"{m} min"

def _round(x) -> int:
    """JavaScript Math.round (ride-core.js), not Python's banker's rounding."""
    return int(math.floor(x + 0.5))


def _num(v, low, high):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if low <= v <= high and not math.isnan(v) else None


# ---------- input ----------
def clean_here(raw) -> dict | None:
    """The browser's position on the route, with sane types, or None."""
    if not isinstance(raw, dict):
        return None
    out = {
        "lat": _num(raw.get("lat"), 5, 38), "lon": _num(raw.get("lon"), 67, 98),
        "km": _num(raw.get("km"), 0, 5000), "speed_kmh": _num(raw.get("speed_kmh"), 0, 300),
        "heading": _num(raw.get("heading"), 0, 360),
    }
    if isinstance(raw.get("route_id"), str) and re.fullmatch(r"[0-9a-f]{40}", raw["route_id"]):
        out["route_id"] = raw["route_id"]
    try:  # the ride clock: a demo ride replays a later departure ("clock" is accepted too)
        out["at"] = datetime.fromisoformat(str(raw.get("at") or raw.get("clock") or "")[:16])
    except ValueError:
        out["at"] = None
    # Ride Mode's own ETA (ride-core etaHours with your pace): the spoken ETA must match the screen
    out["left_h"] = _num(raw.get("left_h"), 0, 48)
    out["left_km"] = _num(raw.get("left_km"), 0, 5000)
    if out["km"] is None and (out["lat"] is None or out["lon"] is None):
        return None
    return {k: v for k, v in out.items() if v is not None}


def snap_km(path, lat, lon) -> float:
    """Route km of the path vertex closest to lat/lon (path rows are [lat, lon, km, ...])."""
    best = min(path, key=lambda p: (p[0] - lat) ** 2 + ((p[1] - lon) * math.cos(math.radians(lat))) ** 2)
    return best[2]


def point_at(path, km):
    """[lat, lon] on the path at this km."""
    for a, b in zip(path, path[1:]):
        if a[2] <= km <= b[2]:
            f = (km - a[2]) / (b[2] - a[2]) if b[2] > a[2] else 0
            return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    p = path[0] if km < path[0][2] else path[-1]
    return [p[0], p[1]]


def project(path, lat, lon, lo_km, hi_km):
    """(route km, metres off the road) of a place, looking only at the path between lo_km and hi_km."""
    best = None
    for p in path:
        if lo_km <= p[2] <= hi_km:
            d = haversine_km((p[0], p[1]), (lat, lon))
            if best is None or d < best[1]:
                best = (p[2], d)
    return (None, None) if best is None else (best[0], best[1] * 1000)


# ---------- fog (mirrors ride-core.js) ----------
def eta_at(points, km) -> float:
    if km <= points[0]["km"]:
        return 0.0
    for a, b in zip(points, points[1:]):
        if km <= b["km"]:
            f = (km - a["km"]) / ((b["km"] - a["km"]) or 1)
            return a["eta_h"] + (b["eta_h"] - a["eta_h"]) * f
    return points[-1]["eta_h"]


def clock(result, at: datetime):
    """(k0, tH): the hour index of `at` in result["times"] and the hours past it."""
    t0 = datetime.fromisoformat(result["times"][0])
    h = (at - t0).total_seconds() / 3600
    k0 = max(0, min(len(result["times"]) - 1, int(math.floor(h))))
    return k0, max(0.0, h - k0)


def forward(result, k0, tH, cur_km):
    """ride-core forward(): the hour index each point is reached, and hours to the end."""
    pts, T = result["points"], len(result["times"])
    hours, acc = [], 0.0
    for j, p in enumerate(pts):
        s0 = (pts[j - 1]["km"] + p["km"]) / 2 if j else 0
        e0 = (p["km"] + pts[j + 1]["km"]) / 2 if j < len(pts) - 1 else p["km"]
        h = min(T - 1, max(0, k0 + _round(tH + acc)))
        hours.append(h)
        s = max(s0, cur_km)
        if e0 <= s:
            continue
        band, base = result["bands"][j][h], eta_at(pts, e0) - eta_at(pts, s)
        fog_v = STOP_KMH if band == 0 else result["safe_kmh"][j][h] if band <= FOG_MAX_BAND else None
        acc += max(base, (e0 - s) / fog_v) if fog_v else base
    return hours, acc


def zones(result, hours):
    """ride-core zones(): runs of points in moderate fog or worse at the hour they are reached."""
    pts, out, cur = result["points"], [], None
    for i, p in enumerate(pts):
        h = hours[i]
        band, safe = result["bands"][i][h], result["safe_kmh"][i][h]
        if band <= FOG_MAX_BAND:
            start = (pts[i - 1]["km"] + p["km"]) / 2 if i else 0
            end = (p["km"] + pts[i + 1]["km"]) / 2 if i < len(pts) - 1 else p["km"]
            if cur is None:
                cur = {"from_i": i, "to_i": i, "start_km": start, "end_km": end, "band": band,
                       "safe": None if band == 0 else safe, "stop": band == 0, "hour": h}
                out.append(cur)
            else:
                cur.update(to_i=i, end_km=end, band=min(cur["band"], band))
                if band == 0:
                    cur["stop"] = True
                else:
                    cur["safe"] = safe if cur["safe"] is None else min(cur["safe"], safe)
        else:
            cur = None
    return out


def clears_at(result, zone):
    """First hour index, from when the driver reaches the zone, at which all of it is above 500 m."""
    pts, bands, n = result["points"], result["bands"], len(result["times"])
    t0 = pts[zone["from_i"]]["eta_h"]
    span = range(zone["from_i"], zone["to_i"] + 1)
    for k in range(zone["hour"], n):
        hrs = [k + _round(pts[p]["eta_h"] - t0) for p in span]
        if any(h >= n for h in hrs):
            return None
        if all(bands[p][h] > FOG_MAX_BAND for p, h in zip(span, hrs)):
            return k
    return None


def cross_hours(points, a, b, zone) -> float:
    """Hours to drive a..b inside a zone: the route's time, but no faster than its safe speed."""
    base = eta_at(points, b) - eta_at(points, a)
    v = STOP_KMH if zone.get("stop") else zone.get("safe")
    return max(base, (b - a) / v) if v else base


# ---------- the ride now ----------
class Ride:
    """A trip forecast seen from the driver's current position and clock."""

    def __init__(self, trip_route, result, here=None, now=None):
        self.route, self.result = trip_route, result
        here = here or {}
        self.here = here
        self.speed = here.get("speed_kmh")
        if here.get("km") is not None:
            self.km = min(here["km"], result["points"][-1]["km"])
        elif here.get("lat") is not None:
            self.km = snap_km(trip_route["path"], here["lat"], here["lon"])
        else:
            self.km = 0.0
        self.at = here.get("at") or now or datetime.fromisoformat(result["times"][0])
        self.k0, self.tH = clock(result, self.at)
        self.hours, self.left_h = forward(result, self.k0, self.tH, self.km)
        self.zones = [z for z in zones(result, self.hours) if z["end_km"] > self.km]

    @property
    def moving(self) -> bool:
        return (self.speed or 0) >= MOVING_KMH

    @property
    def total_km(self) -> float:
        return self.result["points"][-1]["km"]

    def zone(self):
        return self.zones[0] if self.zones else None

    def inside(self, z=None) -> bool:
        z = z or self.zone()
        return bool(z) and z["start_km"] <= self.km < z["end_km"]

    def position(self):
        if self.here.get("lat") is not None and self.here.get("lon") is not None:
            return [self.here["lat"], self.here["lon"]]
        return point_at(self.route["path"], self.km)

    def time_at(self, k: int) -> str:
        return self.result["times"][k][11:16]

    def point_index(self, km=None) -> int:
        km = self.km if km is None else km
        pts = self.result["points"]
        return min(range(len(pts)), key=lambda i: abs(pts[i]["km"] - km))


# ---------- pure tool bodies (given a Ride) ----------
def screen_zone(ride: Ride, raw):
    """The fog zone the ride screen shows (ride-core zones() with your real pace), as a here-zone,
    so what is spoken matches the screen. None if raw is not usable."""
    if not isinstance(raw, dict):
        return None
    a, b = _num(raw.get("start_km"), 0, 5000), _num(raw.get("end_km"), 0, 5000)
    band = raw.get("band") if raw.get("band") in (0, 1, 2) else None
    if a is None or b is None or b <= a or band is None:
        return None
    pts = ride.result["points"]
    idx = [i for i, p in enumerate(pts) if a <= p["km"] <= b] or [ride.point_index((a + b) / 2)]
    safe = _num(raw.get("safe_kmh"), 5, 200)
    return {"from_i": idx[0], "to_i": idx[-1], "start_km": a, "end_km": b, "band": band, "stop": band == 0,
            "safe": None if band == 0 else (safe or min(ride.result["safe_kmh"][i][ride.hours[i]] for i in idx)),
            "hour": ride.hours[idx[0]]}


def fog_ahead(ride: Ride, zone=None) -> dict:
    z = zone or ride.zone()
    if z is None:
        return {"fog_ahead": False, "km_now": round(ride.km), "checked_to_km": round(ride.total_km)}
    pts = ride.result["points"]
    a = max(z["start_km"], ride.km)
    reach_h = 0 if ride.inside(z) else eta_at(pts, z["start_km"]) - eta_at(pts, ride.km)
    k = clears_at(ride.result, z)
    return {
        "fog_ahead": True, "inside": ride.inside(z), "km_now": round(ride.km),
        "start_km": round(z["start_km"]), "end_km": round(z["end_km"]),
        "km_to_start": max(0, round(z["start_km"] - ride.km)), "km_to_end": max(0, round(z["end_km"] - ride.km)),
        "length_km": max(1, round(z["end_km"] - a)),
        "minutes_to_reach": _round(reach_h * 60), "minutes_to_cross": max(1, _round(cross_hours(pts, a, z["end_km"], z) * 60)),
        "visibility": BAND_KEYS[z["band"]], "safe_kmh": None if z["stop"] else z["safe"], "consider_stopping": z["stop"],
        "clears_by": ride.time_at(k) if k is not None else None,
        "forecast_ends": ride.result["times"][-1][11:16] if k is None else None,
    }


def eta(ride: Ride, label: str = "") -> dict:
    """Arrival from the ride clock. In Ride Mode the screen's own estimate (here.left_h, with your pace)
    is used, so the spoken time is the one on the ETA line; else this module's forward() estimate."""
    pts = ride.result["points"]
    plain_h = max(0.0, pts[-1]["eta_h"] - eta_at(pts, ride.km))
    left_h = ride.here.get("left_h")
    left_h = ride.left_h if left_h is None else left_h
    left_km = ride.here.get("left_km")
    arrive = ride.at + timedelta(hours=left_h)
    dest = label.split("→")[-1].strip() if "→" in label else ""
    return {
        "destination": dest or None, "km_left": round(ride.total_km - ride.km if left_km is None else left_km),
        "arrive_at": arrive.strftime("%H:%M"), "arrive_day": arrive.strftime("%Y-%m-%d"),
        "hours_left": round(left_h, 2), "fog_delay_min": max(0, _round((left_h - plain_h) * 60)),
        "clock": ride.at.strftime("%H:%M"),
    }


def road_here(ride: Ride) -> dict:
    r = geo.road_at(ride.route.get("roads"), ride.km)
    pts = ride.result["points"]
    limit = (r or {}).get("limit_kmh") or pts[ride.point_index()].get("limit_kmh")
    if r is None:
        return {"known": False, "km_now": round(ride.km), "limit_kmh": limit}
    return {"known": True, "km_now": round(ride.km), "class": r["class"], "name": r["name"], "name_hi": r["name_hi"],
            "ref": r["ref"], "limit_kmh": limit, "until_km": round(r["to_km"])}


def place_kind(cats, name) -> str | None:
    n = (name or "").lower()
    if "petrol-gasoline_station" in cats:
        return None if any(w in n for w in LPG_WORDS) else "fuel"
    if "ev_charging_station" in cats:
        return "ev"
    if "tollbooth" in cats or "toll plaza" in n:
        return "toll"
    if "hospital" in cats:
        return "hospital"
    if {"police_station", "police_box"} & set(cats):
        return "police"
    if {"restaurant", "fast_food", "tea_house"} & set(cats):
        return "food"
    return None


def fog_side(ride: Ride, km, zone=None) -> str | None:
    z = zone or ride.zone()
    if z is None:
        return None
    if km < z["start_km"]:
        return "before_fog"
    return "in_fog" if km < z["end_km"] else "after_fog"


def search_kms(ride: Ride, ahead_km=LOOK_AHEAD_KM, behind_km=0) -> list:
    lo, hi = max(0.0, ride.km - behind_km), min(ride.total_km, ride.km + ahead_km)
    out, k = [], lo + 2
    while k < hi:
        out.append(round(k, 1))
        k += SEARCH_STEP_KM
    out.append(round(hi, 1))
    return sorted(set(out))


BUCKET_KM = 5  # searches are centred on whole 5 km marks of the route, so the 1 h cache is shared
MAX_RADIUS_M = 25000


def search_circle(ride: Ride, kms, radius_m=SEARCH_RADIUS_M):
    """(lat, lon, radius_m) of ONE search covering route km min(kms)..max(kms): centred on the
    nearest 5 km mark, wide enough to reach both ends (Amazon Location is paid per call)."""
    lo, hi = min(kms), max(kms)
    mid = min(ride.total_km, max(0.0, round((lo + hi) / 2 / BUCKET_KM) * BUCKET_KM))
    half = max(abs(hi - mid), abs(mid - lo))
    lat, lon = point_at(ride.route["path"], mid)[:2]
    return lat, lon, int(min(MAX_RADIUS_M, half * 1000 + radius_m))


def gather(ride: Ride, kms, categories, finder, radius_m=SEARCH_RADIUS_M):
    """One SearchNearby around the stretch km min(kms)..max(kms). Returns ([places], failed)."""
    if not kms:
        return [], False
    lat, lon, r = search_circle(ride, kms, radius_m)
    try:
        return finder(lat, lon, categories, r) or [], False
    except Exception as e:
        print(f"here: search failed: {e!r}")
        return [], True


def nearby(ride: Ride, kind: str, finder, ahead_km=LOOK_AHEAD_KM, limit=3, zone=None) -> dict:
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}")
    kms = search_kms(ride, ahead_km)
    found, failed = gather(ride, kms, KINDS[kind], finder)
    path, seen, out = ride.route["path"], set(), []
    for it in found:
        k = place_kind(it.get("categories") or [], it.get("name"))
        if k is None or not it.get("name") or it.get("lat") is None:
            continue
        if kind in ("fuel", "toilet", "rest") and k == "ev":
            continue
        km, off = project(path, it["lat"], it["lon"], ride.km, ride.km + ahead_km + 5)
        if km is None or km <= ride.km + 0.2 or off > MAX_OFF_ROAD_M:
            continue
        key = (it["name"].lower(), round(it["lat"], 3), round(it["lon"], 3))
        if key in seen:
            continue
        seen.add(key)
        out.append({"name": it["name"], "type": k, "km": round(km, 1), "km_ahead": round(km - ride.km, 1),
                    "off_road_m": round(off), "fog": fog_side(ride, km, zone), "lat": it["lat"], "lon": it["lon"]})
    if kind == "rest":
        # a place to wait out fog: never a highway exit or ramp; before the fog first, nearest first
        out = [p for p in out if not EXIT_RE.search(p["name"])]
        out.sort(key=lambda p: (p["fog"] not in ("before_fog", None), p["km"]))
    else:
        out.sort(key=lambda p: p["km"])
    return {"kind": kind, "km_now": round(ride.km), "looked_ahead_km": round(min(ahead_km, ride.total_km - ride.km)),
            "places": out[:limit], "search_failed": failed and not out}


def emergency(ride: Ride, finder) -> dict:
    kms = search_kms(ride, EMERGENCY_KM, EMERGENCY_KM)
    found, failed = gather(ride, kms, KINDS["hospital"] + KINDS["police"], finder)
    path = ride.route["path"]
    best = {}
    for it in found:
        k = place_kind(it.get("categories") or [], it.get("name"))
        if k not in ("hospital", "police") or it.get("lat") is None:
            continue
        km, off = project(path, it["lat"], it["lon"], ride.km - EMERGENCY_KM, ride.km + EMERGENCY_KM)
        if km is None or off > 3000:
            continue
        d = abs(km - ride.km)
        if k not in best or d < best[k]["km_away"]:
            best[k] = {"name": it["name"], "km": round(km, 1), "km_away": round(d, 1),
                       "direction": "ahead" if km >= ride.km else "behind", "lat": it["lat"], "lon": it["lon"]}
    return {"call": "112", "hospital": best.get("hospital"), "police": best.get("police"),
            "position": [round(x, 5) for x in ride.position()], "km_now": round(ride.km), "search_failed": failed and not best}


def weather(ride: Ride, hourly, aq, vehicle: str) -> dict:
    """At the current point and hour. hourly/aq: Open-Meteo hourly blocks for the result's points."""
    from . import rider_guard

    j = ride.point_index()
    key = rider_guard.hour_key(ride.at, 0)
    temp = rider_guard._at(hourly[j], key, "temperature_2m") if hourly else None
    wind = rider_guard._at(hourly[j], key, "wind_speed_10m") if hourly else None
    bike = vehicle == "bike"
    ride_kmh = ride.speed if ride.speed is not None and ride.moving else None
    if bike and ride_kmh is None:
        pts = ride.result["points"]
        ride_kmh = rider_guard.riding_speeds(pts, vehicle)[j]
    feels = rider_guard.wind_chill(temp, (wind or 0) + (ride_kmh or 0)) if bike else None
    pm = rider_guard._at(aq[j], key, "pm2_5") if aq else None
    b = rider_guard.pm25_band(pm)
    h = min(len(ride.result["times"]) - 1, ride.k0 + _round(ride.tH))
    return {
        "km_now": round(ride.km), "hour": ride.result["times"][h][11:16],
        "temp_c": None if temp is None else round(temp), "feels_like_c": None if feels is None else round(feels),
        "riding_kmh": round(ride_kmh) if bike and ride_kmh else None,
        "dense_fog_chance": f"{round(ride.result['dense'][j][h] * 100)}%",
        "visibility": BAND_KEYS[ride.result["bands"][j][h]],
        "pm25": None if pm is None else round(pm), "air": None if b is None else rider_guard.PM25_BANDS[b][1],
    }


HIGHWAY = ("expressway", "national_highway", "state_highway")


def can_stop(ride: Ride, road: dict, safe_places: dict | None) -> dict:
    """The fixed stop rule. Unknown road: treated as a highway (the safer answer)."""
    cls = road.get("class") if road.get("known") else None
    out = {"road_class": cls or "unknown", "road": road.get("name") or road.get("ref"), "in_fog": ride.inside(),
           "rule": "highway_no_shoulder" if cls in HIGHWAY or cls is None else "local_pull_off"}
    if out["rule"] == "highway_no_shoulder" and safe_places:
        p = next((x for x in safe_places.get("places", []) if x["type"] in ("fuel", "toll", "food")), None)
        if p:
            out["next_safe_place"] = {k: p[k] for k in ("name", "type", "km", "km_ahead", "fog")}
    return out


# ---------- spoken sentences (second person, numbers only from the tool result) ----------
def _km(x) -> str:
    return str(int(x)) if float(x).is_integer() else f"{x:.1f}".rstrip("0").rstrip(".")


def say_fog(o, hi) -> str:
    if not o["fog_ahead"]:
        return ("आपके आगे रास्ते में कोहरे का अनुमान नहीं है।" if hi else "No fog is forecast ahead of you on this route.")
    vis = (BAND_HI if hi else BAND_EN)[o["visibility"]]
    if o["inside"] and o["consider_stopping"]:  # a 15 km/h crawl time would only invite driving on
        clear = (f" यह लगभग {o['clears_by']} बजे तक छँटना चाहिए।" if hi else f" It should clear by about {o['clears_by']}.") if o["clears_by"] else ""
        return ((f"आप बहुत घने कोहरे में हैं (दृश्यता {vis}), यह किमी {o['end_km']} तक, {o['km_to_end']} किमी और है। किसी सुरक्षित जगह रुकने पर विचार करें।" if hi
                 else f"You are in very dense fog (visibility {vis}) until km {o['end_km']}, {o['km_to_end']} km more. Consider stopping somewhere safe.") + clear)
    if hi:
        first = (f"आप कोहरे में हैं, यह किमी {o['end_km']} तक, यानी {o['km_to_end']} किमी और रहेगा, पार करने में लगभग {dur(o['minutes_to_cross'], True)}।"
                 if o["inside"] else
                 f"कोहरा {o['km_to_start']} किमी आगे, किमी {o['start_km']} से {o['end_km']} तक है ({o['length_km']} किमी, दृश्यता {vis}); लगभग {dur(o['minutes_to_reach'], True)} में पहुँचेंगे।")
        clear = f" यह लगभग {o['clears_by']} बजे तक छँटना चाहिए।" if o["clears_by"] else f" पूर्वानुमान ({o['forecast_ends']} बजे तक) में यह नहीं छँटता।"
        return first + clear
    first = (f"You are in fog until km {o['end_km']}, {o['km_to_end']} km more, about {dur(o['minutes_to_cross'])} at the safe speed."
             if o["inside"] else
             f"Fog starts {o['km_to_start']} km ahead, from km {o['start_km']} to {o['end_km']} ({o['length_km']} km, visibility {vis}); you reach it in about {dur(o['minutes_to_reach'])}.")
    clear = f" It should clear by about {o['clears_by']}." if o["clears_by"] else f" It does not clear within the forecast (to {o['forecast_ends']})."
    return first + clear


def say_nearby(o, hi) -> str:
    word = KIND_WORD[o["kind"]][1 if hi else 0]
    ps = o["places"]
    if o.get("search_failed"):
        return "अभी जगहें नहीं खोज पाया, थोड़ी देर में फिर पूछें।" if hi else "I could not search for places right now; ask again in a minute."
    if not ps:
        return (f"अगले {o['looked_ahead_km']} किमी में सड़क के पास कोई {word} नहीं मिला।" if hi
                else f"No {word} found near the road in the next {o['looked_ahead_km']} km.")
    side = {"before_fog": (", कोहरे से पहले", ", before the fog"), "in_fog": (", कोहरे के अंदर", ", inside the fog"),
            "after_fog": (", कोहरे के बाद", ", after the fog")}
    p = ps[0]
    s = side.get(p["fog"], ("", ""))[0 if hi else 1]
    note = ""
    if o["kind"] == "toilet":
        note = " नक्शे में शौचालय अलग से नहीं हैं; हाईवे के पेट्रोल पंप और ढाबों पर आमतौर पर होते हैं।" if hi else " The map has no toilet listings; highway fuel stations and dhabas usually have one."
    if hi:
        more = f" उसके बाद {ps[1]['name']}, {_km(ps[1]['km_ahead'])} किमी पर।" if len(ps) > 1 else ""
        return f"सबसे पास {p['name']} है, {_km(p['km_ahead'])} किमी आगे{s}।{more}{note}"
    more = f" Then {ps[1]['name']} at {_km(ps[1]['km_ahead'])} km." if len(ps) > 1 else ""
    return f"Nearest is {p['name']}, {_km(p['km_ahead'])} km ahead{s}.{more}{note}"


def say_wait(o, hi) -> str:
    """'Where can I wait out the fog?': before the fog if possible; inside fog, say so first."""
    ps = o["places"]
    if o.get("search_failed"):
        return say_nearby(o, hi)
    z = o.get("zone")
    if not ps:
        return (f"अगले {o['looked_ahead_km']} किमी में रुकने की सुरक्षित जगह नहीं मिली।" if hi
                else f"I found no safe place to pull in within the next {o['looked_ahead_km']} km.")
    p = ps[0]
    d = _km(p["km_ahead"])
    if z and z["inside"]:
        return (f"आप पहले से कोहरे में हैं; रुकने की सबसे पास जगह {p['name']} है, {d} किमी आगे।" if hi
                else f"You're already in fog; the nearest place to pull in is {p['name']}, {d} km ahead.")
    if z and p["fog"] == "before_fog":
        return (f"कोहरा किमी {z['start_km']} से शुरू है। उससे पहले {p['name']} पर रुककर इंतज़ार करें, {d} किमी आगे।" if hi
                else f"Fog starts at km {z['start_km']}. Wait it out at {p['name']}, {d} km ahead, before the fog.")
    if z:
        return (f"कोहरे से पहले कोई जगह नहीं; सबसे पास {p['name']} है, {d} किमी आगे, कोहरे के अंदर।" if hi
                else f"There is no place before the fog; the nearest is {p['name']}, {d} km ahead, inside the fog.")
    return (f"आगे कोहरा नहीं है; रुकने की सबसे पास सुरक्षित जगह {p['name']} है, {d} किमी आगे।" if hi
            else f"No fog ahead of you; the nearest safe place to stop is {p['name']}, {d} km ahead.")


def say_weather(o, hi, vehicle) -> str:
    if o["temp_c"] is None:
        return "अभी मौसम की जानकारी नहीं मिली।" if hi else "I could not get the weather right now."
    air = {"good": ("अच्छी", "good"), "satisfactory": ("ठीक", "satisfactory"), "moderate": ("मध्यम", "moderate"),
           "poor": ("खराब", "poor"), "very_poor": ("बहुत खराब", "very poor"), "severe": ("गंभीर", "severe")}
    a = air.get(o["air"])
    if hi:
        feel = f", बाइक पर {o['riding_kmh']} किमी/घंटा पर हवा के साथ {o['feels_like_c']}°C जैसा लगेगा" if o["feels_like_c"] is not None and o["feels_like_c"] != o["temp_c"] else ""
        air_s = f" हवा की गुणवत्ता {a[0]} (PM2.5 {o['pm25']})।" if a else ""
        vis = f"दृश्यता {BAND_HI[o['visibility']]} का अनुमान, " if o.get("visibility") in BAND_HI else ""
        return f"यहाँ अभी {o['temp_c']}°C है{feel}। इस घंटे {vis}घने कोहरे की संभावना {o['dense_fog_chance']}।{air_s}"
    feel = f", feels like {o['feels_like_c']}°C on the bike at {o['riding_kmh']} km/h" if o["feels_like_c"] is not None and o["feels_like_c"] != o["temp_c"] else ""
    air_s = f" Air quality is {a[1]} (PM2.5 {o['pm25']})." if a else ""
    vis = f"visibility forecast {BAND_EN[o['visibility']]}, " if o.get("visibility") in BAND_EN else ""
    return f"It is {o['temp_c']}°C here now{feel}. This hour: {vis}dense-fog chance {o['dense_fog_chance']}.{air_s}"


CLASS_EN = {"expressway": "an expressway", "national_highway": "a national highway", "state_highway": "a state highway", "local": "a local road"}
CLASS_HI = {"expressway": "एक्सप्रेसवे", "national_highway": "राष्ट्रीय राजमार्ग", "state_highway": "राज्य राजमार्ग", "local": "स्थानीय सड़क"}


def say_road(o, hi) -> str:
    lim = o.get("limit_kmh")
    if not o["known"]:
        return ((f"सड़क का प्रकार पता नहीं, यहाँ गति सीमा {lim} किमी/घंटा है।" if lim else "यहाँ सड़क की जानकारी नहीं है।") if hi else
                (f"I don't know the road type here; the speed limit is {lim} km/h." if lim else "I have no road details here."))
    name = (o.get("name_hi") or o.get("name") or o.get("ref")) if hi else (o.get("name") or o.get("ref"))
    if hi:
        s = f"आप {name} पर हैं, यह {CLASS_HI[o['class']]} है।" if name else f"आप {CLASS_HI[o['class']]} पर हैं।"
        return s + (f" गति सीमा {lim} किमी/घंटा।" if lim else "")
    s = f"You are on {name + ', ' if name else ''}{CLASS_EN[o['class']]}."
    return s + (f" Speed limit {lim} km/h." if lim else "")


def say_stop(o, hi) -> str:
    if o["rule"] == "local_pull_off":
        if hi:
            return ("हाँ, पर गाड़ी पूरी तरह सड़क से बाहर करें, हैज़र्ड लाइट जलाएँ और सड़क से दूर खड़े रहें।"
                    + (" कोहरे में पार्किंग लाइट भी जलाए रखें।" if o["in_fog"] else ""))
        return ("Yes, but pull fully off the road, switch on hazard lights and stand well away from the traffic."
                + (" In fog keep your parking lights on too." if o["in_fog"] else ""))
    p = o.get("next_safe_place")
    road = {"expressway": ("एक्सप्रेसवे", "expressway"), "national_highway": ("हाईवे", "highway"),
            "state_highway": ("हाईवे", "highway")}.get(o["road_class"], ("हाईवे", "highway"))
    fog = (" खासकर कोहरे में" if hi else ", least of all in fog") if o["in_fog"] else ""
    if hi:
        first = f"नहीं, {road[0]} के किनारे न रुकें{fog}: पीछे से गाड़ियाँ टकरा सकती हैं।"
        nxt = (f" अगली सुरक्षित जगह {p['name']} है, किमी {_km(p['km'])} पर, {_km(p['km_ahead'])} किमी आगे।" if p
               else " अगले टोल प्लाज़ा, पेट्रोल पंप या एग्ज़िट तक चलें।")
        return first + nxt
    first = f"No, do not stop on the shoulder of this {road[1]}{fog}: traffic behind may not see you."
    nxt = (f" The next safe place is {p['name']} at km {_km(p['km'])}, {_km(p['km_ahead'])} km ahead." if p
           else " Drive on to the next toll plaza, fuel station or exit.")
    return first + nxt


def say_eta(o, hi) -> str:
    to = o.get("destination")
    delay = o["fog_delay_min"]
    if hi:
        d = f", कोहरे की वजह से लगभग {dur(delay, True)} ज़्यादा" if delay >= 5 else ""
        return f"{to + ' ' if to else 'मंज़िल '}{o['km_left']} किमी दूर है; आप लगभग {o['arrive_at']} बजे पहुँचेंगे{d}।"
    d = f", about {dur(delay)} later because of fog" if delay >= 5 else ""
    return f"{to or 'Your destination'} is {o['km_left']} km away; you should arrive around {o['arrive_at']}{d}."


def say_emergency(o, hi) -> str:
    def where(p, word_hi, word_en):
        if not p:
            return ""
        dir_hi = "आगे" if p["direction"] == "ahead" else "पीछे"
        return (f" सबसे पास {word_hi}: {p['name']}, {_km(p['km_away'])} किमी {dir_hi}।" if hi
                else f" Nearest {word_en}: {p['name']}, {_km(p['km_away'])} km {p['direction']}.")
    first = "112 पर कॉल करें, बटन स्क्रीन पर है।" if hi else "Call 112: the button is on your screen."
    return first + where(o["hospital"], "अस्पताल", "hospital") + where(o["police"], "पुलिस", "police")


# ---------- proactive (Ride Mode, feature "copilot-ride") ----------
STOP_RANK = {"fuel": 0, "food": 1, "toll": 2}
COLD_FEELS_C = 5


def best_stop_before(fog: dict, places: dict):
    """The stop to suggest before a fog zone: a fuel station first (lit, staffed, toilets), then a
    dhaba, then a toll plaza; among equals the one nearest the fog, so less is driven in the dark."""
    c = [p for p in places.get("places", []) if p["fog"] == "before_fog" and p["type"] in STOP_RANK]
    if not fog.get("fog_ahead") or fog.get("inside") or not c:
        return None
    return min(c, key=lambda p: (STOP_RANK[p["type"]], -p["km"]))


def say_ahead(fog, stop, hi) -> str:
    vis = (BAND_HI if hi else BAND_EN)[fog["visibility"]]
    if hi:
        kind = "बहुत घना" if fog["visibility"] == "very_dense" else "घना"
        first = f"{fog['km_to_start']} किमी आगे {fog['length_km']} किमी {kind} कोहरा है, दृश्यता {vis}।"
        if not stop:
            return first + " उससे पहले रुकने की जगह नहीं मिली, धीमे चलें।"
        return first + f" उससे पहले {stop['name']} है, {_km(stop['km_ahead'])} किमी पर। वहाँ रुकें? हाँ या नहीं बोलें।"
    kind = "Very dense fog" if fog["visibility"] == "very_dense" else "Dense fog"
    first = f"{kind} in {fog['km_to_start']} km, for {fog['length_km']} km, visibility {vis}."
    if not stop:
        return first + " I found no place to stop before it, so slow down early."
    return first + f" Best stop before it: {stop['name']}, {_km(stop['km_ahead'])} km ahead. Stop there? Say yes or no."


def say_cold(feels, food, hi) -> str:
    if hi:
        return f"बाइक पर {feels}°C जैसा लग रहा है।" + (f" अगला चाय-खाना {food['name']}, {_km(food['km_ahead'])} किमी आगे, वहाँ गर्म हो लें।" if food else "")
    return f"It feels like {feels}°C on the bike." + (f" Warm up at {food['name']}, {_km(food['km_ahead'])} km ahead." if food else "")


def _lazy_toolbox(body):
    from . import copilot

    raw = body.get("context") if isinstance(body.get("context"), dict) else body
    trip = copilot.clean_trip(raw.get("trip"))
    if trip is None:
        raise ValueError("give the trip (origin, destination, vehicle)")
    lang = "hi" if body.get("lang") == "hi" else "en"
    return copilot.Toolbox(trip, lang, here_pos=clean_here(raw.get("here"))), lang


def ahead(body, toolbox=None) -> dict:
    """What Ride Mode says by itself ~12 km before dense fog, or when a biker gets cold."""
    tb, lang = toolbox or _lazy_toolbox(body)
    hi = lang == "hi"
    r = tb.ride()
    what = body.get("what") or "fog"
    if what == "cold":
        hourly, aq = tb.weather_fetcher(r.result)
        w = weather(r, hourly, None, tb.trip["vehicle"])
        feels = w["feels_like_c"]
        if feels is None or feels > COLD_FEELS_C:
            return {"what": "cold", "cold": False, "feels_like_c": feels}
        food = nearby(r, "food", tb.finder, limit=1)["places"]
        food = food[0] if food else None
        return {"what": "cold", "cold": True, "feels_like_c": feels, "stop": food, "say": say_cold(feels, food, hi)}
    fog = fog_ahead(r, screen_zone(r, body.get("zone")))
    if not fog["fog_ahead"] or fog["inside"]:
        return {"what": "fog", "fog": fog, "stop": None}
    places = nearby(r, "rest", tb.finder, ahead_km=max(5, fog["km_to_start"] + 1), limit=12, zone=screen_zone(r, body.get("zone")))
    stop = best_stop_before(fog, places)
    return {"what": "fog", "fog": fog, "stop": stop, "say": say_ahead(fog, stop, hi)}


@routes.route("POST", "/copilot/ahead", feature="copilot-ride")
def copilot_ahead(req):
    return ahead(req.body)


# ---------- network ----------
def search(lat, lon, categories, radius_m=SEARCH_RADIUS_M):
    """Amazon Location SearchNearby around one point."""
    r = geo._call(
        geo._client("geo-places").search_nearby,
        QueryPosition=[lon, lat], QueryRadius=int(radius_m), MaxResults=20,
        Filter={"IncludeCategories": list(categories), "IncludeCountries": ["IND"]},
    )
    out = []
    for it in r.get("ResultItems", []):
        pos = it.get("Position") or [None, None]
        out.append({"name": it.get("Title", ""), "lat": pos[1], "lon": pos[0], "distance_m": it.get("Distance"),
                    "categories": [c.get("Id") for c in it.get("Categories") or []]})
    return out


# ---------- intent matching (no model needed) ----------
_I = [
    ("emergency", None, r"accident|emergency|injur|hurt|ambulance|crash|help me|\bsos\b|दुर्घटना|एक्सीडेंट|इमरजेंसी|घायल|चोट|एम्बुलेंस|बचाओ"),
    ("can_stop_here", None, r"(stop|park|pull over|halt)\b.{0,40}(here|side|shoulder|road ?side|kinare)|"
                            r"(यहाँ|यहां|यही|किनारे|साइड).{0,30}(रुक|गाड़ी खड़ी|पार्क)|(रुक).{0,20}(यहाँ|यहां|किनारे|साइड)"),
    ("compare_routes", None, r"which (way|route)|safer (way|route)|safest (way|route)|other route|alternate|कौन सा रास्ता|दूसरा रास्ता|सुरक्षित रास्ता"),
    ("nearby", "hospital", r"hospital|doctor|clinic|अस्पताल|डॉक्टर|हॉस्पिटल"),
    ("nearby", "police", r"police|thana|पुलिस|थाना"),
    ("nearby", "ev", r"\bev\b|charging|charger|चार्जिंग|चार्जर"),
    ("nearby", "toilet", r"toilet|washroom|restroom|bathroom|loo\b|शौचालय|टॉयलेट|बाथरूम|वॉशरूम"),
    ("nearby", "fuel", r"petrol|diesel|fuel|pump|\bcng\b|gas station|पेट्रोल|डीज़ल|डीजल|पंप|तेल"),
    ("nearby", "food", r"dhaba|food|\beat\b|restaurant|hungry|khana|chai|\btea\b|coffee|ढाबा|खाना|खाने|चाय|होटल|भूख|नाश्ता"),
    ("nearby", "rest", r"(safe|safest).{0,20}(place|spot).{0,20}(wait|stop|rest)|where.{0,20}(wait|rest)|rest stop|"
                       r"कहाँ.{0,20}(रुक|इंतज़ार|इंतजार|आराम)|(रुकने|इंतज़ार|आराम).{0,15}(जगह)"),
    ("weather_here", None, r"temperature|\btemp\b|cold|weather|feels like|degree|aqi|pollution|smog|pm ?2|air quality|"
                           r"ठंड|तापमान|मौसम|प्रदूषण|डिग्री|हवा"),
    ("fog_ahead", None, r"fog|mist|visib|कोहर|धुंध|दृश्यता"),
    ("eta", None, r"how far|how long|\beta\b|arriv|reach|when will i|kitni? (door|der)|कितनी दूर|कितना दूर|कब पहुँच|कब पहुंच|पहुँचेंगे|पहुंचेंगे|कितना समय|कितनी देर"),
    ("road_here", None, r"expressway|highway|which road|what road|speed limit|road (am i|is this)|एक्सप्रेसवे|हाईवे|राजमार्ग|कौन सी सड़क|गति सीमा|स्पीड लिमिट"),
]


def intent(text: str):
    """(tool, args) for a question this module can answer, else None."""
    t = text.lower()
    for tool, kind, pat in _I:
        if re.search(pat, t):
            if tool == "fog_ahead" and re.search(r"speed|fast|slow|km/?h|रफ़्?ता?र|रफ्तार|स्पीड|गति", t):
                return None  # "how fast in the fog?" is the speed rule's
            return tool, ({"kind": kind} if kind else {})
    return None
