"""Rider Guard (src/kohra/rider_guard.py): wind chill, stop spacing, smog stretches, the endpoint."""
import json

import pytest
from kohra import rider_guard as rg

import handlers


def pts(n, km_step=40.0, h_step=0.5, lat=28.6, lon=77.2):
    """n route points, km_step apart, h_step hours apart (80 km/h)."""
    return [{"lat": lat + 0.3 * i, "lon": lon, "km": km_step * i, "eta_h": h_step * i} for i in range(n)]


# ---------- wind chill ----------
def test_wind_chill_matches_published_table():
    # Environment Canada wind chill table: -10 °C at 20 km/h -> -18 ; 0 °C at 50 km/h -> -8
    assert rg.wind_chill(-10, 20) == pytest.approx(-17.9, abs=0.1)
    assert rg.wind_chill(0, 50) == pytest.approx(-8.1, abs=0.1)


def test_wind_chill_at_riding_speed_is_much_colder():
    # 8 °C air, calm night, riding at 50 km/h
    feels = rg.wind_chill(8, 0 + 50)
    assert 2 <= feels <= 4
    assert rg.wind_chill(8, 2) == 8  # parked: no chill below 4.8 km/h


def test_wind_chill_outside_its_range_is_air_temperature():
    assert rg.wind_chill(15, 80) == 15
    assert rg.wind_chill(None, 50) is None
    assert rg.wind_chill(5, None) == 5


def test_wind_chill_never_warmer_than_air():
    for t in range(-10, 11):
        for v in (5, 10, 30, 60, 100):
            assert rg.wind_chill(t, v) <= t


# ---------- speeds ----------
def test_riding_speeds_from_etas_and_capped():
    p = pts(3, km_step=50, h_step=0.5)  # 100 km/h on the route
    assert rg.riding_speeds(p, "bike") == [80, 80, 80]
    assert rg.riding_speeds(p, "car") == [100, 100, 100]


# ---------- warm-up stop spacing ----------
def test_stops_every_45_min_when_cold():
    p = pts(9)  # 4 h ride
    cold = [3.0] * 9
    targets = rg.stop_targets(p, cold)
    etas = [t["eta_h"] for t in targets]
    assert etas == [0.75, 1.5, 2.25, 3.0, 3.75]
    kms = [t["km"] for t in targets]
    assert kms == [60.0, 120.0, 180.0, 240.0, 300.0]
    assert all(b - a == pytest.approx(60) for a, b in zip(kms, kms[1:]))


def test_no_stop_in_the_last_15_minutes():
    p = pts(4, h_step=0.5)  # 1.5 h ride: 0.75 is a stop, 1.5 is the arrival
    assert [t["eta_h"] for t in rg.stop_targets(p, [3.0] * 4)] == [0.75]
    p = pts(3, h_step=0.45)  # 0.9 h: 0.75 is within 15 min of arrival
    assert rg.stop_targets(p, [3.0] * 3) == []


def test_no_stops_on_short_or_warm_rides():
    assert rg.stop_targets(pts(2, h_step=0.7), [0.0, 0.0]) == []  # 42 min ride
    assert rg.stop_targets(pts(9), [12.0] * 9) == []  # 4 h but not cold
    mixed = [12, 12, 12, 5, 12, 12, 12, 12, 12]  # cold only around 1.5 h
    assert [t["eta_h"] for t in rg.stop_targets(pts(9), mixed)] == [1.5]


def test_stop_count_is_capped():
    assert len(rg.stop_targets(pts(30), [0.0] * 30)) == rg.MAX_STOPS


def test_pick_stop_prefers_chai_then_food_then_fuel():
    items = [
        {"name": "Indian Oil", "lat": 1, "lon": 1, "distance_m": 100, "categories": ["petrol-gasoline_station"]},
        {"name": "Hotel Highway", "lat": 1, "lon": 1, "distance_m": 300, "categories": ["restaurant"]},
        {"name": "Sharma Dhaba", "lat": 1, "lon": 1, "distance_m": 500, "categories": ["restaurant"]},
    ]
    best = rg.pick_stop(items)
    assert best["name"] == "Sharma Dhaba" and best["kind"] == "chai"
    assert "categories" not in best
    assert rg.pick_stop(items[:1])["kind"] == "fuel"
    assert rg.pick_stop([]) is None
    assert rg.pick_stop([{"name": "", "lat": 1, "lon": 1}]) is None


# ---------- numb hands ----------
def test_numb_stretch_needs_half_an_hour():
    p = pts(6)  # points every 30 min
    assert rg.numb_stretch(p, [8, 8, 4, 3, 8, 8]) == {"from_km": 80.0, "to_km": 120.0, "minutes": 60, "min_c": 3}
    assert rg.numb_stretch(p, [8] * 6) is None
    short = pts(6, h_step=0.1)
    assert rg.numb_stretch(short, [8, 8, 4, 8, 8, 8]) is None  # ~6 min cold


# ---------- smog ----------
def test_pm25_bands_follow_cpcb():
    assert [rg.PM25_BANDS[rg.pm25_band(v)][1] for v in (20, 55, 80, 100, 200, 300)] == [
        "good", "satisfactory", "moderate", "poor", "very_poor", "severe"]
    assert rg.pm25_band(None) is None


def test_smog_stretches_merge_and_measure():
    p = pts(6, km_step=20)
    out = rg.smog_stretches(p, [40, 150, 180, 100, 40, 300])
    assert out[0] == {"from_km": 10.0, "to_km": 70.0, "km": 60, "band": "very_poor", "pm25_max": 180}
    assert out[1] == {"from_km": 90.0, "to_km": 100.0, "km": 10, "band": "severe", "pm25_max": 300}
    assert rg.smog_stretches(p, [None] * 6) == []


def test_hour_key_rounds_to_nearest_hour():
    from datetime import datetime

    d = datetime(2026, 12, 19, 3, 0)
    assert rg.hour_key(d, 0) == "2026-12-19T03:00"
    assert rg.hour_key(d, 0.6) == "2026-12-19T04:00"
    assert rg.hour_key(d, 21.2) == "2026-12-20T00:00"


# ---------- endpoint ----------
def _hourly(temp, wind, start="2026-12-19T00:00", hours=24):
    from datetime import datetime, timedelta

    t0 = datetime.fromisoformat(start)
    times = [(t0 + timedelta(hours=h)).strftime("%Y-%m-%dT%H:00") for h in range(hours)]
    return {"time": times, "temperature_2m": [temp] * hours, "wind_speed_10m": [wind] * hours}


def _aq(pm, start="2026-12-19T00:00", hours=24):
    h = _hourly(0, 0, start, hours)
    return {"time": h["time"], "pm2_5": [pm] * hours, "us_aqi": [250] * hours}


def test_guard_bike_cold_smoggy_night():
    p = pts(9)
    body = {"points": p, "depart": "2026-12-19T03:00", "vehicle": "bike"}
    calls = []

    def finder(lat, lon):
        calls.append((lat, lon))
        return [{"name": "Chai Point", "lat": lat, "lon": lon, "distance_m": 200, "categories": ["tea_house"]}]

    out = rg.guard(body, weather_fetcher=lambda c: [_hourly(7, 5)] * len(c), aq_fetcher=lambda c: [_aq(160)] * len(c),
                   place_finder=finder)
    first = out["points"][0]
    assert first["ride_kmh"] == 80 and first["feels_c"] < 2 and first["temp_c"] == 7
    assert out["cold"]["numb"]["minutes"] >= 30
    assert [s["eta_h"] for s in out["stops"]] == [0.75, 1.5, 2.25, 3.0, 3.75]
    assert out["stops"][0]["name"] == "Chai Point" and len(calls) == 5
    assert out["smog"][0]["band"] == "very_poor" and out["smog"][0]["km"] == 320
    assert out["min_temp_c"] == 7


def test_guard_car_has_no_ride_chill_or_stops():
    out = rg.guard({"points": pts(9), "depart": "2026-12-19T03:00", "vehicle": "car"},
                   weather_fetcher=lambda c: [_hourly(7, 5)] * len(c), aq_fetcher=lambda c: [_aq(40)] * len(c),
                   place_finder=lambda *a: pytest.fail("cars get no warm-up stops"))
    assert out["open_air"] is False
    assert out["points"][0]["feels_c"] == rg.wind_chill(7, 5)  # weather wind only, no riding speed
    assert out["stops"] == [] and out["cold"]["numb"] is None and out["smog"] == []


def test_guard_survives_air_quality_and_places_failures():
    def boom(*_):
        raise RuntimeError("down")

    out = rg.guard({"points": pts(9), "depart": "2026-12-19T03:00", "vehicle": "bike"},
                   weather_fetcher=lambda c: [_hourly(2, 5)] * len(c), aq_fetcher=boom, place_finder=boom)
    assert out["smog"] is None and out["stops"] == [] and out["stops_error"] is True
    assert out["points"][0]["pm25"] is None


def call(body):
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/rider-guard", "body": json.dumps(body)}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


@pytest.mark.parametrize("body", [
    {},
    {"points": [{"lat": 28, "lon": 77, "km": 0, "eta_h": 0}], "depart": "2026-12-19T03:00"},
    {"points": pts(3), "depart": "tomorrow"},
    {"points": pts(3), "depart": "2026-12-19T03:00", "vehicle": "plane"},
    {"points": [{"lat": 51, "lon": 0, "km": 0, "eta_h": 0}, {"lat": 51, "lon": 1, "km": 9, "eta_h": 1}], "depart": "2026-12-19T03:00"},
    {"points": list(reversed(pts(3))), "depart": "2026-12-19T03:00"},
])
def test_endpoint_rejects_bad_input(body):
    status, out = call(body)
    assert status == 400 and out["error"]


def test_endpoint_is_registered():
    from kohra import routes

    assert "rider-guard" in routes.features()
