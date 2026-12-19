"""Route fog forecast: weather → features → model → departure advice."""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timedelta, timezone

from . import openmeteo
from .features import build_features
from .model import BANDS, KohraModel, band_index
from . import geo, safety
from .route import departure_options, eta_hours, risk_level, sample_route

IST = timezone(timedelta(hours=5, minutes=30))
HORIZON_HOURS = 24
DEPARTURE_HOURS = 18
DEFAULT_SPEED_KMH = 60.0  # fog-season average incl. slowdowns
TIRED_SLEEP_HOURS = 6.0

_model = None


class TooLate(ValueError):
    """The planned departure is beyond the forecast."""



def get_model() -> KohraModel:
    global _model
    if _model is None:
        _model = KohraModel.load()
    return _model


# ---------- foggy-morning replay ----------
# A request with replay: "<date>" runs the same pipeline on the forecast Open-Meteo issued the day
# before that date (its day-ahead archive, as verify.backfill uses), with the clock at that morning.
# 17 Dec 2026: the archived forecast has visibility under 50 m along Greater Noida -> Agra from
# 03:00, and Agra airport reported dense fog that morning.
REPLAYS = {"2026-12-17": datetime(2026, 12, 17, 3, 0)}
REPLAY_TTL_S = 30 * 86400
replay = None  # the replay date while such a request runs (one request at a time per Lambda)
replay_store = None  # set by handlers: factory() -> cache with get/put; None = memory only
_replay_memory: dict = {}


def now_ist() -> datetime:
    if replay:
        return REPLAYS[replay]
    return datetime.now(IST).replace(tzinfo=None)


def replay_hourly(points, fetcher=None):
    """Archived day-ahead weather for the replay date, per point, cached 30 days."""
    day = REPLAYS[replay].date()
    key = f"{replay}|{_cache_key(points)}"
    hit = _replay_memory.get(key)
    if hit is None and replay_store:
        hit = replay_store().get(key)
    if hit is None:
        hit = (fetcher or openmeteo.day_ahead_archive)(points, day - timedelta(days=2), day + timedelta(days=1))
        if replay_store:
            replay_store().put(key, hit)
    if len(_replay_memory) > 50:
        _replay_memory.clear()
    _replay_memory[key] = hit
    return hit


def _cache_key(points) -> str:
    raw = json.dumps([[round(p[0], 2), round(p[1], 2)] for p in points])
    return hashlib.sha1(raw.encode()).hexdigest()


def fetch_hourly(points, cache=None):
    """Open-Meteo hourly data for each point, through an optional cache."""
    if replay:
        return replay_hourly(points)
    key = _cache_key(points)
    if cache is not None:
        hit = cache.get(key)
        if hit is not None:
            return hit
    data = openmeteo.forecast(points)
    if cache is not None:
        cache.put(key, data)
    return data


def readiness(sleep_hours):
    """Driver readiness from last night's sleep (read off the user's watch)."""
    if sleep_hours is None:
        return {"provided": False, "tired": False, "factor": 1.0}
    tired = sleep_hours < TIRED_SLEEP_HOURS
    return {
        "provided": True,
        "sleep_hours": sleep_hours,
        "tired": tired,
        # A tired driver reacts slower, so we warn at a lower fog probability.
        "factor": 0.75 if tired else 1.0,
    }


def route_forecast(waypoints=None, *, trip=None, vehicle=None, speed_kmh=None, sleep_hours=None, depart_at=None, now=None, cache=None, hourly_fetcher=None):
    """Forecast a trip. Give `trip` (from geo.route: real roads and ETAs) or `waypoints` (straight lines at speed_kmh)."""
    model = get_model()
    speed = float(speed_kmh or DEFAULT_SPEED_KMH)
    vehicle = trip["vehicle"] if trip is not None else (vehicle or "car")
    if trip is not None:
        points = geo.sample_path(trip["path"])
    else:
        points = sample_route(waypoints)
        for p in points:
            p["eta_h"] = round(p["km"] / speed, 3)
            p["limit_kmh"] = None
    coords = [(p["lat"], p["lon"]) for p in points]
    hourly_list = (hourly_fetcher or (lambda c: fetch_hourly(c, cache)))(coords)

    now = now or now_ist()
    start_hour = now.replace(minute=0, second=0, microsecond=0)

    # Score only the hours a trip can touch: the last departure plus the drive.
    window = max(HORIZON_HOURS, DEPARTURE_HOURS + math.ceil(eta_hours(points[-1], speed)) + 1)
    all_times = hourly_list[0]["time"]
    start = next((i for i, t in enumerate(all_times) if datetime.fromisoformat(t) >= start_hour), len(all_times) - 1)
    times = all_times[start : start + window]
    levels = model.levels
    grids = {k: [] for k in levels}
    for hourly in hourly_list:
        _, rows = build_features(hourly)
        preds = [model.predict(r) for r in rows[start : start + window]]
        for k in levels:
            grids[k].append([p[k] for p in preds])
    dense = grids["dense"]

    ready = readiness(sleep_hours)
    thresholds = model.thresholds(ready["factor"])
    threshold = thresholds["dense"]
    # Expected visibility band per point and hour (index into BANDS)
    bands = [
        [band_index({k: grids[k][p][h] for k in levels}, thresholds) for h in range(len(times))]
        for p in range(len(points))
    ]
    # Safe speed per point and hour (km/h), from stopping sight distance
    caps = [safety.safe_speed_kmh(safety.CLEAR, vehicle, p.get("limit_kmh")) for p in points]
    safe = [
        [safety.safe_speed_kmh(b, vehicle, points[p].get("limit_kmh")) for b in bands[p]]
        for p in range(len(points))
    ]

    options = departure_options(dense, points, 0, DEPARTURE_HOURS, speed)
    departures = [
        {
            "time": times[o["hour_index"]],
            "risk": round(o["risk"], 3),
            "level": risk_level(o["risk"], threshold),
            "alert": o["risk"] >= threshold,
            "worst_km": points[o["worst_point"]]["km"],
            **_worst_band(bands, safe, caps, points, o["hour_index"], speed),
        }
        for o in options
    ]
    best = min(departures, key=lambda d: (d["risk"], d["time"])) if departures else None
    planned = None
    if depart_at:
        planned = next((d for d in departures if d["time"] >= str(depart_at)[:13]), None)
        if planned is None:
            raise TooLate(f"pick a departure within the next {DEPARTURE_HOURS} hours")

    reference = planned or (departures[0] if departures else None)

    out = {
        "generated_at": now.isoformat(timespec="minutes"),
        "speed_kmh": speed,
        "distance_km": points[-1]["km"],
        "duration_min": int(math.ceil(eta_hours(points[-1], speed) * 60)),
        "routed": trip is not None,
        "points": points,
        "times": times,
        **{k: [[round(v, 3) for v in row] for row in grids[k]] for k in levels},
        "bands": bands,
        "safe_kmh": safe,
        "vehicle": vehicle,
        "safety": {"reaction_s": safety.REACTION_S, "decel": safety.deceleration(vehicle, True), "margin": safety.MARGIN},
        "band_defs": [{"key": k, "lo": lo, "hi": hi} for k, lo, hi in BANDS],
        "thresholds": {k: round(v, 3) for k, v in thresholds.items()},
        "departures": departures,
        "best": best,
        "planned": planned,
        "readiness": ready,
        "threshold": round(threshold, 3),
        "advice": _advice(reference, best, ready, planned is not None),
        "advice_hi": _advice_hi(reference, best, ready, planned is not None),
    }
    if replay:
        out["replay"] = {"date": replay, "issued": (REPLAYS[replay] - timedelta(days=1)).date().isoformat()}
    if trip is not None:
        out["duration_min"] = trip["duration_min"]
        out["path"] = [[p[0], p[1]] for p in trip["path"]]
        out["route_id"] = trip.get("route_id")
        out["route_alt"] = trip.get("alt", 0)  # result.route is taken: app.js keeps its prepared road there
    return out


def _worst_band(bands, safe, caps, points, depart_index, speed):
    """What a trip leaving at depart_index meets, for the warning text.

    band, band_km     lowest visibility band and where
    stop_km           first point where visibility may drop under 50 m (None if nowhere)
    safe_kmh, safe_km, safe_band
                      slowest stretch where fog (not the road's own limit) sets the
                      speed, leaving out very-dense points, where we advise stopping
    """
    n_hours = len(bands[0]) if bands else 0
    worst, km, stop_km = len(BANDS) - 1, None, None
    slow, slow_km, slow_band = None, None, None
    for p, pt in enumerate(points):
        h = min(n_hours - 1, depart_index + int(round(eta_hours(pt, speed))))
        b = bands[p][h]
        if b < worst:
            worst, km = b, pt["km"]
        if b == 0:
            stop_km = pt["km"] if stop_km is None else stop_km
            continue
        if safe[p][h] < caps[p] and (slow is None or safe[p][h] < slow):
            slow, slow_km, slow_band = safe[p][h], pt["km"], b
    return {"band": worst, "band_km": km, "stop_km": stop_km, "safe_kmh": slow, "safe_km": slow_km, "safe_band": slow_band}


def band_text(i: int, hindi: bool = False) -> str:
    key, lo, hi = BANDS[i]
    if hi is None:
        return "1 किमी से ज़्यादा" if hindi else "over 1 km"
    if lo == 0:
        return f"{hi} मीटर से कम" if hindi else f"under {hi} m"
    return f"{lo}-{hi} मीटर" if hindi else f"{lo}-{hi} m"


def _hhmm(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%a %H:%M")


def _advice(ref, best, ready, is_planned) -> str:
    if not ref or not best:
        return "No forecast available."
    when = f"at {_hhmm(ref['time'])}" if is_planned else "now"
    tired = " You slept under 6 hours, so we warn earlier than usual." if ready["tired"] else ""
    if not ref["alert"]:
        return f"Low dense-fog risk if you leave {when}: {ref['risk']:.0%} at worst. Drive safe.{tired}"
    msg = f"Fog warning: {ref['risk']:.0%} chance of dense fog (under 200 m) near km {ref['worst_km']:.0f} if you leave {when}."
    if ref.get("stop_km") is not None:
        msg += f" Visibility may drop under 50 m near km {ref['stop_km']:.0f}. Consider stopping somewhere safe until it clears."
    if ref.get("safe_kmh") is not None:
        msg += f" Near km {ref['safe_km']:.0f} expect visibility {band_text(ref['safe_band'])}: safe speed {ref['safe_kmh']} km/h."
    if best["risk"] < ref["risk"] * 0.6:
        msg += f" Leaving {_hhmm(best['time'])} drops it to {best['risk']:.0%}."
    else:
        msg += " No clearly safer slot in the next 18 hours: use fog lights, keep a long gap and keep to the safe speed."
    return msg + tired


_DAYS_HI = ["सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"]


def _hhmm_hi(iso: str) -> str:
    d = datetime.fromisoformat(iso)
    return f"{_DAYS_HI[d.weekday()]} {d:%H:%M} बजे"


def _advice_hi(ref, best, ready, is_planned) -> str:
    """Same message as _advice, in Hindi."""
    if not ref or not best:
        return "अभी पूर्वानुमान उपलब्ध नहीं है।"
    when = _hhmm_hi(ref["time"]) if is_planned else "अभी"
    tired = " आपकी नींद 6 घंटे से कम रही, इसलिए हम सामान्य से पहले चेतावनी दे रहे हैं।" if ready["tired"] else ""
    if not ref["alert"]:
        return f"{when} निकलने पर घने कोहरे का ख़तरा कम है: ज़्यादा से ज़्यादा {ref['risk']:.0%}। ध्यान से चलाएँ।{tired}"
    msg = f"कोहरे की चेतावनी: {when} निकलने पर {ref['worst_km']:.0f} किमी के पास घने कोहरे (200 मीटर से कम दृश्यता) की संभावना {ref['risk']:.0%} है।"
    if ref.get("stop_km") is not None:
        msg += f" {ref['stop_km']:.0f} किमी के पास दृश्यता 50 मीटर से कम हो सकती है। कोहरा छँटने तक किसी सुरक्षित जगह रुकने पर विचार करें।"
    if ref.get("safe_kmh") is not None:
        msg += f" {ref['safe_km']:.0f} किमी के पास दृश्यता {band_text(ref['safe_band'], True)} रह सकती है: सुरक्षित रफ़्तार {ref['safe_kmh']} किमी/घंटा।"
    if best["risk"] < ref["risk"] * 0.6:
        msg += f" {_hhmm_hi(best['time'])} निकलने पर यह घटकर {best['risk']:.0%} रह जाती है।"
    else:
        msg += " अगले 18 घंटों में कोई साफ़ तौर पर सुरक्षित समय नहीं है: फ़ॉग लाइट जलाएँ, आगे की गाड़ी से काफ़ी दूरी रखें और सुरक्षित रफ़्तार से ज़्यादा न चलें।"
    return msg + tired
