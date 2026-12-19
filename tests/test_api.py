import json
import pytest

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


def test_bad_input_is_400_not_500():
    for body in ({"waypoints": [1, 2]}, {"route_id": "delhi-jaipur", "speed_kmh": "fast"}, {"route_id": "delhi-jaipur", "speed_kmh": -5},
                 {"waypoints": [[10, 76], [34, 75]]}):  # last one: longer than MAX_ROUTE_KM
        assert call("POST", "/forecast", body)[0] == 400, body
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/forecast", "body": "[]"}
    assert handlers.api_handler(ev)["statusCode"] == 400


def test_weather_outage_is_502(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))

    def down(pts):
        raise RuntimeError("Open-Meteo request failed: HTTP Error 429")

    monkeypatch.setattr(openmeteo, "forecast", down)
    code, body = call("POST", "/forecast", {"route_id": "delhi-jaipur"})
    assert code == 502 and "429" not in body["error"]


def test_track_record_endpoint(monkeypatch):
    from test_verify import FakeTable

    monkeypatch.setattr(handlers, "_table", lambda t=FakeTable(): t)
    ev = {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/track-record", "queryStringParameters": {"days": "30"}}
    r = handlers.api_handler(ev)
    assert r["statusCode"] == 200 and json.loads(r["body"])["days_requested"] == 30
    assert handlers.api_handler({**ev, "queryStringParameters": {"days": "900"}})["statusCode"] == 400
    assert handlers.api_handler({**ev, "queryStringParameters": None})["statusCode"] == 200


class FakeSns:
    def __init__(self):
        self.sent = []

    def publish(self, **kw):
        self.sent.append(kw)


class SubsTable:
    def __init__(self, subs):
        self.subs, self.updated = subs, []

    def scan(self, **_):
        return {"Items": self.subs}

    def update_item(self, Key, **_):
        self.updated.append(Key["pk"])


def _sweep(monkeypatch, trained_model, subs):
    """Run the sweep with a model that always warns and no AWS."""
    from datetime import datetime

    model = KohraModel.load(str(trained_model))
    model.models["dense"].threshold = 0.0
    monkeypatch.setattr(service, "_model", model)
    monkeypatch.setattr(openmeteo, "forecast", lambda pts: [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i in range(len(pts))])
    monkeypatch.setattr(service, "now_ist", lambda: datetime(2025, 1, 11, 1, 0))
    sns, table = FakeSns(), SubsTable(subs)
    monkeypatch.setattr(handlers, "_sns_client", lambda: sns)
    monkeypatch.setattr(handlers, "_table", lambda: table)
    return sns, table


def _sub(sub_id, lang, waypoints="[[28.47, 77.5], [27.18, 78.01]]"):
    return {"pk": f"SUB#{sub_id}", "sk": "SUB", "route_name": "Delhi → Agra", "waypoints": waypoints,
            "depart_time": "06:00", "sleep_hours": "", "last_alert": "", "lang": lang}


def test_sweep_emails_follow_the_chosen_language(trained_model, monkeypatch):
    sns, _ = _sweep(monkeypatch, trained_model, [_sub("a", "en"), _sub("b", "hi")])
    assert handlers.sweep_handler() == {"checked": 2, "alerts_sent": 2, "failed": 0}
    en, hi = sns.sent
    assert en["Message"].startswith("Fog warning") and "कोहरे की चेतावनी" in hi["Message"]
    assert all(m["Subject"].isascii() and m["Subject"].endswith("Delhi to Agra") for m in sns.sent)


def test_one_broken_subscription_does_not_stop_the_rest(trained_model, monkeypatch):
    import pytest

    sns, table = _sweep(monkeypatch, trained_model, [_sub("bad", "en", "not json"), _sub("ok", "en")])
    with pytest.raises(RuntimeError, match="failures"):  # still raises, so the alarm fires
        handlers.sweep_handler()
    assert len(sns.sent) == 1 and table.updated == ["SUB#ok"]


def test_departure_beyond_the_forecast_is_refused(trained_model, monkeypatch):
    _sweep(monkeypatch, trained_model, [])
    code, body = call("POST", "/forecast", {"route_id": "yamuna-expressway", "depart_at": "2025-01-12T09:00"})
    assert code == 400 and body["code"] == "too_late"


class RepeatSns:
    """SNS with one address already on the topic (confirmed or pending)."""

    def __init__(self, arn):
        self.arn, self.policy, self.calls = arn, json.dumps({"sub_id": ["old"]}), []

    def subscribe(self, **kw):
        self.calls.append("subscribe")
        if kw["Endpoint"].lower() == "me@example.com":
            raise RuntimeError("InvalidParameter: Subscription already exists with different attributes")

    def list_subscriptions_by_topic(self, TopicArn, NextToken=None):
        if NextToken is None:
            return {"Subscriptions": [{"Endpoint": "other@example.com", "SubscriptionArn": "arn:x:1"}], "NextToken": "p2"}
        return {"Subscriptions": [{"Endpoint": "Me@Example.com", "SubscriptionArn": self.arn}]}

    def get_subscription_attributes(self, SubscriptionArn):
        return {"Attributes": {"FilterPolicy": self.policy}}

    def set_subscription_attributes(self, SubscriptionArn, AttributeName, AttributeValue):
        assert SubscriptionArn == self.arn and AttributeName == "FilterPolicy"
        self.policy = AttributeValue


def test_second_alert_for_a_confirmed_email_joins_its_filter(monkeypatch):
    sns = RepeatSns("arn:aws:sns:ap-southeast-2:1:topic:abc")
    monkeypatch.setattr(handlers, "_sns_client", lambda: sns)
    assert handlers._sns_subscribe("me@example.com", "new1") is True
    assert json.loads(sns.policy) == {"sub_id": ["old", "new1"]}
    assert handlers._sns_subscribe("fresh@example.com", "x") is False  # a new address: SNS sends the confirm email


def test_second_alert_while_first_is_pending_asks_to_confirm(monkeypatch):
    monkeypatch.setattr(handlers, "_sns_client", lambda: RepeatSns("PendingConfirmation"))
    with pytest.raises(ValueError, match="confirm it first"):
        handlers._sns_subscribe("me@example.com", "new1")


def test_other_sns_errors_are_not_swallowed(monkeypatch):
    class Down(RepeatSns):
        def subscribe(self, **kw):
            raise RuntimeError("throttled")

    monkeypatch.setattr(handlers, "_sns_client", lambda: Down("arn:x"))
    with pytest.raises(RuntimeError, match="throttled"):
        handlers._sns_subscribe("me@example.com", "new1")
