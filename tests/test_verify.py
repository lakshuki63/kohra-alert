"""Track record: counting, write-once storage, backfill and the API."""
import json
from datetime import date, datetime

import pytest

import handlers
import synthetic
from kohra import metar, openmeteo, service, verify
from kohra.model import KohraModel
from kohra.stations import STATIONS

NOW = datetime(2026, 1, 11, 18, 0)
OBS_DAY = date(2026, 1, 10)


class Conflict(Exception):
    response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class FakeTable:
    """Enough of a DynamoDB table for verify.py."""

    def __init__(self):
        self.items = {}

    def put_item(self, Item, ConditionExpression=None, **kw):
        old = self.items.get((Item["pk"], Item["sk"]))
        if ConditionExpression and old and not ("OR" in ConditionExpression and old["source"] == "backfill"):
            raise Conflict()
        self.items[(Item["pk"], Item["sk"])] = Item

    def query(self, KeyConditionExpression, ExpressionAttributeValues):
        v = ExpressionAttributeValues
        return {"Items": [i for (pk, sk), i in sorted(self.items.items()) if pk == v[":p"] and v.get(":a", "") <= sk <= v.get(":b", "~")]}


@pytest.fixture
def world(trained_model, monkeypatch):
    """Synthetic weather for every airport and matching METAR reports."""
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    blocks = [synthetic.hourly_block("2025-12-01T00:00", 24 * 45, seed=i) for i in range(len(STATIONS))]
    monkeypatch.setattr(openmeteo, "forecast", lambda pts, **kw: blocks)
    monkeypatch.setattr(openmeteo, "day_ahead_archive", lambda pts, a, b: blocks)
    lines = ["station,valid,vsby"]
    for i, st in enumerate(STATIONS):
        lines += [",".join(r.split(",")[:3]) for r in synthetic.metar_csv(blocks[i], st, seed=i).splitlines()[1:]]
    monkeypatch.setattr(metar, "fetch_csv", lambda *a, **kw: "\n".join(lines))
    return FakeTable()


def test_count_uses_threshold_and_skips_gaps():
    probs = [0.9, 0.9, 0.1, 0.1, None, 0.9] + [0.1] * 18
    vis = {"00": 50, "01": 5000, "02": 50, "03": 5000, "04": 50}  # 05:00 onwards has no report
    observed = {f"2026-01-10T{h}:00": v for h, v in vis.items()}
    assert verify.count(probs, 0.5, observed, OBS_DAY) == {"hits": 1, "false_alarms": 1, "misses": 1, "correct_negatives": 1}


def test_daily_issues_tomorrow_once_and_then_scores_it(world):
    first = verify.daily(world, datetime(2026, 1, 9, 18, 0))
    assert first == {"issued": len(STATIONS), "verified": []}  # nothing had been predicted for yesterday
    assert all(pk == "PRED#2026-01-10" for pk, _ in world.items)
    assert verify.issue(world, datetime(2026, 1, 9, 19, 0)) == 0  # never overwritten

    assert verify.daily(world, NOW)["verified"] == ["2026-01-10"]
    day = verify.track_record(world, 7, NOW)
    assert day["live_days"] == 1 and day["backfill_days"] == 0
    assert day["totals"]["hours"] == len(STATIONS) * 24
    assert day["totals"]["hits"] > 0


def test_missing_metar_is_not_counted_and_is_retried(world, monkeypatch):
    verify.daily(world, datetime(2026, 1, 9, 18, 0))
    good = metar.fetch_csv
    monkeypatch.setattr(metar, "fetch_csv", lambda *a, **kw: "station,valid,vsby\n")
    assert verify.daily(world, NOW)["verified"] == []
    assert verify.track_record(world, 7, NOW)["daily"] == []
    monkeypatch.setattr(metar, "fetch_csv", good)
    assert "2026-01-10" in verify.daily(world, datetime(2026, 1, 12, 18, 0))["verified"]


def test_backfill_never_replaces_a_live_day(world):
    verify.daily(world, datetime(2026, 1, 9, 18, 0))
    verify.daily(world, NOW)
    live = {k: v for k, v in world.items.items() if v["source"] == "live"}
    assert verify.backfill(world, NOW, days=10) == {"days": 10, "complete": 10}
    assert all(world.items[k]["source"] == "live" for k in live)
    r = verify.track_record(world, 30, NOW)
    assert (r["live_days"], r["backfill_days"]) == (1, 9)
    assert verify.backfill(world, NOW, days=10)["days"] == 10  # safe to rerun


def test_track_record_with_no_fog_has_no_ratio():
    t = FakeTable()
    t.put_item({"pk": "TRACK", "sk": "2026-01-10", "source": "live", "complete": True, "hours": 400,
                "hits": 0, "misses": 0, "false_alarms": 0, "correct_negatives": 400})
    r = verify.track_record(t, 7, NOW)
    assert r["recall"] is None and r["precision"] is None
    json.dumps(r)
