"""Safe speed from stopping sight distance.

You must be able to stop within the distance you can see:
    d = v*t + v^2 / (2a)        t = reaction time, a = braking deceleration
Solved for v:
    v = a * (sqrt(t^2 + 2d/a) - t)

d is the visibility we plan for: the lower edge of the expected band, times a
margin, because fog was thicker than the band's lower edge in about 1 in 4
foggy hours (16-winter backtest, src/model/backtest.json).
"""
from __future__ import annotations

import math

from .model import BANDS

REACTION_S = 2.5
DECEL = {"car": 3.4, "bike": 2.5, "truck": 2.0}  # m/s^2, dry road
CAR_WET_FACTOR = 0.7  # fog wets the road: cars brake on wet tarmac
MARGIN = 0.75  # plan for 25 % less visibility than the band's lower edge
MIN_KMH = 10
# Used when the route has no speed limit for a stretch (and as a ceiling:
# Indian limits for bikes and heavy vehicles are lower than for cars).
VEHICLE_MAX_KMH = {"car": 120, "bike": 80, "truck": 80}
CLEAR = len(BANDS) - 1


def stopping_distance_m(v_kmh: float, decel: float, reaction_s: float = REACTION_S) -> float:
    v = v_kmh / 3.6
    return v * reaction_s + v * v / (2 * decel)


def max_speed_kmh(sight_m: float, decel: float, reaction_s: float = REACTION_S) -> float:
    """Highest speed that stops within sight_m (exact inverse of stopping_distance_m)."""
    if sight_m <= 0:
        return 0.0
    v = decel * (math.sqrt(reaction_s**2 + 2 * sight_m / decel) - reaction_s)
    return v * 3.6


def deceleration(vehicle: str, foggy: bool) -> float:
    a = DECEL[vehicle]
    return a * CAR_WET_FACTOR if foggy and vehicle == "car" else a


def planning_visibility_m(band: int) -> float:
    """Visibility to plan for in a band: its lower edge, with the safety margin."""
    return BANDS[band][1] * MARGIN


def safe_speed_kmh(band: int, vehicle: str = "car", limit_kmh: float | None = None) -> int:
    """Safe speed for a stretch, rounded down to 5 km/h, at least MIN_KMH.

    Capped at the road's limit (or the vehicle's usual maximum if the route
    doesn't say). Over 1 km visibility, that cap is the answer.
    """
    cap = min(limit_kmh or VEHICLE_MAX_KMH[vehicle], VEHICLE_MAX_KMH[vehicle])
    if band >= CLEAR:
        v = cap
    else:
        v = min(cap, max_speed_kmh(planning_visibility_m(band), deceleration(vehicle, True)))
    return max(MIN_KMH, int(v // 5 * 5))
