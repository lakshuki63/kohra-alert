"""Leave-one-winter-out backtest over every winter.

For each winter: hold it out completely, use the winter before it (the one
after, for the first) for early stopping and the alert threshold, train on all
the others, then score the held-out winter. The newest fold is exactly the
split ml/train.py ships.

    python ml/backtest.py        # writes src/model/backtest.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import pandas as pd  # noqa: E402

from train import MAX_ROUNDS, TARGETS, band_scores, fit_target, labels, order_levels, predict, rule_scores, scores, snapped  # noqa: E402

OUT = os.path.join(HERE, "..", "src", "model", "backtest.json")


def folds(seasons):
    """Yield (held_out, validation, training seasons); the three never overlap."""
    seasons = sorted(seasons)
    for i, held_out in enumerate(seasons):
        val = seasons[i - 1] if i else seasons[1]
        yield held_out, val, [s for s in seasons if s not in (held_out, val)]


def run(df, rounds=MAX_ROUNDS):
    winters = []
    for held_out, val, train in folds(df["season"].unique().tolist()):
        te, va, tr = (df[df["season"].isin(s)] for s in ([held_out], [val], train))
        row = {"season": int(held_out), "label": f"{held_out}-{(held_out + 1) % 100:02d}",
               "rows": len(te), "stations": int(te["station"].nunique())}
        fits = {name: fit_target(tr, va, name, rounds=rounds) for name in TARGETS}
        preds = order_levels({name: predict(fit, te) for name, fit in fits.items()})
        for name, fit in fits.items():
            y = labels(te, name)
            row[name] = {**scores(y, preds[name], fit["threshold"]), "positives": int(y.sum()),
                         "trees": fit["trees"], "rule": rule_scores(te, y)}
        bands = band_scores(snapped(te).to_numpy(), preds, {k: f["threshold"] for k, f in fits.items()})
        row["bands"] = {k: v for k, v in bands.items() if k != "confusion"}
        winters.append(row)
        d = row["dense"]
        print(f"{row['label']}: dense PR-AUC {d['pr_auc']:.3f} (chance {d['base_rate']:.3f}) "
              f"recall {d['recall']:.2f} precision {d['precision']:.2f}", flush=True)
    mean = {
        name: {k: round(sum(w[name][k] for w in winters) / len(winters), 4) for k in ("pr_auc", "recall", "precision", "base_rate")}
        for name in TARGETS
    }
    mean["bands"] = {k: round(sum(w["bands"][k] for w in winters) / len(winters), 4)
                     for k in ("exact", "within_one", "worse_than_band", "worse_than_band_in_fog")}
    return {"method": "leave-one-winter-out", "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "mean": mean, "winters": winters}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(HERE, "data", "dataset.csv.gz"))
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--rounds", type=int, default=MAX_ROUNDS)
    a = ap.parse_args()
    result = run(pd.read_csv(a.data).dropna(subset=["vis_m"]), a.rounds)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w") as f:
        json.dump(result, f, indent=1)
    print("mean", json.dumps(result["mean"]))


if __name__ == "__main__":
    main()
