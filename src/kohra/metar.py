"""METAR visibility from the Iowa Environmental Mesonet (IEM) archive.

Shared by training (ml/) and the live track record, so both label an hour the
same way. Stdlib only.
"""
from __future__ import annotations

import csv
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

from .stations import ALIASES

IEM_URL = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
MILE_M = 1609.344
IST = timedelta(hours=5, minutes=30)


def fetch_csv(station_codes, start: date, end: date, retries: int = 8, timeout: int = 120, backoff: float = 3) -> str:
    """Visibility reports in [start, end) UTC as CSV text: station,valid,vsby."""
    params = [("station", c) for c in station_codes] + [
        ("data", "vsby"),
        ("sts", f"{start.isoformat()}T00:00Z"), ("ets", f"{end.isoformat()}T00:00Z"),
        ("tz", "UTC"), ("format", "onlycomma"), ("missing", "M"), ("trace", "T"),
        ("report_type", 3), ("report_type", 4),
    ]
    url = f"{IEM_URL}?{urllib.parse.urlencode(params)}"
    last = None
    for attempt in range(retries):
        if attempt:
            time.sleep(backoff * attempt)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "kohra-alert/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                text = r.read().decode()
            if text.startswith("station,valid"):
                return text
            last = f"unexpected response: {text[:80]!r}"
        except Exception as e:  # IEM resets connections at random; a retry usually works
            last = e
    raise RuntimeError(f"METAR download failed: {last}")


def snap_visibility(m: float) -> float:
    """Undo the archive's mile rounding: back to the step the airport reported.

    METAR reports visibility in 50 m steps below 800 m, 100 m steps to 5 km and
    1 km steps above. The archive stores miles to 0.01, so "0200" comes back as
    193 m and "1000" as 998 m, which would put boundary reports in the worse
    class. Snapping makes "<200 m" mean what IMD means (dense: 50-199 m).
    """
    if m < 825:
        return round(m / 50) * 50.0
    if m < 5050:
        return round(m / 100) * 100.0
    return round(m / 1000) * 1000.0


def hourly_min_visibility(lines) -> dict[str, dict[str, float]]:
    """{station: {'YYYY-MM-DDTHH:00' IST: lowest visibility in m}}.

    An hour H covers reports in [H-30min, H+30min). Aliases are folded into
    the current station code.
    """
    canonical = {old: new for new, olds in ALIASES.items() for old in olds}
    out: dict[str, dict[str, float]] = {}
    for row in csv.DictReader(line for line in lines if not line.startswith("#")):
        v = row.get("vsby", "M")
        if v in ("M", "", None):
            continue
        try:
            vis_m = snap_visibility(float(v) * MILE_M)
        except ValueError:
            continue
        station = canonical.get(row["station"], row["station"])
        local = datetime.strptime(row["valid"], "%Y-%m-%d %H:%M") + IST + timedelta(minutes=30)
        key = local.strftime("%Y-%m-%dT%H:00")
        hours = out.setdefault(station, {})
        if key not in hours or vis_m < hours[key]:
            hours[key] = vis_m
    return out
