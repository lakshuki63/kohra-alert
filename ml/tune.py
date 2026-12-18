"""Hyperparameter search with Optuna. Made to run overnight; safe to stop and rerun.

    python ml/tune.py --hours 7            # GPU if there is one, otherwise CPU
    python ml/tune.py --hours 1 --target dense

Score = mean PR-AUC over a few held-out winters, all inside the training
years. The current defaults are always trial 0. At the end, tuned and default
parameters meet once on the validation winter (2024-25), and the tuned ones are
used only if they win. The test winter (2025-26) is never read.

Writes src/model/best_params.json, which ml/train.py and ml/backtest.py read.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
import optuna  # noqa: E402
import pandas as pd  # noqa: E402
import xgboost as xgb  # noqa: E402
from sklearn.metrics import average_precision_score  # noqa: E402

from train import BEST_PARAMS, MAX_ROUNDS, PARAMS, TARGETS, dmatrix, fit_target, labels, predict_raw  # noqa: E402
from kohra.stations import TEST_SEASONS, VAL_SEASONS  # noqa: E402

HELD_OUT = (2017, 2020, 2023)
# Dense fog drives the alerts, so it gets the most time.
SHARE = {"very_dense": 0.2, "dense": 0.45, "moderate": 0.15, "fog": 0.2}


def pick_device() -> str:
    try:
        d = xgb.DMatrix(np.zeros((8, 1)), label=np.arange(8) % 2)
        xgb.train({"device": "cuda", "tree_method": "hist", "verbosity": 0}, d, 1)
        return "cuda" if xgb.build_info().get("USE_CUDA") else "cpu"
    except xgb.core.XGBoostError:
        return "cpu"


def suggest(trial) -> dict:
    # Depth and learning rate are bounded so the pure-Python Lambda scorer stays fast.
    return {
        "max_depth": trial.suggest_int("max_depth", 4, 8),
        "eta": trial.suggest_float("eta", 0.02, 0.15, log=True),
        "subsample": trial.suggest_float("subsample", 0.5, 1.0),
        "colsample_bytree": trial.suggest_float("colsample_bytree", 0.4, 1.0),
        "min_child_weight": trial.suggest_float("min_child_weight", 1, 100, log=True),
        "lambda": trial.suggest_float("lambda", 0.1, 30, log=True),
        "alpha": trial.suggest_float("alpha", 1e-3, 10, log=True),
        "gamma": trial.suggest_float("gamma", 1e-3, 5, log=True),
    }


def tune(df, target: str, seconds: float, device: str, storage: str | None, trials: int | None = None):
    seasons = sorted(set(df["season"]) - VAL_SEASONS - TEST_SEASONS)
    df = df[df["season"].isin(seasons)]
    held = [s for s in HELD_OUT if s in seasons] or seasons[-1:]
    data = []
    for s in held:
        te = df[df["season"] == s]
        data.append((dmatrix(df[df["season"] != s], target), dmatrix(te, target), labels(te, target)))

    def objective(trial):
        params = {**PARAMS, **suggest(trial), "device": device}
        result = []
        for step, (dtr, dte, y) in enumerate(data):
            b = xgb.train(params, dtr, MAX_ROUNDS, evals=[(dte, "held")], early_stopping_rounds=60, verbose_eval=False)
            result.append(average_precision_score(y, b.predict(dte, iteration_range=(0, b.best_iteration + 1))))
            trial.report(float(np.mean(result)), step)
            if trial.should_prune():
                raise optuna.TrialPruned()
        return float(np.mean(result))

    study = optuna.create_study(
        study_name=f"kohra-{target}", storage=storage, load_if_exists=True, direction="maximize",
        sampler=optuna.samplers.TPESampler(seed=42, multivariate=True),
        pruner=optuna.pruners.MedianPruner(n_startup_trials=12),
    )
    if not study.trials:
        study.enqueue_trial({**{k: PARAMS[k] for k in ("max_depth", "eta", "subsample", "colsample_bytree", "min_child_weight", "lambda")},
                             "alpha": 1e-3, "gamma": 1e-3})
    study.optimize(objective, timeout=seconds, n_trials=trials, callbacks=[lambda st, t: save(st, target)])
    return study


def save(study, target: str, path: str = BEST_PARAMS) -> None:
    """Written after every trial, so stopping early keeps the best so far."""
    try:
        best = study.best_trial
    except ValueError:  # nothing finished yet
        return
    found = {}
    if os.path.exists(path):
        with open(path) as f:
            found = json.load(f)
    found[target] = {
        "use": False,  # decide() turns this on
        "params": best.params, "cv_pr_auc": round(best.value, 4),
        "default_cv_pr_auc": round(study.trials[0].value, 4) if study.trials[0].value is not None else None,
        "trials": len(study.trials),
    }
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(found, f, indent=2)


def decide(df, target: str, path: str = BEST_PARAMS) -> dict:
    """Use the tuned parameters only if they beat the defaults on the validation winter."""
    with open(path) as f:
        found = json.load(f)
    va = df[df["season"].isin(VAL_SEASONS)]
    tr = df[~df["season"].isin(VAL_SEASONS | TEST_SEASONS)]
    score = {}
    for name, params in (("default", PARAMS), ("tuned", {**PARAMS, **found[target]["params"]})):
        fit = fit_target(tr, va, target, params)
        score[name] = round(float(average_precision_score(labels(va, target), predict_raw(fit, va))), 4)
    found[target].update(val_pr_auc=score, use=score["tuned"] > score["default"])
    with open(path, "w") as f:
        json.dump(found, f, indent=2)
    return found[target]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(HERE, "data", "dataset.csv.gz"))
    ap.add_argument("--hours", type=float, default=7)
    ap.add_argument("--target", choices=list(TARGETS))
    # tune_v2.db: trials scored on the snapped (IMD) labels; tune.db holds the older mile-rounded ones
    ap.add_argument("--db", default=os.path.join(HERE, "data", "tune_v2.db"))
    a = ap.parse_args()
    device = pick_device()
    df = pd.read_csv(a.data).dropna(subset=["vis_m"])
    storage = "sqlite:///" + a.db.replace("\\", "/")
    targets = [a.target] if a.target else list(TARGETS)
    total = sum(SHARE[t] for t in targets)
    for t in targets:
        seconds = a.hours * 3600 * SHARE[t] / total
        print(f"tuning {t} on {device} until {time.strftime('%H:%M', time.localtime(time.time() + seconds))}", flush=True)
        s = tune(df, t, seconds, device, storage)
        print(f"{t}: best {s.best_value:.4f}, defaults {s.trials[0].value:.4f}, {len(s.trials)} trials", flush=True)
        print(f"{t}: validation {decide(df, t)}", flush=True)


if __name__ == "__main__":
    main()
