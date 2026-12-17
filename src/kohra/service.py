"""Route fog forecast: weather → features → model → departure advice."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone

from . import openmeteo
from .features import build_features
from .model import KohraModel
from .route import departure_options, risk_level, sample_route

IST = timezone(timedelta(hours=5, minutes=30))
HORIZON_HOURS = 24
DEFAULT_SPEED_KMH = 60.0  # fog-season average incl. slowdowns
TIRED_SLEEP_HOURS = 6.0

_model = None


def get_model() -> KohraModel:
    global _model
    if _model is None:
        _model = KohraModel.load()
    return _model


def now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def _cache_key(points) -> str:
    raw = json.dumps([[round(p[0], 2), round(p[1], 2)] for p in points])
    return hashlib.sha1(raw.encode()).hexdigest()


def fetch_hourly(points, cache=None):
    """Open-Meteo hourly data for each point, through an optional cache."""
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


def route_forecast(waypoints, *, speed_kmh=None, sleep_hours=None, depart_at=None, now=None, cache=None, hourly_fetcher=None):
    model = get_model()
    speed = float(speed_kmh or DEFAULT_SPEED_KMH)
    points = sample_route(waypoints)
    coords = [(p["lat"], p["lon"]) for p in points]
    hourly_list = (hourly_fetcher or (lambda c: fetch_hourly(c, cache)))(coords)

    now = now or now_ist()
    start_hour = now.replace(minute=0, second=0, microsecond=0)

    times = None
    dense, fog = [], []
    for hourly in hourly_list:
        t, rows = build_features(hourly)
        times = times or t
        preds = [model.predict(r) for r in rows]
        dense.append([p["dense"] for p in preds])
        fog.append([p["fog"] for p in preds])

    start_index = next((i for i, t in enumerate(times) if datetime.fromisoformat(t) >= start_hour), len(times) - 1)
    end_index = min(len(times), start_index + HORIZON_HOURS)

    ready = readiness(sleep_hours)
    threshold = model.models["dense"].threshold * ready["factor"]

    options = departure_options(dense, points, start_index, HORIZON_HOURS - 6, speed)
    departures = [
        {
            "time": times[o["hour_index"]],
            "risk": round(o["risk"], 3),
            "level": risk_level(o["risk"] / ready["factor"]),
            "alert": o["risk"] >= threshold,
            "worst_km": points[o["worst_point"]]["km"],
        }
        for o in options
    ]
    best = min(departures, key=lambda d: (d["risk"], d["time"])) if departures else None
    planned = None
    if depart_at:
        planned = next((d for d in departures if d["time"] >= depart_at[:13]), None)

    reference = planned or (departures[0] if departures else None)
    advice = _advice(reference, best, ready, planned is not None)

    return {
        "generated_at": now.isoformat(timespec="minutes"),
        "speed_kmh": speed,
        "distance_km": points[-1]["km"],
        "points": points,
        "times": times[start_index:end_index],
        "dense": [[round(v, 3) for v in row[start_index:end_index]] for row in dense],
        "fog": [[round(v, 3) for v in row[start_index:end_index]] for row in fog],
        "departures": departures,
        "best": best,
        "planned": planned,
        "readiness": ready,
        "threshold": round(threshold, 3),
        "advice": advice,
    }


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
    if best["risk"] < ref["risk"] * 0.6:
        msg += f" Leaving {_hhmm(best['time'])} drops it to {best['risk']:.0%}."
    else:
        msg += " No clearly safer slot in the next 18 hours: use fog lights, keep 50+ m gap, stay under 40 km/h."
    return msg + tired
