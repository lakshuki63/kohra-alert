import json

import synthetic
from kohra import openmeteo, service
from kohra.model import KohraModel

import handlers


def call(method, path, body=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path, "body": json.dumps(body) if body else None}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_routes():
    code, body = call("GET", "/routes")
    assert code == 200 and "yamuna-expressway" in body


def test_forecast_preset(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    monkeypatch.setattr(
        openmeteo, "forecast", lambda pts: [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i in range(len(pts))]
    )
    monkeypatch.setattr(service, "now_ist", lambda: __import__("datetime").datetime(2025, 1, 11, 1, 0))
    code, body = call("POST", "/forecast", {"route_id": "yamuna-expressway", "sleep_hours": 7})
    assert code == 200, body
    assert body["readiness"]["tired"] is False and body["departures"]


def test_validation_errors():
    assert call("POST", "/forecast", {"route_id": "nope"})[0] == 400
    assert call("POST", "/forecast", {"waypoints": [[51.5, -0.1], [52, 0]]})[0] == 400
    assert call("POST", "/forecast", {"route_id": "delhi-jaipur", "sleep_hours": 40})[0] == 400
    assert call("POST", "/subscribe", {"email": "bad", "route_id": "delhi-jaipur", "depart_time": "06:00"})[0] == 400
    assert call("GET", "/nope")[0] == 404


def test_next_departure_rolls_over():
    from datetime import datetime

    now = datetime(2025, 1, 11, 22, 0)
    assert handlers._next_departure("06:00", now) == datetime(2025, 1, 12, 6, 0)
    assert handlers._next_departure("23:30", now) == datetime(2025, 1, 11, 23, 30)
