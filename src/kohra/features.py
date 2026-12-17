"""Feature engineering shared by training and the Lambda.

Input is the `hourly` block of an Open-Meteo response (archive or forecast):
a dict of equal-length lists, with "time" as local ISO strings
("2024-01-05T06:00", requested with timezone=Asia/Kolkata).

Training and inference both call `build_features`, so the model never sees
features computed two different ways. Pure Python on purpose: the Lambda
needs no numpy.
"""
from __future__ import annotations

import math
from datetime import datetime

# Variables requested from Open-Meteo. All exist in both the historical
# archive (ERA5) and the forecast API.
OPEN_METEO_VARS = [
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "wind_speed_10m",
    "cloud_cover_low",
    "surface_pressure",
    "shortwave_radiation",
    "precipitation",
]

FEATURE_NAMES = [
    "temp",
    "rh",
    "dewpoint",
    "dew_depression",
    "wind",
    "cloud_low",
    "pressure",
    "radiation",
    "temp_change_3h",
    "rh_change_3h",
    "pressure_change_3h",
    "wind_mean_3h",
    "rh_max_6h",
    "dew_depression_min_6h",
    "cloud_low_mean_6h",
    "radiation_sum_6h",
    "precip_sum_12h",
    "temp_drop_from_max_12h",
    "hour_sin",
    "hour_cos",
    "doy_sin",
    "doy_cos",
]


def _num(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def _window(series, i, n):
    """Values series[i-n+1 .. i] that are not None."""
    lo = max(0, i - n + 1)
    return [v for v in series[lo : i + 1] if v is not None]


def _diff(series, i, lag):
    if i - lag < 0:
        return None
    a, b = series[i], series[i - lag]
    if a is None or b is None:
        return None
    return a - b


def build_features(hourly: dict) -> tuple[list[str], list[list[float | None]]]:
    """Return (times, rows). rows[i] follows FEATURE_NAMES; None = missing."""
    times = hourly["time"]
    n = len(times)
    s = {v: [_num(x) for x in hourly.get(v, [None] * n)] for v in OPEN_METEO_VARS}
    t, rh, td = s["temperature_2m"], s["relative_humidity_2m"], s["dew_point_2m"]
    ws, cl, p = s["wind_speed_10m"], s["cloud_cover_low"], s["surface_pressure"]
    sw, pr = s["shortwave_radiation"], s["precipitation"]
    dd = [None if (a is None or b is None) else a - b for a, b in zip(t, td)]

    rows = []
    for i in range(n):
        dt = datetime.fromisoformat(times[i])
        hour = dt.hour + dt.minute / 60
        doy = dt.timetuple().tm_yday
        w_ws3 = _window(ws, i, 3)
        w_rh6 = _window(rh, i, 6)
        w_dd6 = _window(dd, i, 6)
        w_cl6 = _window(cl, i, 6)
        w_sw6 = _window(sw, i, 6)
        w_pr12 = _window(pr, i, 12)
        w_t12 = _window(t, i, 12)
        rows.append(
            [
                t[i],
                rh[i],
                td[i],
                dd[i],
                ws[i],
                cl[i],
                p[i],
                sw[i],
                _diff(t, i, 3),
                _diff(rh, i, 3),
                _diff(p, i, 3),
                sum(w_ws3) / len(w_ws3) if w_ws3 else None,
                max(w_rh6) if w_rh6 else None,
                min(w_dd6) if w_dd6 else None,
                sum(w_cl6) / len(w_cl6) if w_cl6 else None,
                sum(w_sw6) if w_sw6 else None,
                sum(w_pr12) if w_pr12 else None,
                (max(w_t12) - t[i]) if (w_t12 and t[i] is not None) else None,
                math.sin(2 * math.pi * hour / 24),
                math.cos(2 * math.pi * hour / 24),
                math.sin(2 * math.pi * doy / 365.25),
                math.cos(2 * math.pi * doy / 365.25),
            ]
        )
    return times, rows
