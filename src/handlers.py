"""AWS Lambda entry points.

api_handler    API Gateway HTTP API (payload v2): routes, places, forecast, subscribe, model card
sweep_handler  EventBridge, hourly: re-forecast every subscription, alert via SNS
verify_handler EventBridge, daily: store tomorrow's predictions, check yesterday's against METAR
"""
from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import datetime, timedelta

from kohra import geo, routes, service, verify
from kohra.presets import ROUTES

# Feature routes: one import line per feature, kept in alphabetical order.
# Each module registers its routes with kohra.routes (see that file).
from kohra import ask_kohra  # noqa: F401
from kohra import copilot  # noqa: F401
from kohra import here  # noqa: F401
from kohra import hill  # noqa: F401
from kohra import proof  # noqa: F401
from kohra import pullover  # noqa: F401
from kohra import rider_guard  # noqa: F401
from kohra import safe_arrival  # noqa: F401
from kohra import safest  # noqa: F401

TABLE_NAME = os.environ.get("TABLE_NAME", "")
TOPIC_ARN = os.environ.get("TOPIC_ARN", "")
CACHE_TTL_S = 45 * 60

_ddb = None
_sns = None


def _table():
    global _ddb
    if _ddb is None:
        import boto3

        _ddb = boto3.resource("dynamodb").Table(TABLE_NAME)
    return _ddb


def _sns_client():
    global _sns
    if _sns is None:
        import boto3

        _sns = boto3.client("sns")
    return _sns


class DynamoCache:
    """Caches upstream responses: Open-Meteo (FC, 45 min) and Amazon Location routes (RT, 6 h)."""

    def __init__(self, prefix="FC", ttl_s=CACHE_TTL_S):
        self.prefix, self.ttl_s = prefix, ttl_s

    def get(self, key):
        item = _table().get_item(Key={"pk": f"{self.prefix}#{key}", "sk": self.prefix}).get("Item")
        if item and int(item["expires"]) > time.time():
            return json.loads(item["data"])
        return None

    def put(self, key, data):
        _table().put_item(
            Item={"pk": f"{self.prefix}#{key}", "sk": self.prefix, "data": json.dumps(data), "expires": int(time.time()) + self.ttl_s}
        )


def _cache():
    return DynamoCache() if TABLE_NAME else None


if TABLE_NAME:
    geo.place_store = lambda ttl: DynamoCache("LOC", ttl)
    service.replay_store = lambda: DynamoCache("RP", service.REPLAY_TTL_S)


def _replay(event):
    """The replay date a request asks for (body replay, body context.replay or ?replay=), if known."""
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        body = {}
    body = body if isinstance(body, dict) else {}
    ctx = body.get("context") if isinstance(body.get("context"), dict) else {}
    d = body.get("replay") or ctx.get("replay") or (event.get("queryStringParameters") or {}).get("replay")
    return d if d in service.REPLAYS else None


def _route_cache():
    if service.replay:  # the replay's roads stay cached as long as its weather: no paid call after the first build
        return DynamoCache("RT", service.REPLAY_TTL_S) if TABLE_NAME else None
    return DynamoCache("RT", geo.ROUTE_TTL_S) if TABLE_NAME else None


def _backtest():
    """Leave-one-winter-out results from ml/backtest.py, or None if not built."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "model", "backtest.json")) as f:
            return json.load(f)
    except FileNotFoundError:
        return None


def _resp(status, body):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body),
    }


def _waypoints(body):
    if body.get("route_id"):
        route = ROUTES.get(body["route_id"])
        if not route:
            raise ValueError("unknown route_id")
        return route["waypoints"]
    wps = body.get("waypoints")
    if not isinstance(wps, list) or len(wps) < 2 or len(wps) > 25:
        raise ValueError("give route_id, or 2-25 waypoints as [lat, lon]")
    out = []
    for wp in wps:
        try:
            lat, lon = float(wp[0]), float(wp[1])
        except (TypeError, IndexError, KeyError):
            raise ValueError("give waypoints as [lat, lon]")
        if not (5 <= lat <= 38 and 67 <= lon <= 98):
            raise ValueError("waypoints must be inside India")
        out.append([lat, lon])
    return out


def _point(v, name):
    """[lat, lon] or {"lat", "lon"} inside India."""
    try:
        lat, lon = (float(v["lat"]), float(v["lon"])) if isinstance(v, dict) else (float(v[0]), float(v[1]))
    except (TypeError, IndexError, KeyError, ValueError):
        raise ValueError(f"{name} must be [lat, lon]")
    if not geo.in_india(lat, lon):
        raise ValueError(f"{name} must be inside India")
    return [lat, lon]


def _trip_input(body):
    """(origin, destination, vehicle) if the request is a real-road trip, else None."""
    if body.get("origin") is None and body.get("destination") is None:
        return None
    vehicle = _vehicle(body)
    return _point(body.get("origin"), "origin"), _point(body.get("destination"), "destination"), vehicle


def _vehicle(body):
    v = body.get("vehicle") or "car"
    if v not in geo.VEHICLES:
        raise ValueError(f"vehicle must be one of {', '.join(geo.VEHICLES)}")
    return v


def _alt(body) -> int:
    """Which road route: 0 = the usual one, 1-2 = an alternative from POST /routes/compare."""
    try:
        alt = int(body.get("route") or 0)
    except (TypeError, ValueError):
        raise ValueError("route must be 0, 1 or 2")
    if not 0 <= alt <= geo.MAX_ALTERNATIVES:
        raise ValueError("route must be 0, 1 or 2")
    return alt


def _trip(body):
    t = _trip_input(body)
    return geo.route(*t, cache=_route_cache(), alt=_alt(body)) if t else None


def _label(body):
    """Short trip name for alert emails, from the client's place labels."""
    raw = str(body.get("label") or "Custom route")
    return re.sub(r"[\x00-\x1f<>]", "", raw)[:80] or "Custom route"


def places(q):
    if q.get("id"):
        return {"place": geo.get_place(str(q["id"])[:500])}
    text = str(q.get("q") or "").strip()
    if not 2 <= len(text) <= 100:
        raise ValueError("q must be 2-100 characters")
    near = None
    if q.get("near"):
        try:
            near = _point(q["near"].split(","), "near")
        except ValueError:
            near = None  # bias only: outside India or malformed, just ignore it
    return {"results": geo.suggest(text, near)}


def _number(body, key, low, high):
    v = body.get(key)
    if v in (None, ""):
        return None
    try:
        v = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{key} must be a number")
    if not low <= v <= high:
        raise ValueError(f"{key} must be {low}-{high}")
    return v


def _sleep(body):
    return _number(body, "sleep_hours", 0, 16)


def api_handler(event, context=None):
    """The HTTP API. Logs one line per request with its Amazon Location calls (live and cached)."""
    geo.reset_calls()
    started = time.time()
    service.replay = _replay(event)
    geo.long_cache = bool(service.replay)  # replay place lookups stay cached 30 days
    try:
        out = _api(event)
    finally:
        service.replay, geo.long_cache = None, False
    print(json.dumps({"metric": "location_calls", "path": event.get("rawPath", "/"), "status": out.get("statusCode"),
                      "live": geo.calls["live"], "cached": geo.calls["cached"], "replay": bool(_replay(event)), "ms": round((time.time() - started) * 1000)}))
    return out


def _api(event):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _resp(400, {"error": "invalid JSON"})
    if not isinstance(body, dict):
        return _resp(400, {"error": "send a JSON object"})

    try:
        if path == "/routes" and method == "GET":
            return _resp(200, {k: {"name": v["name"], "from": v["from"], "to": v["to"], "waypoints": v["waypoints"]} for k, v in ROUTES.items()})
        if path == "/model" and method == "GET":
            m = service.get_model()
            import boto3

            return _resp(200, {"features": m.features, "metrics": m.metrics, "trained_at": m.trained_at, "backtest": _backtest(),
                               "runtime": {"boto3": boto3.__version__}})
        if path == "/places" and method == "GET":
            return _resp(200, places(event.get("queryStringParameters") or {}))
        if path == "/forecast" and method == "POST":
            trip = _trip(body)
            result = service.route_forecast(
                None if trip else _waypoints(body),
                trip=trip,
                vehicle=_vehicle(body),
                speed_kmh=_number(body, "speed_kmh", 20, 110),
                sleep_hours=_sleep(body),
                depart_at=body.get("depart_at"),
                cache=_cache(),
            )
            return _resp(200, result)
        if path == "/track-record" and method == "GET":
            days = int((event.get("queryStringParameters") or {}).get("days") or 7)
            if not 1 <= days <= 90:
                raise ValueError("days must be 1-90")
            return _resp(200, verify.track_record(_table(), days, service.now_ist()))
        if path == "/subscribe" and method == "POST":
            return _resp(200, subscribe(body))
        if path == "/features" and method == "GET":
            return _resp(200, {"features": routes.features()})
        out = routes.dispatch(method, path, body, event)
        if out is not None:
            return _resp(*out)
    except service.TooLate as e:
        return _resp(400, {"error": str(e), "code": "too_late"})
    except geo.NoRoute as e:
        return _resp(400, {"error": str(e), "code": "no_route"})
    except ValueError as e:
        return _resp(400, {"error": str(e)})
    except geo.MapsError as e:
        print(f"maps failure: {e}")
        return _resp(502, {"error": "maps service unavailable", "code": "maps"})
    except RuntimeError as e:
        print(f"upstream failure: {e}")
        return _resp(502, {"error": "weather service unavailable"})
    return _resp(404, {"error": "not found"})


def subscribe(body):
    email = str(body.get("email") or "").strip()
    if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ValueError("valid email required")
    depart = str(body.get("depart_time") or "")
    try:
        datetime.strptime(depart, "%H:%M")
    except ValueError:
        raise ValueError("depart_time must be HH:MM")
    trip = _trip_input(body)
    if trip:
        geo.route(*trip, cache=_route_cache())  # fail now, not in the hourly sweep, if there's no road
        where = {"trip": json.dumps({"origin": trip[0], "destination": trip[1], "vehicle": trip[2]})}
        name = _label(body)
    else:
        where = {"waypoints": json.dumps(_waypoints(body))}
        name = ROUTES.get(body.get("route_id"), {}).get("name", "Custom route")
    sub_id = uuid.uuid4().hex[:12]
    added = _sns_subscribe(email, sub_id)
    _table().put_item(
        Item={
            "pk": f"SUB#{sub_id}",
            "sk": "SUB",
            "route_name": name,
            **where,
            "depart_time": depart,
            "sleep_hours": str(_sleep(body)) if _sleep(body) is not None else "",
            "last_alert": "",
            "lang": "hi" if body.get("lang") == "hi" else "en",
        }
    )
    if added:  # already confirmed: no new email to click
        return {"sub_id": sub_id, "status": "Alert added. Your email is already confirmed.", "confirmed": True}
    return {"sub_id": sub_id, "status": "Check your inbox and confirm the AWS SNS email to start alerts."}


MAX_ALERTS_PER_EMAIL = 50


def _sns_subscribe(email, sub_id) -> bool:
    """Subscribe the email to this alert. False: new subscription (the person must confirm it).

    SNS keeps one subscription per address per topic, and refuses a second one with another
    filter policy. For an address already confirmed, this alert's id is added to its filter
    (True). An address still waiting for confirmation cannot be changed: ValueError.
    """
    try:
        _sns_client().subscribe(
            TopicArn=TOPIC_ARN, Protocol="email", Endpoint=email,
            Attributes={"FilterPolicy": json.dumps({"sub_id": [sub_id]})},
        )
        return False
    except Exception as e:
        if "already exists" not in str(e):
            raise
    arn, kwargs = None, {}
    while arn is None:
        page = _sns_client().list_subscriptions_by_topic(TopicArn=TOPIC_ARN, **kwargs)
        arn = next((s["SubscriptionArn"] for s in page["Subscriptions"] if s["Endpoint"].lower() == email.lower()), None)
        if arn is not None or not page.get("NextToken"):
            break
        kwargs = {"NextToken": page["NextToken"]}
    if not arn or not arn.startswith("arn:"):
        raise ValueError("This email already has an alert waiting for confirmation: open the AWS email and confirm it first.")
    attrs = _sns_client().get_subscription_attributes(SubscriptionArn=arn)["Attributes"]
    ids = json.loads(attrs.get("FilterPolicy") or "{}").get("sub_id", [])
    ids = (ids + [sub_id])[-MAX_ALERTS_PER_EMAIL:]
    _sns_client().set_subscription_attributes(SubscriptionArn=arn, AttributeName="FilterPolicy", AttributeValue=json.dumps({"sub_id": ids}))
    return True


def _next_departure(depart_time: str, now: datetime) -> datetime:
    hh, mm = map(int, depart_time.split(":"))
    d = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    return d if d >= now else d + timedelta(days=1)


def sweep_handler(event=None, context=None):
    """Hourly: alert each subscriber whose next departure has dense-fog risk."""
    now = service.now_ist()
    table = _table()
    items, kwargs = [], {}
    while True:
        page = table.scan(FilterExpression="sk = :s", ExpressionAttributeValues={":s": "SUB"}, **kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    sent, failed = 0, 0
    for item in items:
        try:
            sent += _alert_if_foggy(item, now)
        except Exception as e:  # one bad route must not stop everyone else's alerts
            failed += 1
            print(f"sweep failed for {item['pk']}: {e!r}")
    result = {"checked": len(items), "alerts_sent": sent, "failed": failed}
    if failed:
        raise RuntimeError(f"sweep finished with failures: {result}")  # trips the CloudWatch alarm
    return result


def _alert_if_foggy(item, now) -> bool:
    depart = _next_departure(item["depart_time"], now)
    if depart - now > timedelta(hours=12):
        return False  # too early: the forecast will be better closer to the trip
    trip_key = depart.isoformat(timespec="minutes")
    if item.get("last_alert") == trip_key:
        return False
    sleep = float(item["sleep_hours"]) if item.get("sleep_hours") else None
    if item.get("trip"):
        t = json.loads(item["trip"])
        kw = {"trip": geo.route(t["origin"], t["destination"], t["vehicle"], cache=_route_cache())}
    else:
        kw = {"waypoints": json.loads(item["waypoints"])}
    result = service.route_forecast(**kw, sleep_hours=sleep, depart_at=trip_key, now=now, cache=_cache())
    if not result["planned"]["alert"]:
        return False
    when = trip_key.replace("T", " ")
    if item.get("lang") == "hi":
        message = f"{result['advice_hi']}\n\nरास्ता: {item['route_name']}\nनिकलने का समय: {when} IST\n\nसुरक्षित रहें। कोहरा अलर्ट"
    else:
        message = f"{result['advice']}\n\nRoute: {item['route_name']}\nPlanned departure: {when} IST\n\nStay safe. Kohra Alert"
    subject = f"Kohra Alert: dense fog on {item['route_name']}".replace("→", "to").replace("–", "-")
    _sns_client().publish(
        TopicArn=TOPIC_ARN,
        Subject=subject.encode("ascii", "ignore").decode()[:100],  # SNS subjects must be ASCII
        Message=message,
        MessageAttributes={"sub_id": {"DataType": "String", "StringValue": item["pk"].split("#", 1)[1]}},
    )
    _table().update_item(
        Key={"pk": item["pk"], "sk": "SUB"},
        UpdateExpression="SET last_alert = :k",
        ExpressionAttributeValues={":k": trip_key},
    )
    return True


def verify_handler(event=None, context=None):
    """Daily. Invoke by hand with {"backfill_days": 30} once, to fill the days before launch."""
    now = service.now_ist()
    days = int((event or {}).get("backfill_days") or 0)
    result = verify.backfill(_table(), now, min(days, 60)) if days else verify.daily(_table(), now)
    print(json.dumps(result))
    return result
