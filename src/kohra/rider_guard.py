"""Rider Guard: cold, smog and warm-up stops along a trip (feature "rider-guard").

POST /rider-guard
  {"points": [{"lat", "lon", "km", "eta_h"}, ...],   # the /forecast result's points
   "depart": "2026-12-19T03:00",                      # departure (IST), as in departures[].time
   "vehicle": "bike" | "car" | "truck"}

Returns, per point at the hour the rider gets there: air temperature, wind, riding
speed, feels-like (wind chill on a bike), PM2.5 and its CPCB band; plus the cold
summary (numb-hands stretch), warm-up stops near the road, and smog stretches.

Pure helpers (wind_chill, riding_speeds, stop_targets, pick_stop, smog_stretches,
numb_stretch) are unit-tested in tests/test_rider_guard.py. Network calls: Open-Meteo
forecast (shared cache with /forecast), Open-Meteo Air Quality, Amazon Location
SearchNearby. A failing air-quality or places call leaves that part empty, never
the whole answer.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

from . import geo, openmeteo, routes, safety

AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
MAX_POINTS = 60

# Wind chill (Environment Canada / US NWS 2001 formula) is defined for T <= 10 °C and V >= 4.8 km/h.
CHILL_MAX_T = 10.0
CHILL_MIN_V = 4.8
NUMB_C = 5.0  # feels-like at or below this...
NUMB_MIN_H = 0.5  # ...for this long: numb fingers, slower braking
WARMUP_C = 8.0  # suggest warm-up stops when it feels this cold or colder
WARMUP_EVERY_H = 0.75  # a stop every ~45 min of riding
WARMUP_MIN_LEFT_H = 0.25  # no stop in the last 15 min: you are nearly there
MAX_STOPS = 8
STOP_RADIUS_M = 2000

# Amazon Location place categories (checked live in ap-southeast-2, Dec 2026)
STOP_CATEGORIES = ["tea_house", "coffee_shop", "restaurant", "fast_food", "petrol-gasoline_station"]
CHAI_WORDS = ("tea", "chai", "dhaba", "dhabha", "chaay")

# CPCB National AQI breakpoints for PM2.5 (µg/m³, 24-h). Hourly values are used as a guide.
PM25_BANDS = [(30, "good"), (60, "satisfactory"), (90, "moderate"), (120, "poor"), (250, "very_poor"), (math.inf, "severe")]
SMOG_FROM = 3  # index of "poor": stretches at poor or worse are reported


# ---------- pure helpers ----------
def wind_chill(temp_c, wind_kmh):
    """Feels-like °C. Outside the formula's range (warm, or almost no wind) it is the air temperature."""
    if temp_c is None:
        return None
    if wind_kmh is None or temp_c > CHILL_MAX_T or wind_kmh < CHILL_MIN_V:
        return round(temp_c, 1)
    v = wind_kmh ** 0.16
    chill = 13.12 + 0.6215 * temp_c - 11.37 * v + 0.3965 * temp_c * v
    return round(min(chill, temp_c), 1)


def riding_speeds(points, vehicle):
    """Road speed (km/h) at each point from the route's own ETAs, capped at the vehicle's max."""
    cap = safety.VEHICLE_MAX_KMH.get(vehicle, 80)
    segs = []
    for a, b in zip(points, points[1:]):
        dh = b["eta_h"] - a["eta_h"]
        segs.append(min(cap, (b["km"] - a["km"]) / dh) if dh > 0 else None)
    out = []
    for i in range(len(points)):
        near = [s for s in (segs[i - 1] if i > 0 else None, segs[i] if i < len(segs) else None) if s is not None]
        out.append(round(sum(near) / len(near)) if near else None)
    return out


def interpolate(points, eta_h):
    """{lat, lon, km, eta_h} on the route at this ETA (points sorted by eta_h)."""
    for a, b in zip(points, points[1:]):
        if a["eta_h"] <= eta_h <= b["eta_h"]:
            f = (eta_h - a["eta_h"]) / (b["eta_h"] - a["eta_h"]) if b["eta_h"] > a["eta_h"] else 0.0
            return {k: round(a[k] + (b[k] - a[k]) * f, 4 if k in ("lat", "lon") else 1) for k in ("lat", "lon", "km")} | {"eta_h": round(eta_h, 3)}
    p = points[-1] if eta_h > points[-1]["eta_h"] else points[0]
    return {"lat": p["lat"], "lon": p["lon"], "km": p["km"], "eta_h": p["eta_h"]}


def stop_targets(points, feels, every_h=WARMUP_EVERY_H):
    """Where a warm-up stop is due: every `every_h` of riding, if it feels <= WARMUP_C there.

    Only for rides longer than every_h; never in the last WARMUP_MIN_LEFT_H.
    `feels` is feels-like °C per point (None = unknown, treated as not cold).
    """
    total = points[-1]["eta_h"]
    if total <= every_h:
        return []
    out, k = [], 1
    while k * every_h <= total - WARMUP_MIN_LEFT_H and len(out) < MAX_STOPS:
        eta = k * every_h
        k += 1
        j = min(range(len(points)), key=lambda i: abs(points[i]["eta_h"] - eta))  # nearest scored point
        if feels[j] is not None and feels[j] <= WARMUP_C:
            out.append(interpolate(points, eta))
    return out


def _kind(item):
    name = (item.get("name") or "").lower()
    cats = item.get("categories") or []
    if "tea_house" in cats or "coffee_shop" in cats or any(w in name for w in CHAI_WORDS):
        return "chai"
    if "petrol-gasoline_station" in cats:
        return "fuel"
    return "food"


KIND_PENALTY_M = {"chai": 0, "food": 300, "fuel": 600}  # prefer a chai stall, then a dhaba, then a pump


def pick_stop(items):
    """Best place from SearchNearby results ({name, lat, lon, distance_m, categories}), or None."""
    best = None
    for it in items:
        if not it.get("name") or it.get("lat") is None:
            continue
        kind = _kind(it)
        score = (it.get("distance_m") or 0) + KIND_PENALTY_M[kind]
        if best is None or score < best[0]:
            best = (score, {**it, "kind": kind})
    if best is None:
        return None
    out = dict(best[1])
    out.pop("categories", None)
    return out


def pm25_band(pm):
    if pm is None:
        return None
    return next(i for i, (hi, _) in enumerate(PM25_BANDS) if pm <= hi)


def _extent(points, i):
    """km range a point stands for: halfway to its neighbours."""
    lo = points[0]["km"] if i == 0 else (points[i - 1]["km"] + points[i]["km"]) / 2
    hi = points[-1]["km"] if i == len(points) - 1 else (points[i]["km"] + points[i + 1]["km"]) / 2
    return lo, hi


def smog_stretches(points, pm25):
    """Runs of points with PM2.5 at 'poor' or worse: [{from_km, to_km, km, band, pm25_max}]."""
    out, run = [], None
    for i, pm in enumerate(pm25):
        b = pm25_band(pm)
        if b is not None and b >= SMOG_FROM:
            lo, hi = _extent(points, i)
            if run is None:
                run = {"from_km": lo, "to_km": hi, "band": b, "pm25_max": pm}
            else:
                run["to_km"] = hi
                run["band"] = max(run["band"], b)
                run["pm25_max"] = max(run["pm25_max"], pm)
        elif run is not None:
            out.append(run)
            run = None
    if run is not None:
        out.append(run)
    for r in out:
        r["from_km"], r["to_km"] = round(r["from_km"], 1), round(r["to_km"], 1)
        r["km"] = round(r["to_km"] - r["from_km"])
        r["band"] = PM25_BANDS[r["band"]][1]
        r["pm25_max"] = round(r["pm25_max"])
    return out


def numb_stretch(points, feels):
    """Longest run with feels-like <= NUMB_C lasting >= NUMB_MIN_H: {from_km, to_km, minutes, min_c}, or None."""
    best, start = None, None
    for i in range(len(points) + 1):
        cold = i < len(points) and feels[i] is not None and feels[i] <= NUMB_C
        if cold and start is None:
            start = i
        if not cold and start is not None:
            end = i - 1
            # each point stands for the riding time halfway to its neighbours
            lo_h = (points[start - 1]["eta_h"] + points[start]["eta_h"]) / 2 if start > 0 else points[start]["eta_h"]
            hi_h = (points[end]["eta_h"] + points[end + 1]["eta_h"]) / 2 if end + 1 < len(points) else points[end]["eta_h"]
            hours = hi_h - lo_h
            if hours >= NUMB_MIN_H and (best is None or hours > best["hours"]):
                best = {"from_km": points[start]["km"], "to_km": points[end]["km"], "hours": hours,
                        "min_c": min(feels[start : end + 1])}
            start = None
    if best is None:
        return None
    return {"from_km": best["from_km"], "to_km": best["to_km"], "minutes": round(best["hours"] * 60), "min_c": best["min_c"]}


def hour_key(depart: datetime, eta_h: float) -> str:
    """Open-Meteo hourly time key (IST) for the hour the rider reaches a point."""
    t = depart + timedelta(hours=eta_h) + timedelta(minutes=30)
    return t.replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:00")


def _at(hourly, key, var):
    times = hourly.get("time") or []
    try:
        i = times.index(key)
    except ValueError:
        return None
    vals = hourly.get(var) or []
    return vals[i] if i < len(vals) else None


# ---------- network ----------
def air_quality(coords, cache=None):
    """Hourly PM2.5 and US AQI per point (Open-Meteo Air Quality, CAMS)."""
    key = "AQ" + "|".join(f"{a:.2f},{b:.2f}" for a, b in coords)
    if cache is not None:
        hit = cache.get(key)
        if hit is not None:
            return hit
    data = openmeteo._get(
        AQ_URL,
        {
            "latitude": ",".join(str(c[0]) for c in coords),
            "longitude": ",".join(str(c[1]) for c in coords),
            "hourly": "pm2_5,us_aqi",
            "timezone": openmeteo.TZ,
            "past_days": 1,
            "forecast_days": 3,
        },
        retries=2,
        timeout=6,
    )
    data = [d["hourly"] for d in (data if isinstance(data, list) else [data])]
    if cache is not None:
        cache.put(key, data)
    return data


def search_stop(lat, lon):
    """Places within STOP_RADIUS_M of a route point (Amazon Location SearchNearby)."""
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


# ---------- request ----------
def _points(body):
    pts = body.get("points")
    if not isinstance(pts, list) or not 2 <= len(pts) <= MAX_POINTS:
        raise ValueError(f"points must be a list of 2-{MAX_POINTS} route points")
    out = []
    for p in pts:
        try:
            q = {k: float(p[k]) for k in ("lat", "lon", "km", "eta_h")}
        except (TypeError, KeyError, ValueError):
            raise ValueError("each point needs lat, lon, km, eta_h")
        if not geo.in_india(q["lat"], q["lon"]):
            raise ValueError("points must be inside India")
        out.append(q)
    if any(b["eta_h"] < a["eta_h"] or b["km"] < a["km"] for a, b in zip(out, out[1:])):
        raise ValueError("points must be in route order")
    return out


def _depart(body):
    try:
        return datetime.fromisoformat(str(body.get("depart") or "")[:16])
    except ValueError:
        raise ValueError("depart must be YYYY-MM-DDTHH:MM (IST)")


def _cache(prefix):
    import handlers  # lazy: handlers imports this module

    return handlers.DynamoCache(prefix, 45 * 60) if handlers.TABLE_NAME else None


def guard(body, weather_fetcher=None, aq_fetcher=None, place_finder=None):
    points = _points(body)
    depart = _depart(body)
    vehicle = body.get("vehicle") or "car"
    if vehicle not in geo.VEHICLES:
        raise ValueError(f"vehicle must be one of {', '.join(geo.VEHICLES)}")
    open_air = vehicle == "bike"  # cars and truck cabins are closed: no ride wind chill
    coords = [(p["lat"], p["lon"]) for p in points]

    from . import service

    hourly = (weather_fetcher or (lambda c: service.fetch_hourly(c, _cache("FC"))))(coords)
    try:
        aq = (aq_fetcher or (lambda c: air_quality(c, _cache("AQ"))))(coords)
    except Exception as e:  # air quality is a bonus: never fail the rest
        print(f"air quality failed: {e!r}")
        aq = None

    speeds = riding_speeds(points, vehicle)
    rows = []
    for i, p in enumerate(points):
        key = hour_key(depart, p["eta_h"])
        temp = _at(hourly[i], key, "temperature_2m")
        wind = _at(hourly[i], key, "wind_speed_10m")
        apparent = (wind or 0) + (speeds[i] or 0) if open_air else wind
        pm = _at(aq[i], key, "pm2_5") if aq else None
        b = pm25_band(pm)
        rows.append({
            "km": p["km"], "eta_h": p["eta_h"], "time": key,
            "temp_c": None if temp is None else round(temp, 1),
            "wind_kmh": None if wind is None else round(wind),
            "ride_kmh": speeds[i] if open_air else None,
            "feels_c": wind_chill(temp, apparent),
            "pm25": None if pm is None else round(pm),
            "us_aqi": _at(aq[i], key, "us_aqi") if aq else None,
            "aqi_band": None if b is None else PM25_BANDS[b][1],
        })
    feels = [r["feels_c"] for r in rows]
    temps = [r["temp_c"] for r in rows if r["temp_c"] is not None]

    coldest = min((r for r in rows if r["feels_c"] is not None), key=lambda r: r["feels_c"], default=None)
    cold = {
        "coldest": coldest and {k: coldest[k] for k in ("km", "time", "temp_c", "feels_c", "ride_kmh", "wind_kmh")},
        "numb": numb_stretch(points, feels) if open_air else None,
    }

    stops, stops_error = [], False
    if open_air:
        find = place_finder or search_stop
        for target in stop_targets(points, feels):
            try:
                best = pick_stop(find(target["lat"], target["lon"]))
            except Exception as e:  # one failed search loses that stop only
                print(f"stop search failed: {e!r}")
                stops_error = True
                continue
            if best:
                stops.append({**best, "km": target["km"], "eta_h": target["eta_h"]})

    return {
        "depart": depart.strftime("%Y-%m-%dT%H:%M"),
        "vehicle": vehicle,
        "open_air": open_air,
        "points": rows,
        "cold": cold,
        "min_temp_c": min(temps) if temps else None,
        "stops": stops,
        "stops_error": stops_error,
        "smog": smog_stretches(points, [r["pm25"] for r in rows]) if aq else None,
        "constants": {"numb_c": NUMB_C, "numb_min": int(NUMB_MIN_H * 60), "warmup_c": WARMUP_C, "every_min": int(WARMUP_EVERY_H * 60)},
    }


@routes.route("POST", "/rider-guard", feature="rider-guard")
def rider_guard(req):
    return guard(req.body)
