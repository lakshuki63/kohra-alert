"""Safe speed from stopping sight distance: d = v*t + v^2/(2a)."""
from datetime import datetime

import pytest
import synthetic
from kohra import safety, service
from kohra.model import KohraModel

VD, DENSE, MOD, SHALLOW, CLEAR = range(5)


def test_stopping_distance_formula():
    # 50 km/h = 13.89 m/s: 2.5 s reaction = 34.7 m, braking at 3.4 m/s^2 = 28.4 m
    assert safety.stopping_distance_m(50, 3.4) == pytest.approx(34.72 + 28.37, abs=0.05)
    assert safety.stopping_distance_m(0, 3.4) == 0


@pytest.mark.parametrize("v", [5, 20, 47.5, 80, 120])
@pytest.mark.parametrize("a", [2.0, 2.38, 2.5, 3.4])
def test_max_speed_inverts_stopping_distance(v, a):
    assert safety.max_speed_kmh(safety.stopping_distance_m(v, a), a) == pytest.approx(v, rel=1e-9)


def test_braking_by_vehicle():
    assert safety.deceleration("car", False) == 3.4
    assert safety.deceleration("car", True) == pytest.approx(2.38)  # wet road in fog
    assert safety.deceleration("bike", True) == 2.5
    assert safety.deceleration("truck", True) == 2.0


def test_margin_plans_for_less_than_the_band_edge():
    assert safety.planning_visibility_m(DENSE) == pytest.approx(37.5)  # 50 m edge x 0.75
    assert safety.planning_visibility_m(MOD) == pytest.approx(150)
    # the margin costs speed: without it a car in dense fog would get 35, with it 30
    no_margin = safety.max_speed_kmh(50, safety.deceleration("car", True))
    with_margin = safety.max_speed_kmh(safety.planning_visibility_m(DENSE), safety.deceleration("car", True))
    assert int(no_margin // 5 * 5) == 35 and with_margin < no_margin


@pytest.mark.parametrize("band,vehicle,limit,expected", [
    (DENSE, "car", 100, 30),    # 37.5 m -> 31.2 km/h -> 30
    (DENSE, "bike", 100, 30),   # 31.7 -> 30
    (DENSE, "truck", 100, 25),  # 29.6 -> 25
    (MOD, "car", 120, 75),      # 150 m -> 77.1 -> 75
    (MOD, "truck", 120, 70),    # 72.0 -> 70
    (MOD, "car", 60, 60),       # the road's limit is lower
    (VD, "car", 100, 10),       # under 50 m: lower edge 0, the 10 km/h minimum
    (SHALLOW, "car", 100, 100), # 375 m -> 132 km/h, capped at the limit
    (CLEAR, "car", 120, 120),
    (CLEAR, "bike", 120, 80),   # bikes are capped at their own maximum
    (CLEAR, "car", None, 120),  # no limit on the route: the vehicle's usual maximum
    (CLEAR, "car", 47, 45),     # rounded down to 5 km/h
])
def test_safe_speed(band, vehicle, limit, expected):
    assert safety.safe_speed_kmh(band, vehicle, limit) == expected


def test_safe_speed_never_rises_as_fog_thickens():
    for vehicle in safety.DECEL:
        speeds = [safety.safe_speed_kmh(b, vehicle, 120) for b in range(5)]
        assert speeds == sorted(speeds) and min(speeds) >= safety.MIN_KMH


def test_forecast_reports_safe_speed(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    fetch = lambda coords: [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i, _ in enumerate(coords)]
    r = service.route_forecast([[28.47, 77.50], [27.18, 78.01]], vehicle="truck", now=datetime(2025, 1, 11, 2, 0), hourly_fetcher=fetch)
    assert r["vehicle"] == "truck" and len(r["safe_kmh"]) == len(r["points"])
    for p, row in enumerate(r["safe_kmh"]):
        for h, v in enumerate(row):
            assert v == safety.safe_speed_kmh(r["bands"][p][h], "truck", None)
    foggy = [d for d in r["departures"] if d["band"] < 4]
    assert foggy, "synthetic weather should have some fog"
    for d in r["departures"]:
        if d["band"] == 4:
            assert d["safe_kmh"] is None
        if d["safe_kmh"] is not None:
            assert d["safe_kmh"] < safety.safe_speed_kmh(4, "truck", None)  # fog-limited, not the road limit
    alert = next((d for d in r["departures"] if d["alert"]), None)
    if alert:
        r2 = service.route_forecast([[28.47, 77.50], [27.18, 78.01]], vehicle="truck", depart_at=alert["time"],
                                    now=datetime(2025, 1, 11, 2, 0), hourly_fetcher=fetch)
        assert f"Safe speed: {alert['safe_kmh']} km/h" in r2["advice"] and "सुरक्षित रफ़्तार" in r2["advice_hi"]


def test_town_speed_limit_is_not_reported_as_a_fog_speed():
    # point 0: moderate fog on a 30 km/h town road; point 1: moderate fog on an 80 km/h highway
    bands = [[2], [2]]
    pts = [{"km": 0.0, "eta_h": 0, "limit_kmh": 30}, {"km": 10.0, "eta_h": 0, "limit_kmh": 80}]
    safe = [[safety.safe_speed_kmh(2, "car", p["limit_kmh"])] for p in pts]
    caps = [safety.safe_speed_kmh(4, "car", p["limit_kmh"]) for p in pts]
    out = service._worst_band(bands, safe, caps, pts, 0, 60)
    assert safe[0][0] == 30 and out["safe_kmh"] == 75 and out["safe_km"] == 10.0
