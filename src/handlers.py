"""AWS Lambda entry points.

api_handler    API Gateway HTTP API (payload v2): routes, forecast, subscribe, model card
sweep_handler  EventBridge, hourly: re-forecast every subscription, alert via SNS
"""
from __future__ import annotations

import json
import os
import time
import uuid
from datetime import datetime, timedelta

from kohra import service
from kohra.presets import ROUTES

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
    """Caches Open-Meteo responses so a busy hour costs one upstream call per route."""

    def get(self, key):
        item = _table().get_item(Key={"pk": f"FC#{key}", "sk": "FC"}).get("Item")
        if item and int(item["expires"]) > time.time():
            return json.loads(item["data"])
        return None

    def put(self, key, data):
        _table().put_item(
            Item={"pk": f"FC#{key}", "sk": "FC", "data": json.dumps(data), "expires": int(time.time()) + CACHE_TTL_S}
        )


def _cache():
    return DynamoCache() if TABLE_NAME else None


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
        lat, lon = float(wp[0]), float(wp[1])
        if not (5 <= lat <= 38 and 67 <= lon <= 98):
            raise ValueError("waypoints must be inside India")
        out.append([lat, lon])
    return out


def _sleep(body):
    v = body.get("sleep_hours")
    if v in (None, ""):
        return None
    v = float(v)
    if not 0 <= v <= 16:
        raise ValueError("sleep_hours must be 0-16")
    return v


def api_handler(event, context=None):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _resp(400, {"error": "invalid JSON"})

    try:
        if path == "/routes" and method == "GET":
            return _resp(200, {k: {"name": v["name"], "waypoints": v["waypoints"]} for k, v in ROUTES.items()})
        if path == "/model" and method == "GET":
            m = service.get_model()
            return _resp(200, {"features": m.features, "metrics": m.metrics, "trained_at": m.trained_at, "backtest": _backtest()})
        if path == "/forecast" and method == "POST":
            result = service.route_forecast(
                _waypoints(body),
                speed_kmh=body.get("speed_kmh"),
                sleep_hours=_sleep(body),
                depart_at=body.get("depart_at"),
                cache=_cache(),
            )
            return _resp(200, result)
        if path == "/subscribe" and method == "POST":
            return _resp(200, subscribe(body))
    except ValueError as e:
        return _resp(400, {"error": str(e)})
    except RuntimeError as e:
        return _resp(502, {"error": str(e)})
    return _resp(404, {"error": "not found"})


def subscribe(body):
    email = (body.get("email") or "").strip()
    if "@" not in email or len(email) > 254:
        raise ValueError("valid email required")
    depart = body.get("depart_time", "")
    try:
        datetime.strptime(depart, "%H:%M")
    except ValueError:
        raise ValueError("depart_time must be HH:MM")
    wps = _waypoints(body)
    sub_id = uuid.uuid4().hex[:12]
    _sns_client().subscribe(
        TopicArn=TOPIC_ARN,
        Protocol="email",
        Endpoint=email,
        Attributes={"FilterPolicy": json.dumps({"sub_id": [sub_id]})},
    )
    _table().put_item(
        Item={
            "pk": f"SUB#{sub_id}",
            "sk": "SUB",
            "route_name": ROUTES.get(body.get("route_id"), {}).get("name", "Custom route"),
            "waypoints": json.dumps(wps),
            "depart_time": depart,
            "sleep_hours": str(_sleep(body)) if _sleep(body) is not None else "",
            "last_alert": "",
        }
    )
    return {"sub_id": sub_id, "status": "Check your inbox and confirm the AWS SNS email to start alerts."}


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

    sent = 0
    for item in items:
        depart = _next_departure(item["depart_time"], now)
        if depart - now > timedelta(hours=12):
            continue  # too early: the forecast will be better closer to the trip
        trip_key = depart.isoformat(timespec="minutes")
        if item.get("last_alert") == trip_key:
            continue
        sleep = float(item["sleep_hours"]) if item.get("sleep_hours") else None
        result = service.route_forecast(
            json.loads(item["waypoints"]), sleep_hours=sleep, depart_at=trip_key, now=now, cache=_cache()
        )
        planned = result["planned"]
        if not planned or not planned["alert"]:
            continue
        sub_id = item["pk"].split("#", 1)[1]
        _sns_client().publish(
            TopicArn=TOPIC_ARN,
            Subject=f"Kohra Alert: dense fog on {item['route_name']}"[:100],
            Message=f"{result['advice']}\n\nRoute: {item['route_name']}\nPlanned departure: {trip_key.replace('T', ' ')} IST\n\nStay safe. Kohra Alert",
            MessageAttributes={"sub_id": {"DataType": "String", "StringValue": sub_id}},
        )
        table.update_item(
            Key={"pk": item["pk"], "sk": "SUB"},
            UpdateExpression="SET last_alert = :k",
            ExpressionAttributeValues={":k": trip_key},
        )
        sent += 1
    return {"checked": len(items), "alerts_sent": sent}
