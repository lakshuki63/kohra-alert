"""Safe Arrival API (src/kohra/safe_arrival.py) with the in-memory store and a fake SNS,
plus the check-in logic in web/features/safe-arrival.js (run with Node)."""
import json
import os
import shutil
import subprocess

import pytest
from kohra import safe_arrival as sa

import handlers

HERE = os.path.dirname(__file__)
DELHI = {"lat": 28.61, "lon": 77.21}


def call(method, path, body=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path, "body": json.dumps(body) if body else None}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


class FakeSNS:
    """One subscription per address, like SNS: a second Subscribe with another filter is refused."""

    def __init__(self):
        self.subs, self.published, self.confirmed, self.by_email = {}, [], set(), {}

    def subscribe(self, TopicArn, Protocol, Endpoint, ReturnSubscriptionArn, Attributes):
        policy = json.loads(Attributes["FilterPolicy"])
        arn = self.by_email.get(Endpoint)
        if arn:
            if self.subs[arn] != policy:
                raise Exception("InvalidParameter: Attributes Reason: Subscription already exists with different attributes")
            return {"SubscriptionArn": arn}
        arn = f"{TopicArn}:sub{len(self.subs)}"
        self.subs[arn], self.by_email[Endpoint] = policy, arn
        return {"SubscriptionArn": arn}

    def list_subscriptions_by_topic(self, TopicArn, **kw):
        return {"Subscriptions": [{"Endpoint": e, "SubscriptionArn": a if a in self.confirmed else "PendingConfirmation"}
                                  for e, a in self.by_email.items()]}

    def get_subscription_attributes(self, SubscriptionArn):
        return {"Attributes": {"PendingConfirmation": "false" if SubscriptionArn in self.confirmed else "true",
                               "FilterPolicy": json.dumps(self.subs[SubscriptionArn])}}

    def set_subscription_attributes(self, SubscriptionArn, AttributeName, AttributeValue):
        assert AttributeName == "FilterPolicy" and SubscriptionArn in self.confirmed
        self.subs[SubscriptionArn] = json.loads(AttributeValue)

    def publish(self, **kw):
        assert kw["Subject"].isascii()
        self.published.append(kw)


@pytest.fixture
def mem(monkeypatch):
    monkeypatch.setattr(sa, "_store", sa.MemoryStore())
    monkeypatch.delenv("SAFE_TOPIC_ARN", raising=False)
    return sa._store


@pytest.fixture
def sns(mem, monkeypatch):
    fake = FakeSNS()
    monkeypatch.setenv("SAFE_TOPIC_ARN", "arn:aws:sns:ap-southeast-2:1:safe")
    monkeypatch.setattr(sa, "_sns", fake)
    return fake


def test_trip_share_flow(mem):
    s, t = call("POST", "/trip", {"label": "Delhi to Agra", "path": [[28.6, 77.2], [27.2, 78.0], [51.5, 0.1]]})
    assert s == 201 and len(t["trip_id"]) >= 22 and t["url"].endswith(f"/track.html?t={t['trip_id']}")
    tid, key = t["trip_id"], t["key"]
    assert call("GET", f"/trip/{tid}")[1]["path"] == [[28.6, 77.2], [27.2, 78.0]]  # outside India dropped

    assert call("POST", f"/trip/{tid}/pos", {"key": "wrong", **DELHI})[0] == 403
    assert call("POST", f"/trip/{tid}/pos", {"key": key, "lat": 51.5, "lon": 0.1})[0] == 400
    s, _ = call("POST", f"/trip/{tid}/pos", {"key": key, **DELHI, "eta": 1.9e9, "fog": "inside", "speed": 22.4, "km_left": 180})
    assert s == 200
    view = call("GET", f"/trip/{tid}")[1]
    assert view["pos"]["fog"] == "inside" and view["pos"]["speed"] == 22 and view["pos"]["eta"] == 1900000000
    assert view["trail"] == [[28.61, 77.21]] and "key_hash" not in view and "contact_id" not in view

    s, out = call("POST", f"/trip/{tid}/end", {"key": key, "arrived": True})
    assert s == 200 and out["expires"] - sa._now() == sa.TRIP_AFTER_END_S
    assert call("POST", f"/trip/{tid}/pos", {"key": key, **DELHI})[0] == 409
    assert call("GET", f"/trip/{tid}")[1]["arrived"] is True


def test_trip_link_expires(mem, monkeypatch):
    tid, key = (lambda t: (t["trip_id"], t["key"]))(call("POST", "/trip", {})[1])
    call("POST", f"/trip/{tid}/end", {"key": key})
    later = sa._now() + sa.TRIP_AFTER_END_S + 1
    monkeypatch.setattr(sa, "_now", lambda: later)  # TTL may not have deleted it yet: reads still refuse
    assert call("GET", f"/trip/{tid}")[0] == 404
    assert call("GET", "/trip/short")[0] == 400
    assert call("GET", "/trip/" + "A" * 22)[0] == 404


def test_contact_must_confirm_before_alerts(sns):
    s, c = call("POST", "/safe/contact", {"email": "mum@example.com", "name": "Ravi", "lang": "hi"})
    assert s == 200 and c["confirmed"] is False and c["email_hint"] == "mu…@example.com"
    cid = c["contact_id"]
    assert call("POST", "/safe/contact", {"email": "nope"})[0] == 400
    alert = {"contact_id": cid, "reason": "impact", **DELHI}
    assert call("POST", "/safe/alert", alert) == (409, {"error": "family email not confirmed yet", "code": "unconfirmed"})
    assert not sns.published

    s, t = call("POST", "/trip", {"contact_id": cid, "label": "Delhi to Agra"})
    assert s == 201 and t["emailed"] is False and t["email"] == "unconfirmed" and not sns.published
    s, t = call("POST", "/trip", {"contact_id": "B" * 22})
    assert s == 201 and t["email"] == "unknown"  # an expired contact never blocks the link
    assert call("POST", "/trip", {})[1]["email"] == "none"

    sns.confirmed.add(next(iter(sns.subs)))
    assert call("GET", f"/safe/contact/{cid}")[1]["confirmed"] is True
    s, t = call("POST", "/trip", {"contact_id": cid, "label": "Delhi to Agra"})
    assert t["emailed"] is True and t["email"] == "sent" and t["url"] in sns.published[-1]["Message"]

    assert call("POST", "/safe/alert", {**alert, "trip_id": t["trip_id"], "key": t["key"]}) == (200, {"sent": True})
    msg = sns.published[-1]
    assert msg["MessageAttributes"]["contact_id"]["StringValue"] == cid
    assert "https://www.google.com/maps?q=28.61,77.21" in msg["Message"] and "openstreetmap.org/?mlat=28.61" in msg["Message"]
    assert "112" in msg["Message"] and t["url"] in msg["Message"]
    assert msg["Message"].index("कोहरा") < msg["Message"].index("Kohra Alert")  # Hindi first for a Hindi contact
    assert call("POST", "/safe/alert", alert)[0] == 429  # one email per few minutes
    assert len(sns.published) == 2


def test_alert_validates_input(sns):
    cid = call("POST", "/safe/contact", {"email": "a@b.co"})[1]["contact_id"]
    assert call("POST", "/safe/alert", {"contact_id": cid, "reason": "bored", **DELHI})[0] == 400
    assert call("POST", "/safe/alert", {"contact_id": cid, "reason": "impact"})[0] == 400
    assert call("POST", "/safe/alert", {"contact_id": "x" * 22, "reason": "impact", **DELHI})[0] == 400  # unknown contact


def test_alert_with_someone_elses_trip_leaves_out_the_link(sns):
    cid = call("POST", "/safe/contact", {"email": "a@b.co"})[1]["contact_id"]
    sns.confirmed.update(sns.subs)
    t = call("POST", "/trip", {})[1]
    assert call("POST", "/safe/alert", {"contact_id": cid, "reason": "still_fog", "trip_id": t["trip_id"], "key": "bad", **DELHI})[0] == 200
    assert t["trip_id"] not in sns.published[-1]["Message"] and "dense fog" in sns.published[-1]["Message"]


def test_emergency_button_emails_the_family_at_once(sns):
    cid = call("POST", "/safe/contact", {"email": "a@b.co", "name": "Ravi"})[1]["contact_id"]
    sos = {"contact_id": cid, "reason": "sos", **DELHI}
    assert call("POST", "/safe/alert", sos)[0] == 409  # still needs a confirmed email
    sns.confirmed.update(sns.subs)
    assert call("POST", "/safe/alert", {**sos, "reason": "impact"})[0] == 200
    assert call("POST", "/safe/alert", sos) == (200, {"sent": True})  # a check-in a moment ago never holds it back
    msg = sns.published[-1]
    assert msg["Subject"].startswith("EMERGENCY") and "pressed the Emergency button" in msg["Message"] and "112" in msg["Message"]
    assert call("POST", "/safe/alert", sos)[0] == 429  # a double tap sends one


def test_same_family_email_added_again_never_fails(sns):
    first = call("POST", "/safe/contact", {"email": "Mum@example.com"})[1]
    s, again = call("POST", "/safe/contact", {"email": "mum@example.com"})  # pending: same contact, Confirm re-sent
    assert s == 200 and again["contact_id"] == first["contact_id"] and again["confirmed"] is False
    sns.confirmed.update(sns.subs)
    sa.store().items.pop(f"EMAIL#{sa._hash('mum@example.com')}")  # added before this fix: no email record
    s, third = call("POST", "/safe/contact", {"email": "mum@example.com"})
    assert s == 200 and third["confirmed"] is True and third["contact_id"] != first["contact_id"]
    arn = next(iter(sns.subs))
    assert sns.subs[arn] == {"contact_id": [first["contact_id"], third["contact_id"]]}  # both ids reach the one address
    assert call("POST", "/safe/alert", {"contact_id": third["contact_id"], "reason": "sos", **DELHI})[0] == 200


def test_pending_email_from_before_the_fix_gets_a_clear_400(sns):
    call("POST", "/safe/contact", {"email": "dad@example.com"})
    sa.store().items.pop(f"EMAIL#{sa._hash('dad@example.com')}")
    s, out = call("POST", "/safe/contact", {"email": "dad@example.com"})
    assert s == 400 and "Confirm" in out["error"]


def test_local_mode_needs_no_aws(mem, capsys):
    c = call("POST", "/safe/contact", {"email": "a@b.co"})[1]
    assert c["confirmed"] is True
    assert call("POST", "/safe/alert", {"contact_id": c["contact_id"], "reason": "impact", **DELHI})[0] == 200
    assert "local email" in capsys.readouterr().out


def test_feature_switch(mem, monkeypatch):
    monkeypatch.setenv("FEATURES", "ask-kohra")
    assert call("POST", "/trip", {})[0] == 404
    monkeypatch.setenv("FEATURES", "safe-arrival")
    assert call("POST", "/trip", {})[0] == 201
    assert "safe-arrival" in call("GET", "/features")[1]["features"]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_checkin_logic_js():
    r = subprocess.run(["node", "--test", os.path.join(HERE, "safe_arrival.test.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
