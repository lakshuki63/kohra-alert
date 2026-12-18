import json
from datetime import datetime

import pytest

import synthetic
from kohra import service
from kohra.features import FEATURE_NAMES, build_features
from kohra.metar import hourly_min_visibility
from kohra.model import KohraModel
from kohra.route import departure_options, haversine_km, sample_route


def test_features_shape_and_missing_lags():
    h = synthetic.hourly_block("2024-01-01T00:00", 48)
    times, rows = build_features(h)
    assert len(times) == len(rows) == 48
    assert all(len(r) == len(FEATURE_NAMES) for r in rows)
    i = FEATURE_NAMES.index("temp_change_3h")
    assert rows[0][i] is None and rows[3][i] is not None
    dd = FEATURE_NAMES.index("dew_depression")
    assert rows[5][dd] == pytest.approx(h["temperature_2m"][5] - h["dew_point_2m"][5])


def test_features_tolerate_nulls():
    h = synthetic.hourly_block("2024-01-01T00:00", 10)
    h["relative_humidity_2m"][4] = None
    _, rows = build_features(h)
    assert rows[4][FEATURE_NAMES.index("rh")] is None


def test_metar_hour_binning():
    # 00:00 UTC = 05:30 IST -> hour 06:00; 00:30 UTC = 06:00 IST -> hour 06:00
    text = "station,valid,vsby\nVIDP,2024-01-05 00:00,0.06\nVIDP,2024-01-05 00:30,0.50\nVIDP,2024-01-05 01:00,M\n"
    vis = hourly_min_visibility(text.splitlines())["VIDP"]
    assert list(vis) == ["2024-01-05T06:00"]
    assert vis["2024-01-05T06:00"] == 100  # 0.06 mi = 97 m, reported as "0100"


def test_metar_alias_folds_into_current_code():
    text = "station,valid,vsby\nVIBN,2012-01-05 00:00,0.06\nVEBN,2012-01-05 00:30,0.50\n"
    out = hourly_min_visibility(text.splitlines())
    assert list(out) == ["VEBN"]
    assert out["VEBN"]["2012-01-05T06:00"] == 100


def test_split_seasons_do_not_overlap():
    from kohra.stations import FIRST_SEASON, LAST_SEASON, STATIONS, TEST_SEASONS, VAL_SEASONS

    assert not TEST_SEASONS & VAL_SEASONS
    assert (TEST_SEASONS | VAL_SEASONS) <= set(range(FIRST_SEASON, LAST_SEASON + 1))
    assert 15 <= len(STATIONS) <= 20


def test_route_sampling():
    pts = sample_route([[28.47, 77.50], [27.18, 78.01]], step_km=20)
    total = haversine_km((28.47, 77.50), (27.18, 78.01))
    assert pts[0]["km"] == 0 and pts[-1]["km"] == pytest.approx(total, abs=0.2)
    assert all(b["km"] > a["km"] for a, b in zip(pts, pts[1:]))


def test_departure_picks_clear_hour():
    pts = [{"km": 0}, {"km": 60}]
    grid = [[0.9, 0.9, 0.1, 0.1, 0.1], [0.9, 0.8, 0.7, 0.1, 0.1]]
    opts = departure_options(grid, pts, 0, 4, speed_kmh=60)
    best = min(opts, key=lambda o: o["risk"])
    # leaving at hour 2 meets point 1 at hour 3 (0.1); hour 1 meets it at hour 2 (0.7)
    assert best["hour_index"] == 2 and best["risk"] == pytest.approx(0.1)


def test_trained_model_learns_and_exports_exactly(trained_model):
    spec = json.loads(trained_model.read_text())
    for name in ("dense", "fog"):
        m = spec["metrics"][name]
        assert m["export_max_abs_diff"] < 1e-4, m
        assert m["pr_auc"] > m["base_rate"] * 2  # far better than chance
    model = KohraModel.load(str(trained_model))
    assert model.features == FEATURE_NAMES


def test_route_forecast_end_to_end(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))

    def fetch(coords):
        return [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i, _ in enumerate(coords)]

    now = datetime(2025, 1, 11, 2, 15)
    r = service.route_forecast([[28.47, 77.50], [27.18, 78.01]], now=now, sleep_hours=4.5, hourly_fetcher=fetch)
    assert r["times"][0] == "2025-01-11T02:00"  # current hour first
    assert len(r["dense"]) == len(r["points"]) and len(r["dense"][0]) == 24
    assert r["best"]["risk"] <= min(d["risk"] for d in r["departures"])
    assert r["readiness"]["tired"] is True and "under 6 hours" in r["advice"]
    json.dumps(r)  # API response must serialise


def test_high_risk_means_we_would_warn():
    from kohra.route import risk_level

    assert [risk_level(p, 0.25) for p in (0.05, 0.1, 0.25, 0.5)] == ["low", "moderate", "high", "severe"]
    assert risk_level(0.3, 0.1) == "high"  # a low threshold does not make 30% "severe"


def test_long_trip_is_scored_to_its_end(trained_model, monkeypatch):
    """The last departure must not be judged on the wrong hours for lack of data."""
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    fetch = lambda coords: [synthetic.hourly_block("2025-01-10T00:00", 96, seed=i) for i, _ in enumerate(coords)]
    r = service.route_forecast([[28.7, 77.15], [25.3, 82.97]], speed_kmh=40, now=datetime(2025, 1, 11, 2, 0), hourly_fetcher=fetch)
    assert len(r["times"]) >= 18 + r["distance_km"] / 40


def test_web_text_exists_in_both_languages():
    import os
    import re

    web = os.path.join(os.path.dirname(__file__), "..", "web")
    text = {n: open(os.path.join(web, n), encoding="utf-8").read() for n in ("i18n.js", "app.js", "ride.js", "index.html")}
    en, hi = text["i18n.js"].split("\n  hi: {")
    keys = lambda block: set(re.findall(r'(?:^|[ {])(\w+): "', block))
    used = set(re.findall(r'data-i18n(?:-ph)?="(\w+)"', text["index.html"])) | set(re.findall(r'\bt\("(\w+)"', text["app.js"])) | set(re.findall(r'AppError\("(\w+)"', text["app.js"])) | set(re.findall(r'\bt\("(\w+)"', text["ride.js"])) | set(re.findall(r'AppError\("(\w+)"', text["ride.js"]))
    assert used <= keys(en), used - keys(en)
    assert used <= keys(hi), used - keys(hi)
