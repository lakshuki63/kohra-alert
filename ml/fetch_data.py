"""Download training data (cached under ml/data/raw).

Labels:   METAR visibility, Iowa Environmental Mesonet ASOS archive
Features: Open-Meteo historical weather (ERA5 reanalysis), same variables the
          Lambda later reads from the Open-Meteo forecast API

    python ml/fetch_data.py                # all stations, all seasons
    python ml/fetch_data.py --stations VIDP --seasons 2022 2023
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from kohra import openmeteo  # noqa: E402
from stations import FIRST_SEASON, LAST_SEASON, STATIONS, season_range  # noqa: E402

RAW = os.path.join(os.path.dirname(__file__), "data", "raw")
IEM_URL = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"


def fetch_metar(station: str, season: int) -> str:
    path = os.path.join(RAW, "metar", f"{station}_{season}.csv")
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    start, end = season_range(season)
    y1, m1, d1 = start.split("-")
    y2, m2, d2 = end.split("-")
    # Pad a day either side: METAR is UTC and we convert to IST.
    params = [
        ("station", station), ("data", "vsby"), ("data", "metar"),
        ("year1", y1), ("month1", int(m1)), ("day1", 1),
        ("year2", y2), ("month2", 3), ("day2", 2),
        ("tz", "Etc/UTC"), ("format", "onlycomma"), ("latlon", "no"),
        ("missing", "M"), ("trace", "T"), ("direct", "no"),
        ("report_type", 3), ("report_type", 4),
    ]
    url = f"{IEM_URL}?{urllib.parse.urlencode(params)}"
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=300) as r:
                text = r.read().decode()
            break
        except Exception as e:
            print(f"  retry {station} {season}: {e}")
            time.sleep(5 * (attempt + 1))
    else:
        raise RuntimeError(f"METAR download failed for {station} {season}")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)
    return path


def fetch_weather(station: str, season: int) -> str:
    path = os.path.join(RAW, "weather", f"{station}_{season}.json")
    if os.path.exists(path):
        return path
    _, lat, lon = STATIONS[station]
    start, end = season_range(season)
    hourly = openmeteo.archive(lat, lon, start, end)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(hourly, f)
    time.sleep(1)  # be polite to the free API
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stations", nargs="*", default=list(STATIONS))
    ap.add_argument("--seasons", nargs="*", type=int, default=list(range(FIRST_SEASON, LAST_SEASON + 1)))
    args = ap.parse_args()
    for st in args.stations:
        for season in args.seasons:
            fetch_metar(st, season)
            fetch_weather(st, season)
            print(f"ok {st} {season}")


if __name__ == "__main__":
    main()
