"""Download training data (cached under ml/data/raw).

Labels:   METAR visibility, Iowa Environmental Mesonet ASOS archive
Features: Open-Meteo historical weather (ERA5 reanalysis), same variables the
          Lambda later reads from the Open-Meteo forecast API

    python ml/fetch_data.py                # all stations, all seasons
    python ml/fetch_data.py --stations VIDP --seasons 2022 2023

Safe to stop and rerun: finished station-winters are skipped.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from stations import FIRST_SEASON, LAST_SEASON, STATIONS, codes, season_range  # noqa: E402
from kohra import metar, openmeteo  # noqa: E402

RAW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "raw")
MIN_HOURS = 100  # below this a station-winter is not worth a weather download


def _write(path: str, text: str) -> None:
    """Write via a temp file so an interrupted run never leaves a partial file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w") as f:
        f.write(text)
    os.replace(path + ".tmp", path)


def fetch_metar(station: str) -> str:
    """The airport's whole record in one request: far gentler on IEM than one per winter."""
    path = os.path.join(RAW, "metar", f"{station}.csv")
    if not os.path.exists(path):
        start = date.fromisoformat(season_range(FIRST_SEASON)[0])
        end = date.fromisoformat(season_range(LAST_SEASON)[1])
        # Pad a day either side: METAR is UTC and we convert to IST.
        _write(path, metar.fetch_csv(codes(station), start - timedelta(days=1), end + timedelta(days=2)))
    return path


def labelled_hours(path: str, station: str) -> dict:
    """Hours with a visibility report, per winter."""
    with open(path) as f:
        keys = metar.hourly_min_visibility(f).get(station, {})
    out = {}
    for season in range(FIRST_SEASON, LAST_SEASON + 1):
        start, end = season_range(season)
        out[season] = sum(start <= k[:10] <= end for k in keys)
    return out


def fetch_weather(station: str, season: int) -> str:
    path = os.path.join(RAW, "weather", f"{station}_{season}.json")
    if not os.path.exists(path):
        _, lat, lon = STATIONS[station]
        _write(path, json.dumps(openmeteo.archive(lat, lon, *season_range(season))))
        time.sleep(1.5)  # be polite to the free API
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stations", nargs="*", default=list(STATIONS))
    ap.add_argument("--seasons", nargs="*", type=int, default=list(range(FIRST_SEASON, LAST_SEASON + 1)))
    args = ap.parse_args()
    failed = []
    for st in args.stations:
        try:
            hours = labelled_hours(fetch_metar(st), st)
        except RuntimeError as e:
            failed.append(st)
            print(f"FAIL {st}: {e}", flush=True)
            continue
        for season in args.seasons:
            usable = hours[season] >= MIN_HOURS
            try:
                if usable:
                    fetch_weather(st, season)
                print(f"{'ok  ' if usable else 'thin'} {st} {season}: {hours[season]} hours", flush=True)
            except RuntimeError as e:
                failed.append(f"{st}_{season}")
                print(f"FAIL {st} {season}: {e}", flush=True)
    if failed:
        raise SystemExit(f"{len(failed)} downloads failed, rerun to retry: {failed}")


if __name__ == "__main__":
    main()
