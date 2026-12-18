"""Synthetic Open-Meteo hourly data and METAR CSVs for offline tests.

Fog appears when nights are humid and calm, so a model can learn something
real-looking. Never used for the reported metrics.
"""
from __future__ import annotations

import math
import random
from datetime import datetime, timedelta


def hourly_block(start: str, hours: int, seed: int = 0):
    rnd = random.Random(seed)
    t0 = datetime.fromisoformat(start)
    out = {k: [] for k in ["time", "temperature_2m", "relative_humidity_2m", "dew_point_2m", "wind_speed_10m",
                           "cloud_cover_low", "surface_pressure", "shortwave_radiation", "precipitation"]}
    humid_spell = 0.0
    for i in range(hours):
        t = t0 + timedelta(hours=i)
        if t.hour == 12:
            humid_spell = rnd.random()
        day = math.sin(2 * math.pi * (t.hour - 8) / 24)
        temp = 13 + 7 * day + rnd.gauss(0, 1)
        rh = min(100, 70 - 20 * day + 30 * humid_spell + rnd.gauss(0, 4))
        dew = temp - (100 - rh) / 5
        wind = max(0, 6 + 6 * day - 4 * humid_spell + rnd.gauss(0, 2))
        out["time"].append(t.strftime("%Y-%m-%dT%H:%M"))
        out["temperature_2m"].append(round(temp, 1))
        out["relative_humidity_2m"].append(round(rh))
        out["dew_point_2m"].append(round(dew, 1))
        out["wind_speed_10m"].append(round(wind, 1))
        out["cloud_cover_low"].append(round(max(0, min(100, 30 * humid_spell + rnd.gauss(0, 10)))))
        out["surface_pressure"].append(round(990 + rnd.gauss(0, 2), 1))
        out["shortwave_radiation"].append(round(max(0, 500 * day)))
        out["precipitation"].append(0.0)
    return out


def visibility_m(hourly, i, rnd):
    rh, wind = hourly["relative_humidity_2m"][i], hourly["wind_speed_10m"][i]
    hour = int(hourly["time"][i][11:13])
    night = hour >= 22 or hour <= 9
    if night and rh >= 93 and wind < 5:
        return rnd.choice([0, 50, 100, 150, 400, 800])
    if night and rh >= 88:
        return rnd.choice([800, 1500, 3000])
    return rnd.choice([3000, 5000, 8000])


def metar_csv(hourly, station: str, seed: int = 0) -> str:
    rnd = random.Random(seed)
    lines = ["station,valid,vsby,metar"]
    for i, t in enumerate(hourly["time"]):
        local = datetime.fromisoformat(t)
        utc = local - timedelta(hours=5, minutes=30)
        miles = visibility_m(hourly, i, rnd) / 1609.344
        lines.append(f"{station},{utc:%Y-%m-%d %H:%M},{miles:.2f},M")
    return "\n".join(lines) + "\n"
