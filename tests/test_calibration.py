import json

import numpy as np
import pytest
from sklearn.isotonic import IsotonicRegression

from kohra.model import TreeModel, _interpolate
import train


def test_interpolation_matches_sklearn_and_rises():
    rng = np.random.default_rng(0)
    x = rng.random(500)
    iso = IsotonicRegression(y_min=0.001, y_max=0.99, out_of_bounds="clip").fit(x, rng.random(500) < x**2)
    xs, ys = iso.X_thresholds_.tolist(), iso.y_thresholds_.tolist()
    grid = np.linspace(-0.1, 1.1, 400)
    mine = [_interpolate(float(v), xs, ys) for v in grid]
    assert np.allclose(mine, iso.predict(grid), atol=1e-9)
    assert all(b >= a for a, b in zip(mine, mine[1:]))


def test_model_without_calibration_still_loads():
    m = TreeModel({"base_margin": 0.0, "threshold": 0.5, "trees": [[[-1, 0.0, 0, 0, 0, 0.0]]]})
    assert m.predict_proba([]) == 0.5


def test_reliability_bins():
    p = np.array([0.05] * 100 + [0.95] * 100 + [0.5] * 3)
    y = np.array([0] * 100 + [1] * 90 + [0] * 10 + [1] * 3)
    r = train.reliability(y, p)
    assert r == [{"p": 0.05, "obs": 0.0, "n": 100}, {"p": 0.95, "obs": 0.9, "n": 100}]  # tiny bin dropped


def test_tuned_params_used_only_when_marked(tmp_path):
    f = tmp_path / "best.json"
    f.write_text(json.dumps({"dense": {"use": True, "params": {"max_depth": 4}}, "fog": {"use": False, "params": {"max_depth": 4}}}))
    assert train.params_for("dense", str(f))["max_depth"] == 4
    assert train.params_for("fog", str(f)) == train.PARAMS
    assert train.params_for("dense", str(tmp_path / "none.json")) == train.PARAMS


def test_trained_model_is_calibrated(trained_model):
    spec = json.loads(trained_model.read_text())
    c = spec["models"]["dense"]["calibration"]
    assert c["y"] == sorted(c["y"]) and 0 < c["y"][0] and c["y"][-1] < 1
    assert spec["metrics"]["dense"]["export_max_abs_diff"] == pytest.approx(0, abs=1e-4)
