"""Live verification: did the dense-fog forecast come true?

Once a day, for every airport:
  1. issue()   store tomorrow's hourly dense-fog probabilities, before the fact
  2. verify()  compare an earlier day's stored predictions with METAR

Stored predictions are never overwritten, so a live day is a true forecast.
backfill() fills days before launch from Open-Meteo's archive of day-ahead
forecasts. Those days are marked "backfill": the weather forecast is the one
made the day before, but it is scored with today's model.

DynamoDB items:
  pk PRED#<date>  sk <station>  hourly probabilities, threshold, source
  pk TRACK        sk <date>     hit/miss counts for the day
"""
from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta

from . import metar, openmeteo, service
from .features import build_features
from .stations import STATIONS, codes

DENSE_M = 200.0
MIN_HOURS = 100       # airport-hours needed before a day counts
RETRY_DAYS = 3        # how far back to retry days whose METAR was missing
PRED_TTL_DAYS = 120
COUNTS = ("hits", "misses", "false_alarms", "correct_negatives")


def _day_hours(day: date) -> list[str]:
    return [f"{day.isoformat()}T{h:02d}:00" for h in range(24)]


def predict_days(hourly: dict, days) -> dict[date, list]:
    """Dense-fog probability for each hour of each day; None where weather is missing."""
    model = service.get_model().models["dense"]
    times, rows = build_features(hourly)
    by_time = dict(zip(times, rows))
    out = {}
    for day in days:
        probs = []
        for t in _day_hours(day):
            row = by_time.get(t)
            usable = row is not None and row[0] is not None and row[1] is not None  # temp, rh
            probs.append(round(model.predict_proba(row), 4) if usable else None)
        out[day] = probs
    return out


def _is_conflict(e: Exception) -> bool:
    return getattr(e, "response", {}).get("Error", {}).get("Code") == "ConditionalCheckFailedException"


def _store(table, day: date, station: str, probs, source: str, now: datetime) -> bool:
    """Write once. Only a backfill may replace an earlier backfill."""
    cond = "attribute_not_exists(pk)"
    extra = {}
    if source == "backfill":
        cond += " OR #s = :b"
        extra = {"ExpressionAttributeNames": {"#s": "source"}, "ExpressionAttributeValues": {":b": "backfill"}}
    try:
        table.put_item(
            Item={
                "pk": f"PRED#{day.isoformat()}", "sk": station, "source": source,
                "data": json.dumps({"probs": probs, "threshold": service.get_model().models["dense"].threshold}),
                "issued_at": now.isoformat(timespec="minutes"),
                "expires": int(time.time()) + PRED_TTL_DAYS * 86400,
            },
            ConditionExpression=cond, **extra,
        )
        return True
    except Exception as e:
        if _is_conflict(e):
            return False
        raise


def issue(table, now: datetime) -> int:
    """Store tomorrow's predictions for every airport. Returns how many were new."""
    day = now.date() + timedelta(days=1)
    points = [(lat, lon) for _, lat, lon in STATIONS.values()]
    stored = 0
    for station, hourly in zip(STATIONS, openmeteo.forecast(points)):
        stored += _store(table, day, station, predict_days(hourly, [day])[day], "live", now)
    return stored


def count(probs, threshold: float, observed: dict, day: date) -> dict:
    """Contingency counts over the hours that have both a prediction and a report."""
    c = dict.fromkeys(COUNTS, 0)
    for t, p in zip(_day_hours(day), probs):
        vis = observed.get(t)
        if p is None or vis is None:
            continue
        warned, foggy = p >= threshold, vis < DENSE_M
        key = ("hits" if warned else "misses") if foggy else ("false_alarms" if warned else "correct_negatives")
        c[key] += 1
    return c


def _query(table, **kwargs) -> list:
    items = []
    while True:
        page = table.query(**kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def observations(first: date, last: date) -> dict:
    """METAR visibility for every airport, covering the IST days first..last."""
    all_codes = [c for st in STATIONS for c in codes(st)]
    text = metar.fetch_csv(all_codes, first - timedelta(days=1), last + timedelta(days=2), retries=6, timeout=30, backoff=3)
    return metar.hourly_min_visibility(text.splitlines())


def verify(table, day: date, observed: dict) -> dict | None:
    """Score one day and save it. None if nothing was predicted for that day."""
    preds = _query(table, KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": f"PRED#{day.isoformat()}"})
    if not preds:
        return None
    total, stations = dict.fromkeys(COUNTS, 0), {}
    for item in preds:
        d = json.loads(item["data"])
        c = count(d["probs"], d["threshold"], observed.get(item["sk"], {}), day)
        if any(c.values()):
            stations[item["sk"]] = [c[k] for k in COUNTS]
        for k in COUNTS:
            total[k] += c[k]
    hours = sum(total.values())
    record = {
        "pk": "TRACK", "sk": day.isoformat(), **total, "hours": hours, "stations": json.dumps(stations),
        # any live airport makes it a live day; issue() stores all airports together
        "source": "live" if any(i["source"] == "live" for i in preds) else "backfill",
        "complete": hours >= MIN_HOURS,
    }
    table.put_item(Item=record)
    return record


def _tracked(table, first: date, last: date) -> dict:
    items = _query(
        table, KeyConditionExpression="pk = :p AND sk BETWEEN :a AND :b",
        ExpressionAttributeValues={":p": "TRACK", ":a": first.isoformat(), ":b": last.isoformat()},
    )
    return {i["sk"]: i for i in items}


def daily(table, now: datetime) -> dict:
    """The scheduled job: issue tomorrow, then score recent days not scored yet."""
    issued = issue(table, now)
    last = now.date() - timedelta(days=1)
    first = last - timedelta(days=RETRY_DAYS - 1)
    done = _tracked(table, first, last)
    todo = [d for d in (first + timedelta(days=i) for i in range(RETRY_DAYS)) if not done.get(d.isoformat(), {}).get("complete")]
    verified = []
    if todo:
        observed = observations(todo[0], todo[-1])
        verified = [r["sk"] for r in (verify(table, d, observed) for d in todo) if r and r["complete"]]
    return {"issued": issued, "verified": verified}


def backfill(table, now: datetime, days: int = 30) -> dict:
    """Fill the past `days` days from archived day-ahead forecasts. Live days are left alone."""
    last = now.date() - timedelta(days=1)
    span = [last - timedelta(days=i) for i in reversed(range(days))]
    points = [(lat, lon) for _, lat, lon in STATIONS.values()]
    archive = openmeteo.day_ahead_archive(points, span[0] - timedelta(days=1), last)
    for station, hourly in zip(STATIONS, archive):
        for day, probs in predict_days(hourly, span).items():
            _store(table, day, station, probs, "backfill", now)
    observed = observations(span[0], last)
    records = [r for r in (verify(table, d, observed) for d in span) if r]
    return {"days": len(records), "complete": sum(r["complete"] for r in records)}


def _ratio(a: int, b: int):
    return round(a / b, 3) if b else None


def track_record(table, days: int, now: datetime) -> dict:
    """Totals and daily counts for the last `days` days, for GET /track-record."""
    last = now.date() - timedelta(days=1)
    items = _tracked(table, last - timedelta(days=days - 1), last)
    rows = [
        {"date": d, "source": i["source"], "hours": int(i["hours"]), **{k: int(i[k]) for k in COUNTS}}
        for d, i in sorted(items.items()) if i.get("complete")
    ]
    t = {k: sum(r[k] for r in rows) for k in COUNTS}
    return {
        "days_requested": days,
        "live_days": sum(r["source"] == "live" for r in rows),
        "backfill_days": sum(r["source"] == "backfill" for r in rows),
        "airports": len(STATIONS),
        "totals": {**t, "hours": sum(r["hours"] for r in rows)},
        "recall": _ratio(t["hits"], t["hits"] + t["misses"]),
        "precision": _ratio(t["hits"], t["hits"] + t["false_alarms"]),
        "daily": rows,
    }
