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


class KohraModel:
    """Holds the dense-fog (<200 m) and fog (<1000 m) classifiers."""

    def __init__(self, spec: dict):
        self.features = spec["features"]
        self.models = {k: TreeModel(v) for k, v in spec["models"].items()}
        self.metrics = spec.get("metrics", {})
        self.trained_at = spec.get("trained_at")

    @classmethod
    def load(cls, path: str | None = None) -> "KohraModel":
        with open(path or _DEFAULT_PATH) as f:
            return cls(json.load(f))

    def predict(self, row) -> dict:
        return {k: m.predict_proba(row) for k, m in self.models.items()}
