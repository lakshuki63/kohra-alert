"""Proof card: "Did we get it right last night?" (feature "proof").

GET /proof -> {date, source, station, name, threshold, hours: [{hour, prob, warned, vis_m, dense}],
               warned_hours, dense_hours, hits, misses, false_alarms, lowest_vis_m, verdict} | {"none": true}

Picks from the stored track record (TRACK items, written by verify.verify):
  1. the most recent LIVE verified day on which an airport reported dense fog, else
  2. the most recent BACKFILLED one, labelled "backfill" (no live day with fog yet),
then the airport with the most dense-fog hours that day. Its hourly predictions come
from the PRED# item stored before the day (never edited); the reported visibility is
the METAR archive for that airport and day (cached a day). A miss is shown as a miss.
"""
from __future__ import annotations

import json
from datetime import date, timedelta

from kohra import metar, routes, verify
from kohra.stations import STATIONS, codes

FEATURE = "proof"
LOOKBACK_DAYS = 14
CACHE_S = 24 * 3600


def choose(tracks: list):
    """(track item, station) for the card, or None. tracks: TRACK items, any order."""
    rows = sorted((t for t in tracks if t.get("complete")), key=lambda t: t["sk"], reverse=True)
    for source in ("live", "backfill"):
        for t in rows:
            if t.get("source") != source:
                continue
            stations = json.loads(t.get("stations") or "{}")
            foggy = {st: c for st, c in stations.items() if c[0] + c[1] > 0}  # hits + misses = dense hours
            if foggy:
                return t, max(sorted(foggy), key=lambda st: (foggy[st][0] + foggy[st][1], foggy[st][0]))
    return None


def score(day: date, probs: list, threshold: float, observed: dict) -> dict:
    """Hour-by-hour card for one airport-day: what we said vs what the airport reported."""
    hours, c = [], dict.fromkeys(verify.COUNTS, 0)
    for h, p in enumerate(probs):
        key = f"{day.isoformat()}T{h:02d}:00"
        vis = observed.get(key)
        warned = p is not None and p >= threshold
        dense = vis is not None and vis < verify.DENSE_M
        hours.append({"hour": h, "prob": None if p is None else round(p, 3), "warned": warned,
                      "vis_m": None if vis is None else round(vis), "dense": dense})
        if p is not None and vis is not None:
            c[("hits" if warned else "misses") if dense else ("false_alarms" if warned else "correct_negatives")] += 1
    seen = [x["vis_m"] for x in hours if x["vis_m"] is not None]
    return {
        "hours": hours, **c,
        "warned_hours": sum(x["warned"] for x in hours),
        "dense_hours": sum(x["dense"] for x in hours),
        "reported_hours": len(seen),
        "lowest_vis_m": min(seen) if seen else None,
        # a hit: we warned for at least half of the hours the airport had dense fog
        "verdict": "hit" if c["hits"] and c["hits"] >= c["misses"] else "miss",
    }


def _observed(day: date, station: str, cache=None) -> dict:
    key = f"{day.isoformat()}|{station}"
    if cache is not None:
        hit = cache.get(key)
        if hit is not None:
            return hit
    text = metar.fetch_csv(codes(station), day - timedelta(days=1), day + timedelta(days=1), retries=2, timeout=8, backoff=1)
    out = metar.hourly_min_visibility(text.splitlines()).get(station, {})
    if cache is not None:
        cache.put(key, out)
    return out


def card(table, now, observer=None, cache=None) -> dict:
    last = now.date() - timedelta(days=1)
    tracks = verify._query(
        table, KeyConditionExpression="pk = :p AND sk BETWEEN :a AND :b",
        ExpressionAttributeValues={":p": "TRACK", ":a": (last - timedelta(days=LOOKBACK_DAYS - 1)).isoformat(), ":b": last.isoformat()},
    )
    picked = choose(tracks)
    if picked is None:
        return {"none": True}
    t, station = picked
    day = date.fromisoformat(t["sk"])
    preds = verify._query(table, KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": f"PRED#{day.isoformat()}"})
    pred = next((p for p in preds if p["sk"] == station), None)
    if pred is None:
        return {"none": True}
    d = json.loads(pred["data"])
    try:
        observed = (observer or (lambda dd, st: _observed(dd, st, cache)))(day, station)
        out = score(day, d["probs"], d["threshold"], observed)
    except Exception as e:  # METAR archive down: the day's stored counts still tell the story
        print(f"proof: METAR failed: {e!r}")
        hits, misses, fa, cn = json.loads(t["stations"])[station]
        out = {"hours": None, "hits": hits, "misses": misses, "false_alarms": fa, "correct_negatives": cn,
               "warned_hours": None, "dense_hours": hits + misses, "lowest_vis_m": None,
               "verdict": "hit" if hits and hits >= misses else "miss"}
    return {"date": day.isoformat(), "source": t["source"], "station": station, "name": STATIONS[station][0],
            "threshold": round(d["threshold"], 3), "issued_at": pred.get("issued_at"), **out}


@routes.route("GET", "/proof", feature=FEATURE)
def proof(req):
    import handlers  # lazy: handlers imports this module
    from kohra import service

    cache = handlers.DynamoCache("PF", CACHE_S) if handlers.TABLE_NAME else None
    return card(handlers._table(), service.now_ist(), cache=cache)
