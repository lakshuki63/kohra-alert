"""Hill Mode rules (rule-based, not ML) with crafted weather."""
import json
from datetime import datetime, timedelta

import pytest
from kohra import hill, routes

import handlers

START = datetime(2026, 12, 18, 0, 0)  # hourly series start, midnight IST
N = 72


def series(**over):
    """A mild, dry, cloudy day; override any variable with a constant or a function of the hour index."""
    base = {
        "temperature_2m": 8.0, "soil_temperature_0cm": 8.0, "dew_point_2m": 0.0, "precipitation": 0.0,
        "snowfall": 0.0, "snow_depth": 0.0, "cloud_cover": 90.0, "wind_speed_10m": 20.0,
    }
    base.update(over)
    out = {"time": [(START + timedelta(hours=h)).isoformat(timespec="minutes") for h in range(N)]}
    for k, v in base.items():
        out[k] = [v(h) if callable(v) else v for h in range(N)]
    return out


def at(hour):  # index of `hour` on the first day
    return hour


# ---------- black ice ----------

def test_warm_road_is_never_ice():
    assert hill.ice_level(series(precipitation=2.0, cloud_cover=0, wind_speed_10m=0), at(5))[0] == 0


def test_cold_dry_cloudy_windy_is_no_ice():
    assert hill.ice_level(series(temperature_2m=-3, soil_temperature_0cm=-3, dew_point_2m=-12), at(14))[0] == 0


def test_cold_and_wet_is_low():
    w = series(temperature_2m=0.5, soil_temperature_0cm=0.5, dew_point_2m=-10, precipitation=0.5)
    level, why = hill.ice_level(w, at(14))  # afternoon, cloudy, windy
    assert level == 1 and "wet" in why


def test_wet_then_clear_calm_night_is_high():
    """Rain in the evening, then a clear calm night with the road falling below freezing: classic black ice."""
    w = series(
        temperature_2m=lambda h: 4 if h < 18 else -2,
        soil_temperature_0cm=lambda h: 5 if h < 18 else -1,
        dew_point_2m=-8,
        precipitation=lambda h: 1.5 if 14 <= h <= 17 else 0,
        cloud_cover=lambda h: 90 if h < 20 else 10,
        wind_speed_10m=lambda h: 20 if h < 20 else 5,
    )
    level, why = hill.ice_level(w, 24 + 6)  # 06:00: the rain is over 12 h old, so only frost
    assert level == 1 and "wet" not in why
    level, why = hill.ice_level(w, 24 + 2)  # 02:00: rain within 12 h, clear, calm, night
    assert level == 3 and {"wet", "clear_calm", "night"} <= set(why)


def test_snowmelt_counts_as_moisture():
    w = series(
        temperature_2m=lambda h: 3 if 10 <= h <= 15 else -1,
        soil_temperature_0cm=lambda h: 2 if 10 <= h <= 15 else -1,
        dew_point_2m=-10, snow_depth=0.3, cloud_cover=10, wind_speed_10m=4,
    )
    level, why = hill.ice_level(w, at(22))  # night after a melting afternoon
    assert level == 3 and "melt" in why


def test_dew_point_near_temperature_counts_as_moisture():
    w = series(temperature_2m=0, soil_temperature_0cm=-1, dew_point_2m=-1, cloud_cover=80, wind_speed_10m=3)
    level, why = hill.ice_level(w, at(6))
    assert level == 2 and "dew" in why  # moisture + night, not clear


def test_dry_clear_calm_night_is_frost_low():
    w = series(temperature_2m=-4, soil_temperature_0cm=-4, dew_point_2m=-20, cloud_cover=0, wind_speed_10m=2)
    assert hill.ice_level(w, at(4))[0] == 1
    assert hill.ice_level(w, at(14))[0] == 0  # same weather in daytime


def test_ground_temperature_alone_can_trigger():
    w = series(temperature_2m=2.5, soil_temperature_0cm=0.0, dew_point_2m=1.0)
    assert hill.ice_level(w, at(14))[0] >= 1


# ---------- snow ----------

def test_snow_levels():
    assert hill.snow_level(series(), 10) == 0
    assert hill.snow_level(series(snow_depth=0.1), 10) == 1
    assert hill.snow_level(series(snowfall=lambda h: 1.0 if h == 12 else 0), 10) == 2  # within 2 h ahead
    assert hill.snow_level(series(snowfall=lambda h: 1.0 if h == 12 else 0), 5) == 0


def test_applies_only_high_or_cold():
    assert hill.applies(2000, 10)
    assert hill.applies(300, 2)
    assert not hill.applies(300, 10)
    assert not hill.applies(None, None)


# ---------- whole trip ----------

def icy_morning(h):
    """-2 °C, wet, clear and calm from 22:00 to 09:00; mild otherwise."""
    hod = h % 24
    return hod >= 22 or hod <= 9


def icy():
    return series(
        temperature_2m=lambda h: -2 if icy_morning(h) else 6,
        soil_temperature_0cm=lambda h: -2 if icy_morning(h) else 7,
        dew_point_2m=lambda h: -3 if icy_morning(h) else -5,
        cloud_cover=lambda h: 5 if icy_morning(h) else 60,
        wind_speed_10m=lambda h: 3 if icy_morning(h) else 15,
    )


POINTS = [
    {"lat": 31.10, "lon": 76.70, "km": 0, "eta_h": 0},
    {"lat": 31.70, "lon": 76.93, "km": 150, "eta_h": 3},
    {"lat": 32.31, "lon": 77.16, "km": 280, "eta_h": 6},  # near Solang
]


def test_trip_finds_window_and_better_start():
    plains = series()
    out = hill.analyse(POINTS, [plains, plains, icy()], [350, 800, 2500], "2026-12-18T00:00")
    assert out["active"] and out["rule_based"]
    assert [p["hill"] for p in out["points"]] == [False, False, True]
    ref = out["departures"][0]  # leave 00:00, reach Solang ~06:00
    assert ref["ice"] == 3 and ref["ice_km"] == 280
    w = out["window"]
    assert w["from"] == "2026-12-18T00:00" and w["km"] == 280
    assert w["to"].endswith("09:00") and w["clear"].endswith("10:00") and w["place"] == "Solang"
    # leaving at 04:00 or later reaches the pass after 10:00: no ice
    assert out["best"]["ice"] == 0 and out["best"]["time"] >= "2026-12-18T04:00"
    assert "Black ice likely" in out["advice"] and "Cross after 10:00" in out["advice"] and "Solang" in out["advice"]
    assert "chains" in out["advice"] and "HP Police" in out["advice"]
    assert "ब्लैक आइस" in out["advice_hi"] and "10:00" in out["advice_hi"]


def test_plains_trip_is_inactive():
    p = series()
    assert hill.analyse(POINTS, [p, p, p], [200, 250, 300], "2026-12-18T00:00") == {"active": False, "rule_based": True}


def test_clear_hill_trip_says_so():
    p = series(temperature_2m=12, soil_temperature_0cm=14)
    out = hill.analyse(POINTS, [p, p, p], [1500, 1800, 2000], "2026-12-18T08:00")
    assert out["active"] and out["departures"][0]["ice"] == 0
    assert out["advice"].startswith("Hill check: no black ice")


def test_snow_in_advice():
    p = series(temperature_2m=-1, soil_temperature_0cm=0, snowfall=lambda h: 2 if 10 <= h <= 14 else 0, snow_depth=0.2)
    out = hill.analyse(POINTS, [p, p, p], [2000, 2000, 2500], "2026-12-18T05:00")
    assert out["departures"][0]["snow"] == 2
    assert "Snowfall expected" in out["advice"] and "बर्फ़बारी" in out["advice_hi"]


# ---------- API ----------

def call(body):
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/hill", "body": json.dumps(body)}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_route_registered_and_validates(monkeypatch):
    assert "hill-mode" in routes.features()
    assert call({"points": [], "start": "2026-12-18T00:00"})[0] == 400
    assert call({"points": POINTS, "start": "nope"})[0] == 400
    monkeypatch.setattr(hill, "fetch", lambda coords: ([icy()] * len(coords), [2500] * len(coords)))
    status, out = call({"points": POINTS, "start": "2026-12-18T00:00"})
    assert status == 200 and out["active"] and out["departures"][0]["ice"] == 3


def test_many_points_are_thinned():
    pts = [{"lat": 31 + k / 1000, "lon": 77, "km": k, "eta_h": k / 40} for k in range(300)]
    got = hill._points({"points": pts})
    assert len(got) == hill.MAX_POINTS and got[0]["km"] == 0 and got[-1]["km"] == 299


@pytest.mark.parametrize("bad", [[{"lat": 99, "lon": 0, "km": 0}] * 2, [{"lat": 1}] * 2, "x"])
def test_bad_points(bad):
    with pytest.raises(ValueError):
        hill._points({"points": bad})
