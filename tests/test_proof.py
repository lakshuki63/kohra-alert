"""Proof card: day and airport choice, hourly scoring, honest misses (no network)."""
import json
from datetime import date, datetime

from kohra import proof


def track(day, source, stations, complete=True):
    return {"pk": "TRACK", "sk": day, "source": source, "complete": complete, "stations": json.dumps(stations)}


def test_choose_prefers_latest_live_day_with_fog():
    tracks = [
        track("2026-12-18", "backfill", {"VIDP": [5, 1, 3, 10]}),
        track("2026-12-17", "live", {"VIAG": [1, 4, 0, 20], "VIDP": [2, 0, 1, 20]}),
        track("2026-12-16", "live", {"VILK": [9, 0, 0, 10]}),
    ]
    t, st = proof.choose(tracks)
    assert t["sk"] == "2026-12-17" and st == "VIAG"  # 5 dense hours beats 2


def test_choose_skips_live_days_without_fog_then_falls_back_to_backfill():
    tracks = [track("2026-12-18", "live", {"VIDP": [0, 0, 2, 20]}), track("2026-12-17", "backfill", {"VIDP": [3, 1, 0, 20]}),
              track("2026-12-16", "backfill", {"VILK": [8, 0, 0, 10]})]
    t, st = proof.choose(tracks)
    assert (t["sk"], t["source"], st) == ("2026-12-17", "backfill", "VIDP")


def test_choose_ignores_incomplete_days_and_none_when_no_fog():
    assert proof.choose([track("2026-12-18", "live", {"VIDP": [3, 0, 0, 1]}, complete=False)]) is None
    assert proof.choose([track("2026-12-18", "backfill", {"VIDP": [0, 0, 4, 20]})]) is None


def test_score_counts_and_verdict():
    day = date(2026, 12, 18)
    probs = [0.9] * 4 + [0.1] * 20
    obs = {f"2026-12-18T{h:02d}:00": (100 if h < 6 else 2000) for h in range(24)}
    out = proof.score(day, probs, 0.5, obs)
    assert (out["hits"], out["misses"], out["false_alarms"]) == (4, 2, 0)
    assert out["warned_hours"] == 4 and out["dense_hours"] == 6 and out["lowest_vis_m"] == 100
    assert out["verdict"] == "hit"
    assert out["hours"][0] == {"hour": 0, "prob": 0.9, "warned": True, "vis_m": 100, "dense": True}


def test_score_shows_a_miss():
    day = date(2026, 12, 18)
    obs = {f"2026-12-18T{h:02d}:00": 50 for h in range(5)}
    out = proof.score(day, [0.2] * 24, 0.5, obs)
    assert out["hits"] == 0 and out["misses"] == 5 and out["verdict"] == "miss"
    assert out["hours"][10]["vis_m"] is None and not out["hours"][10]["dense"]


class Table:
    def __init__(self, items):
        self.items = items

    def query(self, KeyConditionExpression, ExpressionAttributeValues, **_):
        v = ExpressionAttributeValues
        return {"Items": [i for i in self.items if i["pk"] == v[":p"] and v.get(":a", "") <= i["sk"] <= v.get(":b", "~")]}


def test_card_end_to_end_and_metar_failure():
    probs = [0.8] * 3 + [0.0] * 21
    items = [track("2026-12-18", "backfill", {"VIAG": [2, 1, 1, 20]}),
             {"pk": "PRED#2026-12-18", "sk": "VIAG", "source": "backfill", "issued_at": "2026-12-19T10:00",
              "data": json.dumps({"probs": probs, "threshold": 0.5})}]
    now = datetime(2026, 12, 19, 21, 0)
    obs = {"2026-12-18T01:00": 150, "2026-12-18T02:00": 1500, "2026-12-18T03:00": 100}
    out = proof.card(Table(items), now, observer=lambda d, st: obs)
    assert out["date"] == "2026-12-18" and out["source"] == "backfill" and out["name"] == "Agra"
    assert (out["hits"], out["misses"], out["false_alarms"]) == (1, 1, 1) and out["verdict"] == "hit"

    def down(d, st):
        raise RuntimeError("IEM down")

    out = proof.card(Table(items), now, observer=down)
    assert out["hours"] is None and (out["hits"], out["misses"]) == (2, 1)


def test_card_none_without_track():
    assert proof.card(Table([]), datetime(2026, 12, 19, 21, 0)) == {"none": True}
