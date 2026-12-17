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
from datetime import datetime, timedelta

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from kohra.features import FEATURE_NAMES, build_features  # noqa: E402
from stations import FIRST_SEASON, LAST_SEASON, STATIONS  # noqa: E402

HERE = os.path.dirname(__file__)
RAW = os.path.join(HERE, "data", "raw")
OUT = os.path.join(HERE, "data", "dataset.csv.gz")
MILE_M = 1609.344
IST = timedelta(hours=5, minutes=30)


def hourly_min_visibility(metar_csv: str) -> dict[str, float]:
    """Lowest visibility (m) reported in [H-30min, H+30min) IST, keyed 'YYYY-MM-DDTHH:00'."""
    out: dict[str, float] = {}
    with open(metar_csv) as f:
        for row in csv.DictReader(line for line in f if not line.startswith("#")):
            v = row.get("vsby", "M")
            if v in ("M", "", None):
                continue
            try:
                vis_m = float(v) * MILE_M
            except ValueError:
                continue
            utc = datetime.strptime(row["valid"], "%Y-%m-%d %H:%M")
            local = utc + IST + timedelta(minutes=30)
            key = local.strftime("%Y-%m-%dT%H:00")
            if key not in out or vis_m < out[key]:
                out[key] = vis_m
    return out


def main(raw: str = RAW, out_path: str = OUT):
    rows_written = 0
    with gzip.open(out_path, "wt", newline="") as gz:
        w = csv.writer(gz)
        w.writerow(["station", "season", "time", *FEATURE_NAMES, "vis_m"])
        for st in STATIONS:
            for season in range(FIRST_SEASON, LAST_SEASON + 1):
                wpath = os.path.join(raw, "weather", f"{st}_{season}.json")
                mpath = os.path.join(raw, "metar", f"{st}_{season}.csv")
                if not (os.path.exists(wpath) and os.path.exists(mpath)):
                    continue
                with open(wpath) as f:
                    hourly = json.load(f)
                times, feats = build_features(hourly)
                labels = hourly_min_visibility(mpath)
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
