"""Route sampling and departure-window search."""
from __future__ import annotations

import math

EARTH_KM = 6371.0
MAX_ROUTE_KM = 1000
SEVERE = 0.4


def haversine_km(a, b) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_KM * math.asin(math.sqrt(h))


def sample_route(waypoints, step_km: float = 20.0):
    """Points every ~step_km along the polyline, endpoints included.

    Returns [{"lat", "lon", "km"}], km = distance from the start.
    """
    if len(waypoints) < 2:
        raise ValueError("a route needs at least two points")
    out = [{"lat": waypoints[0][0], "lon": waypoints[0][1], "km": 0.0}]
    done = 0.0
    for a, b in zip(waypoints, waypoints[1:]):
        seg = haversine_km(a, b)
        if seg == 0:
            continue
        pieces = max(1, round(seg / step_km))
        for k in range(1, pieces + 1):
            f = k / pieces
            out.append(
                {
                    "lat": round(a[0] + (b[0] - a[0]) * f, 4),
                    "lon": round(a[1] + (b[1] - a[1]) * f, 4),
                    "km": round(done + seg * f, 1),
                }
            )
        done += seg
    if done > MAX_ROUTE_KM:
        raise ValueError(f"route is too long: {MAX_ROUTE_KM} km at most")
    return out


def eta_hours(pt, speed_kmh: float = 60.0) -> float:
    eta = pt.get("eta_h")
    return eta if eta is not None else pt["km"] / speed_kmh


def departure_options(prob_grid, points, start_index: int, horizon: int, speed_kmh: float = 60.0):
    """Score each possible departure hour.

    prob_grid[p][h] is the dense-fog probability at point p, hour index h.
    Leaving at hour d, you reach point p at hour d + eta_h (the road's own travel
    time; km/speed when a point has none). The risk of a departure is the worst
    probability you drive through.
    """
    n_hours = len(prob_grid[0]) if prob_grid else 0
    options = []
    for d in range(start_index, min(start_index + horizon, n_hours)):
        worst, worst_p = 0.0, 0
        for p, pt in enumerate(points):
            h = d + int(round(eta_hours(pt, speed_kmh)))
            if h >= n_hours:
                h = n_hours - 1
            if prob_grid[p][h] > worst:
                worst, worst_p = prob_grid[p][h], p
        options.append({"hour_index": d, "risk": worst, "worst_point": worst_p})
    return options


def risk_level(p: float, threshold: float) -> str:
    """Bands follow the alert threshold, so "high" always means "we'd warn you".

    Dense fog is rare and the probabilities are calibrated, so even a clearly
    dangerous hour is often 50%, not 90%. web/app.js uses the same rule.
    """
    if p >= max(SEVERE, 2 * threshold):
        return "severe"
    if p >= threshold:
        return "high"
    if p >= 0.4 * threshold:
        return "moderate"
    return "low"
