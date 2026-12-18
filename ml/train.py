"""Train one classifier per IMD fog level: very dense (<50 m), dense (<200 m),
moderate (<500 m) and fog (<1000 m).

Runs the same way locally and as a SageMaker training job (script mode on the
SageMaker XGBoost 1.7 container):

    python ml/train.py --data ml/data/dataset.csv.gz --out src/model

Time-based split (no leakage between seasons):
    train  winters 2010-11 .. 2023-24
    val    winter  2024-25  (early stopping, calibration, alert threshold)
    test   winter  2025-26  (reported metrics)

ml/backtest.py repeats this for every winter.

Writes kohra_model.json (compact trees for the Lambda) and metrics.json.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
for p in (os.path.join(HERE, "..", "src"), HERE):
    sys.path.insert(0, p)

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import xgboost as xgb  # noqa: E402
from sklearn.isotonic import IsotonicRegression  # noqa: E402
from sklearn.metrics import average_precision_score, brier_score_loss, fbeta_score, precision_recall_fscore_support, roc_auc_score  # noqa: E402

from kohra.features import FEATURE_NAMES  # noqa: E402
from kohra.metar import snap_visibility  # noqa: E402
from kohra.model import BANDS, LEVELS, TreeModel, band_index  # noqa: E402
from kohra.stations import TEST_SEASONS, VAL_SEASONS  # noqa: E402

TARGETS = dict(LEVELS)  # {"very_dense": 50, "dense": 200, "moderate": 500, "fog": 1000}
PARAMS = {
    "objective": "binary:logistic",
    "eval_metric": "aucpr",
    "max_depth": 6,
    "eta": 0.05,
    "subsample": 0.8,
    "colsample_bytree": 0.8,
    "min_child_weight": 5,
    "lambda": 1.0,
    "tree_method": "hist",
    "seed": 42,
}


MAX_ROUNDS = 1500  # upper limit; early stopping normally ends well before this
# Written by ml/tune.py. On SageMaker it sits next to this script.
BEST_PARAMS = next(
    (p for p in (os.path.join(HERE, "best_params.json"), os.path.join(HERE, "..", "src", "model", "best_params.json")) if os.path.exists(p)),
    os.path.join(HERE, "..", "src", "model", "best_params.json"),
)


def params_for(target: str, path: str | None = None) -> dict:
    """Tuned parameters if tuning found something better on validation, else the defaults."""
    try:
        with open(path or BEST_PARAMS) as f:
            best = json.load(f).get(target, {})
    except FileNotFoundError:
        best = {}
    return {**PARAMS, **(best["params"] if best.get("use") else {})}


def export_booster(booster: xgb.Booster, feature_names, sample: pd.DataFrame) -> tuple[list, float]:
    """Booster -> [[feat, split, yes, no, missing, leaf], ...] per tree, plus base margin."""
    df = booster.trees_to_dataframe()
    fidx = {f: i for i, f in enumerate(feature_names)}
    trees = []
    for _, tdf in df.groupby("Tree", sort=True):
        ids = {nid: k for k, nid in enumerate(tdf["ID"])}
        nodes = []
        for r in tdf.itertuples():
            if r.Feature == "Leaf":
                nodes.append([-1, 0.0, 0, 0, 0, float(r.Gain)])
            else:
                nodes.append([fidx[r.Feature], float(r.Split), ids[r.Yes], ids[r.No], ids[r.Missing], 0.0])
        trees.append(nodes)

    # base margin = xgboost margin - sum of leaves, measured on real rows
    tm = TreeModel({"base_margin": 0.0, "threshold": 0.5, "trees": trees})
    sample = sample.head(200)
    margins = booster.predict(xgb.DMatrix(sample, feature_names=feature_names), output_margin=True)
    diffs = [
        margins[i] - tm.margin([None if pd.isna(v) else float(v) for v in row])
        for i, row in enumerate(sample.itertuples(index=False))
    ]
    return trees, float(np.median(diffs))


def best_threshold(y, p):
    """Alert threshold that maximises F2 on validation.

    F2 counts recall as twice as important as precision: driving into fog we
    missed is worse than a warning that came to nothing.
    """
    grid = np.arange(0.03, 0.95, 0.01)
    return float(max(grid, key=lambda t: fbeta_score(y, p >= t, beta=2, zero_division=0)))


# Levels whose warning asks the driver to do something drastic (stop) get a
# threshold for precision, not recall: a "stop" message that is usually wrong
# gets ignored. Value = validation precision to reach.
PRECISION_TARGETS = {"very_dense": 0.30}
MIN_ALERTS = 20  # don't trust a precision measured on fewer warnings


def precision_threshold(y, p, target):
    """Lowest threshold whose validation precision reaches `target` (keeps as much recall as possible).

    If no threshold reaches it, the one with the best precision on at least MIN_ALERTS warnings.
    """
    y, p = np.asarray(y), np.asarray(p)
    grid = np.arange(0.03, 0.95, 0.01)
    stats = []
    for t in grid:
        warned = p >= t
        if warned.sum() >= MIN_ALERTS:
            stats.append((float(t), float(y[warned].mean())))
    ok = [t for t, prec in stats if prec >= target]
    if ok:
        return min(ok)
    return max(stats, key=lambda s: s[1])[0] if stats else float(grid[-1])


def choose_threshold(target, y, p):
    if target in PRECISION_TARGETS:
        return precision_threshold(y, p, PRECISION_TARGETS[target])
    return best_threshold(y, p)


def rule_baseline(df):
    """What a forecaster's rule of thumb says: saturated, calm night air."""
    hour = pd.to_datetime(df["time"]).dt.hour
    night = (hour >= 22) | (hour <= 9)
    return ((df["rh"] >= 95) & (df["wind"] <= 7) & night).astype(int)


def scores(y, p, thr):
    pr, rc, f1, _ = precision_recall_fscore_support(y, p >= thr, average="binary", zero_division=0)
    return {
        "pr_auc": round(float(average_precision_score(y, p)), 4),
        "roc_auc": round(float(roc_auc_score(y, p)), 4),
        "brier": round(float(brier_score_loss(y, p)), 4),
        "precision": round(float(pr), 4),
        "recall": round(float(rc), 4),
        "f1": round(float(f1), 4),
        "base_rate": round(float(np.mean(y)), 4),
    }


def rule_scores(df, y):
    pr, rc, f1, _ = precision_recall_fscore_support(y, rule_baseline(df), average="binary", zero_division=0)
    return {"precision": round(float(pr), 4), "recall": round(float(rc), 4), "f1": round(float(f1), 4)}


def snapped(df):
    """Visibility at the reported METAR step (older datasets hold the mile-rounded value)."""
    return df["vis_m"].map(snap_visibility)


def labels(df, target):
    return (snapped(df) < TARGETS[target]).astype(int)


def order_levels(preds: dict) -> dict:
    """Same rule as KohraModel.ordered: P(<50) <= P(<200) <= P(<500) <= P(<1000), dense is the anchor."""
    out = dict(preds)
    if "very_dense" in out:
        out["very_dense"] = np.minimum(out["very_dense"], out["dense"])
    if "moderate" in out:
        out["moderate"] = np.maximum(out["moderate"], out["dense"])
        if "fog" in out:
            out["fog"] = np.maximum(out["fog"], out["moderate"])
    elif "fog" in out:
        out["fog"] = np.maximum(out["fog"], out["dense"])
    return out


def observed_band(vis):
    """Index into BANDS for observed visibility in m."""
    vis = np.asarray(vis, dtype=float)
    return np.searchsorted([hi for _, _, hi in BANDS[:-1]], vis, side="right")


def band_scores(vis, preds, thresholds):
    """How the shipped visibility band compares with what the airport reported.

    exact: same band. worse_than_band: visibility fell below the band's lower
    edge (the case that matters for a safe-speed advice built on that edge).
    """
    n = len(vis)
    pred = np.array([band_index({k: preds[k][i] for k in preds}, thresholds) for i in range(n)])
    obs = observed_band(vis)
    return {
        "exact": round(float(np.mean(pred == obs)), 4),
        "within_one": round(float(np.mean(np.abs(pred - obs) <= 1)), 4),
        "worse_than_band": round(float(np.mean(obs < pred)), 4),
        "worse_than_band_in_fog": round(float(np.mean((obs < pred)[obs < len(BANDS) - 1])), 4),
        "confusion": [[int(np.sum((obs == o) & (pred == p))) for p in range(len(BANDS))] for o in range(len(BANDS))],
    }


def dmatrix(df, target=None):
    return xgb.DMatrix(df[FEATURE_NAMES], label=None if target is None else labels(df, target), feature_names=FEATURE_NAMES)


def fit_target(tr, va, target, params=None, rounds=MAX_ROUNDS, verbose=False):
    """Train on `tr`; `va` alone decides the number of trees, calibration and alert threshold."""
    booster = xgb.train(params or params_for(target), dmatrix(tr, target), rounds, evals=[(dmatrix(va, target), "val")],
                        early_stopping_rounds=150, verbose_eval=verbose)
    n = booster.best_iteration + 1
    fit = {"booster": booster[:n], "trees": n}
    raw = predict_raw(fit, va)
    # Bounded away from 0 and 1: one winter can't justify "never" or "certain".
    iso = IsotonicRegression(y_min=0.001, y_max=0.99, out_of_bounds="clip").fit(raw, labels(va, target))
    fit["calibration"] = {"x": iso.X_thresholds_.tolist(), "y": iso.y_thresholds_.tolist()}
    fit["threshold"] = choose_threshold(target, labels(va, target), predict(fit, va))
    return fit


def predict_raw(fit, df):
    """Uncalibrated model score."""
    return fit["booster"].predict(dmatrix(df)).astype(np.float64)


def predict(fit, df):
    """Calibrated probability."""
    return np.interp(predict_raw(fit, df), fit["calibration"]["x"], fit["calibration"]["y"])


def reliability(y, p, bins=10, min_count=30):
    """Per forecast band: mean forecast, how often it happened, and how many hours."""
    which = np.minimum((p * bins).astype(int), bins - 1)
    y = np.asarray(y)
    return [
        {"p": round(float(p[m].mean()), 4), "obs": round(float(y[m].mean()), 4), "n": int(m.sum())}
        for m in (which == b for b in range(bins)) if m.sum() >= min_count
    ]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.environ.get("SM_CHANNEL_TRAIN", os.path.join(HERE, "data")))
    ap.add_argument("--out", default=os.environ.get("SM_MODEL_DIR", os.path.join(HERE, "..", "src", "model")))
    ap.add_argument("--rounds", type=int, default=MAX_ROUNDS)
    args = ap.parse_args()

    path = args.data
    if os.path.isdir(path):
        path = os.path.join(path, "dataset.csv.gz")
    df = pd.read_csv(path)
    df = df.dropna(subset=["vis_m"])
    print(f"{len(df)} rows, {df['station'].nunique()} stations, seasons {df['season'].min()}-{df['season'].max()}")

    va = df[df["season"].isin(VAL_SEASONS)]
    te = df[df["season"].isin(TEST_SEASONS)]
    tr = df[~df["season"].isin(TEST_SEASONS | VAL_SEASONS)]
    out = build_model(df, tr, va, te, rounds=args.rounds)

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "kohra_model.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    with open(os.path.join(args.out, "metrics.json"), "w") as f:
        json.dump(out["metrics"], f, indent=2)
    print("saved model to", args.out)


def build_model(df, tr, va, te, rounds=MAX_ROUNDS, params=None, verbose=200):
    """Fit every level on tr (va: early stopping, calibration, thresholds), score on te, export.

    Returns the kohra_model.json dict. ml/hf_experiment.py trains its candidates through here too.
    """
    out = {"features": FEATURE_NAMES, "models": {}, "metrics": {}, "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    out["metrics"]["data"] = {
        "rows_train": len(tr), "rows_val": len(va), "rows_test": len(te),
        "stations": sorted(df["station"].unique().tolist()),
        "seasons": [int(df["season"].min()), int(df["season"].max()) + 1],
        "test_seasons": sorted(int(x) for x in te["season"].unique()),
        "per_station": {
            st: {"hours": len(g), "dense_hours": int((snapped(g) < TARGETS["dense"]).sum()),
                 "test_hours": int(g["season"].isin(te["season"].unique()).sum())}
            for st, g in df.groupby("station")
        },
    }

    fits = {name: fit_target(tr, va, name, params=(params or {}).get(name), rounds=rounds, verbose=verbose) for name in TARGETS}
    test_preds = order_levels({name: predict(fit, te) for name, fit in fits.items()})
    for name in TARGETS:
        fit = fits[name]
        booster, thr = fit["booster"], fit["threshold"]
        yte, pte = labels(te, name), test_preds[name]
        m = scores(yte, pte, thr)
        m["threshold"] = round(thr, 2)
        m["threshold_rule"] = f"validation precision >= {PRECISION_TARGETS[name]:.0%}" if name in PRECISION_TARGETS else "max F2 on validation"
        m["trees"] = fit["trees"]
        m["tuned"] = params_for(name) != PARAMS
        m["brier_uncalibrated"] = round(float(brier_score_loss(yte, predict_raw(fit, te))), 4)
        m["reliability"] = reliability(yte, pte)
        m["val_pr_auc"] = round(float(average_precision_score(labels(va, name), predict_raw(fit, va))), 4)
        m["baseline_rule"] = rule_scores(te, yte)
        m["per_station_pr_auc"] = {
            st: round(float(average_precision_score(yte[mask], pte[mask.to_numpy()])), 4)
            for st in sorted(te["station"].unique())
            for mask in [te["station"] == st]
            if yte[mask].sum() >= 10  # fewer positives than this is noise
        }
        gain = booster.get_score(importance_type="gain")
        m["top_features"] = [k for k, _ in sorted(gain.items(), key=lambda kv: -kv[1])[:8]]

        trees, base_margin = export_booster(booster, FEATURE_NAMES, te[FEATURE_NAMES])
        out["models"][name] = {"base_margin": base_margin, "threshold": thr, "trees": trees, "calibration": fit["calibration"]}

        # parity: the Lambda evaluator must match what was evaluated above
        tm = TreeModel(out["models"][name])
        sample = te.sample(min(2000, len(te)), random_state=0)
        rows = [[None if pd.isna(v) else float(v) for v in row] for row in sample[FEATURE_NAMES].itertuples(index=False)]
        m["export_max_abs_diff"] = float(np.max(np.abs([tm.predict_raw(r) for r in rows] - predict_raw(fit, sample))))
        # Steep calibration steps magnify float32 rounding, so this one can be a little larger.
        m["calibrated_max_abs_diff"] = float(np.max(np.abs([tm.predict_proba(r) for r in rows] - predict(fit, sample))))
        out["metrics"][name] = m
        print(name, json.dumps(m, indent=1))

    out["metrics"]["bands"] = {
        "levels": [b[0] for b in BANDS],
        **band_scores(snapped(te).to_numpy(), test_preds, {k: f["threshold"] for k, f in fits.items()}),
    }
    print("bands", json.dumps(out["metrics"]["bands"]))
    return out


if __name__ == "__main__":
    main()
