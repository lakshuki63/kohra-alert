"""Dependency-free evaluator for the exported XGBoost models.

`ml/train.py` converts each trained booster into a compact JSON:
    {"features": [...], "models": {"dense": {...}, "fog": {...}}, "metrics": {...}}
where each model is {"base_margin": float, "threshold": float, "trees": [...],
"calibration": {"x": [...], "y": [...]}} (calibration optional)
and each tree is a list of nodes [feature_index, split, yes, no, missing, leaf].
A node with feature_index -1 is a leaf holding `leaf`.

Calibration is a rising piecewise-linear map from the raw model score to an
observed frequency. `threshold` applies to the calibrated probability.

XGBoost goes to `yes` when x < split, and to `missing` when x is absent.
"""
from __future__ import annotations

import json
import math
import os
from bisect import bisect_right

# IMD fog levels: one classifier per "visibility below X m".
LEVELS = [("very_dense", 50.0), ("dense", 200.0), ("moderate", 500.0), ("fog", 1000.0)]
# Visibility bands: (key, low m, high m). Index i < 4 means "LEVELS[i] is expected".
BANDS = [("very_dense", 0, 50), ("dense", 50, 200), ("moderate", 200, 500), ("shallow", 500, 1000), ("clear", 1000, None)]

_DEFAULT_PATH = os.path.join(os.path.dirname(__file__), "..", "model", "kohra_model.json")


def _sigmoid(x: float) -> float:
    if x >= 0:
        return 1 / (1 + math.exp(-x))
    e = math.exp(x)
    return e / (1 + e)


def _interpolate(x: float, xs, ys) -> float:
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = bisect_right(xs, x)
    x0, x1, y0, y1 = xs[i - 1], xs[i], ys[i - 1], ys[i]
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0)


class TreeModel:
    def __init__(self, spec: dict):
        self.base_margin = float(spec["base_margin"])
        self.threshold = float(spec["threshold"])
        self.trees = spec["trees"]
        self.calibration = spec.get("calibration")

    def margin(self, row) -> float:
        total = self.base_margin
        for tree in self.trees:
            i = 0
            while True:
                feat, split, yes, no, missing, leaf = tree[i]
                if feat < 0:
                    total += leaf
                    break
                x = row[feat]
                if x is None:
                    i = missing
                else:
                    i = yes if x < split else no
        return total

    def predict_raw(self, row) -> float:
        """Score before calibration."""
        return _sigmoid(self.margin(row))

    def predict_proba(self, row) -> float:
        p = self.predict_raw(row)
        if self.calibration:
            p = _interpolate(p, self.calibration["x"], self.calibration["y"])
        return p


def ordered(p: dict) -> dict:
    """Make the levels consistent: P(<50) <= P(<200) <= P(<500) <= P(<1000).

    Each level is its own classifier, so they can disagree slightly. Dense fog
    is the anchor (its alert threshold is the product's main promise); the
    others are clipped around it. ml/train.py applies the same rule before
    scoring, so the published metrics are for what ships.
    """
    out = dict(p)
    if "very_dense" in out:
        out["very_dense"] = min(out["very_dense"], out["dense"])
    if "moderate" in out:
        out["moderate"] = max(out["moderate"], out["dense"])
        if "fog" in out:
            out["fog"] = max(out["fog"], out["moderate"])
    elif "fog" in out:
        out["fog"] = max(out["fog"], out["dense"])
    return out


def band_index(p: dict, thresholds: dict) -> int:
    """Visibility band to prepare for (index into BANDS; 4 = over 1 km).

    Anchored on the dense-fog alert, so a band under 200 m always comes with
    a warning, and a warning always comes with a band under 200 m:
      dense alert   -> very dense (<50 m) if that level also reaches its threshold, else dense
      no dense alert -> moderate if <500 m reaches its threshold, else shallow if <1000 m does, else clear.
    Not the single most likely band: fog is rare, so "over 1 km" almost always is.
    """
    hit = lambda k: k in p and p[k] >= thresholds[k]
    if hit("dense"):
        return 0 if hit("very_dense") else 1
    if hit("moderate"):
        return 2
    if hit("fog"):
        return 3
    return len(BANDS) - 1


class KohraModel:
    """One classifier per IMD fog level (see LEVELS)."""

    def __init__(self, spec: dict):
        self.features = spec["features"]
        self.models = {k: TreeModel(v) for k, v in spec["models"].items()}
        self.metrics = spec.get("metrics", {})
        self.trained_at = spec.get("trained_at")

    @classmethod
    def load(cls, path: str | None = None) -> "KohraModel":
        with open(path or _DEFAULT_PATH) as f:
            return cls(json.load(f))

    @property
    def levels(self):
        return [k for k, _ in LEVELS if k in self.models]

    def thresholds(self, factor: float = 1.0) -> dict:
        return {k: self.models[k].threshold * factor for k in self.levels}

    def predict(self, row) -> dict:
        return ordered({k: m.predict_proba(row) for k, m in self.models.items()})
