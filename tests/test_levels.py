"""IMD fog levels: label snapping, consistent probabilities, visibility bands."""
import json
from datetime import datetime

import synthetic
from kohra import service
from kohra.metar import snap_visibility
from kohra.model import BANDS, LEVELS, KohraModel, band_index, ordered

THR = {"very_dense": 0.1, "dense": 0.2, "moderate": 0.3, "fog": 0.4}


def test_snap_undoes_mile_rounding():
    # archive value (miles * 1609) -> what the airport reported
    for archived, reported in [(0, 0), (48, 50), (97, 100), (193, 200), (499, 500), (998, 1000), (4828, 4800), (9656, 10000)]:
        assert snap_visibility(archived) == reported
    assert snap_visibility(193) >= 200  # a "0200" report is not dense fog (IMD dense: 50-199 m)


def test_levels_are_ordered():
    p = ordered({"very_dense": 0.5, "dense": 0.3, "moderate": 0.1, "fog": 0.2})
    assert p["very_dense"] <= p["dense"] <= p["moderate"] <= p["fog"]
    assert p["dense"] == 0.3  # dense is the anchor and never moves
    assert ordered({"dense": 0.3, "fog": 0.1}) == {"dense": 0.3, "fog": 0.3}  # older two-level models


def test_band_follows_the_dense_alert():
    assert band_index({"very_dense": 0.15, "dense": 0.25, "moderate": 0.3, "fog": 0.5}, THR) == 0
    assert band_index({"very_dense": 0.05, "dense": 0.25, "moderate": 0.3, "fog": 0.5}, THR) == 1
    # very dense over its own threshold but no dense alert: not a "<50 m" band
    assert band_index({"very_dense": 0.15, "dense": 0.15, "moderate": 0.35, "fog": 0.5}, THR) == 2
    assert band_index({"very_dense": 0, "dense": 0.1, "moderate": 0.2, "fog": 0.45}, THR) == 3
    assert band_index({"very_dense": 0, "dense": 0, "moderate": 0, "fog": 0}, THR) == 4
    assert [b[0] for b in BANDS[:4]] == ["very_dense", "dense", "moderate", "shallow"]


def test_trained_model_has_every_level(trained_model):
    spec = json.loads(trained_model.read_text())
    assert list(spec["models"]) == [k for k, _ in LEVELS]
    for name, _ in LEVELS:
        assert spec["metrics"][name]["export_max_abs_diff"] < 1e-4
    bands = spec["metrics"]["bands"]
    assert 0 <= bands["worse_than_band"] <= 1 and len(bands["confusion"]) == len(BANDS)
    assert sum(map(sum, bands["confusion"])) == spec["metrics"]["data"]["rows_test"]


def test_forecast_returns_bands(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    fetch = lambda coords: [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i, _ in enumerate(coords)]
    r = service.route_forecast([[28.47, 77.50], [27.18, 78.01]], now=datetime(2025, 1, 11, 2, 0), hourly_fetcher=fetch)
    n, h = len(r["points"]), len(r["times"])
    for k, _ in LEVELS:
        assert len(r[k]) == n and len(r[k][0]) == h
    assert len(r["bands"]) == n and len(r["bands"][0]) == h
    assert [b["key"] for b in r["band_defs"]] == [b[0] for b in BANDS]
    for p in range(n):
        for t in range(h):
            assert (r["bands"][p][t] <= 1) == (r["dense"][p][t] >= r["thresholds"]["dense"])
            assert r["very_dense"][p][t] <= r["dense"][p][t] <= r["moderate"][p][t] <= r["fog"][p][t]
    for d in r["departures"]:
        assert 0 <= d["band"] <= 4 and (d["band"] <= 1) == d["alert"]
    json.dumps(r)
