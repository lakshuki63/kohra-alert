"""Join features (Open-Meteo archive) with labels (METAR visibility).

Output: ml/data/dataset.csv.gz, one row per station-hour:
    station, season, time, <FEATURE_NAMES...>, vis_m
"""
from __future__ import annotations

import csv
import gzip
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from kohra.features import FEATURE_NAMES, build_features  # noqa: E402
from kohra.metar import hourly_min_visibility  # noqa: E402
from stations import FIRST_SEASON, LAST_SEASON, STATIONS  # noqa: E402

HERE = os.path.dirname(__file__)
RAW = os.path.join(HERE, "data", "raw")
OUT = os.path.join(HERE, "data", "dataset.csv.gz")


def main(raw: str = RAW, out_path: str = OUT):
    rows_written = 0
    with gzip.open(out_path, "wt", newline="") as gz:
        w = csv.writer(gz)
        w.writerow(["station", "season", "time", *FEATURE_NAMES, "vis_m"])
        for st in STATIONS:
            mpath = os.path.join(raw, "metar", f"{st}.csv")
            if not os.path.exists(mpath):
                continue
            with open(mpath) as f:
                labels = hourly_min_visibility(f).get(st, {})
            for season in range(FIRST_SEASON, LAST_SEASON + 1):
                wpath = os.path.join(raw, "weather", f"{st}_{season}.json")
                if not os.path.exists(wpath):
                    continue
                with open(wpath) as f:
                    hourly = json.load(f)
                times, feats = build_features(hourly)
                n = 0
                for t, fr in zip(times, feats):
                    vis = labels.get(t)
                    if vis is None:
                        continue
                    w.writerow([st, season, t, *("" if x is None else round(x, 4) for x in fr), round(vis)])
                    n += 1
                rows_written += n
                print(f"{st} {season}: {n} labelled hours")
    print(f"wrote {rows_written} rows to {out_path}")
    return rows_written


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default=RAW)
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    main(a.raw, a.out)
