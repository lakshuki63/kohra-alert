"""Dependency-free evaluator for the exported XGBoost models.

`ml/train.py` converts each trained booster into a compact JSON:
    {"features": [...], "models": {"dense": {...}, "fog": {...}}, "metrics": {...}}
where each model is {"base_margin": float, "threshold": float, "trees": [...]}
and each tree is a list of nodes [feature_index, split, yes, no, missing, leaf].
A node with feature_index -1 is a leaf holding `leaf`.

XGBoost goes to `yes` when x < split, and to `missing` when x is absent.
"""
from __future__ import annotations

import json
import math
import os

_DEFAULT_PATH = os.path.join(os.path.dirname(__file__), "..", "model", "kohra_model.json")


def _sigmoid(x: float) -> float:
    if x >= 0:
        return 1 / (1 + math.exp(-x))
    e = math.exp(x)
    return e / (1 + e)


class TreeModel:
    def __init__(self, spec: dict):
        self.base_margin = float(spec["base_margin"])
        self.threshold = float(spec["threshold"])
        self.trees = spec["trees"]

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

    def predict_proba(self, row) -> float:
        return _sigmoid(self.margin(row))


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
