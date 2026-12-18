"""Step 10: does training on archived *forecasts* beat training on reanalysis?

The model is trained on ERA5 reanalysis (Open-Meteo archive API) but served on
live Open-Meteo forecasts. The Historical Forecast API keeps what the forecast
models said, from Nov 2021, so training on it matches what the Lambda sees.

    python ml/hf_experiment.py fetch     # weather (historical forecast) + METAR for the live period
    python ml/hf_experiment.py build     # ml/data/dataset_hf.csv.gz
    python ml/hf_experiment.py compare   # train candidates, score, write ml/data/hf_compare.json

Candidates (all through train.build_model, same thresholds rules):
    deployed     the model in git HEAD (what the Lambda serves now)
    era5         src/model/kohra_model.json as it is now (e.g. after tonight's retune)
    hf           trained on historical-forecast winters 2021-22 .. 2023-24 only
    mixed        ERA5 winters up to 2020-21 + historical-forecast 2021-22 .. 2023-24
All validate on historical-forecast 2024-25 (hf, mixed) and are scored on

    1. held-out winter 2025-26, historical-forecast features (what live inputs look like)
    2. the live track-record period, Nov 18 - Dec 17 2026: day-ahead forecasts
       (previous-runs API, same as the app's backfill) against METAR

Ship rule, fixed before seeing results: a candidate replaces the deployed model
only if its dense-fog PR-AUC is higher on BOTH evaluations. Nothing is deployed
by this script; it writes candidates to ml/data/candidates/<name>/.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from sklearn.metrics import average_precision_score  # noqa: E402

from stations import STATIONS, season_range  # noqa: E402
from kohra import openmeteo  # noqa: E402
from kohra.features import FEATURE_NAMES, OPEN_METEO_VARS, build_features  # noqa: E402
from kohra.metar import hourly_min_visibility  # noqa: E402
from kohra.model import KohraModel  # noqa: E402

DATA = os.path.join(HERE, "data")
RAW_ERA5 = os.path.join(DATA, "raw")
RAW_HF = os.path.join(DATA, "raw_hf")
HF_URL = "https://historical-forecast-api.open-meteo.com/v1/forecast"
HF_SEASONS = [2021, 2022, 2023, 2024, 2025]
HF_TRAIN, HF_VAL, HF_TEST = {2021, 2022, 2023}, {2024}, {2025}
LIVE_FIRST, LIVE_LAST = date(2026, 11, 18), date(2026, 12, 17)
OUT = os.path.join(DATA, "hf_compare.json")
CAND = os.path.join(DATA, "candidates")


def _write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w") as f:
        f.write(text)
    os.replace(path + ".tmp", path)


# ---------- fetch ----------
def fetch():
    os.makedirs(os.path.join(RAW_HF, "weather"), exist_ok=True)
    # METAR: the same per-airport files as the ERA5 dataset (they cover through Feb 2026)
    os.makedirs(os.path.join(RAW_HF, "metar"), exist_ok=True)
    for f in os.listdir(os.path.join(RAW_ERA5, "metar")):
        dst = os.path.join(RAW_HF, "metar", f)
        if not os.path.exists(dst):
            shutil.copy(os.path.join(RAW_ERA5, "metar", f), dst)
    failed = []
    for st, (_, lat, lon) in STATIONS.items():
        for season in HF_SEASONS:
            # only where the ERA5 dataset found enough METAR to be worth it
            if not os.path.exists(os.path.join(RAW_ERA5, "weather", f"{st}_{season}.json")):
                continue
            path = os.path.join(RAW_HF, "weather", f"{st}_{season}.json")
            if os.path.exists(path):
                continue
            start, end = season_range(season)
            try:
                d = openmeteo._get(HF_URL, {"latitude": lat, "longitude": lon, "hourly": ",".join(OPEN_METEO_VARS),
                                            "timezone": openmeteo.TZ, "start_date": start, "end_date": end}, retries=5, timeout=120)
                _write(path, json.dumps(d["hourly"]))
                print(f"ok {st} {season}", flush=True)
            except RuntimeError as e:
                failed.append(f"{st}_{season}")
                print(f"FAIL {st} {season}: {e}", flush=True)
            time.sleep(2)
    # live period: day-ahead forecasts (as the app's backfill uses) and METAR
    live_w = os.path.join(DATA, "live_dayahead.json")
    if not os.path.exists(live_w):
        pts = [(lat, lon) for _, lat, lon in STATIONS.values()]
        w = openmeteo.day_ahead_archive(pts, LIVE_FIRST - timedelta(days=2), LIVE_LAST)
        _write(live_w, json.dumps(dict(zip(STATIONS, w))))
        print("ok live day-ahead weather", flush=True)
    live_m = os.path.join(DATA, "live_metar.csv")
    if not os.path.exists(live_m):
        from kohra import verify
        from kohra.stations import codes
        from kohra import metar
        all_codes = [c for st in STATIONS for c in codes(st)]
        _write(live_m, metar.fetch_csv(all_codes, LIVE_FIRST - timedelta(days=1), LIVE_LAST + timedelta(days=2), retries=6, timeout=60, backoff=3))
        print("ok live METAR", flush=True)
    if failed:
        raise SystemExit(f"{len(failed)} downloads failed, rerun to retry: {failed}")


# ---------- build ----------
def build():
    import build_dataset
    n = build_dataset.main(RAW_HF, os.path.join(DATA, "dataset_hf.csv.gz"))
    print(f"historical-forecast dataset: {n} rows")


# ---------- compare ----------
def _rows(df):
    return [[None if pd.isna(v) else float(v) for v in r] for r in df[FEATURE_NAMES].itertuples(index=False)]


def _score(model: KohraModel, rows, vis):
    """Scores with the shipped evaluator (pure Python, ordered levels), so they match production."""
    preds = [model.predict(r) for r in rows]
    vis = np.asarray(vis, dtype=float)
    out = {}
    for level, limit in (("very_dense", 50), ("dense", 200), ("moderate", 500), ("fog", 1000)):
        if level not in model.models:
            continue
        p = np.array([x[level] for x in preds])
        y = (vis < limit).astype(int)
        thr = model.models[level].threshold
        warned = p >= thr
        out[level] = {
            "pr_auc": round(float(average_precision_score(y, p)), 4) if y.sum() else None,
            "base_rate": round(float(y.mean()), 4),
            "recall": round(float((warned & (y == 1)).sum() / max(1, y.sum())), 4),
            "precision": round(float((warned & (y == 1)).sum() / max(1, warned.sum())), 4),
            "positives": int(y.sum()), "warnings": int(warned.sum()),
        }
    return out


def _live_rows():
    with open(os.path.join(DATA, "live_dayahead.json")) as f:
        weather = json.load(f)
    with open(os.path.join(DATA, "live_metar.csv")) as f:
        obs = hourly_min_visibility(f.read().splitlines())
    rows, vis = [], []
    first, last = LIVE_FIRST.isoformat(), LIVE_LAST.isoformat()
    for st, hourly in weather.items():
        times, feats = build_features(hourly)
        seen = obs.get(st, {})
        for t, r in zip(times, feats):
            if first <= t[:10] <= last and t in seen and r[0] is not None and r[1] is not None:
                rows.append(r)
                vis.append(seen[t])
    return rows, vis


def _deployed_model_path():
    path = os.path.join(CAND, "deployed", "kohra_model.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    root = os.path.join(HERE, "..")
    text = subprocess.run(["git", "show", "HEAD:src/model/kohra_model.json"], cwd=root, capture_output=True, text=True, check=True).stdout
    with open(path, "w") as f:
        f.write(text)
    return path


def compare():
    import train

    era5 = pd.read_csv(os.path.join(DATA, "dataset.csv.gz")).dropna(subset=["vis_m"])
    hf = pd.read_csv(os.path.join(DATA, "dataset_hf.csv.gz")).dropna(subset=["vis_m"])
    hf_tr, hf_va, hf_te = (hf[hf["season"].isin(s)] for s in (HF_TRAIN, HF_VAL, HF_TEST))
    era5_old = era5[era5["season"] < min(HF_TRAIN)]
    params = {t: train.params_for(t) for t in train.TARGETS}

    paths = {"deployed": _deployed_model_path(), "era5": os.path.join(HERE, "..", "src", "model", "kohra_model.json")}
    for name, tr in (("hf", hf_tr), ("mixed", pd.concat([era5_old, hf_tr]))):
        print(f"training {name}: {len(tr)} rows", flush=True)
        out = train.build_model(pd.concat([tr, hf_va, hf_te]), tr, hf_va, hf_te, params=params, verbose=False)
        out["metrics"]["data"]["source"] = name
        d = os.path.join(CAND, name)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "kohra_model.json"), "w") as f:
            json.dump(out, f, separators=(",", ":"))
        paths[name] = os.path.join(d, "kohra_model.json")

    test_rows, test_vis = _rows(hf_te), train.snapped(hf_te).to_numpy()
    live_rows, live_vis = _live_rows()
    report = {"generated_at": time.strftime("%Y-%m-%d %H:%M"), "test_winter": "2025-26 (historical-forecast features)",
              "live_period": f"{LIVE_FIRST} to {LIVE_LAST} (day-ahead forecasts vs METAR)",
              "rows": {"hf_train": len(hf_tr), "hf_val": len(hf_va), "hf_test": len(hf_te), "live": len(live_rows)},
              "ship_rule": "dense PR-AUC higher than 'deployed' on both the test winter and the live period",
              "models": {}}
    for name, path in paths.items():
        m = KohraModel.load(path)
        report["models"][name] = {"test_winter": _score(m, test_rows, test_vis), "live": _score(m, live_rows, live_vis)}
        d = report["models"][name]
        print(f"{name:9s} dense PR-AUC test {d['test_winter']['dense']['pr_auc']}  live {d['live']['dense']['pr_auc']}", flush=True)
    base = report["models"]["deployed"]
    wins = [n for n, d in report["models"].items() if n != "deployed"
            and d["test_winter"]["dense"]["pr_auc"] > base["test_winter"]["dense"]["pr_auc"]
            and d["live"]["dense"]["pr_auc"] > base["live"]["dense"]["pr_auc"]]
    best = max(wins, key=lambda n: report["models"][n]["test_winter"]["dense"]["pr_auc"] + report["models"][n]["live"]["dense"]["pr_auc"]) if wins else None
    report["passes_ship_rule"] = wins
    report["recommended"] = best or "deployed"
    with open(OUT, "w") as f:
        json.dump(report, f, indent=1)
    print("passes ship rule:", wins, "-> recommended:", report["recommended"], flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["fetch", "build", "compare", "all"])
    a = ap.parse_args()
    for step in (["fetch", "build", "compare"] if a.step == "all" else [a.step]):
        {"fetch": fetch, "build": build, "compare": compare}[step]()


if __name__ == "__main__":
    main()
