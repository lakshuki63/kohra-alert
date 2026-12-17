"""Minimal Open-Meteo client (stdlib only, so the Lambda needs no layers)."""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request

from .features import OPEN_METEO_VARS

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
TZ = "Asia/Kolkata"


def _get(url: str, params: dict, retries: int = 3, timeout: int = 30):
    q = urllib.parse.urlencode(params, safe=",")
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(f"{url}?{q}", headers={"User-Agent": "kohra-alert/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read())
        except Exception as e:  # network errors and 429s: back off and retry
            last = e
            time.sleep(2 ** attempt)
    raise RuntimeError(f"Open-Meteo request failed: {last}")


def forecast(points, past_days: int = 1, forecast_days: int = 2):
    """Hourly forecast for many points in one call. Returns a list of `hourly` dicts."""
    data = _get(
        FORECAST_URL,
        {
            "latitude": ",".join(str(p[0]) for p in points),
            "longitude": ",".join(str(p[1]) for p in points),
            "hourly": ",".join(OPEN_METEO_VARS),
            "timezone": TZ,
            "past_days": past_days,
            "forecast_days": forecast_days,
        },
    )
    if isinstance(data, dict):
        data = [data]
    return [d["hourly"] for d in data]


def archive(lat: float, lon: float, start: str, end: str):
    """Historical hourly reanalysis (ERA5) for one point."""
    data = _get(
        ARCHIVE_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "start_date": start,
            "end_date": end,
            "hourly": ",".join(OPEN_METEO_VARS),
            "timezone": TZ,
        },
        timeout=120,
    )
    return data["hourly"]
