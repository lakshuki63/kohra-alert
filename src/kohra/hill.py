"""Hill Mode: black-ice and snow risk on mountain roads. RULE-BASED, NOT ML.

The fog model knows nothing about ice, so this feature uses plain weather rules that
road-weather services use as first-pass screens. Only points that are high (elevation
over HILL_ELEV_M) or cold (air at or under COLD_AIR_C) are scored.

Black ice at one point and hour needs all of:
  cold      road-surface proxy (soil temperature at 0 cm) or air temperature <= ICE_TEMP_C
and then, for the level:
  moisture  rain/snow in the last 12 h, or snow lying while it was above 0 °C in the
            last 12 h (melt water), or the dew point within DEW_GAP_C of the air
            temperature (frost / freezing fog deposit)
  clear+calm   cloud <= CLEAR_CLOUD_PCT and wind <= CALM_WIND_KMH (strong night cooling)
  night        NIGHT_FROM:00 to NIGHT_TO:59 (night and early morning)
  level  cold + moisture                 low
         cold + moisture + one of the two medium
         cold + moisture + both          high
         cold + clear+calm + night, dry  low (hoar frost)

Snow on the road at one point and hour:
  1  snow lying (snow depth >= SNOW_DEPTH_M)
  2  snowing now or within SNOW_WINDOW_H hours (snowfall >= SNOWFALL_CM in an hour)

POST /hill  {"points": [{"lat","lon","km","eta_h"}], "start": "2026-12-18T05:00"}
"""
from __future__ import annotations

import math
import time
from datetime import datetime

from . import openmeteo, routes

FEATURE = "hill-mode"

HILL_ELEV_M = 1200
COLD_AIR_C = 3.0
ICE_TEMP_C = 1.0
DEW_GAP_C = 2.0
WET_MM_12H = 0.2
CLEAR_CLOUD_PCT = 30
CALM_WIND_KMH = 10
NIGHT_FROM, NIGHT_TO = 20, 9  # 20:00 to 09:59
SNOW_DEPTH_M = 0.02
SNOWFALL_CM = 0.3
SNOW_WINDOW_H = 2
DEPARTURE_HOURS = 18
MAX_POINTS = 60

LEVELS = ["none", "low", "medium", "high"]
VARS = [
    "temperature_2m", "soil_temperature_0cm", "dew_point_2m", "precipitation", "snowfall",
    "snow_depth", "cloud_cover", "wind_speed_10m",
]

# Named places on the hill routes, so advice can say where (approximate, for labels only).
LANDMARKS = [
    ("Manali", 32.2432, 77.1892), ("Solang", 32.3166, 77.1570), ("Atal Tunnel (south portal)", 32.3626, 77.1860),
    ("Rohtang Pass", 32.3716, 77.2466), ("Kullu", 31.9578, 77.1095), ("Katrain", 32.1230, 77.1300), ("Naggar", 32.1100, 77.1700), ("Patlikuhal", 32.0500, 77.1400), ("Mandi", 31.7084, 76.9320),
    ("Aut tunnel", 31.7520, 77.2000), ("Sundernagar", 31.5332, 76.8923), ("Bilaspur", 31.3310, 76.7570),
    ("Swarghat", 31.2120, 76.7160), ("Kiratpur", 31.1820, 76.5780), ("Shimla", 31.1048, 77.1734),
    ("Kufri", 31.0975, 77.2678), ("Mussoorie", 30.4598, 78.0644), ("Kempty Falls", 30.4900, 78.0410),
    ("Dhanaulti", 30.4260, 78.2460), ("Dehradun", 30.3165, 78.0322), ("Udhampur", 32.9160, 75.1416),
    ("Chenani-Nashri tunnel", 33.0570, 75.2560), ("Patnitop", 33.0850, 75.3320), ("Ramban", 33.2420, 75.2400),
    ("Banihal", 33.4370, 75.1960), ("Navyug tunnel (Banihal-Qazigund)", 33.4950, 75.1890), ("Qazigund", 33.5930, 75.1650),
    ("Jawahar Tunnel", 33.5280, 75.1600), ("Anantnag", 33.7311, 75.1487), ("Srinagar", 34.0837, 74.7973),
    ("Nainital", 29.3919, 79.4542), ("Kasauli", 30.8986, 76.9653), ("Solan", 30.9045, 77.0967),
]
LANDMARK_KM = 12


# ---------- rules (pure functions, tested with crafted weather) ----------

def _v(hourly, key, h, default=0.0):
    vals = hourly.get(key) or []
    v = vals[h] if 0 <= h < len(vals) else None
    return default if v is None else float(v)


def applies(elevation, temp_c) -> bool:
    """Hill Mode scores a point only if it is high or cold."""
    return (elevation is not None and elevation > HILL_ELEV_M) or (temp_c is not None and temp_c <= COLD_AIR_C)


def ice_level(hourly, h) -> tuple[int, list[str]]:
    """Black-ice level (0-3) at hour index h, and the reasons (for the UI)."""
    t = _v(hourly, "temperature_2m", h, 99)
    tg = _v(hourly, "soil_temperature_0cm", h, t)
    if min(t, tg) > ICE_TEMP_C:
        return 0, []
    why = ["cold"]
    past = range(max(0, h - 12), h + 1)
    wet = sum(_v(hourly, "precipitation", k) for k in past) >= WET_MM_12H
    melt = _v(hourly, "snow_depth", h) >= SNOW_DEPTH_M and any(_v(hourly, "temperature_2m", k, -99) > 0 for k in past)
    dew = t - _v(hourly, "dew_point_2m", h, -99) <= DEW_GAP_C
    moist = wet or melt or dew
    why += [w for w, on in (("wet", wet), ("melt", melt), ("dew", dew)) if on]
    clear = _v(hourly, "cloud_cover", h, 100) <= CLEAR_CLOUD_PCT and _v(hourly, "wind_speed_10m", h, 99) <= CALM_WIND_KMH
    hour = _hour(hourly, h)
    night = hour is not None and (hour >= NIGHT_FROM or hour <= NIGHT_TO)
    why += [w for w, on in (("clear_calm", clear), ("night", night)) if on]
    if moist:
        return 1 + int(clear) + int(night), why
    return (1, why) if clear and night else (0, [])


def snow_level(hourly, h) -> int:
    """0 none, 1 snow lying, 2 snowing now or within SNOW_WINDOW_H hours."""
    near = range(max(0, h - SNOW_WINDOW_H), h + SNOW_WINDOW_H + 1)
    if any(_v(hourly, "snowfall", k) >= SNOWFALL_CM for k in near):
        return 2
    return 1 if _v(hourly, "snow_depth", h) >= SNOW_DEPTH_M else 0


def _hour(hourly, h):
    times = hourly.get("time") or []
    return datetime.fromisoformat(times[h]).hour if 0 <= h < len(times) else None


def landmark(lat, lon):
    best, dist = None, LANDMARK_KM
    for name, a, b in LANDMARKS:
        d = _km(lat, lon, a, b)
        if d <= dist:
            best, dist = name, d
    return best


def _km(a1, o1, a2, o2):
    r = math.pi / 180
    x = (o2 - o1) * r * math.cos((a1 + a2) * r / 2)
    return 6371 * math.hypot(x, (a2 - a1) * r)


# ---------- trip analysis ----------

def analyse(points, hourly_list, elevations, start):
    """Ice and snow along a trip for each departure in the next DEPARTURE_HOURS hours.

    points      [{"lat","lon","km","eta_h"}]
    hourly_list Open-Meteo `hourly` dicts, one per point
    elevations  metres, one per point
    start       ISO hour of the first departure (the /forecast result's times[0])
    """
    times = hourly_list[0]["time"]
    s0 = next((i for i, t in enumerate(times) if t >= start[:13]), None)
    if s0 is None:
        raise ValueError("start is outside the weather forecast")
    n = len(times)
    pts = []
    for i, (p, hourly, elev) in enumerate(zip(points, hourly_list, elevations)):
        t_now = _v(hourly, "temperature_2m", s0, None) if s0 < n else None
        cold_any = any(_v(hourly, "temperature_2m", k, 99) <= COLD_AIR_C for k in range(s0, min(n, s0 + DEPARTURE_HOURS + 12)))
        on = applies(elev, t_now) or cold_any
        ice = [ice_level(hourly, h)[0] if on else 0 for h in range(n)]
        snow = [snow_level(hourly, h) if on else 0 for h in range(n)]
        pts.append({
            "i": i, "km": p["km"], "lat": p["lat"], "lon": p["lon"], "eta_h": p.get("eta_h") or 0,
            "elevation": None if elev is None else round(elev), "hill": on, "ice": ice, "snow": snow,
            "place": landmark(p["lat"], p["lon"]),
        })
    if not any(p["hill"] for p in pts):
        return {"active": False, "rule_based": True}

    deps = []
    for d in range(min(DEPARTURE_HOURS, n - s0)):
        worst_ice, ice_km, worst_snow, snow_km, total = 0, None, 0, None, 0
        for p in pts:
            h = min(n - 1, s0 + d + int(round(p["eta_h"])))
            lv, sn = p["ice"][h], p["snow"][h]
            total += lv
            if lv > worst_ice:
                worst_ice, ice_km = lv, p["km"]
            if sn > worst_snow:
                worst_snow, snow_km = sn, p["km"]
        deps.append({"time": times[s0 + d], "ice": worst_ice, "ice_km": ice_km, "snow": worst_snow, "snow_km": snow_km, "score": total})
    best = min(deps, key=lambda x: (x["ice"], x["snow"] == 2, x["score"], x["time"]))

    out_pts = []
    for p in pts:
        h0 = s0 + int(round(p["eta_h"]))
        out_pts.append({
            "km": p["km"], "lat": p["lat"], "lon": p["lon"], "elevation": p["elevation"], "hill": p["hill"], "place": p["place"],
            # per departure hour: what this point has when the vehicle reaches it
            "ice": [p["ice"][min(n - 1, h0 + d)] for d in range(len(deps))],
            "snow": [p["snow"][min(n - 1, h0 + d)] for d in range(len(deps))],
        })
    ref = deps[0]
    window = _ice_window(pts, times, s0, ref)
    return {
        "active": True,
        "rule_based": True,
        "levels": LEVELS,
        "max_elevation": max((p["elevation"] or 0) for p in pts),
        "points": out_pts,
        "departures": deps,
        "best": best,
        "window": window,
        "advice": advice(ref, best, window, pts),
        "advice_hi": advice_hi(ref, best, window, pts),
    }


def _ice_window(pts, times, s0, ref):
    """Hours of medium+ ice at the worst point on the reference trip: {"from","to","km","place"}."""
    if ref["ice"] < 2 or ref["ice_km"] is None:
        return None
    p = next(x for x in pts if x["km"] == ref["ice_km"])
    h = min(len(times) - 1, s0 + int(round(p["eta_h"])))
    a = b = h
    while a > 0 and p["ice"][a - 1] >= 2:
        a -= 1
    while b < len(times) - 1 and p["ice"][b + 1] >= 2:
        b += 1
    return {"from": times[a], "to": times[b], "clear": times[min(len(times) - 1, b + 1)], "km": p["km"], "place": p["place"]}


def _place(km, place, hindi=False):
    if hindi:
        return f"{km:.0f} किमी के पास" + (f" ({place})" if place else "")
    return f"near km {km:.0f}" + (f" ({place})" if place else "")


def _hm(iso):
    return iso[11:16]


def advice(ref, best, window, pts) -> str:
    place = {p["km"]: p["place"] for p in pts}
    msg = []
    if ref["ice"] >= 2 and window:
        msg.append(f"Black ice likely {_hm(window['from'])}-{_hm(window['to'])} {_place(window['km'], window['place'])}.")
        msg.append(f"Cross after {_hm(window['clear'])}.")
    elif ref["ice"] == 1:
        msg.append(f"Some black-ice risk {_place(ref['ice_km'], place.get(ref['ice_km']))}: drive gently on shaded bends and bridges.")
    if ref["snow"] == 2:
        msg.append(f"Snowfall expected {_place(ref['snow_km'], place.get(ref['snow_km']))} when you pass.")
    elif ref["snow"] == 1:
        msg.append(f"Snow lying {_place(ref['snow_km'], place.get(ref['snow_km']))}.")
    if not msg:
        return "Hill check: no black ice or snow expected if you leave now."
    if best["time"] != ref["time"] and (best["ice"], best["snow"]) < (ref["ice"], ref["snow"]):
        msg.append(f"Safest start for ice: {_hm(best['time'])}.")
    if ref["ice"] >= 2 or ref["snow"]:
        msg.append("4x4 or snow chains advised.")
    msg.append("Check HP Police / district advisories before you go.")
    return " ".join(msg)


def advice_hi(ref, best, window, pts) -> str:
    place = {p["km"]: p["place"] for p in pts}
    msg = []
    if ref["ice"] >= 2 and window:
        msg.append(f"{_hm(window['from'])}-{_hm(window['to'])} बजे {_place(window['km'], window['place'], True)} ब्लैक आइस (सड़क पर पारदर्शी बर्फ़) की संभावना है।")
        msg.append(f"{_hm(window['clear'])} बजे के बाद पार करें।")
    elif ref["ice"] == 1:
        msg.append(f"{_place(ref['ice_km'], place.get(ref['ice_km']), True)} ब्लैक आइस का कुछ ख़तरा: छाँव वाले मोड़ों और पुलों पर धीरे चलाएँ।")
    if ref["snow"] == 2:
        msg.append(f"गुज़रते समय {_place(ref['snow_km'], place.get(ref['snow_km']), True)} बर्फ़बारी की संभावना है।")
    elif ref["snow"] == 1:
        msg.append(f"{_place(ref['snow_km'], place.get(ref['snow_km']), True)} सड़क किनारे बर्फ़ जमी है।")
    if not msg:
        return "पहाड़ी जाँच: अभी निकलने पर ब्लैक आइस या बर्फ़ की संभावना नहीं।"
    if best["time"] != ref["time"] and (best["ice"], best["snow"]) < (ref["ice"], ref["snow"]):
        msg.append(f"बर्फ़ के हिसाब से सबसे सुरक्षित समय: {_hm(best['time'])} बजे।")
    if ref["ice"] >= 2 or ref["snow"]:
        msg.append("4x4 या स्नो चेन की सलाह है।")
    msg.append("निकलने से पहले HP पुलिस / ज़िला प्रशासन की एडवाइज़री देखें।")
    return " ".join(msg)


# ---------- weather + API ----------

_cache: dict[str, tuple[float, object]] = {}
CACHE_S = 45 * 60


def fetch(coords):
    """(hourly list, elevations) for the points, from Open-Meteo, cached in memory 45 min."""
    key = ",".join(f"{a:.2f}:{b:.2f}" for a, b in coords)
    hit = _cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    data = openmeteo._get(
        openmeteo.FORECAST_URL,
        {
            "latitude": ",".join(str(a) for a, _ in coords),
            "longitude": ",".join(str(b) for _, b in coords),
            "hourly": ",".join(VARS),
            "timezone": openmeteo.TZ,
            "past_days": 1,
            "forecast_days": 3,
        },
        timeout=8,
    )
    if isinstance(data, dict):
        data = [data]
    out = ([d["hourly"] for d in data], [d.get("elevation") for d in data])
    if len(_cache) > 200:
        _cache.clear()
    _cache[key] = (time.time() + CACHE_S, out)
    return out


def _points(body):
    raw = body.get("points")
    if not isinstance(raw, list) or not 2 <= len(raw) <= 400:
        raise ValueError("points: give 2-400 route points")
    pts = []
    for p in raw:
        try:
            lat, lon, km = float(p["lat"]), float(p["lon"]), float(p["km"])
            eta = float(p.get("eta_h") or 0)
        except (TypeError, KeyError, ValueError):
            raise ValueError("each point needs lat, lon, km and eta_h") from None
        if not (-90 <= lat <= 90 and -180 <= lon <= 180) or not all(map(math.isfinite, (lat, lon, km, eta))):
            raise ValueError("point out of range")
        pts.append({"lat": round(lat, 4), "lon": round(lon, 4), "km": km, "eta_h": eta})
    if len(pts) > MAX_POINTS:  # keep the ends, thin the middle
        step = (len(pts) - 1) / (MAX_POINTS - 1)
        pts = [pts[round(k * step)] for k in range(MAX_POINTS)]
    return pts


@routes.route("POST", "/hill", feature=FEATURE)
def hill(req, fetcher=None):
    pts = _points(req.body)
    start = str(req.body.get("start") or "")
    try:
        datetime.fromisoformat(start[:16])
    except ValueError:
        raise ValueError("start: give an ISO hour, e.g. 2026-12-18T05:00") from None
    hourly_list, elevations = (fetcher or fetch)([(p["lat"], p["lon"]) for p in pts])
    return analyse(pts, hourly_list, elevations, start)
